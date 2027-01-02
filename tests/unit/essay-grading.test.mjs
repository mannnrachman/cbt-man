/**
 * Penilaian esai dan nilai sementara, memakai handler asli pada database sementara
 *.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { createServerFn, database, load, runtime } from "../helpers/security-runtime.mjs";

const scoring = load("src/lib/cbt/scoring.ts");

const pilihan = (id) => ({
  id, topikId: "t1", detail: `Soal ${id}`, tipe: "pg", kesulitan: "mudah", audioPlayOnce: false,
  pembahasan: "", createdAt: 1,
  jawaban: [{ id: `${id}-a`, detail: "A", benar: true }, { id: `${id}-b`, detail: "B", benar: false }],
});
const esai = (id) => ({ ...pilihan(id), tipe: "essay", jawaban: [] });
const SOAL = [pilihan("p1"), pilihan("p2"), pilihan("p3"), esai("e1"), esai("e2")];
const RAHASIA = "isi jawaban peserta yang rahasia";

/** 3 pilihan ganda benar dan 2 esai belum dinilai: 30 dari 50, soal hanya ada di salinan sesi. */
function jawabanAwal() {
  return [
    ...["p1", "p2", "p3"].map((id) => ({ soalId: id, jawabanIds: [`${id}-a`], jawabanEssay: "", ragu: false, skor: 10 })),
    ...["e1", "e2"].map((id) => ({ soalId: id, jawabanIds: [], jawabanEssay: RAHASIA, ragu: false })),
  ];
}

async function seed(prisma, overrides = {}) {
  await prisma.mataKuliah.create({ data: { id: "mk1", nama: "MK 1", kode: "MK1" } });
  await prisma.mataKuliah.create({ data: { id: "mk2", nama: "MK 2", kode: "MK2" } });
  const user = (id, role, mataKuliahIds = []) => prisma.user.create({
    data: { id, username: id, passwordHash: "x", namaLengkap: id, role, mataKuliahIds: JSON.stringify(mataKuliahIds), createdAt: 1n },
  });
  await user("admin", "super_admin");
  await user("pengelola", "admin_prodi", ["mk1"]);
  await user("evaluator", "evaluator", ["mk1"]);
  await user("pengelola-lain", "admin_prodi", ["mk2"]);
  await user("mhs", "mahasiswa");
  await prisma.appConfig.create({
    data: { id: "app", roleAccess: JSON.stringify({ evaluator: ["evaluasi"], admin_prodi: ["evaluasi"] }) },
  });
  await prisma.ujian.create({
    data: {
      id: "u1", nama: "Ujian 1", status: "published", durasiMenit: 30, poinBenar: 10,
      mataKuliahId: "mk1", createdBy: "admin", createdAt: 1n, ...overrides.ujian,
    },
  });
  await prisma.sesiUjian.create({
    data: {
      id: "s1", ujianId: "u1", pesertaId: "mhs", status: "selesai", mulaiAt: 1n, selesaiAt: 2n, createdAt: 1n,
      soalIds: JSON.stringify(SOAL.map((s) => s.id)), soalSnapshot: JSON.stringify(SOAL),
      jawaban: JSON.stringify(jawabanAwal()), skorTotal: 30, maxSkor: 50, ...overrides.sesi,
    },
  });
}

async function withDb(t, overrides) {
  const db = database();
  t.after(() => db.close());
  await seed(db.prisma, overrides);
  return db.prisma;
}

async function sesiRow(prisma) {
  const row = await prisma.sesiUjian.findUnique({ where: { id: "s1" } });
  return { ...row, jawaban: JSON.parse(row.jawaban) };
}

function deps(prisma, callerId) {
  const rt = runtime(prisma, () => callerId);
  return {
    "@tanstack/react-start": { createServerFn },
    "@tanstack/start-server-core": { getRequestIP: () => "127.0.0.1", setResponseHeader() {} },
    "../db/prisma": { prisma }, "../db/auth": rt.auth, "../db/audit": rt.audit, "../db/json": rt.json,
    "../db/session": {}, "../repos/mappers": rt.mappers,
    "@/lib/cbt/types": rt.types, "@/lib/cbt/roles": rt.roles, "@/lib/cbt/scoring": scoring,
    "@/lib/cbt/cidr": {}, "@/lib/cbt/session-answers": {}, "@/lib/cbt/storage": {},
  };
}

test("mutasi sesi generik tidak dapat mengubah nilai atau catatan", async (t) => {
  const prisma = await withDb(t);
  const { mutateSesiServer } = load("src/lib/server/sesi/functions.ts", deps(prisma, "admin"));
  const mapped = runtime(prisma, () => "admin").mappers.mapSesi(await prisma.sesiUjian.findUnique({ where: { id: "s1" } }));
  mapped.jawaban[3].skor = 999;
  mapped.jawaban[3].catatanGrader = "dari klien";
  const payload = JSON.parse(JSON.stringify(mapped));
  for (const data of [{ action: "upsert", payload }, { action: "bulkSet", payload: [payload] }]) {
    await mutateSesiServer({ data }).catch(() => undefined);
    const row = await sesiRow(prisma);
    assert.equal(row.skorTotal, 30);
    assert.equal(row.jawaban[3].skor, undefined);
    assert.equal(row.jawaban[3].catatanGrader, undefined);
  }
});

async function grader(prisma, callerId) {
  const { gradeEssayServer } = load("src/lib/server/sesi/grading.ts", deps(prisma, callerId));
  return (soalId, skor, { catatan = "", lama = null, lamaCatatan = "" } = {}) =>
    gradeEssayServer({
      data: { sesiId: "s1", soalId, skor, catatan, sebelumnya: { skor: lama, catatan: lamaCatatan } },
    });
}

test("dua penilai menilai esai berbeda bersamaan: kedua nilai tersimpan", async (t) => {
  const prisma = await withDb(t);
  const [pengelola, evaluator] = [await grader(prisma, "pengelola"), await grader(prisma, "evaluator")];
  const hasil = await Promise.all([pengelola("e1", 9, { catatan: "bagus" }), evaluator("e2", 8)]);
  assert.equal(hasil.every((item) => item.ok), true);
  const row = await sesiRow(prisma);
  assert.equal(row.skorTotal, 47);
  assert.equal(row.maxSkor, 50);
  assert.equal(row.jawaban[3].skor, 9);
  assert.equal(row.jawaban[3].catatanGrader, "bagus");
  assert.equal(row.jawaban[3].jawabanEssay, RAHASIA);
  assert.equal(row.jawaban[4].skor, 8);
  assert.ok(row.gradedAt);
});

test("dua penilai menilai esai yang sama: yang kedua ditolak dengan nilai terbaru", async (t) => {
  const prisma = await withDb(t);
  const [pengelola, evaluator] = [await grader(prisma, "pengelola"), await grader(prisma, "evaluator")];
  assert.equal((await pengelola("e1", 9)).ok, true);

  const konflik = await evaluator("e1", 2);
  assert.equal(konflik.ok, false);
  assert.match(konflik.error, /Nilai terbaru: 9/);
  assert.equal(konflik.sesi.nilai[3].skor, 9);
  assert.equal(konflik.sesi.skorTotal, 39);
  assert.equal((await sesiRow(prisma)).jawaban[3].skor, 9);

  // Catatan yang berubah juga dihitung sebagai perubahan.
  assert.equal((await pengelola("e1", 9, { lama: 9, catatan: "revisi" })).ok, true);
  assert.equal((await evaluator("e1", 5, { lama: 9 })).ok, false);
  assert.equal((await evaluator("e1", 5, { lama: 9, lamaCatatan: "revisi" })).ok, true);
  const row = await sesiRow(prisma);
  assert.equal(row.skorTotal, 35);
  assert.equal(row.gradedBy, "evaluator");
});

test("nilai di luar batas, bukan esai, atau sesi belum selesai ditolak", async (t) => {
  const prisma = await withDb(t);
  const admin = await grader(prisma, "admin");
  for (const skor of [999, -50, 10.01]) {
    const hasil = await admin("e1", skor);
    assert.equal(hasil.ok, false);
    assert.equal(hasil.error, "Nilai harus berupa angka 0 sampai 10.");
  }
  for (const skor of [Number.NaN, Number.POSITIVE_INFINITY, "5"]) await assert.rejects(admin("e1", skor));
  for (const soalId of ["p1", "tidak-ada"]) assert.match((await admin(soalId, 5)).error, /bukan esai/);
  assert.equal((await sesiRow(prisma)).skorTotal, 30);

  await prisma.sesiUjian.update({ where: { id: "s1" }, data: { status: "sedang" } });
  assert.match((await admin("e1", 5)).error, /belum selesai/);
  assert.equal(await prisma.auditLog.count(), 0);

  await prisma.sesiUjian.update({ where: { id: "s1" }, data: { status: "selesai" } });
  for (const [soalId, skor] of [["e1", 0], ["e2", 10]]) assert.equal((await admin(soalId, skor)).ok, true);
  assert.equal((await sesiRow(prisma)).skorTotal, 40);
});

test("penilaian memeriksa login, role, menu, dan scope", async (t) => {
  const prisma = await withDb(t);
  const anonim = await (await grader(prisma, "tidak-login"))("e1", 5);
  assert.equal(anonim.ok, false);
  assert.match(anonim.error, /login Anda telah berakhir/);
  for (const id of ["mhs", "pengelola-lain"]) {
    assert.match((await (await grader(prisma, id))("e1", 5)).error, /tidak memiliki akses/);
  }
  await prisma.appConfig.update({
    where: { id: "app" },
    data: { roleAccess: JSON.stringify({ evaluator: ["dashboard"], admin_prodi: ["evaluasi"] }) },
  });
  assert.match((await (await grader(prisma, "evaluator"))("e1", 5)).error, /tidak memiliki akses/);
  assert.equal((await sesiRow(prisma)).skorTotal, 30);
  assert.equal((await (await grader(prisma, "pengelola"))("e1", 5)).ok, true);
});

test("audit penilaian memuat nilai lama dan baru tanpa isi jawaban atau catatan", async (t) => {
  const prisma = await withDb(t);
  const pengelola = await grader(prisma, "pengelola");
  await pengelola("e1", 4);
  await pengelola("e1", 6, { lama: 4, catatan: "catatan privat" });
  const logs = await prisma.auditLog.findMany({ orderBy: { createdAt: "asc" } });
  assert.equal(logs.length, 2);
  const details = logs.map((log) => JSON.parse(log.details)).sort((a, b) => a.skorBaru - b.skorBaru);
  assert.deepEqual(details, [
    { ujianId: "u1", soalId: "e1", skorLama: null, skorBaru: 4 },
    { ujianId: "u1", soalId: "e1", skorLama: 4, skorBaru: 6 },
  ]);
  assert.equal(logs.every((log) => log.action === "sesi.gradeEssay" && log.entityId === "s1" && log.userId === "pengelola"), true);
});

test("penilaian dibatalkan bila audit tidak dapat disimpan", async (t) => {
  const prisma = await withDb(t);
  const dependencies = deps(prisma, "admin");
  dependencies["../db/audit"] = { writeAuditLog: async () => ({ ok: false, error: "penuh" }) };
  const { gradeEssayServer } = load("src/lib/server/sesi/grading.ts", dependencies);
  const hasil = await gradeEssayServer({
    data: { sesiId: "s1", soalId: "e1", skor: 5, catatan: "", sebelumnya: { skor: null, catatan: "" } },
  });
  assert.equal(hasil.ok, false);
  assert.equal((await sesiRow(prisma)).skorTotal, 30);
});

test("sesi lama tanpa salinan memakai soal di bank", async (t) => {
  const prisma = await withDb(t, { sesi: { soalSnapshot: "[]" } });
  await prisma.modul.create({ data: { id: "m1", nama: "M" } });
  await prisma.topik.create({ data: { id: "t1", modulId: "m1", nama: "T" } });
  await prisma.soal.create({ data: { id: "e1", topikId: "t1", detail: "Esai", tipe: "essay", kesulitan: "mudah", createdAt: 1n } });
  const admin = await grader(prisma, "admin");
  assert.equal((await admin("e1", 5)).ok, true);
  assert.equal((await admin("e2", 5)).ok, false);
  const row = await sesiRow(prisma);
  assert.equal(row.skorTotal, 35);
  assert.equal(row.maxSkor, 50);
});

test("esai dihitung dari salinan sesi walau soalnya berubah atau hilang dari bank", () => {
  const sesi = { soalSnapshot: SOAL, jawaban: jawabanAwal() };
  assert.equal(scoring.hitungEsaiBelumDinilai(sesi, () => undefined), 2);
  assert.equal(scoring.hitungEsaiBelumDinilai(sesi, (id) => pilihan(id)), 2);
  const bank = new Map(SOAL.map((s) => [s.id, s]));
  assert.equal(scoring.hitungEsaiBelumDinilai({ ...sesi, soalSnapshot: [] }, (id) => bank.get(id)), 2);
  // Sesi lama tanpa salinan: soal yang sudah dihapus dan belum bernilai tidak boleh dianggap final.
  const dinilai = jawabanAwal().map((j) => (bank.get(j.soalId)?.tipe === "essay" ? j : { ...j, skor: 1 }));
  assert.equal(scoring.hitungEsaiBelumDinilai({ soalSnapshot: [], jawaban: dinilai }, () => undefined), 2);
});

test("peserta menerima jumlah benar dari server tanpa kunci jawaban", async (t) => {
  const prisma = await withDb(t);
  await prisma.unitAkademik.create({ data: { id: "prodi", nama: "Prodi", tipe: "prodi" } });
  await prisma.user.update({ where: { id: "mhs" }, data: { unitId: "prodi" } });
  await prisma.ujian.update({ where: { id: "u1" }, data: { groupIds: '["prodi"]' } });
  const rt = runtime(prisma, () => "mhs");
  const { buildSnapshotForUser } = load("src/lib/server/repos/snapshot.ts", {
    "@/lib/server/db/prisma": { prisma }, "@/lib/server/db/json": rt.json,
    "@/lib/cbt/session-answers": load("src/lib/cbt/session-answers.ts", {
      "./state-machines.ts": load("src/lib/cbt/state-machines.ts", {
        "./availability.ts": load("src/lib/cbt/availability.ts"),
      }),
    }),
    "@/lib/cbt/ujian-scope": rt.scope, "@/lib/cbt/roles": rt.roles, "@/lib/cbt/scoring": scoring, "./mappers": rt.mappers,
  });
  const snapshot = async () => buildSnapshotForUser(await prisma.user.findUnique({ where: { id: "mhs" } }));

  const detailTertutup = await snapshot();
  const [sesi] = detailTertutup.sesi;
  assert.equal(sesi.jumlahBenar, 3);
  assert.equal(sesi.esaiBelumDinilai, 2);
  assert.equal(sesi.soalSnapshot.length, 0);
  assert.equal(sesi.jawaban.some((j) => "skor" in j), false);
  assert.equal(detailTertutup.soal.some((s) => s.jawaban.some((j) => j.benar)), false);

  // Lembar kosong tidak pernah dihitung benar.
  await prisma.sesiUjian.update({
    where: { id: "s1" },
    data: { jawaban: JSON.stringify(jawabanAwal().map((j) => ({ ...j, jawabanIds: [] }))) },
  });
  assert.equal((await snapshot()).sesi[0].jumlahBenar, 0);

  await prisma.ujian.update({ where: { id: "u1" }, data: { showResult: false } });
  const [tersembunyi] = (await snapshot()).sesi;
  assert.equal(tersembunyi.jumlahBenar, undefined);
  assert.equal(tersembunyi.esaiBelumDinilai, undefined);
});

test("nilai sementara berada di bawah semua nilai final pada peringkat", () => {
  const item = (id, skorTotal, menunggu, selesaiAt) => ({ id, skorTotal, menunggu, mulaiAt: 0, selesaiAt });
  const urut = scoring.urutkanPeringkat([
    item("sementara", 90, 1, 1), item("lambat", 40, 0, 9), item("cepat", 40, 0, 2), item("teratas", 50, 0, 9),
  ]);
  assert.equal(urut.map((x) => x.id).join(), "teratas,cepat,lambat,sementara");
  assert.equal(scoring.statusNilai(2), "Menunggu penilaian (2 esai)");
  assert.equal(scoring.statusNilai(0), "Final");
});
