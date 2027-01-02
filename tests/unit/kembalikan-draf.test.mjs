import assert from "node:assert/strict";
import test from "node:test";
import { examRuntime, HOUR, topicSets } from "../helpers/exam-runtime.mjs";

test("a published exam returns to draft until the first participant starts, then can be published again", async () => {
  const t = await examRuntime();
  const { prisma, as } = t;
  const { mutateUjianServer } = t.server("ujian/functions");
  const { createSesiServer } = t.server("sesi/functions");
  const ubah = (oleh, action) => as(oleh, mutateUjianServer, { action, payload: { id: "u1" } });
  const ujian = () => prisma.ujian.findUnique({ where: { id: "u1" }, select: { status: true, soalBeku: true } });
  try {
    await t.addSoal("s1");
    await t.addUjian("u1", { soalBeku: "[]" });
    await prisma.tokenUjian.create({ data: { id: "tk", ujianId: "u1", kode: "LAB" } });
    for (const orang of ["lain", "korektor", "a"]) assert.equal((await ubah(orang, "unpublish")).ok, false, orang);
    assert.equal((await ujian()).status, "published");

    assert.deepEqual({ ...(await ubah("pengelola", "unpublish")) }, { ok: true });
    assert.deepEqual({ ...(await ujian()) }, { status: "draft", soalBeku: null }, "leftover questions are dropped");
    assert.equal(await prisma.tokenUjian.count(), 1, "the room token stays");
    assert.match((await ubah("admin", "unpublish")).error, /masih berupa draf/);
    assert.match((await as("a", createSesiServer, { ujianId: "u1" })).error, /tidak terdaftar|belum dipublikasikan/);

    assert.deepEqual({ ...(await ubah("pengelola", "publish")) }, { ok: true });
    assert.equal((await as("a", createSesiServer, { ujianId: "u1" })).ok, true);
    assert.match((await ubah("admin", "unpublish")).error, /Sudah ada peserta yang mulai/);
    assert.equal((await ujian()).status, "published");
  } finally {
    await t.close();
  }
});

test("starting and returning to draft at the same moment never leaves a session on a draft", async () => {
  const t = await examRuntime();
  const { mutateUjianServer } = t.server("ujian/functions");
  const { createSesiServer } = t.server("sesi/functions");
  try {
    await t.addSoal("s1");
    for (let i = 0; i < 6; i++) {
      await t.addUjian(`u${i}`, { topicSets: topicSets("t1", 1), endAt: BigInt(Date.now() + HOUR) });
      const mulai = () => t.as("a", createSesiServer, { ujianId: `u${i}` });
      const draf = () => t.as("admin", mutateUjianServer, { action: "unpublish", payload: { id: `u${i}` } });
      await Promise.all(i % 2 ? [mulai(), draf()] : [draf(), mulai()]);
    }
    assert.equal(await t.prisma.sesiUjian.count({ where: { ujian: { status: "draft" } } }), 0);
  } finally {
    await t.close();
  }
});
