/** Statistik ujian dibandingkan dengan hitungan tangan. */
import assert from "node:assert/strict";
import test from "node:test";
import { load } from "../helpers/security-runtime.mjs";

const plain = (value) => JSON.parse(JSON.stringify(value));
const {
  analisisButir, barisButir, catatanPembeda, kesukaranPerTopik, labelDiskriminasi, labelKesukaran, persenNilai, ringkasNilai, sebaranNilai,
} = load("src/lib/cbt/analisis.ts");
const { pesertaUjian } = load("src/lib/cbt/exam-audience.ts");

const pg = { id: "pg", topikId: "t1", tipe: "pg", jawaban: [{ id: "a", benar: true }, { id: "b", benar: false }] };
const esai = { id: "esai", topikId: "t2", tipe: "essay", jawaban: [] };
const cari = () => (id) => ({ pg, esai })[id];
const sesi = (id, skorTotal, pilih, skorEsai) => ({
  id, skorTotal, jawaban: [
    ...(pilih ? [{ soalId: "pg", jawabanIds: [pilih] }] : []),
    { soalId: "esai", jawabanIds: [], skor: skorEsai },
  ],
});

test("esai dianalisis dari nilainya, dan yang belum dinilai tidak dihitung nol", () => {
  const penuh = [sesi("1", 20, "a", 10), sesi("2", 20, "a", 10)];
  const stat = (daftar, id) => analisisButir(daftar, cari, 10).find((s) => s.soalId === id);
  assert.equal(stat(penuh, "esai").tingkatKesukaran, 1);
  assert.equal(labelKesukaran(stat(penuh, "esai").tingkatKesukaran), "Mudah");

  const campur = [sesi("1", 20, "a", 10), sesi("2", 5, "b", 5), sesi("3", 0, "b", undefined)];
  const e = stat(campur, "esai");
  assert.deepEqual([e.jumlahMengerjakan, e.jumlahDinilai, e.tingkatKesukaran], [3, 2, 0.75]);
  assert.equal(stat(campur, "pg").tingkatKesukaran, 1 / 3);

  const belum = stat([sesi("1", 0, "b", undefined)], "esai");
  assert.deepEqual([belum.tingkatKesukaran, belum.indeksDiskriminasi], [null, null]);
  assert.deepEqual([labelKesukaran(null), labelDiskriminasi(null)], ["Belum dinilai", "Belum dapat dihitung"]);
});

test("daya pembeda hanya memakai peserta yang mendapat soalnya", () => {
  // 27% dari 8 dibulatkan 2. Soal pg diacak: satu dari dua peserta teratas tidak mendapatnya.
  const daftar = [
    sesi("1", 80, null, 10), sesi("2", 70, "a", 10), sesi("3", 60, "a", 10), sesi("4", 50, "a", 10),
    sesi("5", 40, "b", 0), sesi("6", 30, "b", 0), sesi("7", 20, "b", 0), sesi("8", 10, "b", 0),
  ];
  const [butirEsai, butirPg] = analisisButir(daftar, cari, 10);
  assert.deepEqual([butirEsai.soalId, butirEsai.indeksDiskriminasi], ["esai", 1]);
  assert.deepEqual([butirPg.soalId, butirPg.indeksDiskriminasi], ["pg", 1]);
  assert.deepEqual(plain(barisButir(daftar[0], [butirEsai, butirPg], cari(), 10)), [1, ""]);
  assert.deepEqual(plain(barisButir(sesi("x", 0, "b", 2.5), [butirEsai, butirPg], cari(), 10)), [0.25, 0]);
  assert.deepEqual(plain(kesukaranPerTopik([butirEsai, butirPg])), [
    { topikId: "t1", jumlahSoal: 1, rataRata: 3 / 7 }, { topikId: "t2", jumlahSoal: 1, rataRata: 0.5 },
  ]);
});

test("daya pembeda tidak memakai nilai sementara dan memerlukan cukup peserta", () => {
  const peserta = (n, benar, skorEsai) => ({ ...sesi(n, (benar ? 10 : 0) + (skorEsai ?? 0), benar ? "a" : "b", skorEsai), esaiBelumDinilai: skorEsai === undefined ? 1 : 0 });
  const daya = (daftar) => analisisButir(daftar, cari, 10).find((s) => s.soalId === "pg").indeksDiskriminasi;
  const final = [10, 9, 8].map((n) => peserta(`k${n}`, true, n)).concat([3, 2, 1].map((n) => peserta(`l${n}`, false, n)));
  assert.equal(daya(final), 1);
  assert.equal(catatanPembeda(final), null);
  const campur = [...final, peserta("x", true), peserta("y", true), peserta("z", true)];
  assert.equal(daya(campur), 1, "peserta kuat yang belum dinilai tidak masuk kelompok bawah");
  assert.equal(analisisButir(campur, cari, 10).find((s) => s.soalId === "pg").tingkatKesukaran, 6 / 9);
  assert.match(catatanPembeda(campur), /^3 dari 9 peserta belum ikut perhitungan daya pembeda/);
  for (const n of [1, 5]) assert.equal(daya(final.slice(0, n)), null);
});

test("sebaran nilai memakai persentase dan menghitung setiap peserta tepat sekali", () => {
  const persen = [[150, 200], [200, 200], [40, 200], [41, 200], [-10, 200], [0, 200], [1, 3]]
    .map(([skorTotal, maxSkor]) => persenNilai({ skorTotal, maxSkor }));
  assert.deepEqual(persen, [75, 100, 20, 20.5, -5, 0, 33.33]);
  assert.deepEqual(plain(sebaranNilai(persen, 20)), [
    { name: "0–20%", count: 3 }, { name: ">20–40%", count: 2 }, { name: ">40–60%", count: 0 },
    { name: ">60–80%", count: 1 }, { name: ">80–100%", count: 1 },
  ]);
  for (const lebar of [5, 10, 20, 25]) {
    const rentang = sebaranNilai([...persen, 130], lebar);
    assert.equal(rentang.length, 100 / lebar);
    assert.equal(rentang.reduce((a, r) => a + r.count, 0), 8);
  }
  assert.equal(persenNilai({ skorTotal: 5, maxSkor: 0 }), 0);
  assert.deepEqual(plain(ringkasNilai([1, 0, 0])), { rata: 0.33, tertinggi: 1, terendah: 0 });
  assert.equal(ringkasNilai([]), null);
});

test("peserta ujian adalah anggota kelas atau unitnya dan yang sudah punya sesi", () => {
  const user = (id, unitId, role = "mahasiswa") => ({ id, unitId, role });
  const users = [user("kelas"), user("unit", "u1"), user("sesi", "u9"), user("luar", "u9"), user("pengelola", "u1", "pengelola")];
  const daftar = (...args) => plain(pesertaUjian({ groupIds: ["u1"] }, users, ...args).map((u) => u.id));
  assert.deepEqual(daftar({ pesertaIds: ["kelas", "unit", "sudah-dihapus"] }, [{ pesertaId: "sesi" }]), ["kelas", "unit", "sesi"]);
  assert.deepEqual(daftar(undefined, []), ["unit"]);
});
