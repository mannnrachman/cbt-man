import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
// @ts-expect-error -- helper is an untyped .mjs module shared with plain Node scripts
import { createSqliteAdapter } from "../../src/lib/server/db/sqlite-adapter.mjs";

const url = process.env.DATABASE_URL ?? `file:${path.resolve("prisma/e2e.db")}`;
const db = new PrismaClient({ adapter: createSqliteAdapter(url) });
const MINUTE = 60_000;
const run = `e2e-peserta-${Date.now()}`;
let counter = 0;

const soal = [
  {
    id: `${run}-q1`,
    tipe: "pg" as const,
    detail: "Soal pilihan",
    jawaban: [
      { id: `${run}-a`, detail: "Opsi A", benar: true },
      { id: `${run}-b`, detail: "Opsi B", benar: false },
    ],
  },
  { id: `${run}-q2`, tipe: "essay" as const, detail: "Soal esai", jawaban: [] },
];

test.beforeAll(async () => {
  await db.mataKuliah.create({ data: { id: run, kode: run, nama: run, sks: 1 } });
  await db.modul.create({ data: { id: run, nama: run, mataKuliahId: run } });
  await db.topik.create({ data: { id: run, nama: run, modulId: run } });
  for (const [index, item] of soal.entries()) {
    await db.soal.create({
      data: {
        ...item,
        topikId: run,
        kesulitan: "mudah",
        createdAt: BigInt(index),
        jawaban: { create: item.jawaban },
      },
    });
  }
});

test.afterAll(async () => {
  const own = { startsWith: run };
  await db.sesiUjian.deleteMany({ where: { ujianId: own } });
  await db.ujian.deleteMany({ where: { id: own } });
  await db.penawaranMataKuliah.deleteMany({ where: { id: own } });
  await db.soal.deleteMany({ where: { topikId: run } });
  await db.topik.deleteMany({ where: { id: run } });
  await db.modul.deleteMany({ where: { id: run } });
  await db.mataKuliah.deleteMany({ where: { id: run } });
  await db.user.deleteMany({ where: { id: own } });
  await db.$disconnect();
});

async function addUser(id: string, role: "mahasiswa" | "super_admin" = "mahasiswa") {
  await db.user.create({
    data: { id, username: id, namaLengkap: `Nama ${id}`, role, passwordHash: "unused", createdAt: 0n },
  });
  await db.session.create({
    data: { id, userId: id, expiresAt: new Date(Date.now() + 60 * MINUTE) },
  });
}

/** Ujian yang pesertanya hanya dari kelas mata kuliah, dengan satu anggota. */
async function seedExam({ endsIn = 50 * MINUTE, durasiMenit = 60 } = {}) {
  const id = `${run}-${++counter}`;
  const now = Date.now();
  await addUser(id);
  await db.penawaranMataKuliah.create({
    data: { id, mataKuliahId: run, kodeKelas: id, pesertaIds: JSON.stringify([id]), createdAt: 0n },
  });
  await db.ujian.create({
    data: {
      id,
      nama: `Ujian ${id}`,
      durasiMenit,
      poinBenar: 10,
      status: "published",
      beginAt: BigInt(now - 10 * MINUTE),
      endAt: BigInt(now + endsIn),
      fullscreenWajib: false,
      maxPindahTab: 99,
      penawaranId: id,
      mataKuliahId: run,
      topicSets: JSON.stringify([
        { id, topikId: run, jumlah: 2, jumlahOpsi: 2, acakSoal: false, acakJawaban: false },
      ]),
      createdBy: id,
      createdAt: BigInt(now),
    },
  });
  return id;
}

async function seedSession(id: string, endsIn = 50 * MINUTE, selected: string[] = []) {
  const now = Date.now();
  await db.sesiUjian.create({
    data: {
      id,
      ujianId: id,
      pesertaId: id,
      status: "sedang",
      mulaiAt: BigInt(now - 5 * MINUTE),
      endsAt: BigInt(now + endsIn),
      soalIds: JSON.stringify(soal.map((item) => item.id)),
      jawaban: JSON.stringify(
        soal.map((item, index) => ({
          soalId: item.id,
          jawabanIds: index === 0 ? selected : [],
          jawabanEssay: "",
          ragu: false,
        })),
      ),
      createdAt: BigInt(now),
    },
  });
}

async function login(page: Page, id: string) {
  await page.context().addCookies([
    { name: "cbtman_session", value: id, url: "https://127.0.0.1", secure: true },
  ]);
}

const row = (id: string) => db.sesiUjian.findFirst({ where: { ujianId: id } });
const savedAnswers = async (id: string) =>
  JSON.parse((await row(id))?.jawaban ?? "[]") as { jawabanIds: string[]; jawabanEssay: string }[];
const backups = (page: Page) =>
  page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("cbtman:jawaban:")).length);

async function answerBoth(page: Page, essay: string) {
  await page.getByText("Opsi A").click();
  await page.getByRole("button", { name: "Soal berikutnya" }).click();
  await page.getByRole("textbox", { name: /Jawaban esai/ }).fill(essay);
}

async function submit(page: Page) {
  await page.getByRole("button", { name: "Kumpulkan ujian" }).first().click();
  await page.getByRole("button", { name: "Ya, kumpulkan" }).click();
  await page.waitForURL(/\/hasil$/);
}

test("class-only exam: a member sees, starts and submits it; an outsider does not see it", async ({
  page,
}) => {
  const id = await seedExam();
  const outsider = `${id}-luar`;
  await addUser(outsider);

  await login(page, outsider);
  await page.goto("/peserta");
  await expect(page.getByText("Belum ada ujian untuk Anda.")).toBeVisible();
  await page.goto(`/peserta/ujian/${id}`);
  await expect(page.getByTestId("peserta-not-assigned-blocked")).toBeVisible();

  await login(page, id);
  await page.goto("/peserta");
  await expect(page.getByText(`Ujian ${id}`)).toBeVisible();
  await page.getByRole("link", { name: "Mulai ujian" }).click();
  // Jadwal tinggal 50 menit sedangkan durasinya 60: peserta diberi tahu sebelum mulai.
  await expect(page.getByText(/Waktu Anda (49|50) menit, bukan 60 menit/)).toBeVisible();
  await page.getByRole("checkbox").click();
  await page.getByRole("button", { name: "Mulai ujian" }).click();
  await answerBoth(page, "Jawaban esai");
  await submit(page);
  expect(await row(id)).toMatchObject({ status: "selesai", skorTotal: 10 });
  expect((await savedAnswers(id))[1].jawabanEssay).toBe("Jawaban esai");
});

test("answers given while offline stay on screen and are saved after reconnecting", async ({
  context,
  page,
}) => {
  const id = await seedExam();
  await seedSession(id);
  await login(page, id);
  await page.goto(`/peserta/ujian/${id}/kerjakan`);
  await expect(page.getByText("Soal pilihan")).toBeVisible();

  await context.setOffline(true);
  await answerBoth(page, "Ditulis saat offline");
  await expect(page.getByRole("alert").getByText(/2 jawaban belum tersimpan di server/)).toBeVisible();
  await page.waitForTimeout(5_000);
  await expect(page.getByRole("textbox", { name: /Jawaban esai/ })).toHaveValue("Ditulis saat offline");
  await page.getByRole("button", { name: "Soal sebelumnya" }).click();
  await expect(page.getByRole("radio").first()).toBeChecked();

  await context.setOffline(false);
  await expect
    .poll(async () => (await savedAnswers(id)).map((item) => [item.jawabanIds.length, item.jawabanEssay]), {
      timeout: 20_000,
    })
    .toEqual([
      [1, ""],
      [0, "Ditulis saat offline"],
    ]);
  await expect(page.getByText(/belum tersimpan/)).toHaveCount(0);
  expect(await backups(page)).toBe(0);
  await submit(page);
  expect(await row(id)).toMatchObject({ status: "selesai", skorTotal: 10 });
});

test("unsaved answers survive a reload but not another user on the same browser", async ({
  context,
  page,
}) => {
  const id = await seedExam();
  await seedSession(id);
  const next = `${id}-berikutnya`;
  await addUser(next);
  await login(page, id);

  const answerThenReloadOffline = async (essay: string) => {
    await page.goto(`/peserta/ujian/${id}/kerjakan`);
    await expect(page.getByText("Soal pilihan")).toBeVisible();
    await context.setOffline(true);
    await answerBoth(page, essay);
    await page.reload().catch(() => undefined);
    await context.setOffline(false);
  };

  await answerThenReloadOffline("Selamat dari muat ulang");
  await page.goto(`/peserta/ujian/${id}/kerjakan`);
  await expect(page.getByRole("radio").first()).toBeChecked();
  await expect.poll(async () => (await savedAnswers(id))[1].jawabanEssay).toBe("Selamat dari muat ulang");

  await answerThenReloadOffline("Rahasia peserta lama");
  await login(page, next);
  await page.goto("/peserta");
  await expect(page.getByText("Belum ada ujian untuk Anda.")).toBeVisible();
  expect(await backups(page)).toBe(0);
});

test("logging out removes the answer copy after warning about unsaved answers", async ({ page }) => {
  const id = await seedExam();
  await seedSession(id);
  await login(page, id);
  await page.goto(`/peserta/ujian/${id}/kerjakan`);
  await expect(page.getByText("Soal pilihan")).toBeVisible();
  // Penyimpanan gagal, tetapi halaman lain tetap terjangkau.
  await page.route("**/_serverFn/**", (route) =>
    route.request().method() === "POST" ? route.abort() : route.fallback(),
  );
  await answerBoth(page, "Belum tersimpan");
  await page.getByRole("button", { name: "Keluar" }).click();
  await expect(page.getByText(/2 jawaban belum tersimpan di server dan akan hilang/)).toBeVisible();
  await page.unroute("**/_serverFn/**");
  await page.getByRole("button", { name: "Keluar", exact: true }).last().click();
  await expect(page).toHaveURL(/[?]login=true/);
  expect(await backups(page)).toBe(0);
});

for (const [label, skew] of [
  ["one hour fast", 60 * MINUTE],
  ["one hour slow", -60 * MINUTE],
] as const) {
  test(`a PC clock that is ${label} changes neither the remaining time nor the end`, async ({
    page,
  }) => {
    await page.addInitScript((offset) => {
      const RealDate = Date;
      const now = () => RealDate.now() + offset;
      window.Date = new Proxy(RealDate, {
        construct: (target, args) =>
          args.length ? Reflect.construct(target, args) : new target(now()),
        get: (target, key) => (key === "now" ? now : Reflect.get(target, key)),
      });
    }, skew);

    const long = await seedExam();
    await seedSession(long);
    await login(page, long);
    await page.goto("/peserta");
    await page.getByRole("link", { name: "Lanjutkan ujian" }).click();
    await page.getByRole("checkbox").click();
    await page.getByRole("button", { name: "Mulai ujian" }).click();
    await expect(page.getByText("Soal pilihan")).toBeVisible();
    await expect(page.getByText(/^49:\d\d$/)).toBeVisible();
    await page.waitForTimeout(3_000);
    expect((await row(long))?.status).toBe("sedang");

    const short = await seedExam();
    await seedSession(short, 15_000);
    await login(page, short);
    await page.goto(`/peserta/ujian/${short}/kerjakan`);
    await page.getByText("Opsi A").click();
    await page.waitForURL(/\/hasil$/, { timeout: 30_000 });
    const closed = await row(short);
    expect(closed).toMatchObject({ status: "selesai", skorTotal: 10 });
    expect(Number(closed?.selesaiAt)).toBeGreaterThanOrEqual(Number(closed?.endsAt));
  });
}

test("the health check closes and grades an expired exam without the participant's browser", async ({
  request,
}) => {
  const id = await seedExam();
  await seedSession(id, -2 * MINUTE, [`${run}-a`]);
  await expect
    .poll(
      async () => {
        expect((await request.get("/api/health")).ok()).toBe(true);
        return (await row(id))?.status;
      },
      { timeout: 40_000, intervals: [1_000] },
    )
    .toBe("selesai");
  expect(await row(id)).toMatchObject({ skorTotal: 10, maxSkor: 20 });
});

test("reloading the exam page is not counted as leaving it", async ({ page }) => {
  const id = await seedExam();
  await seedSession(id);
  await login(page, id);
  await page.goto(`/peserta/ujian/${id}/kerjakan`);
  for (let i = 0; i < 3; i++) {
    await expect(page.getByText("Soal pilihan")).toBeVisible();
    await page.reload();
  }
  await page.waitForTimeout(2_000);
  expect((await row(id))?.pelanggaran).toBe(0);
});

test("time added after the countdown ended brings a reloaded result page back to the questions", async ({ page }) => {
  const id = await seedExam();
  await seedSession(id);
  await login(page, id);
  await db.sesiUjian.update({ where: { id }, data: { endsAt: BigInt(Date.now() + 8_000) } });
  await page.goto(`/peserta/ujian/${id}/kerjakan`);
  await expect(page.getByText("Soal pilihan")).toBeVisible();
  await page.waitForURL(/\/hasil$/, { timeout: 30_000 });
  const closed = await row(id);
  expect(closed?.status).toBe("selesai");
  expect(closed?.selesaiAt).toBe(closed?.endsAt);

  await page.goto("about:blank");
  await db.sesiUjian.update({
    where: { id },
    data: { status: "sedang", selesaiAt: null, skorTotal: null, maxSkor: null, endsAt: BigInt(Date.now() + 10 * MINUTE) },
  });
  await page.goto(`/peserta/ujian/${id}/hasil`);
  await page.waitForURL(/\/kerjakan$/, { timeout: 8_000 });
  await expect(page.getByText("Soal pilihan")).toBeVisible();
});

test("a session closed during an outage returns to the questions with its unsent answers once time is added", async ({
  context,
  page,
}) => {
  const id = await seedExam();
  await seedSession(id);
  await login(page, id);
  await page.goto(`/peserta/ujian/${id}/kerjakan`);
  await expect(page.getByText("Soal pilihan")).toBeVisible();
  await context.setOffline(true);
  await answerBoth(page, "Ditulis saat jaringan putus");
  await db.sesiUjian.update({ where: { id }, data: { endsAt: BigInt(Date.now() - 2 * MINUTE) } });
  await context.setOffline(false);
  await page.waitForURL(/\/hasil$/, { timeout: 30_000 });
  const closed = await row(id);
  expect(closed?.status).toBe("selesai");
  expect(closed?.selesaiAt).toBe(closed?.endsAt);

  await db.sesiUjian.update({
    where: { id },
    data: { status: "sedang", selesaiAt: null, skorTotal: null, maxSkor: null, endsAt: BigInt(Date.now() + 10 * MINUTE) },
  });
  await page.waitForURL(/\/kerjakan$/, { timeout: 30_000 });
  await expect.poll(async () => (await savedAnswers(id))[1].jawabanEssay, { timeout: 20_000 }).toBe("Ditulis saat jaringan putus");
});

test("the exam editor warns when the duration is longer than the schedule", async ({ page }) => {
  const id = await seedExam({ durasiMenit: 120 });
  const admin = `${id}-admin`;
  await addUser(admin, "super_admin");
  await login(page, admin);
  await page.goto(`/admin/ujian/${id}`);
  await expect(page.getByText(/Durasi 120 menit lebih panjang dari rentang jadwal \(60 menit\)/)).toBeVisible();
});

test("a score that opens after the exam ends appears without reloading the page", async ({ page }) => {
  const id = await seedExam();
  await seedSession(id, 50 * MINUTE, [`${run}-a`]);
  await db.sesiUjian.update({ where: { id }, data: { status: "selesai", skorTotal: 10, maxSkor: 20 } });
  await login(page, id);
  await page.goto(`/peserta/ujian/${id}/hasil`);
  await expect(page.getByText("Nilai tidak ditampilkan")).toBeVisible();

  await db.ujian.update({ where: { id }, data: { endAt: BigInt(Date.now() - 1) } });
  // Data yang baru saja dimuat sengaja tidak diambil ulang.
  await page.waitForTimeout(5_200);
  await page.getByRole("link", { name: "← Kembali ke daftar ujian" }).click();
  await page.getByRole("link", { name: "Lihat hasil" }).click();
  await expect(page.getByText("dari 20, nilai sementara")).toBeVisible();
});

test("an essay stops at its limit with an explanation, and is still saved", async ({ page }) => {
  const id = await seedExam();
  await seedSession(id);
  await login(page, id);
  await page.goto(`/peserta/ujian/${id}/kerjakan`);
  await answerBoth(page, "x".repeat(99_999));
  const esai = page.getByRole("textbox", { name: /Jawaban esai/ });
  await expect(page.getByText(/Batas 100\.000 karakter tercapai/)).toHaveCount(0);
  await esai.press("End");
  await esai.pressSequentially("yz");
  await expect(page.getByText(/Batas 100\.000 karakter tercapai/)).toBeVisible();
  await expect.poll(async () => (await savedAnswers(id))[1].jawabanEssay.length, { timeout: 15_000 }).toBe(100_000);
});
