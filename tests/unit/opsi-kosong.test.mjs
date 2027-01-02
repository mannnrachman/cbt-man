import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { masalahSoal } from "../../src/lib/cbt/impor-soal.ts";
import { adaIsi } from "../../src/lib/cbt/sanitize.ts";
import { examRuntime, HOUR } from "../helpers/exam-runtime.mjs";

const soal = (id, pilihan) => ({
  id, topikId: "t1", detail: "Soal", tipe: "pg", kesulitan: "sedang", audioPlayOnce: false, pembahasan: "", createdAt: 1,
  jawaban: pilihan.map((detail, i) => ({ id: `${id}-${i}`, detail, benar: i === 0 })),
});

test("what the editor leaves behind after deleting counts as empty, an image or a formula does not", () => {
  for (const kosong of ["", "  ", "<br>", "<p><br></p>", "<div>&nbsp;</div>"]) {
    assert.equal(adaIsi(kosong), false, kosong);
    assert.equal(masalahSoal(soal("s", ["a", kosong])), "Ada pilihan jawaban yang kosong", kosong);
  }
  for (const isi of ["0", '<img src="file://f_1">', "$x^2$", "a &lt; b", "< 5 >", "<"]) assert.equal(adaIsi(isi), true, isi);
  const mulai = performance.now();
  adaIsi("<".repeat(200_000));
  adaIsi("<a".repeat(200_000));
  assert.ok(performance.now() - mulai < 1_000, "a long run of < does not block the server");
});

test("participants never get an empty choice: saving and publishing refuse it, old questions can still be fixed", async () => {
  const t = await examRuntime();
  const { mutateSoalServer } = t.server("modul/functions");
  const { mutateUjianServer } = t.server("ujian/functions");
  const simpan = (payload) => t.as("admin", mutateSoalServer, { action: "upsert", payload });
  const terbit = () => t.as("admin", mutateUjianServer, { action: "publish", payload: { id: "u1" } });
  try {
    assert.match((await simpan(soal("s1", ["a", "b", "<br>"]))).error, /pilihan jawaban yang kosong/);
    assert.equal(await t.prisma.soal.count(), 0);

    await t.addSoal("lama", { jawaban: [["x", true], ["y", false], ["", false]] });
    await t.addUjian("u1", { status: "draft", beginAt: BigInt(Date.now() + HOUR), endAt: BigInt(Date.now() + 2 * HOUR) });
    assert.match((await terbit()).error, /Soal nomor 1 .* memiliki pilihan jawaban yang kosong/);
    assert.equal((await simpan(soal("lama", ["a", "b", ""]))).ok, true, "an old question is not stuck");
    assert.equal((await simpan(soal("lama", ["a", "b"]))).ok, true);
    assert.deepEqual({ ...(await terbit()) }, { ok: true });
  } finally {
    await t.close();
  }
});

test("the result page names every question type", () => {
  const halaman = readFileSync(new URL("../../src/routes/_authenticated/peserta.ujian.$id.hasil.tsx", import.meta.url), "utf8");
  const label = Object.fromEntries([...halaman.match(/TIPE_SOAL: Record<TipeSoal, string> = \{([^}]*)\}/)[1].matchAll(/(\w+): "([^"]*)"/g)].map((m) => [m[1], m[2]]));
  assert.deepEqual(label, {
    pg: "Pilihan ganda", multi: "Pilihan ganda, boleh lebih dari satu jawaban", bs: "Benar atau salah", essay: "Esai",
  });
  assert.match(halaman, /\{TIPE_SOAL\[soal\.tipe\]\}/);
});
