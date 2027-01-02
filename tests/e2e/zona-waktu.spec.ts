import path from "node:path";
import { expect, test } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
// @ts-expect-error -- helper is an untyped .mjs module shared with plain Node scripts
import { createSqliteAdapter } from "../../src/lib/server/db/sqlite-adapter.mjs";

// Komputer di zona lain tetap menampilkan jam kampus.
test.use({ timezoneId: "America/New_York" });

const db = new PrismaClient({
  adapter: createSqliteAdapter(process.env.DATABASE_URL ?? `file:${path.resolve("prisma/e2e.db")}`),
});
const id = `e2e-zona-${Date.now()}`;
const PAGI = Date.UTC(2035, 1, 3, 0, 0); // 07.00 WIB, 09.00 di Tokyo

test.beforeAll(async () => {
  await db.user.create({ data: { id, username: id, namaLengkap: id, role: "super_admin", passwordHash: "unused", createdAt: 0n } });
  await db.session.create({ data: { id, userId: id, expiresAt: new Date(Date.now() + 3_600_000) } });
  await db.ujian.create({
    data: { id, nama: id, durasiMenit: 30, beginAt: BigInt(PAGI), endAt: BigInt(PAGI + 3_600_000), createdBy: id, createdAt: 0n },
  });
});

test.afterAll(async () => {
  await db.appConfig.update({ where: { id: "app" }, data: { zonaWaktu: "Asia/Jakarta" } });
  await db.ujian.deleteMany({ where: { id } });
  await db.user.deleteMany({ where: { id } });
  await db.$disconnect();
});

test("the zone chosen in settings is used at once, after a reload, and in the public page", async ({ page }) => {
  const galat: string[] = [];
  page.on("pageerror", (error) => galat.push(error.message));
  page.on("console", (message) => /hydrat|did not match/i.test(message.text()) && galat.push(message.text()));
  await page.context().addCookies([{ name: "cbtman_session", value: id, url: "https://127.0.0.1", secure: true }]);

  await page.goto(`/admin/ujian/${id}`);
  await expect(page.getByLabel("Waktu Mulai (WIB)")).toHaveValue("2035-02-03T07:00");

  await page.goto("/admin/pengaturan");
  const isian = page.getByLabel("Zona Waktu", { exact: true });
  await isian.fill("Asia/Atlantis");
  await page.getByRole("button", { name: "Simpan Semua" }).click();
  await expect(page.getByText(/Zona waktu tidak dikenal/)).toBeVisible();
  await isian.fill("Asia/Tokyo");
  await expect(page.getByText("Dipilih: waktu Tokyo, UTC+9")).toBeVisible();
  await page.getByRole("button", { name: "Simpan Semua" }).click();
  await expect(page.getByText("Pengaturan disimpan.")).toBeVisible();

  // Pindah halaman tanpa memuat ulang, lalu setelah dimuat ulang.
  await page.getByRole("link", { name: "Dashboard" }).first().click();
  await expect(page.getByText(/\d\d\.\d\d WIB/)).toHaveCount(0);
  await page.goto(`/admin/ujian/${id}`);
  await expect(page.getByLabel("Waktu Mulai (waktu Tokyo)")).toHaveValue("2035-02-03T09:00");
  expect((await db.ujian.findUnique({ where: { id } }))?.beginAt).toBe(BigInt(PAGI));

  expect(galat).toEqual([]);

  await page.context().clearCookies();
  await page.goto("/");
  await expect(page.getByText(/\d\d\.\d\d\.\d\d waktu Tokyo/)).toBeVisible();
});
