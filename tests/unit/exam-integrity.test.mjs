import assert from "node:assert/strict";
import test from "node:test";
import { examRuntime, HOUR, topicSets } from "../helpers/exam-runtime.mjs";

const answers = (sesi, pilihan) => JSON.parse(sesi.jawaban).map((j) => ({
  soalId: j.soalId, jawabanIds: pilihan[j.soalId] ?? [], jawabanEssay: "", ragu: false,
}));

test("keys and scores open only after the exam ended for everyone", async () => {
  const t = await examRuntime();
  const { prisma, as } = t;
  const sesi = t.server("sesi/functions");
  const { buildSnapshotForUser } = t.server("repos/snapshot");
  const meta = JSON.stringify({ id: "f_kunci", name: "x", mime: "image/png", size: 1, createdAt: 1, extension: ".png" });
  const { getStoredFileUrl } = t.server("files/functions", {
    "node:fs/promises": {
      readFile: async (path) => path.endsWith(".json") ? meta : Buffer.from("x"),
      stat: async () => ({ isFile: () => true }),
    },
  });
  const view = async (id) => {
    const snapshot = await buildSnapshotForUser(await prisma.user.findUnique({ where: { id } }));
    return {
      kunci: snapshot.soal.some((s) => s.jawaban.some((j) => j.benar)),
      pembahasan: snapshot.soal.some((s) => s.pembahasan !== ""),
      skor: snapshot.sesi.some((s) => s.skorTotal !== undefined || s.jawaban.some((j) => j.skor !== undefined)),
      tampil: snapshot.ujian[0].showResult,
      // A picture that is only used in the pembahasan.
      berkas: await as(id, getStoredFileUrl, { id: "f_kunci" }).then(() => true, () => false),
    };
  };
  const closed = { kunci: false, pembahasan: false, skor: false, tampil: false, berkas: false };
  const open = { kunci: true, pembahasan: true, skor: true, tampil: true, berkas: true };
  const setEnd = (ms) => prisma.ujian.update({ where: { id: "u1" }, data: { endAt: ms === null ? null : BigInt(ms) } });
  const setB = (data) => prisma.sesiUjian.updateMany({ where: { pesertaId: "b" }, data });
  try {
    await t.addSoal("s1", { pembahasan: '<img src="file://f_kunci">' });
    await t.addUjian("u1");
    const a = await as("a", sesi.createSesiServer, { ujianId: "u1" });
    assert.equal((await as("b", sesi.createSesiServer, { ujianId: "u1" })).ok, true);
    const row = await prisma.sesiUjian.findUnique({ where: { id: a.sesiId } });
    const submitted = await as("a", sesi.saveParticipantSesiServer,
      { sesiId: a.sesiId, action: "submit", jawaban: answers(row, { s1: ["s1-x"] }) });
    assert.equal(submitted.ok, true);

    assert.deepEqual(await view("a"), closed, "others still work and the exam is open");
    await setEnd(Date.now() - 1000);
    assert.deepEqual(await view("a"), closed, "a longer personal deadline still counts");
    await setB({ status: "selesai" });
    assert.deepEqual(await view("a"), open);
    await setEnd(Date.now() + HOUR);
    assert.deepEqual(await view("a"), closed, "someone may still start");

    await setEnd(null);
    assert.deepEqual(await view("a"), open, "without an end time only running sessions matter");
    await setB({ status: "sedang" });
    assert.deepEqual(await view("a"), closed);
    await setB({ endsAt: BigInt(Date.now() - HOUR) });
    assert.deepEqual(await view("a"), open, "an abandoned session past its deadline cannot be worked on");
  } finally {
    await t.close();
  }
});

test("an exam with sessions cannot be deleted, one without can", async () => {
  const t = await examRuntime();
  const { prisma, as } = t;
  const { mutateUjianServer } = t.server("ujian/functions");
  try {
    await t.addUjian("u1");
    await t.addUjian("kosong");
    for (const [pesertaId, status] of [["a", "selesai"], ["b", "sedang"]]) {
      await prisma.sesiUjian.create({ data: { id: `se-${pesertaId}`, ujianId: "u1", pesertaId, status, createdAt: 1n } });
    }
    for (const id of ["pengelola", "admin"]) {
      const result = await as(id, mutateUjianServer, { action: "remove", payload: { id: "u1" } });
      assert.equal(result.ok, false);
      assert.match(result.error, /2 hasil/);
      assert.match(result.error, /1 .*sedang/);
      assert.match(result.error, /[Ss]impan/);
    }
    const replaced = await as("admin", mutateUjianServer, { action: "bulkSet", payload: [] });
    assert.equal(replaced.ok, false);
    assert.equal(await prisma.sesiUjian.count(), 2);
    assert.equal((await as("pengelola", mutateUjianServer, { action: "remove", payload: { id: "kosong" } })).ok, true);
    assert.equal(await prisma.ujian.count(), 1);
  } finally {
    await t.close();
  }
});

test("publish refuses invalid points and keys, naming the question", async () => {
  const t = await examRuntime();
  const { prisma, as } = t;
  const { mutateUjianServer } = t.server("ujian/functions");
  const publish = () => as("pengelola", mutateUjianServer, { action: "publish", payload: { id: "u1" } });
  try {
    await t.addSoal("s1");
    await t.addSoal("e1", { tipe: "essay", jawaban: [], createdAt: 2n });
    await t.addUjian("u1", { status: "draft" });
    for (const [data, message] of [
      [{ poinBenar: 0 }, /Poin benar/], [{ poinSalah: 1 }, /Poin salah/],
      [{ poinKosong: 10 }, /Poin kosong/],
    ]) {
      await prisma.ujian.update({ where: { id: "u1" }, data });
      const result = await publish();
      assert.equal(result.ok, false);
      assert.match(result.error, message);
      await prisma.ujian.update({ where: { id: "u1" }, data: { poinBenar: 10, poinSalah: 0, poinKosong: 0 } });
    }
    const cases = [
      ["pg", []], ["pg", [["x", true]]], ["pg", [["x", false], ["y", false]]], ["pg", [["x", true], ["y", true]]],
      ["bs", [["x", true], ["y", true]]], ["multi", [["x", false], ["y", false]]],
    ];
    for (const [tipe, jawaban] of cases) {
      await t.addSoal("buruk", { tipe, jawaban, detail: "<p>Ibu <b>kota</b> &amp; provinsi?</p>", createdAt: 3n });
      const result = await publish();
      assert.equal(result.ok, false, `${tipe} ${JSON.stringify(jawaban)}`);
      assert.match(result.error, /nomor 3 .*"Topik 1".*"Ibu kota & provinsi\?"/);
      await prisma.soal.delete({ where: { id: "buruk" } });
    }
    await t.addSoal("m1", { tipe: "multi", jawaban: [["x", true], ["y", true]] });
    assert.deepEqual({ ...(await publish()) }, { ok: true });
  } finally {
    await t.close();
  }
});

test("stored totals are rounded to two decimals", async () => {
  const t = await examRuntime();
  const { prisma, as } = t;
  const sesi = t.server("sesi/functions");
  try {
    for (const id of ["s1", "s2", "s3"]) await t.addSoal(id);
    await t.addUjian("u1", { poinBenar: 0.1, topicSets: topicSets("t1", 3) });
    const a = await as("a", sesi.createSesiServer, { ujianId: "u1" });
    const row = await prisma.sesiUjian.findUnique({ where: { id: a.sesiId } });
    await as("a", sesi.saveParticipantSesiServer, {
      sesiId: a.sesiId, action: "submit", jawaban: answers(row, { s1: ["s1-x"], s2: ["s2-x"], s3: ["s3-x"] }),
    });
    const done = await prisma.sesiUjian.findUnique({ where: { id: a.sesiId } });
    assert.deepEqual([done.skorTotal, done.maxSkor], [0.3, 0.3]);
  } finally {
    await t.close();
  }
});
