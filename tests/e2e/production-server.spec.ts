import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
// @ts-expect-error -- helper is an untyped .mjs module shared with plain Node scripts
import { createSqliteAdapter } from "../../src/lib/server/db/sqlite-adapter.mjs";

// Menjalankan server.mjs (yang dipakai image Docker), bukan `vite preview`.
const url = process.env.DATABASE_URL ?? `file:${path.resolve("prisma/e2e.db")}`;
const db = new PrismaClient({ adapter: createSqliteAdapter(url) });
const id = `e2e-server-${Date.now()}`;
const cwd = mkdtempSync(path.join(tmpdir(), "cbt-e2e-server-"));
let server: ChildProcess;
let base: string;
let violations: string[];

const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

/** Satu detik hening, WAV 8 kHz mono 8 bit. */
function silentWav() {
  const wav = Buffer.alloc(44 + 8000, 128);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(36 + 8000, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24);
  wav.writeUInt32LE(8000, 28);
  wav.writeUInt16LE(1, 32);
  wav.writeUInt16LE(8, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(8000, 40);
  return wav;
}

function storeFile(fileId: string, mime: string, extension: string, body: Buffer) {
  const dir = path.join(cwd, "data", "uploads");
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, `${fileId}${extension}`), body);
  const meta = { id: fileId, name: fileId, mime, size: body.length, createdAt: 1, extension };
  writeFileSync(path.join(dir, `${fileId}.json`), JSON.stringify(meta));
}

test.beforeAll(async () => {
  server = spawn(process.execPath, [path.resolve("server.mjs")], {
    cwd,
    env: {
      ...process.env,
      NODE_ENV: "production",
      HOST: "127.0.0.1",
      PORT: "0",
      DATABASE_URL: url,
      ADMIN_PASSWORD: process.env.ADMIN_PASSWORD ?? "e2e-smoke",
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  base = await new Promise((resolve, reject) => {
    server.once("exit", (code) => reject(new Error(`server.mjs berhenti: ${code}`)));
    server.stdout!.on("data", (chunk) => {
      const match = /Server siap di (\S+)/.exec(String(chunk));
      if (match) resolve(match[1]);
    });
  });

  // Database kosong diisi akun admin pada kunjungan pertama, sebelum peserta uji dibuat.
  await fetch(base);
  const now = Date.now();
  const gambar = `f_gambar_${now}`;
  const audio = `f_audio_${now}`;
  storeFile(gambar, "image/png", ".png", Buffer.from(PNG, "base64"));
  storeFile(audio, "audio/wav", ".wav", silentWav());
  const soal = {
    id,
    topikId: id,
    detail: `<p>Hitung $x^2$</p><img src="file://${gambar}" alt="Gambar soal" />`,
    tipe: "pg",
    kesulitan: "mudah",
    audioFileId: audio,
    audioPlayOnce: false,
    pembahasan: "",
  };
  const jawaban = [
    { id: `${id}-a`, detail: "Opsi A", benar: true },
    { id: `${id}-b`, detail: "Opsi B", benar: false },
  ];
  await db.unitAkademik.create({ data: { id, nama: id, tipe: "prodi" } });
  await db.user.create({
    data: {
      id,
      username: id,
      namaLengkap: "Peserta Server",
      role: "mahasiswa",
      passwordHash: "unused",
      unitId: id,
      createdAt: BigInt(now),
    },
  });
  await db.modul.create({ data: { id, nama: id } });
  await db.topik.create({ data: { id, modulId: id, nama: id } });
  await db.soal.create({ data: { ...soal, createdAt: BigInt(now), jawaban: { create: jawaban } } });
  await db.ujian.create({
    data: {
      id,
      nama: id,
      durasiMenit: 30,
      status: "published",
      groupIds: JSON.stringify([id]),
      createdBy: id,
      createdAt: BigInt(now),
    },
  });
  await db.sesiUjian.create({
    data: {
      id,
      ujianId: id,
      pesertaId: id,
      status: "sedang",
      mulaiAt: BigInt(now),
      endsAt: BigInt(now + 30 * 60_000),
      soalIds: JSON.stringify([id]),
      soalSnapshot: JSON.stringify([{ ...soal, createdAt: now, jawaban }]),
      jawabanOrder: JSON.stringify({ [id]: jawaban.map((item) => item.id) }),
      jawaban: JSON.stringify([{ soalId: id, jawabanIds: [], jawabanEssay: "", ragu: false }]),
      createdAt: BigInt(now),
    },
  });
  await db.session.create({
    data: { id, userId: id, expiresAt: new Date(now + 60 * 60_000) },
  });
});

test.afterAll(async () => {
  const exited = new Promise((resolve) => server?.once("exit", resolve));
  server?.kill("SIGTERM");
  expect(await exited).toBe(0);
  await db.sesiUjian.deleteMany({ where: { id } });
  await db.ujian.deleteMany({ where: { id } });
  await db.soal.deleteMany({ where: { id } });
  await db.topik.deleteMany({ where: { id } });
  await db.modul.deleteMany({ where: { id } });
  await db.user.deleteMany({ where: { id } });
  await db.unitAkademik.deleteMany({ where: { id } });
  await db.$disconnect();
  rmSync(cwd, { recursive: true, force: true });
});

test.beforeEach(({ page }) => {
  violations = [];
  page.on("console", (message) => {
    if (/Content Security Policy|Permissions-Policy/i.test(message.text())) {
      violations.push(message.text());
    }
  });
  page.on("pageerror", (error) => violations.push(error.message));
});

test.afterEach(() => expect(violations).toEqual([]));

async function asPeserta(context: BrowserContext) {
  await context.addCookies([
    { name: "cbtman_session", value: id, url: "https://127.0.0.1", secure: true },
  ]);
}

async function settled(page: Page) {
  await page.waitForLoadState("networkidle");
}

test("headers are on pages, server routes, assets and missing pages", async ({ request }) => {
  const page = await request.get(`${base}/`);
  const html = await page.text();
  const asset = /\/assets\/[\w.-]+\.js/.exec(html)![0];
  for (const target of ["/", "/api/health", "/tidak-ada", "/bg_exam.jpg", asset]) {
    const headers = (await request.get(`${base}${target}`)).headers();
    expect(headers["x-frame-options"], target).toBe("DENY");
    expect(headers["x-content-type-options"], target).toBe("nosniff");
    expect(headers["content-security-policy"], target).toContain("frame-ancestors 'none'");
  }
  const nonce = /'nonce-([^']+)'/.exec(page.headers()["content-security-policy"])![1];
  const inline = html.match(/<script(?![^>]*\ssrc=)[^>]*>/g)!;
  expect(inline.length).toBeGreaterThan(0);
  for (const tag of inline) expect(tag).toContain(`nonce="${nonce}"`);
  for (const secret of ["/.env", "/server.mjs", "/src/server.ts", "/prisma/schema.prisma"]) {
    expect((await request.get(`${base}${secret}`)).status(), secret).toBe(404);
  }
});

test("login pages hydrate without policy violations", async ({ page }) => {
  await page.goto(`${base}/?login=true`);
  await expect(page.getByLabel("Nama pengguna").first()).toBeVisible();
  // Diisi script tema inline di <head>.
  await expect(page.locator("html")).toHaveAttribute("data-font", /.+/);
  await page.goto(`${base}/login-admin`);
  await expect(page.getByLabel("Nama pengguna")).toBeVisible();
  await settled(page);
});

test("exam page shows formula, image and audio", async ({ context, page }) => {
  await asPeserta(context);
  await page.goto(`${base}/peserta/ujian/${id}/kerjakan`);
  const superscript = page.locator(".katex .vlist > span").first();
  // KaTeX menempatkan pangkat lewat atribut style; tanpa itu rumus rusak.
  await expect(superscript).toHaveCSS("top", /^-\d/);
  await expect
    .poll(() => page.getByAltText("Gambar soal").evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBe(1);
  const audio = page.locator("audio");
  await expect.poll(() => audio.evaluate((el: HTMLAudioElement) => el.readyState)).toBe(4);
  await audio.evaluate((el: HTMLAudioElement) => el.play());
  await page.getByText("Opsi B").click();
  await expect
    .poll(async () => (await db.sesiUjian.findUnique({ where: { id } }))?.jawaban, { timeout: 15_000 })
    .toContain(`${id}-b`);
});

test("admin pages work without policy violations", async ({ page }) => {
  await page.goto(`${base}/login-admin`);
  await page.getByLabel("Nama pengguna").fill("admin");
  await page
    .getByLabel("Kata sandi", { exact: true })
    .fill(process.env.ADMIN_PASSWORD ?? "e2e-smoke");
  await page.getByRole("button", { name: "Masuk", exact: true }).click();
  await expect(page).toHaveURL(/\/admin$/);
  for (const target of ["modul", "ujian", "files", "users", "analitik", "audit", "pengaturan"]) {
    const response = await page.goto(`${base}/admin/${target}`);
    expect(response?.status(), target).toBe(200);
    await settled(page);
  }
});

test("oversized and failing requests answer in plain words, without internals", async ({ page }) => {
  await page.goto(`${base}/login-admin`);
  await page.getByLabel("Nama pengguna").fill("admin");
  await page.getByLabel("Kata sandi", { exact: true }).fill(process.env.ADMIN_PASSWORD ?? "e2e-smoke");
  const [login] = await Promise.all([
    page.waitForRequest((request) => request.method() === "POST" && request.url().includes("_serverFn")),
    page.getByRole("button", { name: "Masuk", exact: true }).click(),
  ]);
  await expect(page).toHaveURL(/\/admin$/);
  const kirim = (ukuran: number) => page.evaluate(async ([target, panjang]) => {
    const headers = { "x-tsr-serverfn": "true", ...(panjang ? { "content-type": "application/json" } : {}) };
    const body = panjang ? "x".repeat(Number(panjang)) : undefined;
    return (await fetch(String(target), { method: "POST", headers, body })).text();
  }, [login.url(), ukuran]);
  expect(await kirim(30 * 1024 * 1024)).toContain("Data yang dikirim terlalu besar (maksimal 24 MB)");
  const gagal = await kirim(0);
  expect(gagal).toMatch(/Permintaan gagal diproses\. Muat ulang halaman lalu coba lagi\. \(kode [0-9A-F]{8}\)/);
  expect(gagal).not.toMatch(/invalid_type|expected|undefined/);
});
