import { randomUUID } from "node:crypto";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";
// @ts-expect-error -- helper is an untyped .mjs module shared with plain Node scripts
import { createSqliteAdapter } from "../../src/lib/server/db/sqlite-adapter.mjs";

const prisma = new PrismaClient({
  adapter: createSqliteAdapter(process.env.DATABASE_URL ?? `file:${path.resolve("prisma/e2e.db")}`),
});
const id = `kartu-${randomUUID()}`;
const peserta = [`${id}-dalam`, `${id}-luar`];

test.beforeAll(async ({ request }) => {
  // Akun admin hanya dibuat aplikasi saat database masih kosong.
  await request.get("/");
  await prisma.unitAkademik.create({ data: { id, nama: `Fakultas ${id}`, tipe: "fakultas" } });
  await prisma.unitAkademik.create({ data: { id: `${id}-prodi`, nama: `Prodi ${id}`, tipe: "prodi", parentId: id } });
  await prisma.unitAkademik.create({ data: { id: `${id}-bucket`, nama: `Bucket ${id}`, tipe: "kategori_bebas", parentId: id } });
  await prisma.user.createMany({
    data: [id, ...peserta].map((userId) => ({
      id: userId, username: userId, namaLengkap: `Nama ${userId}`, role: userId === id ? "admin_prodi" as const : "mahasiswa" as const,
      mataKuliahIds: userId === id ? JSON.stringify([id]) : "[]",
      unitId: userId === id ? null : `${id}-prodi`, passwordHash: "x", createdAt: 1n,
    })),
  });
  await prisma.session.create({ data: { id, userId: id, expiresAt: new Date(Date.now() + 3_600_000) } });
  await prisma.mataKuliah.create({
    data: {
      id, kode: id, nama: id,
      penawaran: { create: { id, pengampuIds: JSON.stringify([id]), pesertaIds: JSON.stringify([peserta[0]]), createdAt: 1n } },
    },
  });
  await prisma.ujian.create({
    data: { id, nama: id, durasiMenit: 30, createdBy: id, createdAt: 1n, mataKuliahId: id, penawaranId: id },
  });
});

test.afterAll(async () => {
  await prisma.ujian.deleteMany({ where: { id } });
  await prisma.mataKuliah.deleteMany({ where: { id } });
  await prisma.user.deleteMany({ where: { id: { in: [id, ...peserta] } } });
  await prisma.unitAkademik.deleteMany({ where: { id } });
  await prisma.$disconnect();
});

test("a manager prints cards of their own participants, without the panel around them", async ({ page, context }) => {
  await context.addCookies([{ name: "cbtman_session", value: id, url: "https://127.0.0.1", secure: true }]);
  await page.goto("/admin/peserta");
  await expect(page.getByRole("row").filter({ hasText: peserta[0] })).toBeVisible();
  await expect(page.getByText(`Nama ${peserta[1]}`)).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Import|Tambah|Hapus/ })).toHaveCount(0);
  await expect(page.getByRole("checkbox")).toHaveCount(0);

  await page.goto("/admin/peserta/kartu");
  await expect(page.getByText(`Nama ${peserta[0]}`)).toBeVisible();
  await expect(page.getByText(`Nama ${peserta[1]}`)).toHaveCount(0);

  await page.getByRole("combobox").click();
  await expect(page.getByRole("option", { name: `Bucket ${id}` })).toHaveCount(0);
  await page.getByRole("option", { name: `[Fakultas] Fakultas ${id}` }).click();
  await expect(page.getByText(`Nama ${peserta[0]}`)).toBeVisible();

  await page.emulateMedia({ media: "print" });
  await expect(page.getByText(`Nama ${peserta[0]}`)).toBeVisible();
  await expect(page.locator("#admin-sidebar")).toBeHidden();
  await expect(page.getByRole("button", { name: "Keluar" })).toBeHidden();
});
