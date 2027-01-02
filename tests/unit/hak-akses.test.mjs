// Setiap server function dipanggil oleh setiap role yang tidak berhak. Fungsi baru wajib didaftarkan di sini.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { examRuntime, topicSets } from "../helpers/exam-runtime.mjs";

const ROOT = new URL("../../src/", import.meta.url);
const TAMU = "tanpa-login";
const STAF_LAIN = "lain"; // pengelola mata kuliah lain
const SEMUA_KECUALI_ADMIN = [TAMU, "a", "korektor", STAF_LAIN, "pengelola"];
const DI_LUAR_UJIAN = [TAMU, "a", "korektor", STAF_LAIN];
const DI_LUAR_CAKUPAN = [TAMU, "a", STAF_LAIN];
const BUKAN_PESERTA = [TAMU, "admin", "pengelola", "korektor", STAF_LAIN, "luar"];
const waktu = Date.now() + 86_400_000;

const soal = {
  id: "s1", topikId: "t1", detail: "<p>Diubah</p>", tipe: "pg", kesulitan: "sedang", audioPlayOnce: false, pembahasan: "",
  createdAt: 1, jawaban: [{ id: "s1-x", detail: "x", benar: true }, { id: "s1-y", detail: "y", benar: false }],
};
const user = { id: "pengelola", username: "pengelola", namaLengkap: "Diubah", role: "super_admin", aktif: true, mataKuliahIds: [], allowedTopikIds: [] };
const paket = (t) => ({ ...t.ujian, nama: "Diubah", status: "draft" });

/** Fungsi yang memang tanpa login: hanya data publik, atau pintu masuk dan keluarnya sendiri. */
const PUBLIK = [
  "loginServer", "validateSessionServer", "logoutServer", "ensureSeedServer",
  "getTodaysExamsServer", "getTodaysExams", "getPublicBootConfigServer", "getZonaWaktuServer", "sweepExpiredSesiServer",
];

/** nama: [berkas, yang harus ditolak, isi permintaan] */
const ATURAN = {
  mutateUnitAkademikServer: ["akademik/functions", SEMUA_KECUALI_ADMIN, { action: "remove", payload: { id: "x" } }],
  mutateTahunAkademikServer: ["akademik/functions", SEMUA_KECUALI_ADMIN, { action: "remove", payload: { id: "x" } }],
  mutateSemesterServer: ["akademik/functions", SEMUA_KECUALI_ADMIN, { action: "remove", payload: { id: "x" } }],
  mutateMataKuliahServer: ["akademik/functions", SEMUA_KECUALI_ADMIN, { action: "remove", payload: { id: "mk2" } }],
  mutatePenawaranMataKuliahServer: ["akademik/functions", SEMUA_KECUALI_ADMIN, { action: "remove", payload: { id: "o2" } }],
  getPenawaranMataKuliahList: ["akademik/functions", SEMUA_KECUALI_ADMIN],
  getUnitAkademikList: ["akademik/functions", SEMUA_KECUALI_ADMIN],
  mutatePenawaranMembershipServer: ["akademik/functions", SEMUA_KECUALI_ADMIN,
    { id: "o1", expectedPengampuIds: [], expectedPesertaIds: ["a", "b"], pengampuIds: ["lain"], pesertaIds: ["a", "b"] }],
  getAuditLogsServer: ["audit/functions", SEMUA_KECUALI_ADMIN, {}],
  exportTokenClaimsServer: ["backup/functions", SEMUA_KECUALI_ADMIN],
  resetAllDataServer: ["backup/functions", SEMUA_KECUALI_ADMIN],
  getFullConfigServer: ["config/functions", SEMUA_KECUALI_ADMIN],
  saveSettingsServer: ["config/functions", SEMUA_KECUALI_ADMIN,
    { appName: "x", appDeskripsi: "x", pesanLogin: "x", mobileLock: true, multiDevice: true }],
  setRoleAccessServer: ["config/functions", SEMUA_KECUALI_ADMIN, { role: "admin_prodi", key: "audit", allowed: true }],
  listStoredFiles: ["files/functions", [TAMU, "a", "korektor"]],
  getPenyimpananServer: ["files/functions", [TAMU, "a", "korektor"]],
  uploadStoredFile: ["files/functions", [TAMU, "a", "korektor"], { name: "a.png", mime: "image/png", dataBase64: "AA==" }],
  deleteStoredFile: ["files/functions", SEMUA_KECUALI_ADMIN, { id: "f_x" }],
  // Cakupan per berkas diuji di operator-file-access dan peserta-file-access.
  getStoredFileUrl: ["files/functions", [TAMU], { id: "f_x" }],
  mutateModulServer: ["modul/functions", DI_LUAR_UJIAN, { action: "remove", payload: { id: "m1" } }],
  mutateTopikServer: ["modul/functions", DI_LUAR_UJIAN, { action: "remove", payload: { id: "t1" } }],
  mutateSoalServer: ["modul/functions", DI_LUAR_UJIAN, { action: "upsert", payload: soal }],
  importSoalServer: ["modul/functions", DI_LUAR_UJIAN, { soal: [{ ...soal, id: "baru" }] }],
  getModulsList: ["modul/functions", SEMUA_KECUALI_ADMIN],
  getTopiksList: ["modul/functions", SEMUA_KECUALI_ADMIN],
  getParticipantSesiStateServer: ["sesi/functions", [...BUKAN_PESERTA, "b"], (t) => ({ sesiId: t.sesiId })],
  saveParticipantSesiServer: ["sesi/functions", [...BUKAN_PESERTA, "b"], (t) => ({ sesiId: t.sesiId, action: "submit", jawaban: [] })],
  reportExamViolation: ["sesi/functions", [...BUKAN_PESERTA, "b"], (t) => ({ sesiId: t.sesiId })],
  createSesiServer: ["sesi/functions", BUKAN_PESERTA, { ujianId: "u1" }],
  mutateSesiServer: ["sesi/functions", DI_LUAR_UJIAN, (t) => ({ action: "remove", payload: { id: t.sesiId } })],
  deleteAllExamSessionsServer: ["sesi/functions", DI_LUAR_UJIAN, { ujianId: "u1" }],
  actionLiveSesiServer: ["sesi/functions", DI_LUAR_UJIAN, (t) => ({ sesiId: t.sesiId, action: "forceSubmit" })],
  getLiveOnlineSesis: ["sesi/functions", DI_LUAR_UJIAN],
  gradeEssayServer: ["sesi/grading", DI_LUAR_CAKUPAN,
    (t) => ({ sesiId: t.sesiId, soalId: "s1", skor: 1, catatan: "", sebelumnya: { skor: null, catatan: "" } })],
  getSoalTopikServer: ["snapshot/detail", DI_LUAR_UJIAN, { topikId: "t1" }],
  getSesiDetailServer: ["snapshot/detail", DI_LUAR_CAKUPAN, (t) => ({ sesiId: t.sesiId })],
  getSesiAnalisisServer: ["snapshot/detail", DI_LUAR_CAKUPAN, { ujianId: "u1" }],
  getPemakaianFileServer: ["snapshot/detail", [TAMU, "a", "korektor"]],
  getCbtSnapshot: ["snapshot/functions", [TAMU]],
  mutateUjianServer: ["ujian/functions", DI_LUAR_UJIAN, (t) => ({ action: "upsert", payload: paket(t) })],
  extendJadwalUjianServer: ["ujian/functions", DI_LUAR_UJIAN, { ujianId: "u1", newEndAt: waktu }],
  mutateTokenServer: ["ujian/functions", DI_LUAR_UJIAN, { action: "remove", payload: { id: "tk1" } }],
  generateExamTokensServer: ["ujian/functions", DI_LUAR_UJIAN, { ujianId: "u1", customKode: "BOCOR" }],
  deleteExamTokenServer: ["ujian/functions", DI_LUAR_UJIAN, { id: "tk1" }],
  claimExamToken: ["ujian/functions", BUKAN_PESERTA, { ujianId: "u1", kode: "RUANG1" }],
  fetchUjianByIdServer: ["ujian/functions", DI_LUAR_CAKUPAN, { id: "u1" }],
  ubahJadwalUjianServer: ["ujian/waktu", DI_LUAR_UJIAN, { ujianId: "u1", beginAt: waktu, endAt: waktu + 1, durasiMenit: 5, alasan: "x" }],
  beriWaktuKhususServer: ["ujian/waktu", DI_LUAR_UJIAN,
    { ujianId: "u1", pesertaIds: ["a"], alasan: "x", waktu: { jenis: "tambahan", menit: 5 } }],
  revokeUserSessionsServer: ["users/functions", SEMUA_KECUALI_ADMIN, { userId: "a" }],
  upsertUserServer: ["users/functions", SEMUA_KECUALI_ADMIN, user],
  patchUserTopikAccessServer: ["users/functions", SEMUA_KECUALI_ADMIN, { userId: "pengelola", topikIds: ["t2"], mode: "add" }],
  mutateUserServer: ["users/functions", SEMUA_KECUALI_ADMIN, { action: "remove", payload: { id: "korektor" } }],
  getUsersList: ["users/functions", SEMUA_KECUALI_ADMIN],
  // Isi daftar per cakupan diuji di daftar-peserta.
  getPesertaList: ["users/functions", [TAMU, "a", "korektor"]],
};

/** Menu yang harus terbuka agar pengelola mata kuliah itu sendiri boleh memakainya. */
const MENU = {
  getPesertaList: ["peserta"],
  listStoredFiles: ["files"], getPenyimpananServer: ["files"], uploadStoredFile: ["files"], getPemakaianFileServer: ["files"],
  mutateModulServer: ["modul"], mutateTopikServer: ["modul"], mutateSoalServer: ["modul"], importSoalServer: ["modul"],
  getSoalTopikServer: ["modul"],
  mutateSesiServer: ["ujian", "hasil"], deleteAllExamSessionsServer: ["ujian", "hasil"],
  actionLiveSesiServer: ["peserta", "ujian"], getLiveOnlineSesis: ["peserta", "ujian"],
  gradeEssayServer: ["hasil", "evaluasi"], getSesiDetailServer: ["hasil", "evaluasi"], getSesiAnalisisServer: ["laporan"],
  mutateUjianServer: ["ujian"], extendJadwalUjianServer: ["ujian"], mutateTokenServer: ["ujian"],
  generateExamTokensServer: ["ujian"], deleteExamTokenServer: ["ujian"],
  ubahJadwalUjianServer: ["ujian"], beriWaktuKhususServer: ["ujian"],
};
const MENU_PENGELOLA = ["dashboard", "peserta", "modul", "files", "ujian", "hasil", "evaluasi", "laporan", "leaderboard"];

async function siapkan() {
  const t = await examRuntime();
  const { prisma } = t;
  await t.addSoal("s1");
  await t.addUjian("u1", { topicSets: topicSets("t1", 1), tokenAktif: true });
  await prisma.user.create({
    data: { id: "luar", username: "luar", namaLengkap: "Bukan anggota", role: "mahasiswa", passwordHash: "x", createdAt: 1n },
  });
  await prisma.tokenUjian.create({ data: { id: "tk1", ujianId: "u1", kode: "RUANG1" } });
  await prisma.tokenClaim.create({ data: { id: "tc1", ujianId: "u1", pesertaId: "a", kode: "RUANG1", claimedAt: 1n } });
  const mulai = await t.as("a", t.server("sesi/functions").createSesiServer, { ujianId: "u1" });
  assert.equal(mulai.ok, true, mulai.error);
  t.sesiId = mulai.sesiId;
  t.ujian = t.mappers.mapUjian(await prisma.ujian.findUnique({ where: { id: "u1" } }));

  const http = {
    getCookie: () => undefined, setCookie() {}, deleteCookie() {}, setResponseHeader() {}, getRequestHeaders: () => new Headers(),
  };
  const modul = new Map();
  t.fungsi = (berkas, nama) => {
    if (!modul.has(berkas)) modul.set(berkas, t.server(berkas, { "@tanstack/react-start/server": http }));
    return modul.get(berkas)[nama];
  };
  t.isi = (nama) => {
    const isi = ATURAN[nama][2];
    return typeof isi === "function" ? isi(t) : isi;
  };
  t.panggil = async (oleh, nama) => {
    try {
      return await t.as(oleh, t.fungsi(ATURAN[nama][0], nama), t.isi(nama));
    } catch (error) {
      return { dilempar: error.message };
    }
  };
  t.peran = (menu) => prisma.appConfig.upsert({
    where: { id: "app" },
    update: { roleAccess: JSON.stringify({ admin_prodi: menu, evaluator: ["dashboard", "hasil", "evaluasi", "laporan", "leaderboard"] }) },
    create: { id: "app", roleAccess: JSON.stringify({ admin_prodi: menu, evaluator: ["dashboard", "hasil", "evaluasi", "laporan", "leaderboard"] }) },
  });
  await t.peran(MENU_PENGELOLA);
  /** Seluruh data selain log, untuk membuktikan permintaan yang ditolak tidak mengubah apa pun. */
  t.isiDatabase = async () => JSON.stringify(
    await Promise.all(["user", "ujian", "sesiUjian", "tokenUjian", "tokenClaim", "soal", "jawaban", "topik", "modul",
      "mataKuliah", "penawaranMataKuliah", "waktuKhusus", "appConfig"].map((tabel) => prisma[tabel].findMany())),
    (_, value) => (typeof value === "bigint" ? String(value) : value),
  );
  return t;
}

// Alasan lain, misalnya isi yang tidak valid, tidak membuktikan aksesnya diperiksa.
const TOLAK = /Forbidden|Evaluator hanya dapat|Unauthorized|akses|Hanya Super Admin|tidak terdaftar|login Anda telah berakhir/i;
const tertolak = (hasil) =>
  hasil === null || (Array.isArray(hasil) && hasil.length === 0) || TOLAK.test(hasil?.dilempar ?? (hasil?.ok === false ? hasil.error : ""));

test("every server function is listed with who must be refused", () => {
  const ada = readdirSync(ROOT, { recursive: true })
    .filter((file) => /\.tsx?$/.test(file))
    .flatMap((file) => [...readFileSync(new URL(file, ROOT), "utf8").matchAll(/const (\w+) = createServerFn\(/g)].map((m) => m[1]));
  assert.ok(ada.length > 50);
  assert.deepEqual(ada.sort(), [...PUBLIK, ...Object.keys(ATURAN)].sort());
});

test("nobody outside the allowed roles and scope gets through, and nothing changes", async () => {
  const t = await siapkan();
  try {
    const sebelum = await t.isiDatabase();
    const lolos = [];
    for (const [nama, [, ditolak]] of Object.entries(ATURAN)) {
      for (const oleh of ditolak) {
        const hasil = await t.panggil(oleh, nama);
        if (!tertolak(hasil)) lolos.push(`${nama} oleh ${oleh}: ${JSON.stringify(hasil)?.slice(0, 160)}`);
      }
    }
    assert.deepEqual(lolos, []);
    assert.equal(await t.isiDatabase(), sebelum);
  } finally {
    await t.close();
  }
});

test("a closed menu closes its functions for the course's own manager too", async () => {
  const t = await siapkan();
  try {
    const sebelum = await t.isiDatabase().then(JSON.parse);
    for (const [nama, menu] of Object.entries(MENU)) {
      await t.peran(MENU_PENGELOLA.filter((key) => !menu.includes(key)));
      const hasil = await t.panggil("pengelola", nama);
      assert.ok(tertolak(hasil), `${nama} tanpa menu ${menu}: ${JSON.stringify(hasil)?.slice(0, 160)}`);
    }
    await t.peran(MENU_PENGELOLA);
    assert.deepEqual(JSON.parse(await t.isiDatabase()), sebelum);
    // Dengan menunya, fungsi yang sama terbuka.
    assert.equal((await t.panggil("pengelola", "getLiveOnlineSesis")).length, 1);
    assert.equal((await t.panggil("pengelola", "generateExamTokensServer")).ok, true);
    assert.equal((await t.panggil("pengelola", "deleteExamTokenServer")).ok, true);
    assert.equal((await t.panggil("pengelola", "deleteAllExamSessionsServer")).ok, true);
  } finally {
    await t.close();
  }
});

test("token codes reach only the staff who manage them", async () => {
  const t = await siapkan();
  try {
    const { buildSnapshotForUser } = t.server("repos/snapshot");
    const token = async (id) => {
      const snapshot = await buildSnapshotForUser(await t.prisma.user.findUnique({ where: { id } }));
      assert.equal(JSON.stringify(snapshot).includes("RUANG1"), snapshot.token.length > 0, id);
      return snapshot.token.length;
    };
    assert.deepEqual([await token("admin"), await token("pengelola")], [1, 1]);
    assert.deepEqual([await token("korektor"), await token("lain"), await token("a")], [0, 0, 0]);
    await t.peran(MENU_PENGELOLA.filter((key) => key !== "ujian"));
    assert.equal(await token("pengelola"), 0);
  } finally {
    await t.close();
  }
});
