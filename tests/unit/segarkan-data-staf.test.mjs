/** Data panel staf diperbarui tanpa menimpa perubahan yang sedang dikirim. Memakai repos.ts asli. */
import assert from "node:assert/strict";
import test from "node:test";
import { load } from "../helpers/security-runtime.mjs";

const tunda = () => {
  let selesai, gagal;
  const janji = new Promise((resolve, reject) => { [selesai, gagal] = [resolve, reject]; });
  return { janji, selesai, gagal };
};
const giliran = () => new Promise((resolve) => setTimeout(resolve, 0));

function panel() {
  const jam = { now: 1_000 };
  const permintaan = [];
  const simpan = [];
  const kirim = (data) => { const t = tunda(); simpan.push({ ...t, data }); return t.janji; };
  const server = new Proxy({}, { get: () => ({ data }) => kirim(data) });
  const stub = (name) => [`@/lib/server/${name}/functions`, server];
  const repos = load("src/lib/cbt/repos.ts", {
    react: { useSyncExternalStore: (_langganan, baca) => baca() },
    sonner: { toast: { error() {} } },
    "./detail": {},
    "@/lib/server/snapshot/functions": {
      getCbtSnapshot: () => { const t = tunda(); permintaan.push(t); return t.janji; },
    },
    ...Object.fromEntries(["ujian", "config", "users", "modul", "sesi", "akademik"].map(stub)),
    "@/lib/server/sesi/grading": server, "@/lib/server/exams": {}, "@/lib/server/snapshot/detail": {},
  }, { performance: { now: () => jam.now }, AbortSignal, console: { error() {} } });
  const data = (modul, lain = {}) => ({
    cakupan: "staf", serverNow: Date.now(), users: [], unitAkademik: [], tahunAkademik: [], semester: [], mataKuliah: [],
    penawaran: [], topik: [], soal: [], sesi: [], ujian: [], token: [], waktuKhusus: [], config: { roleAccess: {} },
    modul: modul.map((id) => ({ id, nama: id, aktif: true })), ...lain,
  });
  return {
    repos, jam, permintaan, simpan, data,
    isi: () => Array.from(repos.modulRepo.all(), (m) => m.id),
    async muat(...args) {
      const selesai = repos.hydrateRepos();
      permintaan.at(-1).selesai(data(...args));
      await selesai;
    },
  };
}

test("data diambil ulang hanya bila sudah lama, ditandai usang, atau diminta", async () => {
  const p = panel();
  await p.repos.segarkanDataStaf(true);
  assert.equal(p.permintaan.length, 0, "pemuatan pertama tetap lewat hydrateRepos");
  await p.muat(["a"]);
  p.jam.now += 29_000;
  await p.repos.segarkanDataStaf();
  assert.equal(p.permintaan.length, 1);

  p.jam.now += 2_000;
  const satu = p.repos.segarkanDataStaf();
  const dua = p.repos.segarkanDataStaf();
  assert.equal(p.permintaan.length, 2, "panggilan bersamaan memakai satu permintaan");
  assert.deepEqual(p.isi(), ["a"], "data lama tetap tampil selama memuat");
  p.permintaan[1].selesai(p.data(["a", "b"]));
  await Promise.all([satu, dua]);
  assert.deepEqual(p.isi(), ["a", "b"]);

  await p.repos.segarkanDataStaf();
  assert.equal(p.permintaan.length, 2);
  p.repos.tandaiDataUsang();
  const tiga = p.repos.segarkanDataStaf();
  p.permintaan[2].selesai(p.data(["c"]));
  await tiga;
  assert.deepEqual(p.isi(), ["c"]);
  const empat = p.repos.segarkanDataStaf(true);
  assert.equal(p.permintaan.length, 4);
  p.permintaan[3].gagal(new Error("putus"));
  await empat;
  assert.deepEqual(p.isi(), ["c"], "kegagalan tidak mengosongkan panel");
  assert.equal(p.repos.useLoadFailed(), true);
});

test("penyegaran tidak menghapus perubahan yang dibuat selama ia berjalan", async () => {
  const p = panel();
  await p.muat(["a"]);
  const segar = p.repos.segarkanDataStaf(true);
  p.repos.modulRepo.upsert({ id: "baru", nama: "baru", aktif: true });
  p.permintaan[1].selesai(p.data(["a"]));
  await segar;
  assert.deepEqual(p.isi(), ["a", "baru"]);

  // Selama penyimpanan belum dijawab, data server bisa belum memuatnya.
  await p.repos.segarkanDataStaf(true);
  assert.equal(p.permintaan.length, 2);
  await giliran();
  p.simpan[0].selesai({ ok: true });
  assert.equal((await p.repos.modulRepo.flush()).ok, true);
  const lagi = p.repos.segarkanDataStaf(true);
  assert.equal(p.permintaan.length, 3);
  // Pemuatan lain (misalnya setelah logout atau simpan) membatalkan hasil yang lebih tua.
  p.repos.invalidateReposCache();
  await p.muat(["terbaru"]);
  p.permintaan[2].selesai(p.data(["tua"]));
  await lagi;
  assert.deepEqual(p.isi(), ["terbaru"]);
});

test("anggota kelas dibandingkan dengan daftar saat formulir dibuka, bukan dengan cache yang sudah segar", async () => {
  const p = panel();
  const kelas = (pesertaIds) => ({ penawaran: [{ id: "k", mataKuliahId: "mk", kodeKelas: "A", pengampuIds: [], pesertaIds, createdAt: 1 }] });
  await p.muat([], kelas(["p1"]));
  const dilihat = p.repos.penawaranRepo.byId("k");
  const segar = p.repos.segarkanDataStaf(true);
  p.permintaan[1].selesai(p.data([], kelas(["p1", "ditambah-orang-lain"])));
  await segar;
  void p.repos.penawaranRepo.updateMembership({ ...dilihat, pesertaIds: ["p1", "p2"] }, dilihat);
  await giliran();
  assert.deepEqual(Array.from(p.simpan[0].data.expectedPesertaIds), ["p1"]);
});
