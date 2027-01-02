import { randomUUID } from "node:crypto";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";
// @ts-expect-error -- helper is an untyped .mjs module shared with plain Node scripts
import { createSqliteAdapter } from "../../src/lib/server/db/sqlite-adapter.mjs";

const prisma = new PrismaClient({
  adapter: createSqliteAdapter(process.env.DATABASE_URL ?? `file:${path.resolve("prisma/e2e.db")}`),
});
const id = `stat-${randomUUID()}`;
const pengelola = `${id}-pengelola`;
const admin = `${id}-admin`;
const peserta = (n: number) => `${id}-p${n}`;
const soal = (nama: string, tipe: "pg" | "essay") => ({
  id: `${id}-${nama}`, topikId: id, detail: `Teks ${nama}`, tipe, kesulitan: "mudah", audioPlayOnce: false, pembahasan: "", createdAt: 1,
  jawaban: tipe === "pg" ? [{ id: "a", detail: "A", benar: true }, { id: "b", detail: "B", benar: false }] : [],
});
const SOAL = [soal("pilihan", "pg"), soal("esai", "essay")];

/** Ujian dengan skor maksimum 200; `esai` kosong berarti belum dinilai. */
function sesi(n: number, benar: boolean, esai?: number) {
  return prisma.sesiUjian.create({
    data: {
      id: `${id}-s${n}`, ujianId: id, pesertaId: peserta(n), status: "selesai", createdAt: BigInt(n),
      mulaiAt: 1n, selesaiAt: 2n, skorTotal: (benar ? 100 : 0) + (esai ?? 0), maxSkor: 200,
      soalIds: JSON.stringify(SOAL.map((s) => s.id)), soalSnapshot: JSON.stringify(SOAL),
      jawaban: JSON.stringify([
        { soalId: SOAL[0].id, jawabanIds: [benar ? "a" : "b"], jawabanEssay: "", ragu: false, skor: benar ? 100 : 0 },
        { soalId: SOAL[1].id, jawabanIds: [], jawabanEssay: "isi", ragu: false, skor: esai },
      ]),
    },
  });
}

async function aksesPengelola(menu: string[]) {
  const row = await prisma.appConfig.findUniqueOrThrow({ where: { id: "app" } });
  await prisma.appConfig.update({
    where: { id: "app" }, data: { roleAccess: JSON.stringify({ ...JSON.parse(row.roleAccess), admin_prodi: menu }) },
  });
}

let roleAccessAwal = "";

test.beforeAll(async ({ request }) => {
  await request.get("/");
  roleAccessAwal = (await prisma.appConfig.findUniqueOrThrow({ where: { id: "app" } })).roleAccess;
  const user = (userId: string, role: "super_admin" | "admin_prodi" | "mahasiswa") => prisma.user.create({
    data: { id: userId, username: userId, namaLengkap: `Nama ${userId}`, role, passwordHash: "x", createdAt: 1n },
  });
  await user(admin, "super_admin");
  await user(pengelola, "admin_prodi");
  for (const n of [1, 2, 3, 4]) await user(peserta(n), "mahasiswa");
  for (const s of [admin, pengelola]) {
    await prisma.session.create({ data: { id: s, userId: s, expiresAt: new Date(Date.now() + 3_600_000) } });
  }
  await prisma.mataKuliah.create({ data: { id, kode: id, nama: `MK ${id}` } });
  await prisma.modul.create({ data: { id, nama: `Modul ${id}`, mataKuliahId: id, topik: { create: { id, nama: `Topik ${id}` } } } });
  await prisma.penawaranMataKuliah.create({
    data: {
      id, mataKuliahId: id, kodeKelas: "A", createdAt: 1n, pengampuIds: JSON.stringify([pengelola]),
      pesertaIds: JSON.stringify([1, 2, 3, 4].map(peserta)),
    },
  });
  await prisma.ujian.create({
    data: {
      id, nama: `Ujian ${id}`, status: "published", durasiMenit: 30, poinBenar: 100, createdBy: pengelola, createdAt: 1n,
      beginAt: 1n, endAt: 2n, mataKuliahId: id, penawaranId: id,
      topicSets: JSON.stringify([{ id: "ts", topikId: id, jumlah: 2 }]),
    },
  });
  await sesi(1, true, 100);
  await sesi(2, true, 30);
});

test.afterAll(async () => {
  await prisma.appConfig.update({ where: { id: "app" }, data: { roleAccess: roleAccessAwal } });
  await prisma.sesiUjian.deleteMany({ where: { ujianId: id } });
  await prisma.ujian.deleteMany({ where: { id } });
  await prisma.penawaranMataKuliah.deleteMany({ where: { mataKuliahId: id } });
  await prisma.modul.deleteMany({ where: { nama: { contains: id } } });
  await prisma.mataKuliah.deleteMany({ where: { id } });
  await prisma.user.deleteMany({ where: { id: { startsWith: id } } });
  await prisma.$disconnect();
});

async function masuk(page: Page, sessionId: string, route: string) {
  await page.context().addCookies([
    { name: "cbtman_session", value: sessionId, url: "https://127.0.0.1", secure: true },
  ]);
  await page.goto(route);
}
const menu = (page: Page) => page.getByRole("navigation", { name: "Navigasi administrasi" });

/** Hitung berapa kali data umum panel diambil. */
function hitungMuatan(page: Page) {
  const keadaan = { jumlah: 0 };
  page.on("response", async (response) => {
    if (!response.url().includes("/_serverFn/")) return;
    if ((await response.text().catch(() => "")).includes('"cakupan"')) keadaan.jumlah += 1;
  });
  return keadaan;
}

test("penyelesaian, kelulusan, sebaran, dan esai sama dengan hitungan manual", async ({ page }) => {
  await masuk(page, pengelola, "/admin/analitik");
  const baris = page.getByRole("link", { name: new RegExp(`Ujian ${id}`) });
  await expect(baris.getByText("2 / 4 Selesai")).toBeVisible();
  await expect(baris.getByText("50%")).toBeVisible();
  await expect(baris.getByText("165 / 200")).toBeVisible();

  // 200 dan 130 dari 200: 100% dan 65%.
  await page.goto(`/admin/analitik/${id}?tab=report`);
  await expect(page.getByText("82.5% dari skor maksimum")).toBeVisible();
  await expect(page.getByText("1 dari 2 lulus")).toBeVisible();
  await page.getByLabel("Batas lulus (%)").fill("65");
  await expect(page.getByText("2 dari 2 lulus")).toBeVisible();
  const sebaran = page.getByRole("list", { name: "Distribusi nilai" });
  await expect(sebaran.getByText(">60–80%: 1 peserta")).toBeAttached();
  await expect(sebaran.getByText(">80–100%: 1 peserta")).toBeAttached();
  await page.getByRole("combobox", { name: "Lebar rentang nilai" }).click();
  await page.getByRole("option", { name: "Rentang 10%" }).click();
  await expect(sebaran.getByText(">60–70%: 1 peserta")).toBeAttached();

  await page.getByRole("tab", { name: "Penguasaan Topik" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: `Topik ${id}` })).toContainText("82.5% · 2 soal");

  await page.goto("/admin/analitik/analisis");
  await page.getByRole("combobox").click();
  await page.getByRole("option", { name: id }).click();
  await expect(page.getByText("65%", { exact: true })).toBeVisible();
  await expect(page.getByText("Sedang", { exact: true })).toBeVisible();
  await expect(page.getByText("Sulit", { exact: true })).toHaveCount(0);
});

test("ujian yang baru dikumpulkan terlihat saat pindah halaman dan saat kembali ke tab", async ({ page }) => {
  await page.clock.install();
  const muatan = hitungMuatan(page);
  await masuk(page, admin, "/admin/evaluasi");
  const baris = page.getByRole("link", { name: new RegExp(`Ujian ${id}`) });
  await expect(baris.getByText("2 / 2 dinilai")).toBeVisible();
  await expect.poll(() => muatan.jumlah).toBe(1);

  await sesi(3, false);
  await menu(page).getByRole("link", { name: "Leaderboard" }).click();
  await expect(page).toHaveURL(/leaderboard$/);
  expect(muatan.jumlah).toBe(1);

  await page.clock.fastForward(31_000);
  await menu(page).getByRole("link", { name: "Evaluasi Essay" }).click();
  await expect(baris.getByText("2 / 3 dinilai")).toBeVisible();
  await expect.poll(() => muatan.jumlah).toBe(2);

  await sesi(4, false);
  await page.clock.fastForward(31_000);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(baris.getByText("2 / 4 dinilai")).toBeVisible();
  await expect.poll(() => muatan.jumlah).toBe(3);
});

test("layar pantau yang dibiarkan terbuka tidak memuat ulang data panel", async ({ page }) => {
  await page.clock.install();
  const muatan = hitungMuatan(page);
  await masuk(page, admin, "/admin/peserta/online");
  await expect(page.getByPlaceholder(/Cari/)).toBeVisible();
  let pantau = 0;
  page.on("request", (request) => { if (request.url().includes("/_serverFn/")) pantau += 1; });
  for (let i = 0; i < 5; i++) await page.clock.runFor(16_000);
  await expect.poll(() => pantau).toBeGreaterThanOrEqual(5);
  await page.waitForTimeout(500);
  expect(muatan.jumlah).toBe(1);
});

test("memperbarui data tidak menghapus isian yang belum disimpan", async ({ page }) => {
  await masuk(page, admin, "/admin/modul");
  await page.getByLabel("Nama Modul").first().fill("isian belum disimpan");
  await prisma.modul.create({ data: { id: `${id}-m2`, nama: `Modul lain ${id}`, mataKuliahId: id } });
  await page.getByRole("button", { name: "Perbarui data" }).click();
  await expect(page.getByText(`Modul lain ${id}`)).toBeVisible();
  await expect(page.getByLabel("Nama Modul").first()).toHaveValue("isian belum disimpan");

  await page.goto(`/admin/evaluasi/${id}-s1`);
  await page.getByRole("spinbutton").fill("42");
  await page.getByRole("button", { name: "Perbarui data" }).click();
  await expect(page.getByRole("button", { name: "Perbarui data" })).toBeEnabled();
  await expect(page.getByRole("spinbutton")).toHaveValue("42");
});

test("formulir kelas yang terbuka tidak menghapus anggota yang ditambah orang lain", async ({ page }) => {
  const baru = `${id}-k2`;
  await prisma.penawaranMataKuliah.create({
    data: { id: baru, mataKuliahId: id, kodeKelas: "ZZ", createdAt: 2n, pesertaIds: JSON.stringify([peserta(1)]) },
  });
  await masuk(page, admin, "/admin/akademik/kelas-mata-kuliah");
  const kartu = page.getByText("Kelas ZZ").locator("../../..");
  await kartu.getByRole("button").first().click();
  const form = page.getByRole("dialog");
  await form.getByRole("checkbox", { name: `Nama ${peserta(2)}` }).click();

  await prisma.penawaranMataKuliah.update({ where: { id: baru }, data: { pesertaIds: JSON.stringify([peserta(1), peserta(3)]) } });
  await page.clock.install();
  await page.clock.fastForward(31_000);
  const segar = page.waitForResponse(async (r) => r.url().includes("/_serverFn/") && (await r.text()).includes('"cakupan"'));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await segar;
  await expect(form.getByRole("checkbox", { name: `Nama ${peserta(2)}` })).toBeChecked();
  await form.getByRole("button", { name: "Simpan" }).click();
  await expect(page.getByText("Data anggota telah berubah", { exact: false })).toBeVisible();
  const row = await prisma.penawaranMataKuliah.findUniqueOrThrow({ where: { id: baru } });
  expect(JSON.parse(row.pesertaIds)).toEqual([peserta(1), peserta(3)]);
  await form.getByRole("button", { name: "Batal" }).click();

  // Perubahan sendiri langsung terlihat.
  await kartu.getByRole("button").last().click();
  await page.getByRole("dialog").getByRole("button", { name: "Hapus" }).click();
  await expect(page.getByText("Kelas ZZ")).toHaveCount(0);
});

test("sakelar Hasil dan Laporan membuka dan menutup halamannya", async ({ page }) => {
  await aksesPengelola(["dashboard", "modul", "hasil"]);
  await masuk(page, pengelola, "/admin");
  await menu(page).getByRole("button", { name: "Hasil & Pelaporan" }).click();
  await expect(menu(page).getByRole("link", { name: "Rekap Nilai" })).toHaveCount(0);
  await menu(page).getByRole("link", { name: "Hasil Ujian" }).click();
  await expect(page).toHaveURL(/\/admin\/analitik$/);
  await page.getByRole("link", { name: new RegExp(`Ujian ${id}`) }).click();
  await expect(page.getByRole("button", { name: "Koreksi Lembar" }).first()).toBeVisible();
  await expect(page.getByRole("tab", { name: "Laporan Ujian" })).toHaveCount(0);
  await page.goto("/admin/analitik/rekap");
  await expect(page).toHaveURL(/\/admin$/);

  await aksesPengelola(["dashboard", "modul", "laporan"]);
  await page.goto("/admin/analitik");
  await expect(page).toHaveURL(/\/admin$/);
  await menu(page).getByRole("button", { name: "Hasil & Pelaporan" }).click();
  await expect(menu(page).getByRole("link", { name: "Hasil Ujian" })).toHaveCount(0);
  await menu(page).getByRole("link", { name: "Rekap Nilai" }).click();
  await expect(page.getByRole("heading", { name: "Rekap Hasil Ujian" })).toBeVisible();
  await menu(page).getByRole("link", { name: "Analisis Butir Soal" }).click();
  await expect(page.getByRole("heading", { name: "Analisis Butir Soal" })).toBeVisible();
  await expect(menu(page).locator('[aria-current="page"]')).toHaveText("Analisis Butir Soal");

  await aksesPengelola(["dashboard", "modul"]);
  for (const route of ["/admin/analitik", `/admin/analitik/${id}`, "/admin/analitik/rekap", "/admin/analitik/analisis"]) {
    await page.goto(route);
    await expect(page).toHaveURL(/\/admin$/);
  }
  await page.goto("/admin/modul");
  await page.getByRole("link", { name: "Import Word" }).click();
  await expect(page.getByRole("heading", { name: /Import Soal dari Word/ })).toBeVisible();
});
