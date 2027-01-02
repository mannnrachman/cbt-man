import { randomUUID } from "node:crypto";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";
// @ts-expect-error -- helper is an untyped .mjs module shared with plain Node scripts
import { createSqliteAdapter } from "../../src/lib/server/db/sqlite-adapter.mjs";

const prisma = new PrismaClient({
  adapter: createSqliteAdapter(process.env.DATABASE_URL ?? `file:${path.resolve("prisma/e2e.db")}`),
});

test.afterAll(async () => {
  await prisma.$disconnect();
});

test("a published exam without participants can go back to draft and be edited", async ({ page }) => {
  await page.goto("/login-admin");
  await page.getByLabel("Nama pengguna").fill("admin");
  await page.getByLabel("Kata sandi", { exact: true }).fill(process.env.ADMIN_PASSWORD ?? "e2e-smoke");
  await page.getByRole("button", { name: "Masuk", exact: true }).click();
  await expect(page).toHaveURL(/\/admin$/);
  const admin = await prisma.user.findFirstOrThrow({ where: { role: "super_admin" } });
  const id = `draf-${randomUUID()}`;
  await prisma.ujian.create({
    data: { id, nama: "Ujian Lupa Token", status: "published", durasiMenit: 30, poinBenar: 1, topicSets: "[]", createdBy: admin.id, createdAt: 1n },
  });
  try {
    await page.goto(`/admin/ujian/${id}`);
    const token = page.locator("div", { has: page.getByText("Token ujian wajib", { exact: true }) }).filter({ has: page.getByRole("switch") }).last().getByRole("switch");
    await expect(token).toBeDisabled();

    await page.getByRole("button", { name: "Kembalikan ke draf" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Kembalikan", exact: true }).click();
    await expect(page.getByText(/Paket kembali menjadi draf/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Kembalikan ke draf" })).toHaveCount(0);

    await token.click();
    await page.getByRole("button", { name: "Simpan Perubahan" }).click();
    await expect(page.getByText(/Draf disimpan/)).toBeVisible();
    expect(await prisma.ujian.findUniqueOrThrow({ where: { id }, select: { status: true, tokenAktif: true } })).toEqual({ status: "draft", tokenAktif: true });
  } finally {
    await prisma.ujian.delete({ where: { id } });
  }
});
