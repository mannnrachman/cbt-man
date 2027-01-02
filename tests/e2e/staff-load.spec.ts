import { randomUUID } from "node:crypto";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";
// @ts-expect-error -- helper is an untyped .mjs module shared with plain Node scripts
import { createSqliteAdapter } from "../../src/lib/server/db/sqlite-adapter.mjs";

const prisma = new PrismaClient({
  adapter: createSqliteAdapter(process.env.DATABASE_URL ?? `file:${path.resolve("prisma/e2e.db")}`),
});
const id = `muat-${randomUUID()}`;
const PERTANYAAN = `Pertanyaan ${id}`;
const soal = {
  id, topikId: id, detail: PERTANYAAN, tipe: "essay" as const, kesulitan: "mudah" as const,
  audioPlayOnce: false, pembahasan: "", createdAt: 1,
};

test.beforeAll(async ({ request }) => {
  // Akun admin hanya dibuat aplikasi saat database masih kosong.
  await request.get("/");
  const user = (userId: string, role: "super_admin" | "mahasiswa") => prisma.user.create({
    data: { id: userId, username: userId, namaLengkap: `Nama ${userId}`, role, passwordHash: "x", createdAt: 1n },
  });
  await user(id, "super_admin");
  await user(`${id}-p`, "mahasiswa");
  await prisma.session.create({ data: { id, userId: id, expiresAt: new Date(Date.now() + 3_600_000) } });
  await prisma.modul.create({ data: { id, nama: id, topik: { create: { id, nama: "Topik uji" } } } });
  await prisma.soal.create({ data: { ...soal, createdAt: 1n } });
  await prisma.ujian.create({
    data: {
      id, nama: id, status: "published", durasiMenit: 30, poinBenar: 10, createdBy: id, createdAt: 1n,
      endAt: BigInt(Date.now() + 3_600_000), topicSets: JSON.stringify([{ id: "ts", topikId: id, jumlah: 1 }]),
      sesi: {
        create: {
          id, pesertaId: `${id}-p`, status: "selesai", createdAt: 1n, skorTotal: 0, maxSkor: 10,
          soalIds: JSON.stringify([id]), soalSnapshot: JSON.stringify([{ ...soal, jawaban: [] }]),
          jawaban: JSON.stringify([{ soalId: id, jawabanIds: [], jawabanEssay: "Jawaban uji", ragu: false }]),
        },
      },
    },
  });
});

test.afterAll(async () => {
  await prisma.sesiUjian.deleteMany({ where: { ujianId: id } });
  await prisma.ujian.deleteMany({ where: { id } });
  await prisma.modul.deleteMany({ where: { id } });
  await prisma.user.deleteMany({ where: { id: { in: [id, `${id}-p`] } } });
  await prisma.$disconnect();
});

test.beforeEach(async ({ context }) => {
  await context.addCookies([
    { name: "cbtman_session", value: id, url: "https://127.0.0.1", secure: true },
  ]);
});

// Permintaan latar yang masih berjalan saat test selesai tidak boleh menggagalkannya.
test.afterEach(({ page }) => page.unrouteAll({ behavior: "ignoreErrors" }));

/** Gagalkan jawaban server yang memuat `penanda`, sampai `pulih` dipanggil. */
async function gagalkan(page: Page, penanda: string) {
  const keadaan = { aktif: true, jumlah: 0 };
  await page.route("**/_serverFn/**", async (route) => {
    const response = await route.fetch();
    if (keadaan.aktif && (await response.text()).includes(penanda)) {
      await route.fulfill({ status: 500, body: "galat internal" });
      keadaan.jumlah += 1;
    } else await route.fulfill({ response });
  });
  return { pulih: () => { keadaan.aktif = false; }, jumlah: () => keadaan.jumlah };
}
const galat = (page: Page) => page.getByRole("alert").filter({ hasText: "Data gagal dimuat" });

test("panel yang gagal dimuat menampilkan galat dan tidak dapat menyimpan pengaturan", async ({ page }) => {
  const { pulih, jumlah } = await gagalkan(page, '"cakupan"');
  await page.goto("/admin/pengaturan");
  await expect(galat(page)).toBeVisible();
  await expect(page.getByRole("button", { name: "Simpan Semua" })).toHaveCount(0);
  await expect(page.getByText("galat internal")).toHaveCount(0);

  const sebelum = jumlah();
  await page.getByRole("button", { name: "Coba lagi" }).click();
  await expect.poll(jumlah).toBeGreaterThan(sebelum);
  await expect(galat(page)).toBeVisible();
  pulih();
  await page.getByRole("button", { name: "Coba lagi" }).click();
  await expect(page.getByRole("button", { name: "Simpan Semua" })).toBeVisible();
  await expect(galat(page)).toHaveCount(0);
});

test("login tetap berhasil dan galatnya terlihat saat data panel gagal dimuat", async ({ page, context }) => {
  await context.clearCookies();
  const { pulih } = await gagalkan(page, '"cakupan"');
  await page.goto("/login-admin");
  await page.getByLabel("Nama pengguna").fill("admin");
  await page.getByLabel("Kata sandi", { exact: true }).fill(process.env.ADMIN_PASSWORD ?? "e2e-smoke");
  await page.getByRole("button", { name: "Masuk", exact: true }).click();
  await expect(galat(page)).toBeVisible();
  pulih();
  await page.getByRole("button", { name: "Coba lagi" }).click();
  await expect(page.getByText("Sesi ujian", { exact: true })).toBeVisible();
});

for (const [nama, url, penanda, isi] of [
  ["penilaian esai", `/admin/evaluasi/${id}`, '"soalSnapshot"', PERTANYAAN],
  ["soal topik", `/admin/topik/${id}/soal`, PERTANYAAN, PERTANYAAN],
]) {
  test(`${nama}: isinya diambil saat halaman dibuka dan kegagalannya dapat diulang`, async ({ page }) => {
    const umum: string[] = [];
    page.on("response", async (response) => {
      if (!response.url().includes("/_serverFn/")) return;
      const body = await response.text().catch(() => "");
      if (body.includes('"cakupan"')) umum.push(body);
    });
    const { pulih } = await gagalkan(page, penanda);
    await page.goto(url);
    await expect(galat(page)).toBeVisible();
    await expect(page.getByText(isi)).toHaveCount(0);
    pulih();
    await page.getByRole("button", { name: "Coba lagi" }).click();
    await expect(page.getByText(isi)).toBeVisible();
    expect(umum).toHaveLength(1);
    expect(umum[0]).not.toContain(PERTANYAAN);
  });
}

test("analisis butir soal dan lembar koreksi memuat isinya saat dipilih", async ({ page }) => {
  const analisis = await gagalkan(page, '"soalKe"');
  await page.goto("/admin/analitik/analisis");
  await page.getByRole("combobox").click();
  await page.getByRole("option", { name: id }).click();
  await expect(galat(page)).toBeVisible();
  await expect(page.getByRole("button", { name: "Export Excel" })).toBeDisabled();
  analisis.pulih();
  await page.getByRole("button", { name: "Coba lagi" }).click();
  await expect(page.getByText(PERTANYAAN)).toBeVisible();
  await expect(page.getByText("1 sesi selesai · 1 soal dianalisis")).toBeVisible();

  await page.goto(`/admin/analitik/${id}`);
  const lembar = await gagalkan(page, '"soalSnapshot"');
  await page.getByRole("button", { name: "Koreksi Lembar" }).click();
  await expect(galat(page)).toBeVisible();
  lembar.pulih();
  await page.getByRole("button", { name: "Coba lagi" }).click();
  await expect(page.getByText(PERTANYAAN)).toBeVisible();
});

test("perubahan ditolak lalu pemuatan ulang gagal: staf diberi tahu datanya mungkin berbeda", async ({ page }) => {
  await page.goto(`/admin/topik/${id}/soal`);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await gagalkan(page, '"cakupan"');
  await page.getByRole("button", { name: "Simpan", exact: true }).click();
  await expect(page.getByText(/dipakai ujian/)).toBeVisible();
  await expect(page.getByText("Data terbaru gagal dimuat", { exact: false })).toBeVisible();
});
