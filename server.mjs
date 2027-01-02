// Server production: aset dari dist/client, selebihnya diteruskan ke handler hasil build.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGzip, gzipSync } from "node:zlib";

const CONTENT_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpg": "image/jpeg",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ttf": "font/ttf",
  ".txt": "text/plain; charset=utf-8",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};
const COMPRESSIBLE = new Set([".css", ".html", ".js", ".json", ".svg", ".ttf", ".txt"]);

/**
 * Semua aset dibaca sekali saat start (sekitar 5 MB). URL hanya dicocokkan dengan daftar ini dan
 * tidak pernah menjadi path file, jadi tidak ada celah path traversal.
 */
function loadAssets(clientDir) {
  const assets = new Map();
  for (const entry of readdirSync(clientDir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = join(entry.parentPath, entry.name);
    const url = file.slice(clientDir.length).replaceAll("\\", "/");
    if (url.includes("/.")) continue;
    const extension = extname(entry.name).toLowerCase();
    const body = readFileSync(file);
    assets.set(url, {
      body,
      gzip: COMPRESSIBLE.has(extension) ? gzipSync(body) : undefined,
      type: CONTENT_TYPES[extension] ?? "application/octet-stream",
      // Weak: isi gzip dan isi asli berbagi satu penanda.
      etag: `W/"${createHash("sha256").update(body).digest("base64url").slice(0, 27)}"`,
      // Hanya nama file di /assets/ yang memuat hash isi.
      cache: url.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache",
    });
  }
  return assets;
}

function acceptsGzip(req) {
  return /\bgzip\b(?!\s*;\s*q=0(?:\.0*)?(?:\s|,|$))/i.test(req.headers["accept-encoding"] ?? "");
}

function sendAsset(req, res, asset, headers) {
  for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
  res.setHeader("cache-control", asset.cache);
  res.setHeader("etag", asset.etag);
  if (asset.gzip) res.setHeader("vary", "Accept-Encoding");
  const known = req.headers["if-none-match"]?.split(",").map((tag) => tag.trim());
  if (known?.includes(asset.etag)) return void res.writeHead(304).end();
  const zipped = asset.gzip && acceptsGzip(req);
  const body = zipped ? asset.gzip : asset.body;
  if (zipped) res.setHeader("content-encoding", "gzip");
  res.writeHead(200, { "content-type": asset.type, "content-length": body.length });
  res.end(req.method === "HEAD" ? undefined : body);
}

// Unggahan 10 MB menjadi sekitar 14 MB sebagai base64, dan impor soal terbesar masih di bawah batas ini.
const MAX_BODY_BYTES = 24 * 1024 * 1024;
const TOO_LARGE = "Data yang dikirim terlalu besar (maksimal 24 MB). Kurangi isinya lalu coba lagi.";

/** Sisa kiriman tetap dibaca lalu dibuang, supaya browser sempat menerima pesannya dan bukan koneksi putus. */
function limitBody() {
  let size = 0;
  return new TransformStream({
    transform(chunk, controller) {
      size += chunk.byteLength;
      if (size <= MAX_BODY_BYTES) controller.enqueue(chunk);
      else if (size > 10 * MAX_BODY_BYTES) throw new Error(TOO_LARGE);
    },
    flush() {
      if (size > MAX_BODY_BYTES) throw new Error(TOO_LARGE);
    },
  });
}

/** Seperti `Readable.toWeb`, tetapi koneksi tidak diputus bila aplikasi berhenti membaca di tengah jalan. */
function requestBody(req) {
  const reader = Readable.toWeb(req).getReader();
  return new ReadableStream({
    async pull(controller) {
      const { done, value } = await reader.read();
      if (done) controller.close();
      else controller.enqueue(value);
    },
  });
}

/**
 * Aplikasi boleh menjawab sebelum isinya habis dibaca, misalnya karena login sudah berakhir. Browser
 * baru menampilkan jawaban itu setelah kirimannya selesai, jadi sisanya dibaca lalu dibuang.
 */
function discardRest(req, limit) {
  if (req.complete) return;
  let size = 0;
  req.removeAllListeners("data");
  req.on("data", (chunk) => {
    size += chunk.length;
    if (size > limit) req.destroy();
  });
  req.resume();
}

function toRequest(req, res) {
  const headers = new Headers();
  for (let i = 0; i < req.rawHeaders.length; i += 2) {
    headers.append(req.rawHeaders[i], req.rawHeaders[i + 1]);
  }
  const aborted = new AbortController();
  res.once("close", () => {
    if (!res.writableFinished) aborted.abort();
  });
  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  // Pemulihan backup boleh sebesar apa pun: hanya untuk Super Admin dan dibaca sebagai aliran.
  const isBackup = req.url.split("?", 1)[0] === "/api/backup";
  const body = hasBody && (isBackup ? requestBody(req) : requestBody(req).pipeThrough(limitBody()));
  if (hasBody) res.once("finish", () => discardRest(req, isBackup ? Infinity : 10 * MAX_BODY_BYTES));
  const request = new Request(`http://${req.headers.host ?? "localhost"}${req.url}`, {
    method: req.method,
    headers,
    signal: aborted.signal,
    ...(hasBody && { body, duplex: "half" }),
  });
  // Dibaca `getRequestIP()`; tanpa ini alamat koneksi tidak sampai ke aplikasi.
  Object.defineProperty(request, "ip", { value: req.socket.remoteAddress });
  return request;
}

async function sendResponse(req, res, response) {
  res.statusCode = response.status;
  if (response.statusText) res.statusMessage = response.statusText;
  // `setHeaders` mempertahankan beberapa Set-Cookie sebagai header terpisah.
  res.setHeaders(response.headers);
  if (!response.body || req.method === "HEAD") {
    await response.body?.cancel();
    res.end();
    return;
  }
  const body = Readable.fromWeb(response.body);
  const json = response.headers.get("content-type")?.startsWith("application/json");
  if (json) res.appendHeader("vary", "Accept-Encoding");
  if (json && acceptsGzip(req) && !response.headers.has("content-encoding")) {
    res.removeHeader("content-length");
    res.setHeader("content-encoding", "gzip");
    await pipeline(body, createGzip(), res);
  } else {
    await pipeline(body, res);
  }
}

export function createProductionServer({ fetch, staticHeaders, clientDir }) {
  const assets = loadAssets(clientDir);

  function plain(res, status, text) {
    res.writeHead(status, { ...staticHeaders(), "content-type": "text/plain; charset=utf-8" });
    res.end(text);
  }

  const server = createServer(async (req, res) => {
    // `server.close()` hanya menutup koneksi yang menganggur saat itu. Tanpa ini, koneksi yang baru selesai
    // dilayani menahan proses sampai dihentikan paksa.
    res.once("finish", () => {
      if (!server.listening) setImmediate(() => server.closeIdleConnections());
    });
    if (req.method === "GET" || req.method === "HEAD") {
      const asset = assets.get(req.url.split("?", 1)[0]);
      if (asset) return sendAsset(req, res, asset, staticHeaders());
    }
    let request;
    try {
      // "http://lain/..." dan "*" sah menurut HTTP, tetapi hanya dipakai untuk proxy.
      if (!req.url.startsWith("/")) throw new TypeError("Invalid request target");
      request = toRequest(req, res);
    } catch {
      return plain(res, 400, "Permintaan tidak valid");
    }
    try {
      await sendResponse(req, res, await fetch(request));
    } catch (error) {
      // Klien yang menutup koneksi di tengah jalan bukan galat server.
      if (request.signal.aborted) return;
      console.error(error);
      if (res.headersSent) res.destroy();
      else plain(res, 500, "Terjadi kesalahan pada server");
    }
  });
  // Lebih lama dari keep-alive proxy (umumnya 60 detik); bila lebih pendek, proxy sesekali
  // memakai koneksi yang baru saja ditutup dan peserta menerima 502.
  server.keepAliveTimeout = 65_000;
  // Bawaan Node memutus unggahan setelah 5 menit; pemulihan backup besar bisa lebih lama.
  server.requestTimeout = 30 * 60_000;
  return server;
}

if (import.meta.main) {
  const app = await import("./dist/server/server.js");
  const server = createProductionServer({
    fetch: app.default.fetch,
    staticHeaders: app.staticHeaders,
    clientDir: join(import.meta.dirname, "dist", "client"),
  });
  const host = process.env.HOST ?? "0.0.0.0";
  server.listen(Number(process.env.PORT ?? 8080), host, () => {
    console.log(`Server siap di http://${host}:${server.address().port}`);
  });
  for (const signal of ["SIGTERM", "SIGINT"]) {
    process.once(signal, () => {
      // Permintaan yang sedang berjalan (misalnya simpan jawaban) diselesaikan lebih dulu.
      // Docker mematikan paksa setelah 10 detik.
      server.close(() => process.exit(0));
      setTimeout(() => process.exit(1), 8_000).unref();
    });
  }
}
