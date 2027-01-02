import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
// @ts-expect-error -- helper is an untyped .mjs module shared with plain Node scripts
import { createSqliteAdapter } from "../../src/lib/server/db/sqlite-adapter.mjs";

// Komputer di zona lain tetap mengisi dan membaca jam kampus (WIB).
test.use({ timezoneId: "Asia/Jakarta" });

const url = process.env.DATABASE_URL ?? `file:${path.resolve("prisma/e2e.db")}`;
const db = new PrismaClient({ adapter: createSqliteAdapter(url) });
const MINUTE = 60_000;
const run = `e2e-waktu-${Date.now()}`;
const staf = `${run}-staf`;
const susulan = `${run}-susulan`;
const lain = `${run}-lain`;
const selesai = `${run}-selesai`;

test.beforeEach(async () => {
  for (const id of [staf, susulan, lain, selesai]) {
    await db.user.create({
      data: {
        id, username: id, namaLengkap: `Nama ${id}`, role: id === staf ? "admin_prodi" : "mahasiswa",
        mataKuliahIds: id === staf ? JSON.stringify([run]) : "[]", passwordHash: "unused", createdAt: 0n,
      },
    });
    await db.session.create({ data: { id, userId: id, expiresAt: new Date(Date.now() + 60 * MINUTE) } });
  }
  await db.mataKuliah.create({ data: { id: run, kode: run, nama: run, sks: 1 } });
  await db.modul.create({ data: { id: run, nama: run, mataKuliahId: run } });
  await db.topik.create({ data: { id: run, nama: run, modulId: run } });
  await db.soal.create({
    data: {
      id: run, topikId: run, tipe: "pg", kesulitan: "mudah", detail: "Soal waktu khusus", createdAt: 0n,
      jawaban: { create: [{ id: `${run}-a`, detail: "Opsi A", benar: true }, { id: `${run}-b`, detail: "Opsi B", benar: false }] },
    },
  });
  await db.penawaranMataKuliah.create({
    data: { id: run, mataKuliahId: run, kodeKelas: run, pesertaIds: JSON.stringify([susulan, lain, selesai]), createdAt: 0n },
  });
});

test.afterEach(async () => {
  await db.sesiUjian.deleteMany({ where: { ujianId: run } });
  await db.ujian.deleteMany({ where: { id: run } });
  await db.penawaranMataKuliah.deleteMany({ where: { id: run } });
  await db.modul.deleteMany({ where: { id: run } });
  await db.mataKuliah.deleteMany({ where: { id: run } });
  await db.user.deleteMany({ where: { id: { startsWith: run } } });
});

test.afterAll(() => db.$disconnect());

const addExam = (beginAt: number, endAt: number) =>
  db.ujian.create({
    data: {
      id: run, nama: "Ujian Waktu Khusus", status: "published", durasiMenit: 30, poinBenar: 10, showResultDetail: true,
      beginAt: BigInt(beginAt), endAt: BigInt(endAt), fullscreenWajib: false, maxPindahTab: 99,
      penawaranId: run, mataKuliahId: run, createdBy: staf, createdAt: 0n,
      topicSets: JSON.stringify([{ id: run, topikId: run, jumlah: 1, jumlahOpsi: 2, acakSoal: false, acakJawaban: false }]),
    },
  });

const login = (page: Page, id: string) =>
  page.context().addCookies([{ name: "cbtman_session", value: id, url: "https://127.0.0.1", secure: true }]);

test("a manager reschedules a published exam before it starts", async ({ page }) => {
  await addExam(Date.now() + 60 * MINUTE, Date.now() + 120 * MINUTE);
  await login(page, staf);
  await page.goto(`/admin/ujian/${run}`);
  await page.getByRole("button", { name: "Ubah Jadwal" }).click();
  await page.getByLabel("Waktu mulai baru").fill("2035-02-03T08:00");
  await page.getByLabel("Waktu selesai baru").fill("2035-02-03T10:00");
  await page.getByLabel("Durasi baru (menit)").fill("45");
  await page.getByLabel("Alasan").fill("Ruangan dipakai");
  await page.getByRole("button", { name: "Simpan", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByLabel("Waktu Mulai (WIB)", { exact: true })).toHaveValue("2035-02-03T08:00");
  const ujian = await db.ujian.findUniqueOrThrow({ where: { id: run } });
  expect(Number(ujian.beginAt)).toBe(Date.parse("2035-02-03T08:00+07:00"));
  expect([ujian.durasiMenit, Number(ujian.endAt) - Number(ujian.beginAt)]).toEqual([45, 120 * MINUTE]);
});

test("a make-up participant works after the end, with a warning, extra minutes, and nobody else", async ({ page }) => {
  await addExam(Date.now() - 120 * MINUTE, Date.now() - 60 * MINUTE);
  await db.sesiUjian.create({ data: { id: selesai, ujianId: run, pesertaId: selesai, status: "selesai", createdAt: 0n } });

  await login(page, staf);
  await page.goto(`/admin/ujian/${run}/peserta`);
  await expect(page.getByRole("checkbox", { name: `Pilih Nama ${selesai}` })).toBeDisabled();
  await page.getByRole("checkbox", { name: `Pilih Nama ${susulan}` }).click();
  await page.getByRole("button", { name: "Beri Waktu Khusus" }).click();
  await expect(page.getByText(/30 menit, tetapi pengerjaan berhenti/)).toBeVisible();
  await page.getByLabel("Alasan").fill("Sakit");
  await page.getByRole("button", { name: "Simpan", exact: true }).click();
  await expect(page.getByRole("alert").getByText(/sudah terbuka untuk 1 peserta/)).toBeVisible();
  expect(await db.waktuKhusus.count({ where: { ujianId: run } })).toBe(0);
  await page.getByRole("button", { name: "Tetap Simpan" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("row", { name: new RegExp(susulan) })).toContainText("Jam khusus");
  await expect(page.getByRole("row", { name: new RegExp(lain) })).not.toContainText("Jam khusus");

  await login(page, lain);
  await page.goto(`/peserta/ujian/${run}`);
  await expect(page.getByText("Ujian sudah berakhir", { exact: true })).toBeVisible();

  await login(page, susulan);
  await page.goto("/peserta");
  await page.getByRole("link", { name: "Mulai ujian" }).click();
  await expect(page.getByText(/Anda mendapat jam khusus/)).toBeVisible();
  await page.getByRole("checkbox").click();
  await page.getByRole("button", { name: "Mulai ujian" }).click();
  await expect(page.getByText("Soal waktu khusus")).toBeVisible();
  // Jam selesainya dibulatkan ke menit, jadi sisa waktunya dapat kurang dari 29 menit.
  await expect(page.getByText(/^(28|29|30):\d\d$/)).toBeVisible();

  await login(page, staf);
  await page.goto(`/admin/ujian/${run}/peserta`);
  await page.getByRole("checkbox", { name: `Pilih Nama ${susulan}` }).click();
  await page.getByRole("button", { name: "Beri Waktu Khusus" }).click();
  await page.getByLabel("Tambahan (menit)").fill("15");
  await page.getByLabel("Alasan").fill("Komputer mati");
  await page.getByRole("button", { name: "Simpan", exact: true }).click();
  await expect(page.getByRole("row", { name: new RegExp(susulan) })).toContainText("+15 menit");
  await page.goto("/admin/peserta/online");
  await expect(page.getByText(/Jam khusus .*\+15 menit/)).toBeVisible();

  // Batas pribadinya sekarang melewati jam khusus; ia tetap dapat melanjutkan dan mengumpulkan.
  await login(page, susulan);
  await page.goto("/peserta");
  await page.getByRole("link", { name: "Lanjutkan ujian" }).click();
  await page.getByRole("checkbox").click();
  await page.getByRole("button", { name: "Mulai ujian" }).click();
  await expect(page.getByText(/^4[345]:\d\d$/)).toBeVisible();
  await page.getByText("Opsi A").click();
  await page.getByRole("button", { name: "Kumpulkan ujian" }).first().click();
  await page.getByRole("button", { name: "Ya, kumpulkan" }).click();
  await page.waitForURL(/\/hasil$/);
  // Semua peserta sudah selesai, jadi nilai terbuka walaupun jam khususnya belum habis.
  await expect(page.getByText("dari 10 (100%)")).toBeVisible();
  expect(await db.sesiUjian.findFirst({ where: { ujianId: run, pesertaId: susulan } }))
    .toMatchObject({ status: "selesai", skorTotal: 10, tambahanMenit: 15 });
});
