import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect, test, type Browser } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import * as XLSX from "xlsx";
// @ts-expect-error -- helper is an untyped .mjs module shared with plain Node scripts
import { createSqliteAdapter } from "../../src/lib/server/db/sqlite-adapter.mjs";

const url = process.env.DATABASE_URL ?? `file:${path.resolve("prisma/e2e.db")}`;
const db = new PrismaClient({ adapter: createSqliteAdapter(url) });
const id = `e2e-esai-${Date.now()}`;
const penilai = [`${id}-penilai1`, `${id}-penilai2`];
const now = Date.now();

const soal = ["pg1", "pg2", "pg3", "esai1", "esai2"].map((key) => {
  const tipe = key.startsWith("pg") ? ("pg" as const) : ("essay" as const);
  return {
    id: `${id}-${key}`,
    topikId: id,
    detail: `Teks soal ${key}`,
    tipe,
    kesulitan: "mudah" as const,
    audioPlayOnce: false,
    pembahasan: "",
    createdAt: now,
    jawaban:
      tipe === "pg"
        ? [
            { id: `${id}-${key}-a`, detail: "Opsi A", benar: true },
            { id: `${id}-${key}-b`, detail: "Opsi B", benar: false },
          ]
        : [],
  };
});
const jawaban = soal.map((s) =>
  s.tipe === "pg"
    ? { soalId: s.id, jawabanIds: [s.jawaban[0].id], jawabanEssay: "", ragu: false, skor: 10 }
    : { soalId: s.id, jawabanIds: [], jawabanEssay: `Jawaban ${s.detail}`, ragu: false },
);

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  await db.unitAkademik.create({ data: { id, nama: id, tipe: "prodi" } });
  for (const [userId, role] of [[id, "mahasiswa"], ...penilai.map((p) => [p, "super_admin"])] as [string, "mahasiswa" | "super_admin"][]) {
    await db.user.create({
      data: {
        id: userId,
        username: userId,
        namaLengkap: userId,
        role,
        passwordHash: "unused",
        unitId: role === "mahasiswa" ? id : undefined,
        createdAt: BigInt(now),
      },
    });
    await db.session.create({ data: { id: userId, userId, expiresAt: new Date(now + 60 * 60_000) } });
  }
  await db.modul.create({ data: { id, nama: id } });
  await db.topik.create({ data: { id, modulId: id, nama: id } });
  for (const { jawaban: opsi, ...s } of soal) {
    await db.soal.create({ data: { ...s, createdAt: BigInt(now), jawaban: { create: opsi } } });
  }
  await db.ujian.create({
    data: {
      id,
      nama: id,
      durasiMenit: 30,
      poinBenar: 10,
      status: "published",
      groupIds: JSON.stringify([id]),
      createdBy: penilai[0],
      createdAt: BigInt(now),
    },
  });
  await db.sesiUjian.create({
    data: {
      id,
      ujianId: id,
      pesertaId: id,
      status: "selesai",
      mulaiAt: BigInt(now - 60_000),
      selesaiAt: BigInt(now),
      soalIds: JSON.stringify(soal.map((s) => s.id)),
      soalSnapshot: JSON.stringify(soal),
      jawaban: JSON.stringify(jawaban),
      skorTotal: 30,
      maxSkor: 50,
      createdAt: BigInt(now),
    },
  });
});

test.afterAll(async () => {
  await db.sesiUjian.deleteMany({ where: { id } });
  await db.ujian.deleteMany({ where: { id } });
  await db.modul.deleteMany({ where: { id } });
  await db.user.deleteMany({ where: { id: { in: [id, ...penilai] } } });
  await db.unitAkademik.deleteMany({ where: { id } });
  await db.$disconnect();
});

async function buka(browser: Browser, sessionId: string, route: string) {
  const context = await browser.newContext();
  await context.addCookies([
    { name: "cbtman_session", value: sessionId, url: "https://127.0.0.1", secure: true },
  ]);
  const page = await context.newPage();
  await page.goto(route);
  return page;
}

async function sesi() {
  const row = await db.sesiUjian.findUniqueOrThrow({ where: { id } });
  const nilai = JSON.parse(row.jawaban) as { skor?: number }[];
  return { total: row.skorTotal, esai1: nilai[3].skor, esai2: nilai[4].skor };
}

test("peserta melihat jumlah benar yang tepat dan keterangan menunggu penilaian", async ({ browser }) => {
  const page = await buka(browser, id, `/peserta/ujian/${id}/hasil`);
  await expect(page.getByText("Benar (objektif)").locator("xpath=following-sibling::dd")).toHaveText("3");
  await expect(page.getByText("Menunggu penilaian (2 esai)")).toBeVisible();
  await page.context().close();
});

test("nilai sementara diberi keterangan di rekap, laporan, peringkat, dan ekspor", async ({ browser }) => {
  const label = "Menunggu penilaian (2 esai)";
  const page = await buka(browser, penilai[0], "/admin/analitik/rekap");
  const baris = page.getByRole("row").filter({ hasText: id });
  await expect(baris.getByText(label)).toBeVisible();
  await expect(baris.getByText("60%")).toHaveCount(0);
  const [unduhan] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Export Excel" }).click(),
  ]);
  const workbook = XLSX.read(await readFile(await unduhan.path()));
  const isi = XLSX.utils.sheet_to_json<(string | number)[]>(workbook.Sheets.Rekap, { header: 1 });
  expect(isi[0].slice(-2)).toEqual(["Poin", "Status"]);
  expect(isi.find((r) => r.includes(id))?.slice(-2)).toEqual([30, label]);

  await page.goto(`/admin/leaderboard/${id}`);
  await expect(page.getByText(label)).toBeVisible();
  await expect(page.getByText("🥇")).toHaveCount(0);

  await page.goto(`/admin/analitik/${id}?tab=report`);
  await expect(page.getByText("1 peserta masih menunggu penilaian esai")).toBeVisible();
  await expect(page.getByText("0 dari 0 lulus")).toBeVisible();
  const [rekap] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download Rekap" }).click(),
  ]);
  const nilai = XLSX.read(await readFile(await rekap.path()));
  expect(
    XLSX.utils.sheet_to_json<(string | number)[]>(nilai.Sheets["Rekap Nilai"], { header: 1 })[1].slice(-2),
  ).toEqual([30, label]);
  await page.context().close();
});

test("dua penilai pada satu sesi tidak saling menghapus nilai", async ({ browser }) => {
  const satu = await buka(browser, penilai[0], `/admin/evaluasi/${id}`);
  const dua = await buka(browser, penilai[1], `/admin/evaluasi/${id}`);
  await expect(satu.getByRole("spinbutton")).toHaveCount(2);
  await expect(dua.getByRole("spinbutton")).toHaveCount(2);

  await satu.getByRole("spinbutton").nth(0).fill("9");
  await satu.getByRole("button", { name: "Simpan Nilai" }).click();
  await expect(satu.getByText(/Berhasil disimpan/)).toBeVisible();

  // Halaman kedua dibuka sebelum nilai pertama masuk.
  await dua.getByRole("spinbutton").nth(1).fill("8");
  await dua.getByRole("button", { name: "Simpan Nilai" }).click();
  await expect(dua.getByText(/Berhasil disimpan/)).toBeVisible();
  expect(await sesi()).toEqual({ total: 47, esai1: 9, esai2: 8 });

  // Penilai pertama belum melihat nilai esai kedua: ia diberi tahu, bukan menimpa.
  await satu.getByRole("spinbutton").nth(1).fill("2");
  await satu.getByRole("button", { name: "Simpan Nilai" }).click();
  await expect(satu.getByText(/Nilai terbaru: 8/).first()).toBeVisible();
  await expect(satu.getByRole("spinbutton").nth(1)).toHaveValue("8");
  expect(await sesi()).toEqual({ total: 47, esai1: 9, esai2: 8 });
  await satu.context().close();
  await dua.context().close();
});

test("esai tetap dapat dinilai setelah soalnya dihapus dari bank", async ({ browser }) => {
  await db.soal.deleteMany({ where: { topikId: id } });
  const page = await buka(browser, penilai[0], `/admin/evaluasi/${id}`);
  await expect(page.getByText("Teks soal esai1", { exact: true })).toBeVisible();
  await page.getByRole("spinbutton").nth(0).fill("7");
  await page.getByRole("button", { name: "Simpan Nilai" }).click();
  await expect(page.getByText(/Berhasil disimpan/)).toBeVisible();
  expect(await sesi()).toEqual({ total: 45, esai1: 7, esai2: 8 });

  // Isian yang belum disimpan tidak hilang diam-diam saat pindah halaman.
  await page.getByRole("spinbutton").nth(0).fill("3");
  await page.getByRole("link", { name: "← Kembali" }).click();
  await expect(page.getByText("Ada nilai yang belum disimpan", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Keluar tanpa menyimpan" }).click();
  await expect(page).toHaveURL(/\/admin\/evaluasi$/);
  expect(await sesi()).toEqual({ total: 45, esai1: 7, esai2: 8 });
  await page.context().close();
});

test("lembar koreksi menolak nilai di luar batas dan menyimpan per esai", async ({ browser }) => {
  const page = await buka(browser, penilai[0], `/admin/analitik/${id}`);
  await page.getByRole("button", { name: "Koreksi Lembar" }).click();
  await page.getByRole("button", { name: "Ubah Nilai" }).first().click();
  await page.getByRole("spinbutton").fill("999");
  await page.getByRole("button", { name: "Simpan" }).click();
  await expect(page.getByText("Nilai harus berupa angka 0 sampai 10.")).toBeVisible();
  await page.getByRole("spinbutton").fill("6.5");
  await page.getByRole("button", { name: "Simpan" }).click();
  await expect(page.getByText("Nilai diperbarui")).toBeVisible();
  expect(await sesi()).toEqual({ total: 44.5, esai1: 6.5, esai2: 8 });
  await page.context().close();
});

test("penilai yang login-nya berakhir tidak pernah melihat pesan berhasil", async ({ browser }) => {
  const page = await buka(browser, penilai[0], `/admin/evaluasi/${id}`);
  await expect(page.getByRole("spinbutton")).toHaveCount(2);
  await db.session.deleteMany({ where: { id: penilai[0] } });
  await page.getByRole("spinbutton").nth(0).fill("1");
  await page.getByRole("button", { name: "Simpan Nilai" }).click();
  await expect(page.getByText(/Sesi login Anda telah berakhir/).first()).toBeVisible();
  await expect(page.getByText(/Berhasil disimpan/)).toHaveCount(0);
  expect(await sesi()).toEqual({ total: 44.5, esai1: 6.5, esai2: 8 });
  await page.context().close();
});
