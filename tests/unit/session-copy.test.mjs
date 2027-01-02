import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { addExam, addUser, adminRuntime } from "../helpers/admin-runtime.mjs";
import { load } from "../helpers/security-runtime.mjs";

const { recomputeSkor } = load("src/lib/cbt/scoring.ts");
const { analisisButir } = load("src/lib/cbt/analisis.ts");

test("manual grading keeps totals at two decimals", () => {
  const sesi = { jawaban: [{ skor: 1.1 }, { skor: 2.2 }, {}] };
  const { skorTotal, maxSkor } = recomputeSkor(sesi, { poinBenar: 1.1 });
  assert.deepEqual([skorTotal, maxSkor], [3.3, 3.3]);
});

test("item analysis uses the key each participant was graded with, also after the question is deleted", () => {
  const soal = { id: "s", tipe: "pg", jawaban: [{ id: "a", benar: true }, { id: "b", benar: false }] };
  const sesi = (id, pilih, skorTotal) => ({ id, skorTotal, jawaban: [{ soalId: "s", jawabanIds: [pilih] }] });
  const sesis = ["a", "a", "a", "b", "b", "b"].map((pilih, i) => sesi(String(i), pilih, pilih === "a" ? 10 : 0));
  const [stat] = analisisButir(sesis, () => () => soal);
  assert.deepEqual([stat.jumlahMengerjakan, stat.jumlahBenar, stat.indeksDiskriminasi, stat.soal.id], [6, 3, 1, "s"]);
  assert.equal(analisisButir([sesi("1", "a", 10)], () => () => undefined).length, 0);
});

test("files of an answered question stay readable after the bank question is deleted", async () => {
  let caller = "mhs";
  const rt = adminRuntime(() => caller);
  const { prisma } = rt;
  try {
    await addUser(prisma, "admin", "super_admin");
    await addUser(prisma, "mhs", "mahasiswa");
    await addUser(prisma, "lain", "mahasiswa");
    await prisma.mataKuliah.create({ data: { id: "mk", kode: "mk", nama: "mk" } });
    await addUser(prisma, "pengelola", "admin_prodi", { mataKuliahIds: '["mk"]' });
    await addUser(prisma, "pengelolalain", "admin_prodi", { mataKuliahIds: '["mk2"]' });
    await addExam(prisma, "u", { status: "published", mataKuliahId: "mk", endAt: 5n, showResult: true, showResultDetail: false });
    const soal = {
      id: "s", topikId: "t", tipe: "pg", kesulitan: "mudah", detail: '<img src="file://f_soal">', audioFileId: "f_audio",
      audioPlayOnce: false, pembahasan: '<img src="file://f_bahas">', createdAt: 1,
      jawaban: [{ id: "a", detail: '<img src="file://f_opsi">', benar: true }],
    };
    await prisma.sesiUjian.create({
      data: { id: "se", ujianId: "u", pesertaId: "mhs", status: "selesai", soalIds: '["s"]', soalSnapshot: JSON.stringify([soal]), createdAt: 1n },
    });
    mkdirSync(rt.uploads, { recursive: true });
    for (const id of ["f_soal", "f_audio", "f_opsi", "f_bahas"]) {
      writeFileSync(join(rt.uploads, `${id}.png`), "x");
      writeFileSync(join(rt.uploads, `${id}.json`), JSON.stringify({ id, name: id, mime: "image/png", size: 1, createdAt: 1, extension: ".png" }));
    }
    const bisa = async (id, file) => {
      caller = id;
      return !!(await rt.files.getStoredFileUrl({ data: { id: file } }).catch(() => null));
    };
    for (const file of ["f_soal", "f_audio", "f_opsi"]) {
      assert.equal(await bisa("mhs", file), true, file);
      assert.equal(await bisa("pengelola", file), true, file);
      assert.equal(await bisa("lain", file), false, file);
      assert.equal(await bisa("pengelolalain", file), false, file);
    }
    assert.equal(await bisa("mhs", "f_bahas"), false, "the explanation follows the result setting");
    await prisma.ujian.update({ where: { id: "u" }, data: { showResultDetail: true } });
    assert.equal(await bisa("mhs", "f_bahas"), true);
  } finally { await rt.close(); }
});
