// Soal beku sejak sesi pertama, dan waktu khusus per peserta.
import assert from "node:assert/strict";
import test from "node:test";
import { jadwalPribadi } from "../../src/lib/cbt/availability.ts";
import { examRuntime, HOUR, topicSets } from "../helpers/exam-runtime.mjs";

const MENIT = 60_000;
const DEKAT = 5_000;
const dekat = (actual, expected, message) =>
  assert.ok(Math.abs(Number(actual) - expected) < DEKAT, `${message ?? ""} ${Number(actual) - expected} ms`);

function scenario(name, run) {
  test(name, async () => {
    const rt = await examRuntime();
    const { prisma, as } = rt;
    const sesi = rt.server("sesi/functions");
    const ujian = rt.server("ujian/functions");
    const waktu = rt.server("ujian/waktu");
    const bank = rt.server("modul/functions");
    const snapshot = rt.server("repos/snapshot");
    const t = {
      ...rt, sesi, ujian, waktu, bank,
      mulai: (id, ujianId = "u1") => as(id, sesi.createSesiServer, { ujianId }),
      row: (pesertaId, ujianId = "u1") => prisma.sesiUjian.findUnique({ where: { ujianId_pesertaId: { ujianId, pesertaId } } }),
      view: async (id) => snapshot.buildSnapshotForUser(await prisma.user.findUnique({ where: { id } })),
      beku: async (id = "u1") =>
        JSON.parse((await prisma.ujian.findUnique({ where: { id }, select: { soalBeku: true } })).soalBeku),
      jadwal: (beginAt, endAt, extra = {}) =>
        prisma.ujian.update({ where: { id: "u1" }, data: { beginAt: BigInt(beginAt), endAt: BigInt(endAt), ...extra } }),
      kirim: async (id, action, pilihan, extra = {}) => {
        const row = await t.row(id);
        const jawaban = JSON.parse(row.jawaban).map((j) => ({
          soalId: j.soalId, jawabanIds: pilihan ? [`${j.soalId}-${pilihan}`] : [], jawabanEssay: "", ragu: false,
        }));
        return as(id, sesi.saveParticipantSesiServer, { sesiId: row.id, action, jawaban, ...extra });
      },
      perpanjang: (newEndAt, extra = {}) =>
        as("pengelola", ujian.extendJadwalUjianServer, { ujianId: "u1", newEndAt, alasan: "Listrik padam", ...extra }),
      khusus: (pesertaIds, isi, { oleh = "pengelola", ...extra } = {}) =>
        as(oleh, waktu.beriWaktuKhususServer, { ujianId: "u1", pesertaIds, alasan: "Sakit", waktu: isi, ...extra }),
      menit: (pesertaIds, menit, extra) => t.khusus(pesertaIds, { jenis: "tambahan", menit }, extra),
      jam: (pesertaIds, beginAt, endAt, extra) => t.khusus(pesertaIds, { jenis: "jamMasuk", beginAt, endAt }, extra),
      log: (action) => prisma.auditLog.findMany({ where: { action } }),
    };
    try {
      await rt.addSoal("s1");
      await rt.addSoal("s2");
      await rt.addUjian("u1", { topicSets: topicSets("t1", 2) });
      await run(t);
    } finally {
      await rt.close();
    }
  });
}
const berhasil = (result) => assert.equal(result.ok, true, result.error);
const ditolak = (result, pattern) => {
  assert.equal(result.ok, false);
  assert.match(result.error, pattern);
};
const soalBaru = (id, kunci) => ({
  id, topikId: "t1", detail: "<p>Diubah</p>", tipe: "pg", kesulitan: "sedang", audioPlayOnce: false, pembahasan: "",
  createdAt: 1, jawaban: ["x", "y"].map((k) => ({ id: `${id}-${k}`, detail: k, benar: k === kunci })),
});

test("the personal schedule only ever adds to the general one", () => {
  const umum = { beginAt: 100, endAt: 200 };
  assert.deepEqual(jadwalPribadi(umum, undefined, 150), umum);
  assert.deepEqual(jadwalPribadi(umum, { beginAt: 120, endAt: 180 }, 150), umum, "never shorter");
  assert.deepEqual(jadwalPribadi(umum, { beginAt: 180, endAt: 260 }, 110), { beginAt: 100, endAt: 260 }, "joined");
  const susulan = { beginAt: 300, endAt: 400 };
  assert.deepEqual(jadwalPribadi(umum, susulan, 150), umum);
  for (const now of [201, 250, 350, 450]) assert.deepEqual(jadwalPribadi(umum, susulan, now), susulan);
  assert.deepEqual(jadwalPribadi({}, susulan, 1), { beginAt: undefined, endAt: undefined }, "an open exam stays open");
});

scenario("a key changed in the bank after the end does not reach participants who start after an extension", async (t) => {
  berhasil(await t.mulai("a"));
  berhasil(await t.kirim("a", "submit", "x"));
  await t.jadwal(Date.now() - 2 * HOUR, Date.now() - MENIT);
  for (const id of ["s1", "s2"]) {
    berhasil(await t.as("pengelola", t.bank.mutateSoalServer, { action: "upsert", payload: soalBaru(id, "y") }));
  }
  berhasil(await t.perpanjang(Date.now() + HOUR, { konfirmasiHasilTerbuka: true }));
  berhasil(await t.mulai("b"));
  const [a, b] = [await t.row("a"), await t.row("b")];
  const urut = (row) => JSON.parse(row.soalSnapshot).sort((x, y) => x.id.localeCompare(y.id));
  assert.deepEqual(urut(b), urut(a), "same questions, same keys");
  berhasil(await t.kirim("b", "submit", "x"));
  assert.deepEqual([(await t.row("b")).skorTotal, a.skorTotal], [20, 20], "the same answers give the same score");
});

scenario("questions deleted after the end stay available to participants who start after an extension", async (t) => {
  berhasil(await t.mulai("a"));
  berhasil(await t.kirim("a", "submit", "x"));
  await t.jadwal(Date.now() - 2 * HOUR, Date.now() - MENIT);
  for (const id of ["s1", "s2"]) berhasil(await t.as("pengelola", t.bank.mutateSoalServer, { action: "remove", payload: { id } }));
  berhasil(await t.perpanjang(Date.now() + HOUR, { konfirmasiHasilTerbuka: true }));
  berhasil(await t.mulai("b"));
  assert.equal((await t.view("b")).soal.length, 2);
  berhasil(await t.kirim("b", "submit", "x"));
  assert.equal((await t.row("b")).skorTotal, 20);
});

scenario("simultaneous first starters end with one copy, and a whole class can start at once", async (t) => {
  const kelas = ["a", "b", ...Array.from({ length: 40 }, (_, i) => `k${i}`)];
  for (const id of kelas.slice(2)) {
    await t.prisma.user.create({ data: { id, username: id, namaLengkap: id, role: "mahasiswa", passwordHash: "x", createdAt: 1n } });
  }
  await t.prisma.penawaranMataKuliah.update({ where: { id: "o1" }, data: { pesertaIds: JSON.stringify(kelas) } });
  for (const item of await Promise.all(kelas.map((id) => t.mulai(id)))) berhasil(item);
  const beku = new Map((await t.beku()).map((soal) => [soal.id, JSON.stringify(soal)]));
  const rows = await t.prisma.sesiUjian.findMany();
  assert.equal(rows.length, kelas.length);
  for (const row of rows) for (const soal of JSON.parse(row.soalSnapshot)) assert.equal(JSON.stringify(soal), beku.get(soal.id));
});

scenario("a first starter who loses the race against a different copy never gets their own questions", async (t) => {
  const { simpanSoalBeku, bacaKumpulanSoal } = t.server("sesi/soal-beku");
  const exam = { id: "u1", topicSets: JSON.parse(topicSets("t1", 2)) };
  const pertama = await bacaKumpulanSoal(t.prisma, exam);
  await t.prisma.soal.update({ where: { id: "s1" }, data: { detail: "lain" } });
  const kedua = await bacaKumpulanSoal(t.prisma, exam);
  assert.equal(await simpanSoalBeku(t.prisma, "u1", pertama.soal), true);
  assert.equal(await simpanSoalBeku(t.prisma, "u1", kedua.soal), false);
  assert.equal(await simpanSoalBeku(t.prisma, "u1", pertama.soal), true, "an identical copy is no conflict");
  assert.equal((await t.beku()).find((s) => s.id === "s1").detail, "<p>Soal s1</p>");
});

scenario("the copy holds the exam's pool only and is not stored when a start fails", async (t) => {
  await t.addSoal("e1", { tipe: "essay", jawaban: [] });
  await t.addSoal("luar", { topikId: "t2" });
  const sets = JSON.parse(topicSets("t1", 3));
  sets[0].tipe = "pg";
  await t.prisma.ujian.update({ where: { id: "u1" }, data: { topicSets: JSON.stringify(sets) } });
  ditolak(await t.mulai("a"), /belum cukup/);
  assert.equal(await t.beku(), null);
  await t.addSoal("s3");
  berhasil(await t.mulai("a"));
  assert.deepEqual((await t.beku()).map((s) => s.id).sort(), ["s1", "s2", "s3"]);
});

scenario("an exam that already has sessions but no copy gets one at the next start", async (t) => {
  await t.prisma.sesiUjian.create({ data: { id: "lama", ujianId: "u1", pesertaId: "a", status: "selesai", createdAt: 1n } });
  assert.equal(await t.beku(), null);
  berhasil(await t.mulai("b"));
  assert.equal((await t.beku()).length, 2);
});

scenario("the copy never reaches participants or the staff snapshot", async (t) => {
  await t.prisma.soal.update({ where: { id: "s1" }, data: { pembahasan: "RAHASIA-BEKU" } });
  berhasil(await t.mulai("a"));
  await t.prisma.soal.update({ where: { id: "s1" }, data: { pembahasan: "" } });
  await t.prisma.sesiUjian.updateMany({ data: { soalSnapshot: "[]" } });
  assert.match(JSON.stringify(await t.beku()), /RAHASIA-BEKU/);
  for (const id of ["a", "b", "pengelola", "korektor", "admin"]) {
    const text = JSON.stringify([await t.view(id), await t.as(id, t.ujian.fetchUjianByIdServer, { id: "u1" })]);
    assert.doesNotMatch(text, /soalBeku|RAHASIA-BEKU/, id);
  }
  const live = JSON.stringify(await t.as("pengelola", t.sesi.getLiveOnlineSesis));
  assert.doesNotMatch(live, /soalBeku|RAHASIA-BEKU/);
});

scenario("begin, end and duration are free before the start, and locked after it", async (t) => {
  const now = Date.now();
  await t.jadwal(now + HOUR, now + 2 * HOUR);
  const ubah = (isi = {}, oleh = "pengelola") => t.as(oleh, t.waktu.ubahJadwalUjianServer, {
    ujianId: "u1", beginAt: now + 3 * HOUR, endAt: now + 4 * HOUR, durasiMenit: 20, alasan: "Ruangan dipakai", ...isi,
  });
  for (const oleh of ["korektor", "lain", "a"]) ditolak(await ubah({}, oleh), /Forbidden/);
  ditolak(await ubah({ endAt: now + 3 * HOUR }), /setelah waktu mulai/);
  ditolak(await ubah({ durasiMenit: 0.5 }), /minimal 1 menit/);
  await assert.rejects(ubah({ alasan: "  " }), /Alasan wajib/);
  berhasil(await ubah());
  let row = await t.prisma.ujian.findUnique({ where: { id: "u1" } });
  assert.deepEqual([Number(row.beginAt), Number(row.endAt), row.durasiMenit], [now + 3 * HOUR, now + 4 * HOUR, 20]);
  const [log, ...rest] = await t.log("ujian.ubahJadwal");
  assert.equal(rest.length, 0, "refused changes are not logged");
  assert.equal(log.userId, "pengelola");
  assert.deepEqual(JSON.parse(log.details), {
    alasan: "Ruangan dipakai",
    lama: { mulai: new Date(now + HOUR).toISOString(), selesai: new Date(now + 2 * HOUR).toISOString(), durasiMenit: 30 },
    baru: { mulai: new Date(now + 3 * HOUR).toISOString(), selesai: new Date(now + 4 * HOUR).toISOString(), durasiMenit: 20 },
  });

  const kunci = async () => {
    for (const isi of [{}, { durasiMenit: 5 }, { endAt: now + 5 * HOUR }]) ditolak(await ubah(isi), /hanya dapat ditambah/);
  };
  await t.prisma.sesiUjian.create({ data: { id: "s", ujianId: "u1", pesertaId: "a", status: "selesai", createdAt: 1n } });
  await kunci();
  await t.prisma.sesiUjian.deleteMany();
  await t.jadwal(now - MENIT, now + HOUR);
  await kunci();
  ditolak(await t.perpanjang(now + 30 * MENIT), /lebih besar/);
  row = await t.prisma.ujian.findUnique({ where: { id: "u1" } });
  assert.equal(Number(row.endAt), now + HOUR);
  await t.prisma.ujian.update({ where: { id: "u1" }, data: { status: "draft", beginAt: BigInt(now + HOUR) } });
  ditolak(await ubah(), /draft/);
});

scenario("extra minutes change one participant only and move every limit with them", async (t) => {
  const now = Date.now();
  for (const id of ["a", "b"]) berhasil(await t.mulai(id));
  await t.jadwal(now - HOUR, now + 30 * MENIT);
  const [sebelum, sebelumB] = [await t.row("a"), await t.row("b")];
  berhasil(await t.menit(["a"], 15));
  const a = await t.row("a");
  assert.equal(a.endsAt - sebelum.endsAt, BigInt(15 * MENIT));
  assert.equal(a.tambahanMenit, 15);
  const b = await t.row("b");
  assert.deepEqual(b, sebelumB, "the other participant is untouched");

  // General end passed, both personal limits by their own clock.
  const geser = async (ms) => {
    await t.jadwal(now - 2 * HOUR, now - 10 * MENIT);
    await t.prisma.sesiUjian.update({ where: { id: a.id }, data: { endsAt: BigInt(Date.now() + ms) } });
    await t.prisma.sesiUjian.update({ where: { id: b.id }, data: { endsAt: BigInt(now - 10 * MENIT) } });
  };
  await geser(5 * MENIT);
  berhasil(await t.kirim("a", "save", "x"));
  assert.equal((await t.mulai("a")).sesiId, a.id, "resume");
  const state = await t.as("a", t.sesi.getParticipantSesiStateServer, { sesiId: a.id });
  assert.deepEqual([state.sesi.status, state.sesi.endsAt], ["sedang", Number((await t.row("a")).endsAt)]);
  const early = await t.kirim("a", "submit", "x", { timeUp: true });
  ditolak(early, /belum habis/);
  assert.equal(early.endsAt, state.sesi.endsAt);
  await t.sesi.sweepExpiredSesiServer();
  assert.equal((await t.row("a")).status, "sedang", "the sweep follows the personal limit");
  assert.equal((await t.row("b")).status, "selesai");

  await geser(-10_000);
  ditolak(await t.kirim("a", "save", "y"), /berakhir/);
  berhasil(await t.kirim("a", "submit", "x", { timeUp: true }));
  assert.equal((await t.row("a")).skorTotal, 20, "the grace period also follows it");
});

scenario("after the personal limit and grace, the server closes the session itself", async (t) => {
  berhasil(await t.mulai("a"));
  berhasil(await t.kirim("a", "save", "x"));
  await t.prisma.sesiUjian.updateMany({ data: { endsAt: BigInt(Date.now() - 40_000) } });
  const result = await t.kirim("a", "submit", "y", { timeUp: true });
  assert.deepEqual([result.ok, result.closed], [false, true]);
  const row = await t.row("a");
  assert.deepEqual([row.status, row.skorTotal, row.selesaiAt], ["selesai", 20, row.endsAt]);
});

const isi = (soalId, pilihan) => ({ soalId, jawabanIds: pilihan ? [`${soalId}-${pilihan}`] : [], jawabanEssay: "", ragu: false });
const tersimpan = async (t, id = "a") =>
  Object.fromEntries(JSON.parse((await t.row(id)).jawaban).map((j) => [j.soalId, j.jawabanIds[0] ?? ""]));
/** One open screen: sends only what it changed, with the versions it knows. */
const layar = (t, id, peserta = "a") => {
  let urutan = 0;
  return async (action, perubahan, extra = {}) => t.as(peserta, t.sesi.saveParticipantSesiServer, {
    sesiId: (await t.row(peserta)).id, action, layar: { id, urutan: ++urutan },
    jawaban: perubahan.map(([soalId, pilihan, ...dasar]) => ({ ...isi(soalId, pilihan), dasar: dasar.map((d) => isi(soalId, d)) })), ...extra,
  });
};

scenario("a screen only changes the questions answered on it, also when time runs out", async (t) => {
  berhasil(await t.mulai("a"));
  const [lama, baru] = [layar(t, "lama"), layar(t, "baru")];
  berhasil(await baru("save", [["s1", "x", ""]]));
  const balasan = await lama("save", [["s2", "x", ""]]);
  berhasil(balasan);
  assert.deepEqual(await tersimpan(t), { s1: "s1-x", s2: "s2-x" });
  assert.equal(balasan.tersimpan.find((j) => j.soalId === "s1").jawabanIds[0], "s1-x", "the older screen learns the other answer");

  berhasil(await baru("save", [["s2", "", "x"]]));
  assert.deepEqual(await tersimpan(t), { s1: "s1-x", s2: "" }, "an answer can still be cleared");
  berhasil(await baru("save", [["s2", "x", ""]]));

  await t.prisma.sesiUjian.updateMany({ data: { endsAt: BigInt(Date.now() - 1_000) } });
  berhasil(await lama("submit", [], { timeUp: true }));
  const row = await t.row("a");
  assert.deepEqual([row.status, row.skorTotal], ["selesai", 20]);
});

scenario("two screens that answer at the same moment both keep their answer", async (t) => {
  berhasil(await t.mulai("a"));
  const hasil = await Promise.all([layar(t, "l1")("save", [["s1", "x", ""]]), layar(t, "l2")("save", [["s2", "x", ""]])]);
  hasil.forEach(berhasil);
  assert.deepEqual(await tersimpan(t), { s1: "s1-x", s2: "s2-x" });
});

scenario("a question changed on another screen is never overwritten unseen, and blocks the submit until resolved", async (t) => {
  berhasil(await t.mulai("a"));
  berhasil(await layar(t, "l1")("save", [["s1", "x", ""]]));
  const l2 = layar(t, "l2");
  const hasil = await l2("submit", [["s1", "y", ""], ["s2", "x", ""]]);
  assert.deepEqual([hasil.ok, hasil.bentrok], [false, true]);
  assert.equal((await t.row("a")).status, "sedang");
  assert.deepEqual(await tersimpan(t), { s1: "s1-x", s2: "s2-x" }, "the undisputed answer is kept already");
  berhasil(await l2("submit", [["s1", "y", "", "x"]]));
  assert.deepEqual([(await t.row("a")).status, await tersimpan(t)], ["selesai", { s1: "s1-y", s2: "s2-x" }]);
});

scenario("an older save that arrives late never replaces a newer one from the same screen", async (t) => {
  berhasil(await t.mulai("a"));
  const sesiId = (await t.row("a")).id;
  const kirim = (urutan, pilihan, ...dasar) => t.as("a", t.sesi.saveParticipantSesiServer, {
    sesiId, action: "save", layar: { id: "l1", urutan }, jawaban: [{ ...isi("s1", pilihan), dasar: dasar.map((d) => isi("s1", d)) }],
  });
  // Answered, then cleared again while the first request was stuck: the stored value looks untouched.
  berhasil(await kirim(2, "", "", "x"));
  assert.equal((await kirim(1, "x", "")).ok, false);
  assert.equal((await tersimpan(t)).s1, "");
});

scenario("a page opened before the update keeps working and cannot blank answers when time runs out", async (t) => {
  berhasil(await t.mulai("a"));
  berhasil(await t.kirim("a", "save", "x"));
  berhasil(await t.kirim("a", "save", ""));
  assert.deepEqual(await tersimpan(t), { s1: "", s2: "" });
  berhasil(await t.kirim("a", "save", "x"));
  await t.prisma.sesiUjian.updateMany({ data: { endsAt: BigInt(Date.now() - 1_000) } });
  berhasil(await t.kirim("a", "submit", "", { timeUp: true }));
  assert.equal((await t.row("a")).skorTotal, 20);
});

scenario("extra minutes reopen a session that the deadline closed, with its answers", async (t) => {
  for (const id of ["a", "b"]) berhasil(await t.mulai(id));
  berhasil(await layar(t, "l1")("save", [["s1", "x", ""]]));
  const lampau = Date.now() - 20 * MENIT;
  await t.jadwal(lampau - HOUR, lampau);
  await t.prisma.sesiUjian.updateMany({ data: { endsAt: BigInt(lampau) } });
  await t.sesi.sweepExpiredSesiServer();
  const tutup = await t.row("a");
  assert.deepEqual([tutup.status, tutup.skorTotal, tutup.selesaiAt], ["selesai", 10, tutup.endsAt]);

  const panjang = await t.perpanjang(Date.now() + HOUR, { konfirmasiHasilTerbuka: true });
  assert.deepEqual([panjang.ok, panjang.tertutup], [true, 2], "the extension says who stays closed");
  assert.equal((await t.row("a")).status, "selesai");
  await t.jadwal(lampau - HOUR, lampau);

  assert.equal((await t.menit(["a"], 10)).hasilTerbuka, true, "the open results are confirmed first");
  berhasil(await t.menit(["a"], 10, { konfirmasiHasilTerbuka: true }));
  const buka = await t.row("a");
  assert.deepEqual([buka.status, buka.selesaiAt, buka.skorTotal, buka.maxSkor, buka.tambahanMenit], ["sedang", null, null, null, 10]);
  dekat(buka.endsAt, Date.now() + 10 * MENIT, "the full minutes count from now");
  assert.ok(JSON.parse(buka.jawaban).every((j) => !("skor" in j)));
  assert.equal(JSON.parse((await t.log("ujian.waktuKhusus")).at(-1).details).peserta[0].dibukaLagi, true);
  assert.equal((await t.row("b")).status, "selesai", "nobody else is reopened");

  berhasil(await layar(t, "l1b")("submit", [["s2", "x", ""]]));
  assert.equal((await t.row("a")).skorTotal, 20);
  ditolak(await t.menit(["a"], 10, { konfirmasiHasilTerbuka: true }), /sudah mengumpulkan/);
});

scenario("extra minutes also reopen a session that its own countdown submitted", async (t) => {
  berhasil(await t.mulai("a"));
  await t.prisma.sesiUjian.updateMany({ data: { endsAt: BigInt(Date.now() - 1_000) } });
  berhasil(await layar(t, "l1")("submit", [["s1", "x", ""]], { timeUp: true }));
  const tutup = await t.row("a");
  assert.deepEqual([tutup.status, tutup.selesaiAt], ["selesai", tutup.endsAt]);
  berhasil(await t.menit(["a"], 10, { konfirmasiHasilTerbuka: true }));
  assert.deepEqual([(await t.row("a")).status, await tersimpan(t)], ["sedang", { s1: "s1-x", s2: "" }]);
});

scenario("sessions closed by the participant, staff or a grader are not reopened", async (t) => {
  const ya = { konfirmasiHasilTerbuka: true };
  berhasil(await t.mulai("a"));
  berhasil(await t.mulai("b"));
  const b = await t.row("b");
  berhasil(await t.kirim("a", "submit", "x"));
  berhasil(await t.as("pengelola", t.sesi.actionLiveSesiServer, { sesiId: b.id, action: "forceSubmit" }));
  for (const id of ["a", "b"]) ditolak(await t.menit([id], 10, ya), /sudah mengumpulkan/);

  await t.prisma.sesiUjian.update({ where: { id: b.id }, data: { selesaiAt: b.endsAt, gradedAt: 1n } });
  ditolak(await t.menit(["b"], 10, ya), /sudah mengumpulkan/);
});

scenario("time added while a participant is starting also counts for that participant", async (t) => {
  const akhir = Date.now() + 10 * MENIT;
  await t.jadwal(Date.now() - HOUR, akhir);
  let tambah = async () => {
    tambah = undefined;
    berhasil(await t.perpanjang(akhir + 15 * MENIT));
  };
  const prisma = new Proxy(t.prisma, {
    get: (target, key) => key !== "soal" ? target[key] : new Proxy(target.soal, {
      get: (model, method) => method !== "findMany" ? model[method] : async (args) => {
        const rows = await model.findMany(args);
        await tambah?.();
        return rows;
      },
    }),
  });
  const sesi = t.server("sesi/functions", { "../db/prisma": { prisma } });
  berhasil(await t.as("a", sesi.createSesiServer, { ujianId: "u1" }));
  assert.equal(Number((await t.row("a")).endsAt), akhir + 15 * MENIT);
});

scenario("a deleted session is reported as deleted, not as an expired login", async (t) => {
  berhasil(await t.mulai("a"));
  const { id: sesiId } = await t.row("a");
  berhasil(await t.as("pengelola", t.sesi.mutateSesiServer, { action: "remove", payload: { id: sesiId } }));
  const layarnya = { id: "l1", urutan: 1 };
  for (const hasil of [
    await t.as("a", t.sesi.getParticipantSesiStateServer, { sesiId }),
    await t.as("a", t.sesi.saveParticipantSesiServer, { sesiId, action: "save", layar: layarnya, jawaban: [] }),
    await t.as("a", t.sesi.reportExamViolation, { sesiId }),
  ]) assert.deepEqual([hasil.ok, hasil.dihapus], [false, true]);
});

scenario("a make-up participant starts after the general end, everyone else is refused", async (t) => {
  const now = Date.now();
  await t.jadwal(now - 3 * HOUR, now - HOUR, { tokenAktif: true });
  await t.prisma.tokenUjian.create({ data: { id: "tok", ujianId: "u1", kode: "ABC" } });
  const token = (id) => t.as(id, t.ujian.claimExamToken, { ujianId: "u1", kode: "ABC" });
  ditolak(await token("a"), /berakhir/);
  berhasil(await t.jam(["a"], now + HOUR, now + 3 * HOUR));
  ditolak(await t.mulai("a"), /belum dimulai/);
  ditolak(await token("a"), /belum dimulai/);
  berhasil(await t.jam(["a"], now - MENIT, now + 20 * MENIT), "not opened yet, so it may still move");

  ditolak(await token("b"), /berakhir/);
  ditolak(await t.mulai("b"), /berakhir/);
  ditolak(await t.mulai("a"), /token/);
  berhasil(await token("a"));
  berhasil(await t.mulai("a"));
  dekat((await t.row("a")).endsAt, now + 20 * MENIT, "stops at the end of the window, not after 30 minutes");
  const [milikA, milikB, staf] = [await t.view("a"), await t.view("b"), await t.view("pengelola")];
  assert.deepEqual(milikA.waktuKhusus.map((w) => [w.pesertaId, w.endAt]), [["a", now + 20 * MENIT]]);
  assert.equal(milikB.waktuKhusus.length, 0);
  assert.equal(staf.waktuKhusus.length, 1);
  assert.equal((await t.view("lain")).waktuKhusus.length, 0, "outside the scope of the other manager");
  berhasil(await t.kirim("a", "save", "x"));
  const [live] = await t.as("pengelola", t.sesi.getLiveOnlineSesis);
  assert.equal(live.jamKhusus.endAt, now + 20 * MENIT);
  berhasil(await t.menit(["a"], 5));
  assert.equal((await t.as("pengelola", t.sesi.getLiveOnlineSesis))[0].tambahanMenit, 5);
  berhasil(await t.kirim("a", "submit", "x"));
  assert.equal((await t.row("a")).skorTotal, 20);
});

scenario("a late window joined to the schedule gives the full duration", async (t) => {
  const now = Date.now();
  await t.jadwal(now - HOUR, now + 10 * MENIT);
  berhasil(await t.jam(["a"], now, now + HOUR));
  for (const id of ["a", "b"]) berhasil(await t.mulai(id));
  dekat((await t.row("a")).endsAt, now + 30 * MENIT);
  dekat((await t.row("b")).endsAt, now + 10 * MENIT);
});

scenario("results and keys stay closed until the last special time has passed", async (t) => {
  const terbuka = async () => {
    const view = await t.view("a");
    return [view.ujian[0].showResult, view.sesi[0].skorTotal !== undefined, view.soal.some((s) => s.jawaban.some((j) => j.benar))];
  };
  const TUTUP = [false, false, false];
  const BUKA = [true, true, true];
  const now = Date.now();
  berhasil(await t.mulai("a"));
  berhasil(await t.kirim("a", "submit", "x"));
  await t.jadwal(now - 2 * HOUR, now - MENIT);
  assert.deepEqual(await terbuka(), BUKA);

  const awal = await t.jam(["b"], now + HOUR, now + 2 * HOUR);
  ditolak(awal, /sudah terbuka untuk 1 peserta.*kuncinya/);
  assert.equal(awal.hasilTerbuka, true);
  assert.equal(await t.prisma.waktuKhusus.count(), 0, "nothing is saved before the warning is accepted");
  const perpanjang = await t.perpanjang(now + HOUR);
  assert.equal(perpanjang.hasilTerbuka, true);
  assert.equal(Number((await t.prisma.ujian.findUnique({ where: { id: "u1" } })).endAt), now - MENIT);

  berhasil(await t.jam(["b"], now + HOUR, now + 2 * HOUR, { konfirmasiHasilTerbuka: true }));
  assert.deepEqual(await terbuka(), TUTUP, "held for a window that has not opened yet");
  await t.prisma.waktuKhusus.updateMany({ data: { beginAt: BigInt(now - MENIT) } });
  berhasil(await t.mulai("b"));
  await t.prisma.waktuKhusus.updateMany({ data: { endAt: BigInt(now - 1) } });
  assert.deepEqual(await terbuka(), TUTUP, "held while the session runs, e.g. with extra minutes");
  await t.prisma.sesiUjian.updateMany({ where: { pesertaId: "b" }, data: { endsAt: BigInt(Date.now() - 31_000) } });
  assert.deepEqual(await terbuka(), BUKA);

  await t.prisma.ujian.update({ where: { id: "u1" }, data: { showResult: false } });
  berhasil(await t.perpanjang(now + HOUR), "hidden results need no warning");
});

scenario("extending for everybody never shortens anyone and gives no absurd time", async (t) => {
  const now = Date.now();
  for (const id of ["a", "b"]) berhasil(await t.mulai(id));
  berhasil(await t.menit(["a"], 15));
  const [a, b] = [await t.row("a"), await t.row("b")];
  berhasil(await t.perpanjang(now + 80 * MENIT));
  dekat((await t.row("a")).endsAt, Number(a.endsAt) + 20 * MENIT, "the extension comes on top of the extra minutes");
  const end = (await t.row("b")).endsAt;
  dekat(end, Number(b.endsAt) + 20 * MENIT);

  // The next day: a make-up session runs while the general schedule is extended by 30 minutes from now.
  await t.jadwal(now - 26 * HOUR, now - 24 * HOUR);
  berhasil(await t.perpanjang(now + 30 * MENIT));
  dekat((await t.row("b")).endsAt, Number(end) + 30 * MENIT, "30 minutes, not 24.5 hours");
  const [log] = (await t.log("ujian.extendJadwal")).slice(-1);
  assert.equal(JSON.parse(log.details).alasan, "Listrik padam");

  // An exam without an end used to cut running sessions to the new end.
  await t.prisma.ujian.update({ where: { id: "u1" }, data: { endAt: null } });
  const sebelum = (await t.row("b")).endsAt;
  berhasil(await t.perpanjang(Date.now() + MENIT));
  assert.equal((await t.row("b")).endsAt, sebelum);
});

scenario("special time is limited to managers of the exam and entitled participants, all or nothing", async (t) => {
  const now = Date.now();
  await t.prisma.user.create({ data: { id: "luar", username: "luar", namaLengkap: "Nama luar", role: "mahasiswa", passwordHash: "x", createdAt: 1n } });
  const jam = (ids, extra) => t.jam(ids, now, now + 2 * HOUR, extra);
  for (const oleh of ["korektor", "lain", "a", "tidak-ada"]) ditolak(await jam(["a"], { oleh }), /Forbidden/);
  await t.prisma.appConfig.create({ data: { id: "app", roleAccess: '{"admin_prodi":["modul"]}' } });
  ditolak(await jam(["a"]), /Forbidden/);
  await t.prisma.appConfig.deleteMany();
  ditolak(await jam(["a", "luar"]), /Nama luar tidak terdaftar/);
  ditolak(await jam(["a", "pengelola"]), /Nama pengelola tidak terdaftar/);
  ditolak(await jam(["a", "hantu"]), /tidak ditemukan/);
  await assert.rejects(jam(["a"], { alasan: " " }), /Alasan wajib/);
  await assert.rejects(t.menit(["a"], 0));
  await assert.rejects(t.menit(["a"], -5));
  ditolak(await t.jam(["a"], now, now + 30 * MENIT), /setelah jadwal umum/);
  ditolak(await t.jam(["a"], now - 2 * HOUR, now + 2 * HOUR), /sebelum ujian mulai/);
  ditolak(await t.jam(["a"], now + 3 * HOUR, now + 2 * HOUR), /setelah jam masuk/);

  berhasil(await t.mulai("a"));
  const sebelum = await t.row("a");
  ditolak(await t.menit(["a", "b"], 10), /Nama b belum mulai/);
  ditolak(await jam(["b", "a"]), /Nama a sedang mengerjakan/);
  assert.equal((await t.row("a")).endsAt, sebelum.endsAt, "nothing is applied when one participant is refused");
  assert.equal(await t.prisma.waktuKhusus.count(), 0);
  assert.equal((await t.log("ujian.waktuKhusus")).length, 0);
  berhasil(await jam(["b"], { oleh: "admin" }));
});

scenario("special time is logged with who, whom, old and new time and reason, for several people at once", async (t) => {
  const now = Date.now();
  const selesai = Number((await t.prisma.ujian.findUnique({ where: { id: "u1" } })).endAt);
  berhasil(await t.jam(["a", "b"], now, now + 2 * HOUR));
  const iso = (value) => new Date(Number(value)).toISOString();
  let [log] = await t.log("ujian.waktuKhusus");
  let isi = JSON.parse(log.details);
  assert.deepEqual([log.userId, log.userRole, log.entity, log.entityId, isi.alasan, isi.jenis],
    ["pengelola", "admin_prodi", "ujian", "u1", "Sakit", "jamMasuk"]);
  assert.deepEqual(isi.peserta.map((p) => [p.id, p.nama, p.lama.selesai, p.baru]).sort(),
    ["a", "b"].map((id) => [id, `Nama ${id}`, iso(selesai), { mulai: iso(now), selesai: iso(now + 2 * HOUR) }]));

  // Until the participant starts, an opened window may still be corrected; a failed audit entry cancels the change.
  berhasil(await t.jam(["a"], now, now + 90 * MENIT));
  assert.equal(Number((await t.prisma.waktuKhusus.findFirst({ where: { pesertaId: "a" } })).endAt), now + 90 * MENIT);
  berhasil(await t.jam(["a"], now, now + 3 * HOUR));
  await t.prisma.$executeRawUnsafe(
    'CREATE TRIGGER tolak BEFORE INSERT ON "AuditLog" BEGIN SELECT RAISE(ABORT, \'penuh\'); END');
  berhasil(await t.mulai("a"));
  const sebelum = await t.row("a");
  const gagal = await t.menit(["a"], 10);
  ditolak(gagal, /belum tersimpan/);
  assert.equal((await t.row("a")).endsAt, sebelum.endsAt);
  await t.prisma.$executeRawUnsafe("DROP TRIGGER tolak");
  berhasil(await t.menit(["a"], 10));
  isi = JSON.parse((await t.log("ujian.waktuKhusus")).at(-1).details);
  assert.deepEqual(isi.peserta[0].baru, { selesai: iso(sebelum.endsAt + BigInt(10 * MENIT)) });
});

scenario("special time disappears with its exam and participant", async (t) => {
  const now = Date.now();
  berhasil(await t.mulai("a"));
  berhasil(await t.menit(["a"], 30));
  await t.prisma.sesiUjian.deleteMany();
  for (const id of ["a", "b"]) berhasil(await t.jam([id], now, now + HOUR));
  await t.prisma.user.delete({ where: { id: "b" } });
  assert.equal(await t.prisma.waktuKhusus.count(), 1);
  berhasil(await t.as("admin", t.ujian.mutateUjianServer, { action: "remove", payload: { id: "u1" } }));
  assert.equal(await t.prisma.waktuKhusus.count(), 0);
});

scenario("a finished make-up participant no longer holds everyone's results, and a wrong window can be cancelled", async (t) => {
  berhasil(await t.mulai("a"));
  berhasil(await t.kirim("a", "submit", "x"));
  const now = Date.now();
  await t.jadwal(now - 2 * HOUR, now - HOUR);
  const terbuka = async () => (await t.view("a")).ujian[0].showResult;
  assert.equal(await terbuka(), true);
  // The staff member typed the wrong year.
  berhasil(await t.jam(["b"], now, now + 365 * 24 * HOUR, { konfirmasiHasilTerbuka: true }));
  assert.equal(await terbuka(), false);
  ditolak(await t.khusus(["a"], { jenis: "batal" }), /belum mulai/);
  berhasil(await t.khusus(["b"], { jenis: "batal" }));
  assert.equal(await terbuka(), true, "cancelled");
  ditolak(await t.khusus(["b"], { jenis: "batal" }), /tidak memiliki jam khusus/);

  berhasil(await t.jam(["b"], now, now + 365 * 24 * HOUR, { konfirmasiHasilTerbuka: true }));
  berhasil(await t.mulai("b"));
  assert.equal(await terbuka(), false, "still working");
  berhasil(await t.kirim("b", "submit", "x"));
  assert.equal(await terbuka(), true, "everyone is finished");
  const batal = (await t.log("ujian.waktuKhusus")).find((row) => JSON.parse(row.details).jenis === "batal");
  const [{ id, lama, baru }] = JSON.parse(batal.details).peserta;
  assert.deepEqual([id, lama.mulai, baru], ["b", new Date(now).toISOString(), null]);
});

scenario("the bank stays locked for a make-up participant who will draw from it", async (t) => {
  const now = Date.now();
  await t.jadwal(now - 2 * HOUR, now - HOUR);
  const hapus = () => t.as("pengelola", t.bank.mutateSoalServer, { action: "remove", payload: { id: "s1" } });
  const koreksi = (kunci) => t.as("pengelola", t.bank.mutateSoalServer, {
    action: "upsert", payload: { ...soalBaru("s1", kunci), detail: "<p>Soal s1</p>" },
  });
  berhasil(await t.jam(["b"], now + HOUR, now + 2 * HOUR));
  ditolak(await hapus(), /"Ujian u1"/);
  berhasil(await koreksi("y"));
  await t.prisma.waktuKhusus.updateMany({ data: { beginAt: BigInt(now - 1000) } });
  ditolak(await koreksi("x"), /sebelum ujian mulai/);
  berhasil(await t.mulai("b"));
  // From here every later starter uses the frozen copy, so the bank is free again.
  berhasil(await hapus());
});

scenario("moving the exam moves the special hours with it", async (t) => {
  const now = Date.now();
  await t.jadwal(now + HOUR, now + 3 * HOUR);
  berhasil(await t.jam(["b"], now + HOUR, now + 5 * HOUR));
  const ubah = (geser) => t.as("pengelola", t.waktu.ubahJadwalUjianServer, {
    ujianId: "u1", beginAt: now + HOUR + geser, endAt: now + 3 * HOUR + geser, durasiMenit: 30, alasan: "Ruangan",
  });
  berhasil(await ubah(24 * HOUR));
  const khusus = await t.prisma.waktuKhusus.findFirst();
  assert.deepEqual([Number(khusus.beginAt), Number(khusus.endAt)], [now + 25 * HOUR, now + 29 * HOUR]);
  const [log] = await t.log("ujian.ubahJadwal");
  assert.equal(JSON.parse(log.details).jamKhususDigeser, 1);
  berhasil(await ubah(24 * HOUR));
  assert.equal(Number((await t.prisma.waktuKhusus.findFirst()).endAt), now + 29 * HOUR, "the same schedule moves nothing");
});
