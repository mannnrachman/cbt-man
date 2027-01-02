/**
 * Data umum staf hanya memuat ringkasan; salinan soal dan jawaban diambil per sesi, ujian, atau topik
 * dengan cakupan yang sama. Memakai handler asli pada database sementara.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { examRuntime, topicSets } from "../helpers/exam-runtime.mjs";
import { load } from "../helpers/security-runtime.mjs";

const ESAI_RAHASIA = "isi esai peserta";
const plain = (value) => JSON.parse(JSON.stringify(value));

const pilihan = (id, detail = `Soal ${id}`) => ({
  id, topikId: "t1", detail, tipe: "pg", kesulitan: "mudah", audioPlayOnce: false, pembahasan: "", createdAt: 1,
  jawaban: [{ id: `${id}-a`, detail: "A", benar: true }, { id: `${id}-b`, detail: "B", benar: false }],
});
const esai = (id, detail) => ({ ...pilihan(id, detail), tipe: "essay", jawaban: [] });
const jawab = (soal) => soal.map((s) => s.tipe === "essay"
  ? { soalId: s.id, jawabanIds: [], jawabanEssay: ESAI_RAHASIA, ragu: false }
  : { soalId: s.id, jawabanIds: [`${s.id}-a`], jawabanEssay: "", ragu: false, skor: 10 });

async function setup(t) {
  const r = await examRuntime();
  t.after(() => r.close());
  await r.prisma.appConfig.create({
    data: { id: "app", roleAccess: JSON.stringify({ admin_prodi: ["modul", "files", "evaluasi", "laporan"], evaluator: ["evaluasi", "laporan"] }) },
  });
  const { buildSnapshotForUser } = r.server("repos/snapshot");
  return {
    ...r,
    detail: r.server("snapshot/detail"),
    view: async (id) => plain(await buildSnapshotForUser(await r.prisma.user.findUnique({ where: { id } }))),
    addSesi: async (id, ujianId, soal, extra = {}) => {
      await r.prisma.user.upsert({
        where: { id: `p-${id}` }, update: {},
        create: { id: `p-${id}`, username: `p-${id}`, namaLengkap: id, role: "mahasiswa", passwordHash: "x", createdAt: 1n },
      });
      return r.prisma.sesiUjian.create({
        data: {
          id, ujianId, pesertaId: `p-${id}`, status: "selesai", skorTotal: 10, maxSkor: 20, createdAt: 1n,
          soalIds: JSON.stringify(soal.map((s) => s.id)), soalSnapshot: JSON.stringify(soal),
          jawaban: JSON.stringify(jawab(soal)), ...extra,
        },
      });
    },
  };
}

test("ukuran snapshot staf tidak bergantung pada isi soal, salinan soal, dan jawaban", async (t) => {
  const { view, addSesi, addSoal, addUjian, prisma } = await setup(t);
  await addUjian("u1");
  await addSoal("bank");
  const ukuran = async () => {
    const hasil = {};
    for (const id of ["admin", "pengelola"]) hasil[id] = JSON.stringify(await view(id)).length;
    return hasil;
  };
  const kosong = await ukuran();
  const soal = Array.from({ length: 40 }, (_, i) => (i < 4 ? esai : pilihan)(`q${i}`, "x".repeat(1_000)));
  for (let i = 0; i < 20; i++) await addSesi(`s${i}`, "u1", soal);
  const terisi = await ukuran();
  for (const id of ["admin", "pengelola"]) {
    const perSesi = (terisi[id] - kosong[id]) / 20;
    assert.ok(perSesi < 800, `${id}: ${perSesi} byte per sesi beserta pesertanya`);
  }

  const besar = "y".repeat(50_000);
  await prisma.soal.update({ where: { id: "bank" }, data: { detail: besar, pembahasan: besar } });
  await prisma.sesiUjian.updateMany({
    data: { soalSnapshot: JSON.stringify([...soal, pilihan("lagi", besar)]), jawabanOrder: JSON.stringify({ q1: [besar] }) },
  });
  assert.deepEqual(await ukuran(), terisi);
  const { sesi, soal: daftarSoal } = await view("pengelola");
  assert.equal(sesi.length, 20);
  for (const kolom of ["soalIds", "soalSnapshot", "jawabanOrder", "jawaban"]) assert.ok(!(kolom in sesi[0]), kolom);
  assert.deepEqual(Object.keys(daftarSoal[0]).sort(), ["createdAt", "id", "topikId"]);
});

test("jumlah esai pada ringkasan mengikuti penilaian, termasuk sesi lama tanpa salinan soal", async (t) => {
  const r = await setup(t);
  await r.addUjian("u1");
  await r.addSesi("baru", "u1", [pilihan("p1"), esai("e1"), esai("e2")]);
  await r.addSoal("lama-esai", { tipe: "essay", jawaban: [] });
  await r.addSesi("lama", "u1", [esai("lama-esai")], { soalSnapshot: "[]" });
  const jumlah = async (id) => {
    const { jumlahEsai, esaiBelumDinilai } = (await r.view("pengelola")).sesi.find((s) => s.id === id);
    return [jumlahEsai, esaiBelumDinilai];
  };
  assert.deepEqual(await jumlah("baru"), [2, 2]);
  assert.deepEqual(await jumlah("lama"), [1, 1]);

  const { gradeEssayServer } = r.server("sesi/grading");
  const nilai = (sesiId, soalId) => r.as("pengelola", gradeEssayServer, {
    sesiId, soalId, skor: 5, catatan: "", sebelumnya: { skor: null, catatan: "" },
  });
  assert.equal((await nilai("baru", "e1")).ok, true);
  assert.deepEqual(await jumlah("baru"), [2, 1]);
  assert.equal((await nilai("baru", "e2")).ok, true);
  assert.deepEqual(await jumlah("baru"), [2, 0]);
  assert.equal((await nilai("lama", "lama-esai")).ok, true);
  assert.deepEqual(await jumlah("lama"), [1, 0]);

  const { sesi } = await r.as("pengelola", r.detail.getSesiDetailServer, { sesiId: "lama" });
  assert.equal(sesi.soalSnapshot[0].detail, "<p>Soal lama-esai</p>");
  assert.deepEqual([sesi.jumlahEsai, sesi.esaiBelumDinilai], [1, 0]);
});

test("isi sesi, analisis, soal, dan pemakaian file ditolak di luar cakupan atau tanpa menu", async (t) => {
  const r = await setup(t);
  await r.addUjian("u1");
  // Satu topik pengelola ada di ujian ini, tetapi mata kuliahnya milik pengelola lain.
  await r.addUjian("campur", {
    mataKuliahId: "mk2", penawaranId: "o2",
    topicSets: JSON.stringify([...JSON.parse(topicSets("t1", 1)), ...JSON.parse(topicSets("t2", 1))]),
  });
  await r.addSoal("s1", { detail: '<img src="file://f_satu"> <img src="file://f_satu">', audioFileId: "f_audio" });
  await r.addSoal("s2", { topikId: "t2", pembahasan: '<img src="file://f_dua">' });
  await r.addSesi("se1", "u1", [pilihan("p1")]);
  await r.addSesi("se2", "campur", [pilihan("p1")]);

  const { getSesiDetailServer, getSesiAnalisisServer, getSoalTopikServer, getPemakaianFileServer } = r.detail;
  const ok = async (id, fn, data) => {
    const hasil = await r.as(id, fn, data);
    if (!hasil.ok) assert.deepEqual(Object.keys(hasil).sort(), ["error", "ok"]);
    return hasil.ok;
  };
  const sesi = { sesiId: "se1" };
  const ujian = { ujianId: "u1" };
  const topik = { topikId: "t1" };
  for (const [siapa, detail, analisis, soal, file] of [
    ["admin", true, true, true, true],
    ["pengelola", true, true, true, true],
    ["lain", false, false, false, true],
    ["korektor", true, true, false, false],
    ["p-se1", false, false, false, false],
    ["tanpa-login", false, false, false, false],
  ]) {
    assert.deepEqual([
      await ok(siapa, getSesiDetailServer, sesi), await ok(siapa, getSesiAnalisisServer, ujian),
      await ok(siapa, getSoalTopikServer, topik), await ok(siapa, getPemakaianFileServer),
    ], [detail, analisis, soal, file], siapa);
  }

  // Aturan yang sama dengan snapshot: ujian campuran terlihat, isinya tidak.
  const snapshot = await r.view("pengelola");
  assert.ok(snapshot.ujian.some((u) => u.id === "campur"));
  assert.deepEqual(snapshot.sesi.map((s) => s.id), ["se1"]);
  assert.equal(await ok("pengelola", getSesiDetailServer, { sesiId: "se2" }), false);
  assert.equal(await ok("pengelola", getSesiAnalisisServer, { ujianId: "campur" }), false);
  const pesan = async (sesiId) => (await r.as("pengelola", getSesiDetailServer, { sesiId })).error;
  assert.equal(await pesan("se2"), await pesan("tidak-ada"));

  const pemakaian = async (id) => plain((await r.as(id, getPemakaianFileServer)).pemakaian);
  assert.deepEqual(await pemakaian("admin"), { f_satu: 2, f_audio: 1, f_dua: 1 });
  assert.deepEqual(await pemakaian("pengelola"), { f_satu: 2, f_audio: 1 });
  assert.deepEqual(await pemakaian("lain"), { f_dua: 1 });
  // Salinan ujian: soal yang sama tidak dihitung dua kali, soal yang sudah tidak ada di bank tetap dihitung.
  const beku = (id) => ({ id, detail: '<img src="file://f_satu">', jawaban: [] });
  await r.prisma.ujian.update({ where: { id: "u1" }, data: { soalBeku: JSON.stringify([beku("s1"), beku("sudah-dihapus")]) } });
  assert.deepEqual(await pemakaian("pengelola"), { f_satu: 3, f_audio: 1 });

  await r.prisma.appConfig.update({ where: { id: "app" }, data: { roleAccess: '{"admin_prodi":["dashboard"]}' } });
  for (const [fn, data] of [[getSesiDetailServer, sesi], [getSesiAnalisisServer, ujian], [getSoalTopikServer, topik], [getPemakaianFileServer]]) {
    assert.equal(await ok("pengelola", fn, data), false);
  }
});

test("analisis mengambil semua sesi bertahap dan mengirim tiap versi soal sekali", async (t) => {
  const r = await setup(t);
  await r.addUjian("u1");
  const lama = [pilihan("p1", "versi lama"), esai("e1")];
  const baru = [pilihan("p1", "versi baru"), esai("e1")];
  for (let i = 0; i < 120; i++) {
    await r.addSesi(`s${String(i).padStart(3, "0")}`, "u1", i < 60 ? lama : baru, { createdAt: BigInt(1000 - i) });
  }
  await r.addSesi("berjalan", "u1", lama, { status: "sedang" });

  let panggilan = 0;
  let gagalPada = Infinity;
  const client = load("src/lib/cbt/detail.ts", {
    "@tanstack/react-query": {},
    "@/lib/server/snapshot/detail": {
      getSesiAnalisisServer: async ({ data }) => {
        if (++panggilan === gagalPada) throw new Error("TypeError: internal");
        const bagian = await r.as("pengelola", r.detail.getSesiAnalisisServer, data);
        assert.ok(bagian.sesi.length <= 50);
        assert.ok(bagian.soal.length <= 3);
        assert.ok(!JSON.stringify(bagian).includes(ESAI_RAHASIA));
        return bagian;
      },
    },
  }, { console: { error() {} } });

  const sesi = await client.muatSesiAnalisis("u1");
  assert.equal(panggilan, 3);
  assert.equal(new Set(sesi.map((s) => s.id)).size, 120);
  assert.equal(sesi[0].id, "s119");
  assert.equal(sesi[0].esaiBelumDinilai, 1);
  const { analisisButir } = load("src/lib/cbt/analisis.ts");
  const { soalSesi } = load("src/lib/cbt/scoring.ts");
  const [butir] = analisisButir(sesi, (s) => soalSesi(s, () => undefined));
  assert.deepEqual([butir.jumlahMengerjakan, butir.jumlahBenar, butir.soal.detail], [120, 120, "versi baru"]);

  // Bagian yang gagal tidak pernah menjadi analisis sebagian, dan galat mentah tidak ditampilkan.
  [panggilan, gagalPada] = [0, 2];
  await assert.rejects(client.muatSesiAnalisis("u1"), /Data gagal dimuat\. Periksa koneksi/);
});

test("mematikan menu Hasil dan Laporan menutup datanya di server", async (t) => {
  const r = await setup(t);
  await r.addUjian("u1");
  await r.addSesi("se1", "u1", [esai("e1")]);
  const { gradeEssayServer } = r.server("sesi/grading");
  const akses = async (menu) => {
    await r.prisma.appConfig.update({ where: { id: "app" }, data: { roleAccess: JSON.stringify({ admin_prodi: menu }) } });
    const { sesi } = await r.view("pengelola");
    const lama = JSON.parse((await r.prisma.sesiUjian.findUnique({ where: { id: "se1" } })).jawaban)[0];
    return {
      lembar: (await r.as("pengelola", r.detail.getSesiDetailServer, { sesiId: "se1" })).ok,
      menilai: (await r.as("pengelola", gradeEssayServer, {
        sesiId: "se1", soalId: "e1", skor: 5, catatan: "",
        sebelumnya: { skor: lama.skor ?? null, catatan: lama.catatanGrader ?? "" },
      })).ok,
      analisis: (await r.as("pengelola", r.detail.getSesiAnalisisServer, { ujianId: "u1" })).ok,
      nilai: "skorTotal" in sesi[0],
    };
  };
  assert.deepEqual(await akses(["hasil"]), { lembar: true, menilai: true, analisis: false, nilai: true });
  assert.deepEqual(await akses(["laporan"]), { lembar: false, menilai: false, analisis: true, nilai: true });
  assert.deepEqual(await akses(["evaluasi"]), { lembar: true, menilai: true, analisis: false, nilai: true });
  assert.deepEqual(await akses(["ujian", "leaderboard"]), { lembar: false, menilai: false, analisis: false, nilai: true });
  assert.deepEqual(await akses(["dashboard"]), { lembar: false, menilai: false, analisis: false, nilai: false });
});
