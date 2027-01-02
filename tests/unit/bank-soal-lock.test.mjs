import assert from "node:assert/strict";
import test from "node:test";
import { z } from "zod";
import { examRuntime, HOUR } from "../helpers/exam-runtime.mjs";

const soal = (id, overrides = {}) => ({
  id, topikId: "t1", detail: "<p>Baru</p>", tipe: "pg", kesulitan: "sedang", audioPlayOnce: false,
  pembahasan: "", createdAt: 1,
  jawaban: [{ id: `${id}-x`, detail: "x", benar: false }, { id: `${id}-y`, detail: "y", benar: true }],
  ...overrides,
});

test("a published exam that has not ended locks the bank content it uses", async () => {
  const t = await examRuntime();
  const { prisma, as } = t;
  const bank = t.server("modul/functions");
  const refused = async (fn, action, payload) => {
    const result = await as("admin", fn, { action, payload });
    assert.equal(result.ok, false, `${action} ${JSON.stringify(payload)}`);
    assert.match(result.error, /"Ujian u1"/, "the message names the exam");
  };
  const allowed = async (fn, action, payload) =>
    assert.deepEqual({ ...(await as("admin", fn, { action, payload })) }, { ok: true });
  try {
    await t.addSoal("s1");
    await t.addSoal("s2", { topikId: "t2" });
    await t.addUjian("u1");

    await refused(bank.mutateSoalServer, "upsert", soal("s1"));
    await refused(bank.mutateSoalServer, "upsert", soal("s1", { topikId: "t2" }));
    await refused(bank.mutateSoalServer, "upsert", soal("s2"));
    await refused(bank.mutateSoalServer, "upsert", soal("s-baru"));
    await refused(bank.mutateSoalServer, "remove", { id: "s1" });
    await refused(bank.mutateSoalServer, "bulkSet", []);
    await refused(bank.mutateTopikServer, "upsert", { id: "t1", modulId: "m2", nama: "Topik 1" });
    await refused(bank.mutateTopikServer, "upsert", { id: "t1", modulId: "m1", mataKuliahId: "mk2", nama: "Topik 1" });
    await refused(bank.mutateTopikServer, "remove", { id: "t1" });
    await refused(bank.mutateTopikServer, "bulkSet", []);
    await refused(bank.mutateModulServer, "upsert", { id: "m1", nama: "m1", aktif: true, mataKuliahId: "mk2" });
    await refused(bank.mutateModulServer, "remove", { id: "m1" });
    await refused(bank.mutateModulServer, "bulkSet", []);
    const kept = await prisma.soal.findUnique({ where: { id: "s1" }, include: { jawaban: true, topik: true } });
    assert.deepEqual(
      [kept.detail, kept.topikId, kept.topik.modulId, kept.jawaban.find((j) => j.benar).id],
      ["<p>Soal s1</p>", "t1", "m1", "s1-x"],
    );

    // Names do not affect grading, and unused topics stay editable.
    await allowed(bank.mutateTopikServer, "upsert", { id: "t1", modulId: "m1", nama: "Nama baru" });
    await allowed(bank.mutateModulServer, "upsert", { id: "m1", nama: "Nama baru", aktif: true, mataKuliahId: "mk1" });
    await allowed(bank.mutateSoalServer, "upsert", soal("s2", { topikId: "t2" }));

    for (const data of [{ endAt: BigInt(Date.now() - HOUR) }, { endAt: null, status: "draft" }]) {
      await prisma.ujian.update({ where: { id: "u1" }, data });
      await allowed(bank.mutateSoalServer, "upsert", soal("s1"));
    }
    await prisma.ujian.update({ where: { id: "u1" }, data: { status: "published" } });
    await refused(bank.mutateSoalServer, "remove", { id: "s1" });
  } finally {
    await t.close();
  }
});

test("a key can be corrected until the exam begins, is logged, and never changes a finished score", async () => {
  const t = await examRuntime();
  const { prisma, as } = t;
  const { mutateSoalServer } = t.server("modul/functions");
  const save = (payload, action = "upsert") => as("pengelola", mutateSoalServer, { action, payload });
  const benar = async () => (await prisma.jawaban.findFirst({ where: { soalId: "s1", benar: true } })).id;
  const log = () => prisma.auditLog.findMany({ where: { action: "soal.ubahKunci" } });
  const pilih = (id) => soal("s1", { jawaban: ["x", "y"].map((k) => ({ id: `s1-${k}`, detail: k, benar: k === id })) });
  try {
    await t.addSoal("s1");
    await t.addSoal("s2", { topikId: "t2" });
    await t.addUjian("u1", { beginAt: BigInt(Date.now() + HOUR), endAt: BigInt(Date.now() + 2 * HOUR) });

    assert.equal((await save(pilih("y"))).ok, true);
    assert.equal(await benar(), "s1-y");
    const [entry, ...rest] = await log();
    assert.equal(rest.length, 0);
    assert.deepEqual([entry.userId, entry.entityId, JSON.parse(entry.details)],
      ["pengelola", "s1", { topikId: "t1", kunciLama: ["x"], kunciBaru: ["y"] }]);
    assert.equal((await save({ ...pilih("y"), detail: "<p>Ejaan</p>" })).ok, true);
    assert.equal((await log()).length, 1, "text edits are not key changes");

    // Anything that could break the published question pool stays refused.
    for (const [payload, action] of [
      [pilih("tidak ada")], [{ ...pilih("y"), kesulitan: "sulit" }], [{ ...pilih("y"), tipe: "multi" }],
      [soal("baru")], [{ id: "s1" }, "remove"],
    ]) assert.match((await save(payload, action)).error, /"Ujian u1"/);

    // One existing session is enough to lock, even if the clock says "not begun".
    const sesi = {
      id: "se1", ujianId: "u1", pesertaId: "a", status: "selesai", skorTotal: 10, maxSkor: 10, createdAt: 1n,
      soalIds: '["s1"]', jawaban: '[{"soalId":"s1","jawabanIds":["s1-y"],"jawabanEssay":"","ragu":false,"skor":10}]',
    };
    await prisma.sesiUjian.create({ data: sesi });
    assert.match((await save(pilih("x"))).error, /sebelum ujian mulai/);
    await prisma.sesiUjian.deleteMany();
    await prisma.ujian.update({ where: { id: "u1" }, data: { beginAt: BigInt(Date.now() - 1) } });
    assert.match((await save(pilih("x"))).error, /sebelum ujian mulai/);
    assert.equal(await benar(), "s1-y");

    await prisma.sesiUjian.create({ data: sesi });
    await prisma.ujian.update({ where: { id: "u1" }, data: { endAt: BigInt(Date.now() - 1) } });
    assert.equal((await save(pilih("x"))).ok, true, "the bank is free for the next exam");
    const after = await prisma.sesiUjian.findUnique({ where: { id: "se1" } });
    assert.deepEqual([after.skorTotal, after.jawaban], [10, sesi.jawaban]);
    assert.equal((await log()).length, 2);
  } finally {
    await t.close();
  }
});

test("bank, exam and token writes reject unknown keys and never reach another course", async () => {
  const t = await examRuntime();
  const { prisma, as } = t;
  const bank = t.server("modul/functions");
  const exam = t.server("ujian/functions");
  const refused = async (id, fn, payload, key, action = "upsert") => {
    const result = await as(id, fn, { action, payload });
    assert.equal(result.ok, false, JSON.stringify(payload));
    assert.match(result.error, key);
  };
  try {
    await t.addSoal("asing", { topikId: "t2" });
    const steal = { connect: [{ id: "t2" }] };
    await refused("pengelola", bank.mutateModulServer, { id: "m1", nama: "x", aktif: true, mataKuliahId: "mk1", topik: steal }, /topik/);
    await refused("pengelola", bank.mutateTopikServer,
      { id: "t1", modulId: "m1", nama: "x", soal: { connect: [{ id: "asing" }] } }, /soal/);
    await refused("pengelola", bank.mutateTopikServer,
      { id: "t1", modulId: "m1", nama: "x", modul: { update: { mataKuliahId: "mk2" } } }, /modul/);
    await refused("pengelola", bank.mutateSoalServer, soal("s1", { topik: steal }), /topik/);
    await refused("pengelola", bank.mutateSoalServer,
      soal("s1", { jawaban: [{ id: "j", detail: "x", benar: true, soal: steal }] }), /soal/);
    await refused("admin", bank.mutateModulServer, [{ id: "m9", nama: "x", aktif: true, topik: steal }], /topik/, "bulkSet");
    await refused("admin", bank.mutateTopikServer, { id: "t1", lain: 1 }, /lain/, "remove");
    assert.equal((await prisma.topik.findUnique({ where: { id: "t2" } })).modulId, "m2");
    assert.equal((await prisma.soal.findUnique({ where: { id: "asing" } })).topikId, "t2");
    assert.equal(await prisma.soal.count({ where: { id: "s1" } }), 0);

    await t.addUjian("draf", { status: "draft" });
    await t.addUjian("lain", { mataKuliahId: "mk2", penawaranId: "o2", topicSets: "[]" });
    const draf = t.mappers.mapUjian(await prisma.ujian.findUnique({ where: { id: "draf" } }));
    await refused("pengelola", exam.mutateUjianServer, { ...draf, sesi: { deleteMany: {} } }, /sesi/);
    await refused("pengelola", exam.mutateUjianServer, { ...draf, topicSets: [{ ...draf.topicSets[0], asing: 1 }] }, /asing/);
    assert.equal((await as("pengelola", exam.mutateUjianServer, { action: "upsert", payload: { ...draf, nama: "Baru" } })).ok, true);
    assert.equal((await prisma.ujian.findUnique({ where: { id: "draf" } })).nama, "Baru");

    await prisma.tokenUjian.create({ data: { id: "k2", ujianId: "lain", kode: "ABC" } });
    await refused("pengelola", exam.mutateTokenServer, { id: "k1", ujianId: "draf", kode: "ABC", ujian: steal }, /ujian/);
    await refused("pengelola", exam.mutateTokenServer, { id: "k2", ujianId: "draf", kode: "ABC" }, /Forbidden/);
    assert.equal((await prisma.tokenUjian.findUnique({ where: { id: "k2" } })).ujianId, "lain");
    const token = { id: "k1", ujianId: "draf", kode: "XYZ", expireAt: Date.now() + HOUR };
    assert.equal((await as("pengelola", exam.mutateTokenServer, { action: "upsert", payload: token })).ok, true);
  } finally {
    await t.close();
  }
});

test("stored rich text is sanitized on every bank and exam write", async () => {
  const t = await examRuntime();
  const { prisma, as } = t;
  const bank = t.server("modul/functions");
  const exam = t.server("ujian/functions");
  const keep = '<p>$a &lt; b$ dan $$\\frac{1}{2}$$ <img src="file://f_1" alt="Gambar"> ' +
    '<a href="file://f_audio">audio.mp3</a> <img src="data:image/png;base64,AAAA"></p>';
  const active = '<iframe title="x"></iframe><b onclick="void 0">tebal</b>';
  const clean = `${keep}<b>tebal</b>`;
  const dirtySoal = (id) => soal(id, {
    detail: keep + active, pembahasan: keep + active, audioFileId: "f_audio",
    jawaban: [{ id: `${id}-x`, detail: keep + active, benar: true }, { id: `${id}-y`, detail: "1 $a<b$", benar: false }],
  });
  const stored = async (id) => {
    const row = await prisma.soal.findUnique({ where: { id }, include: { jawaban: { orderBy: { id: "asc" } } } });
    return [row.detail, row.pembahasan, row.audioFileId, ...row.jawaban.map((j) => j.detail)];
  };
  const expected = [clean, clean, "f_audio", clean, "1 $a&lt;b$"];
  try {
    for (const [action, payload] of [["upsert", dirtySoal("s1")], ["bulkSet", [dirtySoal("s1")]]]) {
      assert.equal((await as("admin", bank.mutateSoalServer, { action, payload })).ok, true);
      assert.deepEqual(await stored("s1"), expected, action);
    }
    // Saving already clean content again must not change it.
    const row = t.mappers.mapSoal(await prisma.soal.findUnique({ where: { id: "s1" }, include: { jawaban: true } }));
    assert.equal((await as("admin", bank.mutateSoalServer, { action: "upsert", payload: row })).ok, true);
    assert.deepEqual(await stored("s1"), expected);

    await t.addUjian("draf", { status: "draft" });
    const draf = t.mappers.mapUjian(await prisma.ujian.findUnique({ where: { id: "draf" } }));
    const payload = { ...draf, deskripsi: keep + active };
    for (const [action, data] of [["upsert", payload], ["bulkSet", [payload]]]) {
      assert.equal((await as("admin", exam.mutateUjianServer, { action, payload: data })).ok, true);
      assert.equal((await prisma.ujian.findUnique({ where: { id: "draf" } })).deskripsi, clean, action);
    }
  } finally {
    await t.close();
  }
});

test("restoring a backup sanitizes questions and exam descriptions", async () => {
  const t = await examRuntime();
  const { prisma, as } = t;
  const backup = t.server("backup/functions", {
    "../files/functions": { fileBackupSchema: z.any(), exportFilesServer: async () => [] },
  });
  const active = 'Isi $x^2$ <b onclick="void 0">tebal</b>';
  const clean = "Isi $x^2$ <b>tebal</b>";
  try {
    const passwordHash = ["pbkdf2", "1000", `${"A".repeat(22)}==`, `${"A".repeat(43)}=`].join("$");
    await prisma.user.updateMany({ data: { passwordHash } });
    await t.addSoal("s1", { detail: active, pembahasan: active });
    await t.addUjian("u1", { deskripsi: active });
    const data = await as("admin", backup.exportBackupServer);
    assert.equal((await as("admin", backup.importBackupServer, { ...data, files: undefined })).ok, true);
    const row = await prisma.soal.findUnique({ where: { id: "s1" } });
    assert.deepEqual([row.detail, row.pembahasan], [clean, clean]);
    assert.equal((await prisma.ujian.findUnique({ where: { id: "u1" } })).deskripsi, clean);
  } finally {
    await t.close();
  }
});
