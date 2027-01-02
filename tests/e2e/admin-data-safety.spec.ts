import { rmdirSync, statSync } from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import * as XLSX from "xlsx";
import { expect, test, type Page } from "@playwright/test";
// @ts-expect-error -- helper is an untyped .mjs module shared with plain Node scripts
import { createSqliteAdapter } from "../../src/lib/server/db/sqlite-adapter.mjs";

const prisma = new PrismaClient({
  adapter: createSqliteAdapter(process.env.DATABASE_URL ?? `file:${path.resolve("prisma/e2e.db")}`),
});
const toasts = (page: Page) => page.locator("[data-sonner-toast]");

test.beforeEach(async ({ page }) => {
  await page.goto("/login-admin");
  await page.getByLabel("Nama pengguna").fill("admin");
  await page.getByLabel("Kata sandi", { exact: true }).fill(process.env.ADMIN_PASSWORD ?? "e2e-smoke");
  await page.getByRole("button", { name: "Masuk", exact: true }).click();
  await expect(page).toHaveURL(/\/admin$/);
});

test.afterAll(async () => {
  // Restore creates the upload folder; rmdir only removes it when it is still empty.
  for (const folder of ["data/uploads", "data"]) {
    try {
      rmdirSync(folder);
    } catch {
      // Not created, or it holds files that were there before.
    }
  }
  await prisma.$disconnect();
});

test("a backup above 40 MiB downloads and restores through the browser", async ({ page }) => {
  test.setTimeout(180_000);
  await prisma.modul.create({
    data: { id: "besar", nama: "Besar", topik: { create: { id: "besar-topik", nama: "Topik" } } },
  });
  for (let i = 0; i < 44; i++) {
    await prisma.soal.create({
      data: {
        id: `besar-${i}`, topikId: "besar-topik", detail: "<p>Soal</p>", tipe: "essay", kesulitan: "mudah",
        pembahasan: "é".repeat(512 * 1024), createdAt: 1n,
      },
    });
  }
  try {
    await page.goto("/admin/tools");
    await page.route("**/api/backup", (route) => route.abort(), { times: 1 });
    await page.getByRole("button", { name: "Unduh Backup" }).click();
    await expect(toasts(page)).toHaveCount(1);
    await expect(page.getByText("Backup berhasil diunduh.")).toHaveCount(0);

    const downloading = page.waitForEvent("download");
    await page.getByRole("button", { name: "Unduh Backup" }).click();
    const download = await downloading;
    // Playwright's own temporary copy, removed with the browser context.
    const file = await download.path();
    expect(statSync(file).size).toBeGreaterThan(40 * 1024 * 1024);
    await expect(page.getByText("Backup berhasil diunduh.")).toBeVisible();

    await prisma.soal.deleteMany({ where: { topikId: "besar-topik" } });
    await page.locator('input[type="file"]').setInputFiles(file);
    await expect(page.getByText("Preview restore")).toBeVisible({ timeout: 60_000 });
    await page.getByRole("button", { name: "Terapkan restore" }).click();
    await expect(page.getByText(/Restore berhasil/)).toBeVisible({ timeout: 60_000 });
    expect(await prisma.soal.count({ where: { topikId: "besar-topik" } })).toBe(44);
    expect(await prisma.auditLog.count({ where: { action: "backup.export" } })).toBe(1);
  } finally {
    await prisma.modul.deleteMany({ where: { id: "besar" } });
  }
});

test("saving settings in the same tab keeps a revoked role permission revoked", async ({ page }) => {
  const before = await prisma.appConfig.findUniqueOrThrow({ where: { id: "app" } });
  try {
    await page.goto("/admin/pengaturan");
    await page.getByRole("button", { name: "Akademik & Pengguna" }).click();
    await page.getByRole("link", { name: "Pengelola Sistem" }).click();
    await page.getByRole("link", { name: "Hak Akses Role" }).click();
    const kartu = page.getByRole("heading", { name: /yang bisa diakses Admin Jurusan/ }).locator("..");
    await kartu.getByLabel("Bank Soal & Modul").click();
    const menuAdmin = async () =>
      JSON.parse((await prisma.appConfig.findUniqueOrThrow({ where: { id: "app" } })).roleAccess).admin_prodi as string[];
    await expect.poll(menuAdmin).not.toContain("modul");

    await page.evaluate(() => history.go(-2));
    await expect(page).toHaveURL(/\/admin\/pengaturan$/);
    await page.getByRole("button", { name: "Simpan Semua" }).click();
    await expect(page.getByText("Pengaturan disimpan.")).toBeVisible();
    expect(await menuAdmin()).not.toContain("modul");
  } finally {
    await prisma.appConfig.update({ where: { id: "app" }, data: { roleAccess: before.roleAccess } });
  }
});

test("deleting a token or a course shows exactly one message", async ({ page }) => {
  const admin = await prisma.user.findUniqueOrThrow({ where: { username: "admin" } });
  await prisma.mataKuliah.create({ data: { id: "mk-hapus", kode: "HPS1", nama: "Mata Kuliah Hapus" } });
  await prisma.ujian.create({
    data: {
      id: "ujian-token", nama: "Ujian Token", durasiMenit: 10, tokenAktif: true, createdBy: admin.id, createdAt: 1n,
      tokens: { create: { id: "token-hapus", kode: "HAPUS1" } },
    },
  });
  try {
    await page.goto("/admin/ujian/ujian-token/token");
    await page.getByRole("row", { name: /HAPUS1/ }).getByRole("button").last().click();
    await page.getByRole("dialog").getByRole("button", { name: "Hapus" }).click();
    await expect(page.getByText("Token dihapus")).toBeVisible();
    await page.waitForTimeout(1000);
    await expect(toasts(page)).toHaveCount(1);

    await page.goto("/admin/akademik/mata-kuliah");
    await page.getByRole("row", { name: /HPS1/ }).getByRole("button").last().click();
    await page.getByRole("dialog").getByRole("button", { name: "Hapus" }).click();
    await expect(page.getByText("Mata Kuliah dihapus")).toBeVisible();
    await page.waitForTimeout(1000);
    await expect(toasts(page)).toHaveCount(1);
  } finally {
    await prisma.ujian.deleteMany({ where: { id: "ujian-token" } });
    await prisma.mataKuliah.deleteMany({ where: { id: "mk-hapus" } });
  }
});

test("importing participants never changes a staff account", async ({ page }) => {
  await prisma.user.create({
    data: { id: "staf-impor", username: "staf-impor", namaLengkap: "Staf Impor", role: "evaluator", passwordHash: "x", createdAt: 1n },
  });
  const sheet = XLSX.utils.json_to_sheet([
    { username: "staf-impor", nama: "Diubah", password: "rahasia1" },
    { username: "peserta-impor", nama: "Peserta Impor", password: "rahasia1" },
  ]);
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, "Peserta");
  try {
    await page.goto("/admin/peserta");
    await page.locator("#file-upload").setInputFiles({
      name: "peserta.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer: XLSX.write(book, { type: "buffer", bookType: "xlsx" }),
    });
    await expect(page.getByText("1 peserta diimport, 1 gagal diimport")).toBeVisible();
    expect(await prisma.user.findUniqueOrThrow({ where: { id: "staf-impor" } }))
      .toMatchObject({ role: "evaluator", namaLengkap: "Staf Impor", passwordHash: "x" });
  } finally {
    await prisma.user.deleteMany({ where: { username: { in: ["staf-impor", "peserta-impor"] } } });
  }
});
