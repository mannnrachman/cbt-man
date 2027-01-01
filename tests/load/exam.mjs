// Run with Node 24: node tests/load/exam.mjs 50 100 250 500 1000
// One isolated SQLite database per stage. No HTTP, browser or password login.
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { createServerFn, database, load, runtime } from "../helpers/security-runtime.mjs";
import { createSeedDataset, seedDatabase } from "../../src/lib/server/db/seed-shared.mjs";

// LOAD_SECONDS=60 adds overlapping autosaves every 2 s and status reads every 10 s.
const seconds = Number(process.env.LOAD_SECONDS ?? 0);
assert(Number.isInteger(seconds) && seconds >= 0 && seconds <= 3600 && seconds % 10 === 0);
// QUESTION_COPIES=4 expands the 15-question demo to 60 unique IDs.
const copies = Number(process.env.QUESTION_COPIES ?? 1);
assert(Number.isInteger(copies) && copies >= 1 && copies <= 10);
const context = new AsyncLocalStorage();
const ids = load("src/lib/server/db/id.server.ts");
const ujianId = "ex_demo_live_preview";

function handlers(prisma) {
  const r = runtime(prisma, () => context.getStore());
  const session = load("src/lib/server/db/session.ts", {
    "./prisma": { prisma },
    "@tanstack/react-start/server": { getCookie: () => context.getStore() },
  });
  const auth = load("src/lib/server/db/auth.ts", {
    "./prisma": { prisma },
    "./json": r.json,
    "./session": session,
    "@/lib/cbt/ujian-scope": r.scope,
    "./seed-shared.mjs": {},
    "@/lib/cbt/hash": {},
    "./id.server": ids,
  });
  const answers = load("src/lib/cbt/session-answers.ts", {
    "./state-machines.ts": load("src/lib/cbt/state-machines.ts", {
      "./availability.ts": load("src/lib/cbt/availability.ts"),
    }),
  });
  const snapshot = load("src/lib/server/repos/snapshot.ts", {
    "@/lib/server/db/prisma": { prisma },
    "@/lib/server/db/json": r.json,
    "@/lib/cbt/session-answers": answers,
    "@/lib/cbt/ujian-scope": r.scope,
    "./mappers": r.mappers,
  });
  const api = load("src/lib/server/sesi/functions.ts", {
    "@tanstack/react-start": { createServerFn },
    "@tanstack/start-server-core": { setResponseHeader() {}, getRequestIP: () => "127.0.0.1" },
    "../db/prisma": { prisma },
    "../db/auth": auth,
    "../db/session": session,
    "../db/audit": r.audit,
    "../db/json": r.json,
    "../repos/mappers": r.mappers,
    "@/lib/cbt/types": r.types,
    "@/lib/cbt/storage": load("src/lib/cbt/storage.ts"),
    "@/lib/cbt/cidr": load("src/lib/cbt/cidr.ts"),
    "@/lib/cbt/scoring": load("src/lib/cbt/scoring.ts"),
    "@/lib/cbt/session-answers": answers,
  });
  return { session, api, auth, snapshot };
}

async function stage(count, prisma) {
  const { session, api, auth, snapshot } = handlers(prisma);
  await prisma.$queryRawUnsafe("PRAGMA journal_mode=WAL");
  await prisma.$queryRawUnsafe("PRAGMA busy_timeout=5000");
  const dataset = await createSeedDataset({
    uid: ids.uid,
    now: Date.now(),
    hashPassword: async () => "test-only",
  });
  const originals = dataset.soal.slice();
  for (let i = 1; i < copies; i++) {
    for (const question of originals) {
      dataset.soal.push({
        ...question,
        id: ids.uid("q_"),
        jawaban: question.jawaban.map((option) => ({ ...option, id: ids.uid("a_") })),
      });
    }
  }
  const demo = dataset.ujian.find((exam) => exam.id === ujianId);
  for (const topic of demo.topicSets) topic.jumlah *= copies;
  const questionCount = dataset.soal.length;
  await seedDatabase({ prisma, dataset, stringifyJson: JSON.stringify });
  const exam = await prisma.ujian.findUniqueOrThrow({ where: { id: ujianId } });
  const users = Array.from({ length: count }, (_, i) => {
    const id = "load-" + i;
    return {
      id,
      username: id,
      namaLengkap: id,
      passwordHash: "test-only",
      role: "mahasiswa",
      unitId: JSON.parse(exam.groupIds)[0],
      createdAt: BigInt(Date.now()),
    };
  });
  await prisma.user.createMany({ data: users });
  const participants = new Map();
  for (const user of users) {
    const token = await session.createSession(user.id, "Desktop", user.id);
    participants.set(user.id, { id: user.id, token });
  }
  if (process.env.LOAD_TOKEN === "1") {
    await prisma.ujian.update({ where: { id: ujianId }, data: { tokenAktif: true } });
    const first = participants.values().next().value;
    const denied = await context.run(first.token, () => api.createSesiServer({ data: { ujianId } }));
    assert.equal(denied.ok, false);
    assert.match(denied.error, /token/);
    await prisma.tokenClaim.createMany({
      data: users.map(({ id }) => ({
        id: ids.uid("claim_"), pesertaId: id, ujianId, kode: "demo", claimedAt: BigInt(Date.now()),
      })),
    });
  }
  async function wave(label, fn) {
    const start = performance.now();
    const samples = [];
    const results = await Promise.allSettled(
      [...participants.values()].map((p) =>
        context.run(p.token, async () => {
          const result = await fn(p);
          assert.equal(result.ok, true, result.error);
          samples.push(performance.now() - start);
        }),
      ),
    );
    samples.sort((a, b) => a - b);
    const failures = results.filter((r) => r.status === "rejected");
    const percentile = (n) => Math.round(samples[Math.ceil(samples.length * n) - 1] ?? 0);
    console.log(
      JSON.stringify({
        count,
        questionCount,
        label,
        errors: failures.length,
        p50: percentile(0.5),
        p95: percentile(0.95),
        max: percentile(1),
      }),
    );
    if (failures.length) throw failures[0].reason;
  }
  await wave("start", async (p) => {
    const result = await api.createSesiServer({ data: { ujianId } });
    p.sesiId = result.sesiId;
    return result;
  });
  async function hydrate(p) {
    const caller = await auth.requireCaller();
    assert.equal(caller.id, p.id);
    const view = await snapshot.buildSnapshotForUser(caller);
    assert.equal(view.sesi.length, 1);
    assert.equal(view.sesi[0].id, p.sesiId);
    assert.equal(view.soal.length, questionCount);
    if (view.sesi[0].status === "sedang") {
      assert(view.soal.every((q) => !q.pembahasan && q.jawaban.every((o) => !o.benar)));
    }
    return { ok: true };
  }
  await wave("open", hydrate);
  const first = participants.values().next().value;
  const resume = () => context.run(first.token, () => api.createSesiServer({ data: { ujianId } }));
  assert.equal((await resume()).sesiId, first.sesiId);
  const rows = () => prisma.sesiUjian.findMany({ where: { ujianId } });
  for (const row of await rows()) {
    const p = participants.get(row.pesertaId);
    assert.equal(row.id, p.sesiId);
    p.answers = JSON.parse(row.jawaban);
    const questions = JSON.parse(row.soalSnapshot);
    assert.equal(questions.length, questionCount);
    p.expected = 0;
    for (const [i, q] of questions.entries()) {
      assert.equal(p.answers[i].soalId, q.id);
      if (q.tipe === "essay") p.answers[i].jawabanEssay = p.id;
      else {
        p.answers[i].jawabanIds = q.jawaban.filter((o) => o.benar).map((o) => o.id);
        p.expected += exam.poinBenar;
      }
    }
  }
  const poll = (p) => api.getParticipantSesiStateServer({ data: { sesiId: p.sesiId } });
  const save = (p, action) =>
    api.saveParticipantSesiServer({ data: { sesiId: p.sesiId, action, jawaban: p.answers } });
  async function verify(final) {
    const stored = await rows();
    assert.equal(stored.length, count);
    for (const row of stored) {
      const p = participants.get(row.pesertaId);
      assert.equal(row.status, final ? "selesai" : "sedang");
      if (final) assert.equal(row.skorTotal, p.expected);
      assert.deepEqual(
        JSON.parse(row.jawaban).map(({ skor, ...a }) => a),
        p.answers,
      );
    }
  }
  await wave("poll", poll);
  await wave("save", (p) => save(p, "save"));
  await verify(false);
  for (const p of participants.values()) p.answers[0].ragu = true;
  await wave("save2", (p) => save(p, "save"));
  await verify(false);
  if (seconds) {
    // Offset each participant within the interval. Measure from scheduled time,
    // including event-loop delay and any prior operation still in the queue.
    const start = performance.now();
    const samples = { save: [], poll: [] };
    async function repeat(p, index, kind, period) {
      for (let i = 0; i < (seconds * 1000) / period; i++) {
        const due = start + (i + index / count) * period;
        await delay(Math.max(0, Math.ceil(due - performance.now())));
        if (kind === "save") {
          const essay = p.answers.find((a) => a.jawabanEssay);
          essay.jawabanEssay = p.id + "-" + i;
        }
        const result = await (kind === "save" ? save(p, "save") : poll(p));
        assert.equal(result.ok, true, result.error);
        samples[kind].push(performance.now() - due);
      }
    }
    const results = await Promise.allSettled(
      [...participants.values()].flatMap((p, i) => [
        context.run(p.token, () => repeat(p, i, "save", 2000)),
        context.run(p.token, () => repeat(p, i, "poll", 10000)),
      ]),
    );
    const failures = results.filter((r) => r.status === "rejected");
    if (failures.length) throw failures[0].reason;
    for (const [kind, values] of Object.entries(samples)) {
      values.sort((a, b) => a - b);
      const pct = (n) => Math.round(values[Math.ceil(n * values.length) - 1]);
      console.log(
        JSON.stringify({
          count,
          questionCount,
          seconds,
          kind,
          requests: values.length,
          p50: pct(0.5),
          p95: pct(0.95),
          p99: pct(0.99),
          max: pct(1),
          elapsedMs: Math.round(performance.now() - start),
        }),
      );
    }
    await verify(false);
  }
  for (const p of participants.values()) p.answers[1].ragu = true;
  await wave("submit", (p) => save(p, "submit"));
  assert.equal((await resume()).ok, false);
  assert.equal((await context.run(first.token, () => save(first, "save"))).ok, false);
  await verify(true);
  await wave("result", hydrate);
  // A legacy session can have a partial or empty question snapshot.
  const where = { id: first.sesiId };
  const original = await prisma.sesiUjian.findUniqueOrThrow({ where });
  for (const frozen of [JSON.parse(original.soalSnapshot).slice(1), []]) {
    await prisma.sesiUjian.update({ where, data: { soalSnapshot: JSON.stringify(frozen) } });
    await context.run(first.token, () => hydrate(first));
  }
  await prisma.sesiUjian.update({ where, data: { soalSnapshot: original.soalSnapshot } });
  console.log(JSON.stringify({ verified: count }));
}

const sizes = process.argv.slice(2).map(Number);
if (!sizes.length) sizes.push(50);
for (const size of sizes) {
  assert(Number.isInteger(size) && size > 0 && size <= 1000);
  const db = database();
  try {
    await stage(size, db.prisma);
  } finally {
    await db.close();
  }
}
