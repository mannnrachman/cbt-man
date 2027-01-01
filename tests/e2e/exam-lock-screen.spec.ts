import path from "node:path";
import { expect, test } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
// @ts-expect-error -- helper is an untyped .mjs module shared with plain Node scripts
import { createSqliteAdapter } from "../../src/lib/server/db/sqlite-adapter.mjs";

const url = process.env.DATABASE_URL ?? `file:${path.resolve("prisma/e2e.db")}`;
const db = new PrismaClient({ adapter: createSqliteAdapter(url) });
const id = `e2e-lock-${Date.now()}`;

test.beforeAll(async () => {
  const now = Date.now();
  const soal = {
    id: "q",
    topikId: "t",
    detail: "Soal penguncian",
    tipe: "pg",
    kesulitan: "mudah",
    audioPlayOnce: false,
    pembahasan: "",
    createdAt: now,
    jawaban: [
      { id: "a", detail: "Opsi A", benar: true },
      { id: "b", detail: "Opsi B", benar: false },
    ],
  };
  await db.unitAkademik.create({ data: { id, nama: id, tipe: "prodi" } });
  await db.user.create({
    data: {
      id,
      username: id,
      namaLengkap: "Peserta Penguncian",
      role: "mahasiswa",
      passwordHash: "unused",
      unitId: id,
      createdAt: BigInt(now),
    },
  });
  await db.ujian.create({
    data: {
      id,
      nama: id,
      durasiMenit: 30,
      maxPindahTab: 0,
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
      soalIds: JSON.stringify(["q"]),
      soalSnapshot: JSON.stringify([soal]),
      jawabanOrder: JSON.stringify({ q: ["a", "b"] }),
      jawaban: JSON.stringify([{ soalId: "q", jawabanIds: [], jawabanEssay: "", ragu: false }]),
      createdAt: BigInt(now),
    },
  });
  await db.session.create({
    data: { id, userId: id, expiresAt: new Date(now + 60 * 60_000) },
  });
});

test.afterAll(async () => {
  await db.sesiUjian.deleteMany({ where: { id } });
  await db.ujian.deleteMany({ where: { id } });
  await db.user.deleteMany({ where: { id } });
  await db.unitAkademik.deleteMany({ where: { id } });
  await db.$disconnect();
});

test("leaving a locked-down exam shows the lock screen instead of an error page", async ({
  context,
  page,
  baseURL,
}) => {
  await context.addCookies([{ name: "cbtman_session", value: id, url: baseURL }]);
  await page.goto(`/peserta/ujian/${id}/kerjakan`);
  await expect(page.getByText("Soal penguncian")).toBeVisible();

  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { value: true, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });

  await expect(page.getByText("Sesi ujian dikunci")).toBeVisible();
  // The lock also logs the participant out; the screen must survive that.
  await expect.poll(() => db.session.count({ where: { id } })).toBe(0);
  await page.waitForTimeout(500);
  await expect(page.getByText("Sesi ujian dikunci")).toBeVisible();
  expect((await db.sesiUjian.findUnique({ where: { id } }))?.status).toBe("selesai");
});
