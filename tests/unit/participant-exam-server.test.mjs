import assert from "node:assert/strict";
import test from "node:test";
import * as answers from "../../src/lib/cbt/session-answers.ts";
import { compareAndSetMembership } from "../../src/lib/cbt/penawaran-membership.ts";
import { createServerFn, database, load, runtime } from "../helpers/security-runtime.mjs";

const MINUTE = 60_000;
const soal = {
  id: "q",
  topikId: "t",
  detail: "Soal",
  tipe: "pg",
  kesulitan: "mudah",
  audioPlayOnce: false,
  pembahasan: "",
  createdAt: 0,
  jawaban: [
    { id: "a", detail: "A", benar: true },
    { id: "b", detail: "B", benar: false },
  ],
};
const answer = (id) => [{ soalId: "q", jawabanIds: id ? [id] : [], jawabanEssay: "", ragu: false }];

/** Real handlers on a real database; `hooks.beforeClose` runs just before a session is finished. */
async function setup() {
  const db = database();
  const caller = { id: "p" };
  const hooks = {};
  const prisma = new Proxy(db.prisma, {
    get(target, key) {
      if (key !== "sesiUjian") return target[key];
      return new Proxy(target.sesiUjian, {
        get(model, method) {
          if (method !== "updateMany") return model[method];
          return async (args) => {
            if (args.data.status === "selesai" && hooks.beforeClose) {
              const run = hooks.beforeClose;
              hooks.beforeClose = undefined;
              await run();
            }
            return model.updateMany(args);
          };
        },
      });
    },
  });
  const rt = runtime(prisma, () => caller.id);
  const shared = {
    "@tanstack/react-start": { createServerFn },
    "@tanstack/start-server-core": { getRequestIP: () => "127.0.0.1", setResponseHeader() {} },
    "../db/prisma": { prisma },
    "../db/auth": rt.auth,
    "../db/audit": rt.audit,
    "../db/json": rt.json,
    "../repos/mappers": rt.mappers,
    "@/lib/cbt/types": rt.types,
    "@/lib/cbt/roles": rt.roles,
    "@/lib/cbt/cidr": load("src/lib/cbt/cidr.ts", {
      "@tanstack/start-server-core": { getRequestIP: () => "127.0.0.1", getRequestHeaders: () => new Headers() },
    }),
  };
  const sesi = load("src/lib/server/sesi/functions.ts", {
    ...shared,
    "../db/session": {
      deleteSessionsForUser: (userId) => db.prisma.session.deleteMany({ where: { userId } }),
    },
    "@/lib/cbt/scoring": load("src/lib/cbt/scoring.ts"),
    "@/lib/cbt/session-answers": answers,
    "@/lib/cbt/storage": load("src/lib/cbt/storage.ts"),
  });
  const ujian = load("src/lib/server/ujian/functions.ts", {
    ...shared,
    "@/lib/cbt/exam-audience": {},
    "@/lib/cbt/rate-limit": {},
    "../files/functions": { pastikanFileBolehDipakai: async () => {} },
    "../db/id.server": {},
  });
  const akademik = load("src/lib/server/akademik/functions.ts", {
    ...shared,
    "@/lib/cbt/penawaran-membership": { compareAndSetMembership },
  });
  const snapshot = load("src/lib/server/repos/snapshot.ts", {
    "@/lib/server/db/prisma": { prisma },
    "@/lib/server/db/json": rt.json,
    "@/lib/cbt/session-answers": answers,
    "@/lib/cbt/ujian-scope": rt.scope,
    "@/lib/cbt/roles": rt.roles,
    "./mappers": rt.mappers,
  });

  const now = Date.now();
  const user = (id, role, unitId = null) =>
    db.prisma.user.create({
      data: { id, username: id, namaLengkap: `Nama ${id}`, role, unitId, passwordHash: "x", createdAt: 0n },
    });
  for (const id of ["u_1", "u_2"]) {
    await db.prisma.unitAkademik.create({ data: { id, nama: id, tipe: "prodi" } });
  }
  await user("admin", "super_admin");
  await user("p", "mahasiswa", "u_1");
  await user("other", "mahasiswa", "u_2");
  await db.prisma.mataKuliah.create({ data: { id: "mk", kode: "MK", nama: "MK", sks: 1 } });
  await db.prisma.penawaranMataKuliah.create({
    data: { id: "kelas", mataKuliahId: "mk", kodeKelas: "A", pesertaIds: '["p"]', createdAt: 0n },
  });
  await db.prisma.modul.create({ data: { id: "m", nama: "M", mataKuliahId: "mk" } });
  await db.prisma.topik.create({ data: { id: "t", nama: "T", modulId: "m" } });
  await db.prisma.soal.create({
    data: {
      id: "q",
      topikId: "t",
      detail: "Soal",
      tipe: "pg",
      kesulitan: "mudah",
      createdAt: 0n,
      jawaban: { create: soal.jawaban },
    },
  });
  await db.prisma.ujian.create({
    data: {
      id: "x",
      nama: "Ujian kelas",
      durasiMenit: 30,
      poinBenar: 10,
      status: "published",
      beginAt: BigInt(now - 10 * MINUTE),
      endAt: BigInt(now + 50 * MINUTE),
      penawaranId: "kelas",
      mataKuliahId: "mk",
      topicSets: JSON.stringify([
        { id: "ts", topikId: "t", jumlah: 1, jumlahOpsi: 2, acakSoal: false, acakJawaban: false },
      ]),
      createdBy: "admin",
      createdAt: 0n,
    },
  });

  return {
    ...sesi,
    ...ujian,
    ...akademik,
    ...snapshot,
    db: db.prisma,
    close: db.close,
    hooks,
    now,
    as: (id) => void (caller.id = id),
    start: (endsIn = 30 * MINUTE, saved = "", pesertaId = "p") =>
      db.prisma.sesiUjian.create({
        data: {
          id: `s_${pesertaId}`,
          ujianId: "x",
          pesertaId,
          status: "sedang",
          mulaiAt: BigInt(now - 5 * MINUTE),
          endsAt: BigInt(now + endsIn),
          soalIds: '["q"]',
          soalSnapshot: JSON.stringify([soal]),
          jawaban: JSON.stringify(answer(saved)),
          createdAt: 0n,
        },
      }),
    row: (id = "s_p") => db.prisma.sesiUjian.findUnique({ where: { id } }),
    save: (action, saved, extra = {}) =>
      sesi.saveParticipantSesiServer({
        data: { sesiId: "s_p", action, jawaban: answer(saved), ...extra },
      }),
  };
}

function scenario(name, run) {
  test(name, async () => {
    const t = await setup();
    try {
      await run(t);
    } finally {
      await t.close();
    }
  });
}

scenario("class members get and can start a class-only exam; outsiders and other members stay hidden", async (t) => {
  const member = await t.buildSnapshotForUser(await t.db.user.findUnique({ where: { id: "p" } }));
  assert.deepEqual(member.ujian.map((item) => item.id), ["x"]);
  assert.equal(member.penawaran.length, 0);
  assert.equal(JSON.stringify(member).includes("Nama other"), false);

  const outsider = await t.buildSnapshotForUser(await t.db.user.findUnique({ where: { id: "other" } }));
  assert.equal(outsider.ujian.length, 0);

  const started = await t.createSesiServer({ data: { ujianId: "x" } });
  assert.equal(started.ok, true);
  t.as("other");
  assert.equal((await t.createSesiServer({ data: { ujianId: "x" } })).ok, false);
  assert.equal((await t.getParticipantSesiStateServer({ data: { sesiId: started.sesiId } })).ok, false);
});

scenario("a started session survives losing the class, unit and prodi", async (t) => {
  await t.start();
  await t.db.penawaranMataKuliah.update({ where: { id: "kelas" }, data: { pesertaIds: "[]" } });
  await t.db.user.update({ where: { id: "p" }, data: { unitId: null } });

  assert.equal((await t.getParticipantSesiStateServer({ data: { sesiId: "s_p" } })).ok, true);
  assert.equal((await t.save("save", "b")).ok, true);
  const snapshot = await t.buildSnapshotForUser(await t.db.user.findUnique({ where: { id: "p" } }));
  assert.deepEqual(snapshot.ujian.map((item) => item.id), ["x"]);
  assert.deepEqual(snapshot.sesi.map((item) => item.id), ["s_p"]);
  assert.equal(snapshot.soal.length, 1);
  assert.equal((await t.createSesiServer({ data: { ujianId: "x" } })).sesiId, "s_p", "resume works");
  assert.equal((await t.save("submit", "a")).ok, true);
  const row = await t.row();
  assert.deepEqual([row.status, row.skorTotal], ["selesai", 10]);
});

scenario("session ownership does not open drafts or other participants' sessions", async (t) => {
  await t.start();
  t.as("other");
  assert.equal((await t.save("save", "a")).error, "Forbidden");
  t.as("p");
  await t.db.ujian.update({ where: { id: "x" }, data: { status: "draft" } });
  assert.equal((await t.save("save", "a")).error, "Forbidden");
});

scenario("a class member with a running session cannot be removed", async (t) => {
  await t.start();
  t.as("admin");
  const change = (pesertaIds) =>
    t.mutatePenawaranMembershipServer({
      data: {
        id: "kelas",
        expectedPengampuIds: [],
        expectedPesertaIds: ["p"],
        pengampuIds: [],
        pesertaIds,
      },
    });
  const refused = await change([]);
  assert.equal(refused.ok, false);
  assert.match(refused.error, /Nama p.*sedang mengerjakan/);
  assert.equal((await t.db.penawaranMataKuliah.findUnique({ where: { id: "kelas" } })).pesertaIds, '["p"]');

  await t.db.sesiUjian.update({ where: { id: "s_p" }, data: { status: "selesai" } });
  assert.equal((await change([])).ok, true);
});

scenario("a time-up submit before the server deadline is refused, a deliberate one is not", async (t) => {
  await t.start();
  const early = await t.save("submit", "a", { timeUp: true });
  assert.equal(early.ok, false);
  assert.ok(!early.closed);
  assert.ok(Math.abs(early.serverNow - Date.now()) < 5_000);
  assert.equal(early.endsAt, t.now + 30 * MINUTE);
  assert.equal((await t.row()).status, "sedang");

  assert.equal((await t.save("submit", "a")).ok, true);
  assert.equal((await t.row()).skorTotal, 10);
});

scenario("a time-up submit is accepted within the grace period and its answers are graded", async (t) => {
  await t.start(-10_000);
  const late = await t.save("save", "a");
  assert.equal(late.ok, false, "autosave after the deadline stays refused");
  assert.ok(!late.closed);
  assert.equal((await t.save("submit", "a", { timeUp: true })).ok, true);
  assert.equal((await t.row()).skorTotal, 10);
});

scenario("an extension that lands during a time-up submit keeps the session open", async (t) => {
  await t.start(-1_000);
  t.hooks.beforeClose = () =>
    t.db.sesiUjian.update({ where: { id: "s_p" }, data: { endsAt: BigInt(t.now + 10 * MINUTE) } });
  const result = await t.save("submit", "a", { timeUp: true });
  assert.equal(result.ok, false);
  assert.ok(!result.closed);
  assert.equal((await t.row()).status, "sedang");
});

scenario("after the grace period the server closes the session from saved answers and says so", async (t) => {
  await t.start(-31_000, "a");
  const result = await t.save("submit", "b", { timeUp: true });
  assert.equal(result.ok, false);
  assert.equal(result.closed, true);
  const row = await t.row();
  assert.deepEqual([row.status, row.skorTotal], ["selesai", 10]);
});

scenario("polling returns the server clock", async (t) => {
  await t.start();
  const state = await t.getParticipantSesiStateServer({ data: { sesiId: "s_p" } });
  assert.ok(Math.abs(state.serverNow - Date.now()) < 5_000);
});

scenario("the sweep grades expired sessions without a browser and leaves the rest alone", async (t) => {
  await t.start(-60_000, "a");
  await t.start(-10_000, "a", "other");
  await Promise.all([t.sweepExpiredSesiServer(), t.sweepExpiredSesiServer()]);
  const row = await t.row();
  assert.deepEqual([row.status, row.skorTotal, row.maxSkor], ["selesai", 10, 10]);
  assert.equal(Number(row.selesaiAt), t.now - 60_000, "finished at its deadline, not at sweep time");
  assert.equal((await t.row("s_other")).status, "sedang", "still inside the submit grace");
});

scenario("the sweep does not close a session whose schedule is extended meanwhile", async (t) => {
  await t.start(-60_000, "a");
  t.hooks.beforeClose = () =>
    t.db.sesiUjian.update({ where: { id: "s_p" }, data: { endsAt: BigInt(t.now + 10 * MINUTE) } });
  await t.sweepExpiredSesiServer();
  assert.equal((await t.row()).status, "sedang");
});

scenario("extending the schedule gives running sessions the same extra minutes", async (t) => {
  await t.start(20 * MINUTE);
  await t.start(50 * MINUTE, "", "other");
  await t.db.sesiUjian.update({ where: { id: "s_other" }, data: { status: "selesai" } });
  t.as("admin");
  const result = await t.extendJadwalUjianServer({
    data: { ujianId: "x", newEndAt: t.now + 65 * MINUTE },
  });
  assert.equal(result.ok, true);
  assert.equal(Number((await t.row()).endsAt), t.now + 35 * MINUTE);
  assert.equal(Number((await t.row("s_other")).endsAt), t.now + 50 * MINUTE, "finished sessions are untouched");
  const stale = await t.extendJadwalUjianServer({
    data: { ujianId: "x", newEndAt: t.now + 60 * MINUTE },
  });
  assert.equal(stale.ok, false);
  assert.equal(Number((await t.row()).endsAt), t.now + 35 * MINUTE, "a refused extension changes nothing");
});

scenario("force submit grades an answer saved while it was grading", async (t) => {
  await t.start(30 * MINUTE, "b");
  t.hooks.beforeClose = async () => {
    t.as("p");
    assert.equal((await t.save("save", "a")).ok, true);
  };
  t.as("admin");
  const closed = await t.actionLiveSesiServer({ data: { sesiId: "s_p", action: "forceSubmit" } });
  assert.equal(closed.ok, true);
  const row = await t.row();
  assert.deepEqual([row.status, row.skorTotal], ["selesai", 10]);
  assert.deepEqual(JSON.parse(row.jawaban)[0].jawabanIds, ["a"]);
});
