import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";
import * as XLSX from "xlsx";
// @ts-expect-error -- helper is an untyped .mjs module shared with plain Node scripts
import { createSqliteAdapter } from "../../src/lib/server/db/sqlite-adapter.mjs";
// @ts-expect-error -- helper is an untyped .mjs module shared with plain Node scripts
import { docx } from "../helpers/docx.mjs";

const prisma = new PrismaClient({
  adapter: createSqliteAdapter(
    process.env.DATABASE_URL ?? `file:${path.resolve("prisma/e2e.db")}`,
  ),
});
let modulId: string;
let destinationId: string;

function workbook(rows: Record<string, string>[]) {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(rows), "Soal");
  return {
    name: "soal.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: XLSX.write(book, { type: "buffer", bookType: "xlsx" }),
  };
}

async function upload(page: Page, rows: Record<string, string>[]) {
  await page.locator('input[accept=".xlsx,.xls"]').setInputFiles(workbook(rows));
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  modulId = `excel-test-${randomUUID()}`;
  destinationId = `${modulId}-tujuan`;
  await prisma.modul.create({
    data: {
      id: modulId,
      nama: modulId,
      topik: {
        create: [
          { id: `${modulId}-awal`, nama: "Topik awal" },
          { id: destinationId, nama: "Topik tujuan" },
        ],
      },
    },
  });
  await prisma.modul.create({ data: { id: `${modulId}-empty`, nama: `${modulId}-empty` } });
  await page.goto("/login-admin");
  await page.getByLabel("Nama pengguna").fill("admin");
  await page.getByLabel("Kata sandi", { exact: true }).fill(process.env.ADMIN_PASSWORD ?? "e2e-smoke");
  await page.getByRole("button", { name: "Masuk", exact: true }).click();
  await expect(page).toHaveURL(/\/admin$/);
  await page.goto("/admin/modul/import");
  await page.getByRole("combobox").first().click();
  await page.getByRole("option", { name: modulId, exact: true }).click();
  await page.getByRole("combobox").nth(1).click();
  await page.getByRole("option", { name: "Topik awal", exact: true }).click();
});

test.afterEach(async () => {
  if (modulId)
    await prisma.modul.deleteMany({ where: { id: { in: [modulId, `${modulId}-empty`] } } });
});

test.afterAll(async () => {
  await prisma.$disconnect();
});

test("an empty module does not trap the user away from other topics", async ({ page }) => {
  await page.getByRole("combobox").first().click();
  await page.getByRole("option", { name: `${modulId}-empty`, exact: true }).click();
  await expect(page.getByRole("combobox").first()).toBeVisible();
  await page.getByRole("combobox").first().click();
  await page.getByRole("option", { name: modulId, exact: true }).click();
  await upload(page, [{ Soal: "Kembali ke modul bertopik", "Tipe Soal": "Essay" }]);
  await page.getByRole("button", { name: "Simpan Soal Valid (1)" }).click();
  await expect(
    page.getByText("1 soal berhasil disimpan ke bank soal", { exact: true }),
  ).toBeVisible();
  expect(await prisma.soal.count({ where: { topik: { modulId } } })).toBe(1);
});

test("saves valid question types to the currently selected topic after preview", async ({
  page,
}) => {
  if (!(await page.locator("html").evaluate((element) => element.classList.contains("dark")))) {
    await page.getByRole("button", { name: "Ganti tema" }).click();
  }
  await expect(page.locator("html")).toHaveClass(/dark/);
  await upload(page, [
    {
      Soal: "PG",
      "Opsi A": "Jakarta Pusat",
      "Opsi B": "Bandung",
      "Kunci Jawaban": "Jakarta Pusat",
      Pembahasan: "Penjelasan PG",
    },
    { Soal: "Multi", "Opsi A": "Satu", "Opsi B": "Dua", "Opsi C": "Tiga", "Kunci Jawaban": "A,C" },
    { Soal: "BS", "Tipe Soal": "BS", "Kunci Jawaban": "Salah" },
    { Soal: "Esai", "Tipe Soal": "Essay", "Tingkat Kesulitan": "3" },
    { Soal: "Invalid", "Opsi A": "Satu", "Opsi B": "Dua", "Kunci Jawaban": "E" },
    { Soal: "PG tanpa opsi", "Tipe Soal": "PG", "Kunci Jawaban": "A" },
  ]);
  await expect(page.getByRole("button", { name: "Simpan Soal Valid (4)" })).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: "Invalid" })).toContainText(
    "Kunci jawaban tidak cocok",
  );
  await expect(page.getByRole("row").filter({ hasText: "PG tanpa opsi" })).toContainText(
    "minimal 2 opsi",
  );
  const topicPicker = page.getByRole("combobox", { name: "Topik / Bab Tujuan *", exact: true });
  await topicPicker.press("Space");
  await page.getByRole("option", { name: "Topik tujuan", exact: true }).press("Enter");
  await expect(topicPicker).toContainText("Topik tujuan");
  await page.getByRole("button", { name: "Simpan Soal Valid (4)" }).click();
  await expect(
    page.getByText("4 soal berhasil disimpan ke bank soal", { exact: true }),
  ).toBeVisible();
  const saved = await prisma.soal.findMany({
    where: { topikId: destinationId },
    include: { jawaban: true },
    orderBy: { detail: "asc" },
  });
  expect(saved.map((soal) => [soal.detail, soal.tipe])).toEqual([
    ["BS", "bs"],
    ["Esai", "essay"],
    ["Multi", "multi"],
    ["PG", "pg"],
  ]);
  expect(saved[0].jawaban.filter((answer) => answer.benar).map((answer) => answer.detail)).toEqual([
    "Salah",
  ]);
  expect(saved[1].kesulitan).toBe("sulit");
  expect(
    saved[2].jawaban
      .filter((answer) => answer.benar)
      .map((answer) => answer.detail)
      .sort(),
  ).toEqual(["Satu", "Tiga"]);
  expect(saved[3].pembahasan).toBe("Penjelasan PG");
  expect(await prisma.soal.count({ where: { topikId: `${modulId}-awal` } })).toBe(0);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Import Soal dari Excel" })).toBeVisible();
  expect(await prisma.soal.count({ where: { topikId: destinationId } })).toBe(4);
});

test("a broken workbook clears the previous preview and shows a controlled error", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await upload(page, [{ Soal: "Esai sebelumnya", "Tipe Soal": "Essay" }]);
  await expect(page.getByRole("button", { name: "Simpan Soal Valid (1)" })).toBeVisible();
  await upload(page, []);
  await expect(
    page.getByText("File Excel kosong atau tidak terbaca", { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /Simpan Soal Valid/ })).toHaveCount(0);
  await upload(page, [{ Soal: "Esai sebelumnya", "Tipe Soal": "Essay" }]);
  await expect(page.getByRole("button", { name: "Simpan Soal Valid (1)" })).toBeVisible();
  await page.locator('input[accept=".xlsx,.xls"]').setInputFiles({
    name: "rusak.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: Buffer.from([0x50, 0x4b, 0x03, 0x04]),
  });
  await expect(
    page.getByText("File Excel tidak dapat dibaca. Gunakan template .xlsx atau .xls yang valid.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /Simpan Soal Valid/ })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("a failed save stores nothing, and retry saves every row exactly once", async ({ page }) => {
  await upload(page, [
    { Soal: "Tersimpan pertama", "Tipe Soal": "Essay" },
    { Soal: "Gagal sementara", "Tipe Soal": "Essay" },
    { Soal: "Menunggu giliran", "Tipe Soal": "Essay" },
  ]);
  await page.route("**/*", async (route) => {
    if (
      route.request().method() === "POST" &&
      route.request().postData()?.includes("Gagal sementara")
    ) {
      await route.abort("failed");
    } else await route.continue();
  });
  await page.getByRole("button", { name: "Simpan Soal Valid (3)" }).click();
  await expect(
    page.getByText("Gagal menyimpan soal ke server. Silakan coba lagi.", { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Simpan Soal Valid (3)" })).toBeEnabled();
  expect(await prisma.soal.count({ where: { topik: { modulId } } })).toBe(0);
  await page.unrouteAll({ behavior: "wait" });
  await page.getByRole("button", { name: "Simpan Soal Valid (3)" }).click();
  await expect(
    page.getByText("3 soal berhasil disimpan ke bank soal", { exact: true }),
  ).toBeVisible();
  expect(await prisma.soal.count({ where: { topik: { modulId } } })).toBe(3);
});

test("a lost response after commit can be retried without duplicating the question", async ({
  page,
}) => {
  await upload(page, [{ Soal: "Respons hilang setelah commit", "Tipe Soal": "Essay" }]);
  let releaseResponse = () => {};
  const responseGate = new Promise<void>((resolve) => {
    releaseResponse = resolve;
  });
  let serverFinished = false;
  await page.route("**/*", async (route) => {
    if (
      route.request().method() === "POST" &&
      route.request().postData()?.includes("Respons hilang setelah commit")
    ) {
      await route.fetch();
      serverFinished = true;
      await responseGate;
      await route.abort("failed");
    } else await route.continue();
  });
  await page.getByRole("button", { name: "Simpan Soal Valid (1)" }).click();
  try {
    await expect.poll(() => serverFinished).toBe(true);
    expect(await prisma.soal.count({ where: { topik: { modulId } } })).toBe(1);
    await expect(page.getByRole("combobox", { name: "Modul Tujuan", exact: true })).toBeDisabled();
    await expect(
      page.getByRole("combobox", { name: "Topik / Bab Tujuan *", exact: true }),
    ).toBeDisabled();
    await expect(page.getByRole("button", { name: "Menyimpan...", exact: true })).toBeDisabled();
    await expect(
      page.getByRole("button", { name: "Pilih File Excel", exact: true }),
    ).toBeDisabled();
    await expect(
      page.getByRole("button", { name: "Upload Gambar (Opsional)", exact: true }),
    ).toBeDisabled();
  } finally {
    releaseResponse();
  }
  await expect(
    page.getByText("Gagal menyimpan soal ke server. Silakan coba lagi.", { exact: true }),
  ).toBeVisible();
  await page.unrouteAll({ behavior: "wait" });
  await page.getByRole("button", { name: "Simpan Soal Valid (1)" }).click();
  await expect(
    page.getByText("1 soal berhasil disimpan ke bank soal", { exact: true }),
  ).toBeVisible();
  expect(await prisma.soal.count({ where: { topik: { modulId } } })).toBe(1);
});

test("the downloaded xlsx template and a legacy xls workbook both save four questions", async ({
  page,
}) => {
  const downloadEvent = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Download Template Standar (.xlsx)", exact: true })
    .click();
  const download = await downloadEvent;
  const templatePath = await download.path();
  if (!templatePath) throw new Error("Template download has no local path");
  const template = await readFile(templatePath);
  await page.locator('input[accept=".xlsx,.xls"]').setInputFiles({
    name: download.suggestedFilename(),
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: template,
  });
  await page.getByRole("button", { name: "Simpan Soal Valid (4)" }).click();
  await expect(page.getByRole("row")).toHaveCount(0);
  expect(await prisma.soal.count({ where: { topik: { modulId } } })).toBe(4);
  // Soal yang sama tidak masuk dua kali ke satu topik, jadi format lama diuji di topik lain.
  await page.getByRole("combobox").nth(1).click();
  await page.getByRole("option", { name: "Topik tujuan", exact: true }).click();
  const legacyBook = XLSX.write(XLSX.read(template), { bookType: "biff8", type: "buffer" });
  await page.locator('input[accept=".xlsx,.xls"]').setInputFiles({
    name: "template-legacy.xls",
    mimeType: "application/vnd.ms-excel",
    buffer: legacyBook,
  });
  await page.getByRole("button", { name: "Simpan Soal Valid (4)" }).click();
  await expect(page.getByRole("row")).toHaveCount(0);
  expect(await prisma.soal.count({ where: { topik: { modulId } } })).toBe(8);
});

test("fixing the file and importing it again adds only the questions that were missing", async ({ page }) => {
  const baik = { Soal: "Sudah benar", "Opsi A": "Ya", "Opsi B": "Tidak", "Kunci Jawaban": "A" };
  const rusak = { Soal: "Kunci salah", "Opsi A": "Ya", "Opsi B": "Tidak", "Kunci Jawaban": "E", Bobot: "5" };
  await upload(page, [rusak, baik]);
  await expect(page.getByText("Kolom ini tidak dikenali, jadi isinya tidak ikut diimpor: Bobot.")).toBeVisible();
  const barisRusak = page.getByRole("row").filter({ hasText: "Kunci salah" });
  await expect(barisRusak.getByRole("cell").first()).toHaveText("2");
  await page.getByRole("button", { name: "Simpan Soal Valid (1)" }).click();
  await expect(page.getByText("1 soal berhasil disimpan ke bank soal", { exact: true })).toBeVisible();
  await expect(barisRusak).toContainText("Kunci jawaban tidak cocok");

  await upload(page, [{ ...rusak, "Kunci Jawaban": "B" }, baik]);
  await expect(page.getByRole("row").filter({ hasText: "Sudah benar" })).toContainText("Sudah ada di topik ini");
  await page.getByRole("button", { name: "Simpan Soal Valid (1)" }).click();
  await expect.poll(() => prisma.soal.count({ where: { topik: { modulId } } })).toBe(2);
});

test("success is only announced once every question is stored", async ({ page }) => {
  await upload(page, Array.from({ length: 100 }, (_, i) => ({ Soal: `Soal ke-${i}`, "Tipe Soal": "Essay" })));
  await page.getByRole("button", { name: "Simpan Soal Valid (100)" }).click();
  await expect(page.getByText("100 soal berhasil disimpan ke bank soal", { exact: true })).toBeVisible();
  expect(await prisma.soal.count({ where: { topik: { modulId } } })).toBe(100);
});

test("a Word document shows its problems per question and stores the rest with their keys", async ({ page }) => {
  await page.goto("/admin/modul/import-word");
  await page.getByRole("combobox").first().click();
  await page.getByRole("option", { name: modulId, exact: true }).click();
  await page.locator('input[accept=".docx"]').setInputFiles({
    name: "soal.docx",
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    buffer: docx([
      "1. Ibu kota Indonesia?", "A. Bandung", "B. Jakarta", "Jawaban: B", "",
      "2. Tanpa kunci?", "A. Ya", "B. Tidak", "", { teks: "3. Jelaskan rumus berikut.", rumus: true },
    ]),
  });
  await expect(page.getByText("3 soal terdeteksi")).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: "Tanpa kunci?" })).toContainText("Kunci jawaban belum ditentukan");
  await expect(page.getByText("memuat rumus Word yang tidak dapat dibaca")).toBeVisible();
  await page.getByRole("button", { name: "Simpan Soal Valid (2)" }).click();
  await expect(page.getByText("2 soal berhasil disimpan ke bank soal", { exact: true })).toBeVisible();
  const [pg] = await prisma.soal.findMany({ where: { topik: { modulId }, tipe: "pg" }, include: { jawaban: true } });
  expect(pg.detail).toBe("Ibu kota Indonesia?");
  expect(pg.jawaban.filter((item) => item.benar).map((item) => item.detail)).toEqual(["Jakarta"]);
});

test("a JSON bank lists its broken questions, then is stored as a whole", async ({ page }) => {
  const mk = `${modulId}-mk`;
  const nama = `${modulId}-bank`;
  await prisma.mataKuliah.create({ data: { id: mk, kode: mk, nama: mk } });
  const soal = (id: string, benar: boolean) => ({
    id, topikId: "t", detail: `Soal ${id}`, tipe: "pg", kesulitan: "mudah", createdAt: 1,
    jawaban: [{ id: `${id}-a`, detail: "x", benar }, { id: `${id}-b`, detail: "y", benar: false }],
  });
  const pilih = (isi: unknown[]) => page.locator('input[accept="application/json"]').setInputFiles({
    name: "bank.json", mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({
      app: "cbtman-bank", version: 1, modul: { id: "m", nama, mataKuliahId: mk }, topik: [{ id: "t", modulId: "m", nama: "Bab" }], soal: isi,
    })),
  });
  try {
    await page.goto("/admin/modul");
    await pilih([soal("satu", true), soal("dua", false)]);
    await expect(page.getByRole("alert").filter({ hasText: "Bank soal belum diimpor (1 masalah)" })).toContainText("Soal nomor 2");
    expect(await prisma.modul.count({ where: { mataKuliahId: mk } })).toBe(0);
    await pilih([soal("satu", true), soal("dua", true)]);
    await expect(page.getByText(`Bank diimport: ${nama} (import) — 1 topik, 2 soal`)).toBeVisible();
    expect(await prisma.soal.count({ where: { topik: { modul: { mataKuliahId: mk } } } })).toBe(2);
  } finally {
    await prisma.modul.deleteMany({ where: { mataKuliahId: mk } });
    await prisma.mataKuliah.deleteMany({ where: { id: mk } });
  }
});

test("the file page shows the remaining space and refuses other file types on the server", async ({ page }) => {
  await page.goto("/admin/files");
  await expect(page.getByText(/^Terpakai .+ dari 5 GB · sisa .+ · maksimal 10 MB per file$/)).toBeVisible();
  await page.locator('input[accept="image/*,audio/*"]').setInputFiles({
    name: "catatan.html", mimeType: "text/html", buffer: Buffer.from("<p>x</p>"),
  });
  await expect(page.getByText(/Gagal upload catatan\.html: Jenis file tidak didukung/)).toBeVisible();
});
