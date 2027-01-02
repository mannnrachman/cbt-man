import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
// @ts-expect-error -- helper is an untyped .mjs module shared with plain Node scripts
import { createSqliteAdapter } from "../../src/lib/server/db/sqlite-adapter.mjs";

// Alur pengelola mata kuliah dari modul kosong sampai ujian terbit, seluruhnya lewat layar. Super Admin melewati
// pemeriksaan cakupan, jadi kesalahan di alur ini tidak terlihat dari akunnya.
const db = new PrismaClient({
  adapter: createSqliteAdapter(process.env.DATABASE_URL ?? `file:${path.resolve("prisma/e2e.db")}`),
});
const run = `e2e-pengelola-${Date.now()}`;
const lain = `${run}-lain`;

test.beforeAll(async () => {
  await db.user.create({ data: { id: run, username: run, namaLengkap: run, role: "admin_prodi", mataKuliahIds: JSON.stringify([run]), passwordHash: "unused", createdAt: 0n } });
  await db.user.create({ data: { id: `${run}-mhs`, username: `${run}-mhs`, namaLengkap: "Mahasiswa", role: "mahasiswa", passwordHash: "unused", createdAt: 0n } });
  await db.session.create({ data: { id: run, userId: run, expiresAt: new Date(Date.now() + 3_600_000) } });
  for (const id of [run, lain]) await db.mataKuliah.create({ data: { id, kode: id, nama: `MK ${id}`, sks: 2 } });
  await kelas(run);
  await db.modul.create({ data: { id: run, nama: `Modul ${run}`, mataKuliahId: run } });
});

test.afterAll(async () => {
  await db.ujian.deleteMany({ where: { createdBy: run } });
  await db.penawaranMataKuliah.deleteMany({ where: { id: { startsWith: run } } });
  await db.modul.deleteMany({ where: { id: run } });
  await db.mataKuliah.deleteMany({ where: { id: { startsWith: run } } });
  await db.user.deleteMany({ where: { id: { startsWith: run } } });
  await db.$disconnect();
});

const kelas = (id: string) => db.penawaranMataKuliah.create({
  data: { id, mataKuliahId: id, kodeKelas: "A", pengampuIds: JSON.stringify([run]), pesertaIds: JSON.stringify([`${run}-mhs`]), createdAt: 0n },
});
const login = (page: Page) =>
  page.context().addCookies([{ name: "cbtman_session", value: run, url: "https://127.0.0.1", secure: true }]);

async function buatSoal(page: Page, pertanyaan: string) {
  await page.getByRole("button", { name: "Soal Baru" }).click();
  const isian = page.getByRole("dialog").locator('[contenteditable="true"]');
  await expect(isian.first()).toHaveText("");
  await isian.first().fill(pertanyaan);
  for (const [i, opsi] of ["Satu", "Dua", "Tiga", "Empat"].entries()) await isian.nth(i + 1).fill(opsi);
  await page.getByRole("dialog").getByRole("checkbox").nth(1).click();
  await page.getByRole("dialog").getByRole("button", { name: "Simpan" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByText(pertanyaan)).toBeVisible();
}

test("a course manager builds a question bank and publishes an exam without reloading the page", async ({ page }) => {
  await login(page);
  await page.goto(`/admin/modul/${run}/topik`);
  await page.getByPlaceholder(/Ketik nama topik baru/).fill("Topik satu");
  await page.getByRole("button", { name: "Tambah Topik" }).click();
  await page.getByRole("link", { name: "Topik satu" }).click();
  await buatSoal(page, "Pertanyaan pertama");
  await buatSoal(page, "Pertanyaan kedua");
  expect(await db.soal.count({ where: { topik: { modulId: run } } })).toBe(2);

  await page.goto("/admin/ujian");
  await page.getByRole("button", { name: "Paket baru" }).click();
  await page.waitForURL(/\/admin\/ujian\/ex_/);
  const pilihan = page.getByRole("group").filter({ hasText: "Mata kuliah dan kelas" }).getByRole("combobox");
  await expect(pilihan.nth(0)).toHaveText(`MK ${run}`);
  await pilihan.nth(2).click();
  await page.getByRole("option", { name: "(Belum dipilih)" }).click();
  await pilihan.nth(2).click();
  await page.getByRole("option", { name: new RegExp(`MK ${run}`) }).click();
  await expect(pilihan.nth(0)).toHaveText(`MK ${run}`);
  await expect(pilihan.nth(2)).toContainText(`MK ${run}`);

  await page.getByLabel("Waktu Mulai (WIB)").fill("2035-01-01T08:00");
  await page.getByLabel("Waktu Selesai (WIB)").fill("2035-01-01T10:00");
  await page.getByRole("button", { name: "Tambah topik" }).click();
  await page.getByRole("spinbutton").last().waitFor();
  await page.locator("div").filter({ has: page.getByText("Jumlah soal", { exact: true }) }).last().getByRole("spinbutton").fill("2");
  await page.getByRole("button", { name: "Simpan Perubahan" }).click();
  await expect(page.getByText(/Draf disimpan/)).toBeVisible();
  await page.getByRole("button", { name: "Publikasikan" }).click();
  await expect(page.getByText("Paket ujian dipublikasikan")).toBeVisible();
  expect(await db.ujian.findFirst({ where: { createdBy: run } })).toMatchObject({ status: "published", mataKuliahId: run, penawaranId: run });
});

test("a course manager of several courses chooses one before the exam is created", async ({ page }) => {
  await kelas(lain);
  await db.user.update({ where: { id: run }, data: { mataKuliahIds: JSON.stringify([run, lain]) } });
  await login(page);
  await page.goto("/admin/ujian");
  await page.getByRole("button", { name: "Paket baru" }).click();
  await expect(page.getByRole("button", { name: "Buat ujian" })).toBeDisabled();
  await page.getByRole("combobox", { name: "Mata kuliah" }).click();
  await page.getByRole("option", { name: `MK ${lain}` }).click();
  await page.getByRole("button", { name: "Buat ujian" }).click();
  await page.waitForURL(/\/admin\/ujian\/ex_/);
  expect(await db.ujian.count({ where: { createdBy: run, mataKuliahId: lain, penawaranId: lain } })).toBe(1);
});
