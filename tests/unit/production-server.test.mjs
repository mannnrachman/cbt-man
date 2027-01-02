import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createProductionServer } from "../../server.mjs";

const SCRIPT = `console.log(${JSON.stringify("x".repeat(2000))})`;

async function start(t, fetch) {
  const root = mkdtempSync(join(tmpdir(), "cbt-server-test-"));
  const clientDir = join(root, "client");
  mkdirSync(join(clientDir, "assets"), { recursive: true });
  writeFileSync(join(clientDir, "assets", "app-abc.js"), SCRIPT);
  writeFileSync(join(clientDir, "logo.png"), "png");
  writeFileSync(join(clientDir, ".rahasia"), "rahasia");
  writeFileSync(join(root, ".env"), "rahasia");
  const server = createProductionServer({
    fetch, clientDir, staticHeaders: () => ({ "x-content-type-options": "nosniff" }),
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
    server.closeAllConnections();
    rmSync(root, { recursive: true, force: true });
  });
  const { port } = server.address();
  // `fetch` menormalkan path, jadi kirim apa adanya.
  const send = (path, { method = "GET", headers = {}, body } = {}) =>
    new Promise((resolve, reject) => {
      const req = http.request({ host: "127.0.0.1", port, path, method, headers }, async (res) => {
        const chunks = [];
        for await (const chunk of res) chunks.push(chunk);
        resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) });
      });
      req.on("error", reject);
      req.end(body);
    });
  return { server, port, send };
}

const notFound = async () => new Response("app 404", { status: 404 });

test("assets are served with type, caching, validation and compression", async (t) => {
  const { send } = await start(t, notFound);
  const script = await send("/assets/app-abc.js?v=1");
  assert.equal(script.status, 200);
  assert.equal(script.body.toString(), SCRIPT);
  assert.equal(script.headers["content-type"], "text/javascript; charset=utf-8");
  assert.equal(script.headers["cache-control"], "public, max-age=31536000, immutable");
  assert.equal(script.headers["x-content-type-options"], "nosniff");

  const zipped = await send("/assets/app-abc.js", { headers: { "accept-encoding": "gzip, br" } });
  assert.equal(zipped.headers["content-encoding"], "gzip");
  assert.ok(zipped.body.length < SCRIPT.length);
  const refused = await send("/assets/app-abc.js", { headers: { "accept-encoding": "gzip;q=0" } });
  assert.equal(refused.headers["content-encoding"], undefined);

  const image = await send("/logo.png");
  assert.equal(image.headers["cache-control"], "no-cache");
  const cached = await send("/logo.png", { headers: { "if-none-match": image.headers.etag } });
  assert.equal(cached.status, 304);
  const head = await send("/logo.png", { method: "HEAD" });
  assert.equal(head.headers["content-length"], "3");
  assert.equal(head.body.length, 0);
});

test("files outside the client build are never served", async (t) => {
  const { send } = await start(t, notFound);
  for (const path of [
    "/../.env", "/%2e%2e/.env", "/..%2f.env", "/assets/../../.env", "/assets/..%5c..%5c.env",
    "/.rahasia", "/assets", "//assets/app-abc.js", "/%00", "/%",
  ]) {
    const response = await send(path);
    assert.equal(response.status, 404, path);
    assert.doesNotMatch(response.body.toString(), /rahasia/);
  }
  assert.equal((await send("http://evil.example/assets/app-abc.js")).status, 400);
});

test("requests reach the app with connection address, body and separate cookies", async (t) => {
  const { send } = await start(t, async (request) => {
    const headers = new Headers({ "content-type": "application/json" });
    headers.append("set-cookie", "a=1");
    headers.append("set-cookie", "b=2");
    return new Response(JSON.stringify({
      ip: request.ip, url: request.url, body: await request.text(),
      forwarded: request.headers.get("x-forwarded-for"),
    }), { headers });
  });
  const response = await send("/_serverFn/x?a=1", {
    method: "POST", body: "isi", headers: { host: "cbt.test", "x-forwarded-for": "10.10.1.5" },
  });
  assert.deepEqual(JSON.parse(response.body), {
    ip: "127.0.0.1", url: "http://cbt.test/_serverFn/x?a=1", body: "isi", forwarded: "10.10.1.5",
  });
  assert.deepEqual(response.headers["set-cookie"], ["a=1", "b=2"]);
});

test("a failing handler answers 500 with headers and without details", async (t) => {
  t.mock.method(console, "error", () => {});
  const { send } = await start(t, async () => { throw new Error("rahasia"); });
  const response = await send("/");
  assert.equal(response.status, 500);
  assert.equal(response.headers["x-content-type-options"], "nosniff");
  assert.doesNotMatch(response.body.toString(), /rahasia/);
});

test("closing the server lets a running request finish", async (t) => {
  let started;
  const running = new Promise((resolve) => { started = resolve; });
  const { server, send } = await start(t, async () => {
    started();
    await new Promise((resolve) => setTimeout(resolve, 100));
    return new Response("tersimpan");
  });
  const response = send("/simpan", { method: "POST" });
  await running;
  const closed = once(server, "close");
  server.close();
  assert.equal((await response).body.toString(), "tersimpan");
  // Koneksi keep-alive yang baru selesai dilayani tidak boleh menahan penghentian.
  const held = new Promise((resolve) => setTimeout(resolve, 2_000, "tertahan").unref());
  assert.notEqual(await Promise.race([closed, held]), "tertahan");
});

test("an upload the app answers early is still received, so the browser sees the answer", async (t) => {
  const { port } = await start(t, async (request) => {
    // Login yang sudah berakhir ditolak tanpa membaca; backup yang rusak berhenti dibaca di awal.
    if (request.url.endsWith("?rusak")) {
      const reader = request.body.getReader();
      await reader.read();
      await reader.cancel();
    }
    return new Response("ditolak", { status: 403 });
  });
  const size = 20 * 1024 * 1024;
  for (const path of ["/api/backup", "/api/backup?rusak", "/lain", "/lain?rusak"]) {
    const socket = net.connect(port, "127.0.0.1");
    t.after(() => socket.destroy());
    socket.resume();
    socket.write(`POST ${path} HTTP/1.1\r\nHost: cbt\r\nContent-Length: ${size}\r\n\r\n`);
    const sent = new Promise((resolve, reject) => {
      socket.once("close", () => reject(new Error("koneksi diputus")));
      socket.write(Buffer.alloc(size), (error) => (error ? reject(error) : resolve("terkirim")));
    });
    const stuck = new Promise((resolve) => setTimeout(resolve, 5_000, "macet").unref());
    assert.equal(await Promise.race([sent, stuck]), "terkirim", path);
  }
});
