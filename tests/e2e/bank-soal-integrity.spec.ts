import { randomUUID } from "node:crypto";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";
// @ts-expect-error -- helper is an untyped .mjs module shared with plain Node scripts
import { createSqliteAdapter } from "../../src/lib/server/db/sqlite-adapter.mjs";

const prisma = new PrismaClient({
  adapter: createSqliteAdapter(
    process.env.DATABASE_URL ?? `file:${path.resolve("prisma/e2e.db")}`,
  ),
});
const KEPT = '$x^2$ <img src="file://f_contoh" alt="Gambar">';
let id: string;

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  id = `bank-${randomUUID()}`;
  await prisma.modul.create({
    data: { id, nama: id, topik: { create: { id, nama: "Topik uji" } } },
  });
  await prisma.soal.create({
    data: {
      id, topikId: id, tipe: "pg", kesulitan: "sedang", createdAt: 1n,
      detail: `<p>Pertanyaan ${KEPT}</p><iframe title="x"></iframe><b onclick="void 0">tebal</b>`,
      jawaban: { create: [{ id: `${id}-a`, detail: "Opsi satu", benar: true }, { id: `${id}-b`, detail: "Opsi dua", benar: false }] },
    },
  });
  await page.goto("/login-admin");
  await page.getByLabel("Nama pengguna").fill("admin");
  await page.getByLabel("Kata sandi", { exact: true }).fill(process.env.ADMIN_PASSWORD ?? "e2e-smoke");
  await page.getByRole("button", { name: "Masuk", exact: true }).click();
  await expect(page).toHaveURL(/\/admin$/);
});

test.afterEach(async () => {
  await prisma.sesiUjian.deleteMany({ where: { ujianId: id } });
  await prisma.ujian.deleteMany({ where: { id } });
  await prisma.user.deleteMany({ where: { id } });
  await prisma.modul.deleteMany({ where: { id } });
});

test.afterAll(async () => {
  await prisma.$disconnect();
});

test("the question editor cleans stored content and keeps formulas and files", async ({ page }) => {
  await page.goto(`/admin/topik/${id}/soal`);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const clean = `<p>Pertanyaan ${KEPT}</p><b>tebal</b>`;
  const editor = page.locator('[contenteditable="true"]').first();
  await expect(editor).toContainText("tebal");
  expect(await editor.innerHTML()).toBe(clean);
  await page.getByRole("button", { name: "Simpan", exact: true }).click();
  await expect(page.getByText("Soal disimpan", { exact: true })).toBeVisible();
  expect((await prisma.soal.findUniqueOrThrow({ where: { id } })).detail).toBe(clean);
});

test("a published exam locks its question, and keeps its results", async ({ page }) => {
  const admin = await prisma.user.findFirstOrThrow({ where: { role: "super_admin" } });
  const peserta = await prisma.user.create({
    data: { id, username: id, namaLengkap: "Peserta Uji", role: "mahasiswa", passwordHash: "x", createdAt: 1n },
  });
  const soal = await prisma.soal.findUniqueOrThrow({ where: { id }, include: { jawaban: true } });
  await prisma.ujian.create({
    data: {
      id, nama: "Ujian Terkunci", status: "published", durasiMenit: 30, poinBenar: 10,
      endAt: BigInt(Date.now() + 3_600_000), createdBy: admin.id, createdAt: 1n,
      topicSets: JSON.stringify([{ id: "ts", topikId: id, jumlah: 1 }]),
      sesi: {
        create: {
          id, pesertaId: peserta.id, status: "selesai", createdAt: 1n, skorTotal: 0, maxSkor: 10,
          soalIds: JSON.stringify([id]),
          soalSnapshot: JSON.stringify([{ ...soal, createdAt: 1 }]),
          jawaban: JSON.stringify([{ soalId: id, jawabanIds: [`${id}-b`], jawabanEssay: "", ragu: false, skor: 0 }]),
        },
      },
    },
  });

  await page.goto(`/admin/topik/${id}/soal`);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("button", { name: "Simpan", exact: true }).click();
  await expect(page.getByText(/dipakai ujian "Ujian Terkunci"/)).toBeVisible();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByText("Soal disimpan", { exact: true })).toHaveCount(0);

  await page.goto(`/admin/ujian/${id}`);
  await page.getByRole("button", { name: "Hapus", exact: true }).click();
  await expect(page.getByText(/memiliki 1 hasil peserta/)).toBeVisible();
  await page.getByRole("button", { name: "Mengerti" }).click();
  await expect(page.getByRole("button", { name: "Koreksi Kunci" })).toHaveCount(0);
  expect((await prisma.sesiUjian.findUniqueOrThrow({ where: { id } })).skorTotal).toBe(0);
});
