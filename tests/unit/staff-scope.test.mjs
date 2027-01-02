import assert from "node:assert/strict";
import test from "node:test";
import { createServerFn, database, load } from "../helpers/security-runtime.mjs";

const roles = load("src/lib/cbt/roles.ts");
const scopePolicy = load("src/lib/cbt/ujian-scope.ts");

test("staff see and change only what their course scope covers", async () => {
  const t = database();
  const { prisma } = t;
  const json = load("src/lib/server/db/json.ts");
  const mappers = load("src/lib/server/repos/mappers.ts", {
    "@/lib/server/db/prisma": { prisma },
    "@/lib/server/db/json": json,
  });
  let callerId;
  const auth = load("src/lib/server/db/auth.ts", {
    "./prisma": { prisma },
    "./json": json,
    "@/lib/cbt/roles": roles,
    "@/lib/cbt/ujian-scope": scopePolicy,
    "../repos/mappers": mappers,
    "./session": {
      readSessionToken: () => callerId,
      validateSession: async (id) => prisma.user.findUnique({ where: { id } }),
    },
    "./seed-shared.mjs": {},
    "@/lib/cbt/hash": {},
    "./id.server": {},
  });
  const bank = load("src/lib/server/modul/functions.ts", {
    "@tanstack/react-start": { createServerFn },
    "../db/prisma": { prisma },
    "../db/auth": auth,
    "../db/audit": { requireAuditLog: async () => {} },
    "../files/functions": { pastikanFileBolehDipakai: async () => {} },
    "../db/json": json,
    "../repos/mappers": mappers,
    "@/lib/cbt/roles": roles,
  });
  const snapshot = load("src/lib/server/repos/snapshot.ts", {
    "@/lib/server/db/prisma": { prisma },
    "@/lib/server/db/json": json,
    "@/lib/cbt/session-answers": {},
    "@/lib/cbt/ujian-scope": scopePolicy,
    "@/lib/cbt/roles": roles,
    "@/lib/cbt/scoring": load("src/lib/cbt/scoring.ts"),
    "./mappers": mappers,
  });
  const typesModule = load("src/lib/cbt/types.ts");
  const live = load("src/lib/server/sesi/functions.ts", {
    "@tanstack/react-start": { createServerFn },
    "@tanstack/start-server-core": { getRequestIP: () => "127.0.0.1", setResponseHeader() {} },
    "../db/prisma": { prisma },
    "../db/auth": auth,
    "../db/audit": { requireAuditLog: async () => {}, writeAuditLog: async () => ({ ok: true }) },
    "../db/session": { deleteSessionsForUser: async () => {} },
    "../db/json": json,
    "../repos/mappers": mappers,
    "@/lib/cbt/types": typesModule,
    "@/lib/cbt/roles": roles,
    "@/lib/cbt/cidr": {},
    "@/lib/cbt/scoring": load("src/lib/cbt/scoring.ts"),
    "@/lib/cbt/session-answers": {},
    "@/lib/cbt/storage": {},
  });
  const as = async (id, fn, action, payload) => {
    callerId = id;
    const result = await fn({ data: { action, payload } });
    if (!result.ok && !/^Forbidden$|tidak valid/.test(result.error)) throw new Error(result.error);
    return result.ok;
  };
  try {
    await prisma.appConfig.create({
      data: { id: "app", roleAccess: JSON.stringify({ admin_prodi: ["modul", "ujian"], evaluator: ["modul", "evaluasi"] }) },
    });
    const people = [["admin", "super_admin"], ["prodi", "admin_prodi", ["mk1"]], ["korektor", "evaluator", ["mk1"]], ["bebas", "admin_prodi"], ["in", "mahasiswa"], ["out", "mahasiswa"]];
    for (const [id, role, courses = []] of people) {
      await prisma.user.create({
        data: { id, username: id, namaLengkap: id, role, passwordHash: "x", mataKuliahIds: JSON.stringify(courses), createdAt: 1n },
      });
    }
    for (const n of [1, 2]) {
      await prisma.mataKuliah.create({ data: { id: `mk${n}`, kode: `mk${n}`, nama: `mk${n}` } });
      await prisma.modul.create({ data: { id: `m${n}`, nama: `m${n}`, mataKuliahId: `mk${n}` } });
      for (const x of ["a", "b"]) {
        await prisma.topik.create({ data: { id: `t${n}${x}`, modulId: `m${n}`, nama: `t${n}${x}` } });
      }
      await prisma.penawaranMataKuliah.create({
        data: {
          id: `o${n}`,
          mataKuliahId: `mk${n}`,
          pesertaIds: n === 1 ? '["in"]' : '["out"]',
          createdAt: 1n,
        },
      });
      await prisma.ujian.create({
        data: {
          id: `u${n}`,
          nama: `u${n}`,
          durasiMenit: 10,
          mataKuliahId: `mk${n}`,
          penawaranId: `o${n}`,
          topicSets: JSON.stringify([{ topikId: `t${n}a` }, { topikId: `t${n}b` }]),
          createdBy: "admin",
          createdAt: 1n,
        },
      });
      await prisma.tokenUjian.create({ data: { id: `k${n}`, ujianId: `u${n}`, kode: `KODE${n}` } });
      await prisma.sesiUjian.create({
        data: { id: `s${n}`, ujianId: `u${n}`, pesertaId: n === 1 ? "in" : "out", status: "sedang", createdAt: 1n },
      });
    }
    const view = async (id) => {
      const user = await prisma.user.findUnique({ where: { id } });
      const result = await snapshot.buildSnapshotForUser(user);
      const ids = (key) => [...result[key]].map((item) => item.id).sort();
      return { token: ids("token"), sesi: ids("sesi"), users: ids("users"), modul: ids("modul") };
    };

    const own = { token: ["k1"], sesi: ["s1"], users: ["in", "prodi"], modul: ["m1"] };
    assert.deepEqual(await view("prodi"), own, "no participants or tokens from other courses");

    // One extra topic lets a program admin work on that topic only.
    await prisma.user.update({ where: { id: "prodi" }, data: { allowedTopikIds: '["t2a"]' } });
    const extra = await view("prodi");
    assert.deepEqual([extra.token, extra.sesi, extra.users], [own.token, own.sesi, own.users]);
    const { mutateModulServer: modul, mutateTopikServer: topik } = bank;
    assert.equal(await as("prodi", modul, "remove", { id: "m2" }), false);
    assert.equal(await as("prodi", topik, "remove", { id: "t2a" }), false);
    assert.equal(await prisma.topik.count({ where: { modulId: "m2" } }), 2);

    // Inside their own course the bank can be built up from scratch.
    assert.equal(await as("prodi", modul, "upsert", { id: "m3", nama: "Baru", aktif: true, mataKuliahId: "mk1" }), true);
    assert.ok((await view("prodi")).modul.includes("m3"), "a module without topics stays visible");
    assert.equal(await as("prodi", topik, "upsert", { id: "t3", modulId: "m3", nama: "Bab 1" }), true);
    for (const [fn, payload] of [
      [modul, { id: "m4", nama: "x", aktif: true, mataKuliahId: "mk2" }],
      [modul, { id: "m4", nama: "x", aktif: true }],
      [modul, { id: "m2", nama: "x", aktif: true, mataKuliahId: "mk1" }],
      [topik, { id: "t9", modulId: "m2", nama: "x" }],
      [topik, { id: "t2b", modulId: "m3", nama: "x" }],
      [topik, { id: "t9", modulId: "m3", nama: "x", mataKuliahId: "mk2" }],
    ]) {
      assert.equal(await as("prodi", fn, "upsert", payload), false, JSON.stringify(payload));
    }
    // Nested relations from the browser must not pull another course's topics or questions in.
    await prisma.soal.create({ data: { id: "q2", topikId: "t2b", detail: "x", tipe: "pg", kesulitan: "mudah", pembahasan: "", createdAt: 1n } });
    await as("prodi", modul, "upsert", { id: "m3", nama: "Baru", aktif: true, mataKuliahId: "mk1", topik: { connect: { id: "t2b" } } });
    await as("prodi", topik, "upsert", { id: "t3", modulId: "m3", nama: "Bab 1", soal: { connect: { id: "q2" } } });
    assert.equal((await prisma.topik.findUnique({ where: { id: "t2b" } })).modulId, "m2");
    assert.equal((await prisma.soal.findUnique({ where: { id: "q2" } })).topikId, "t2b");

    // An empty scope still means no limit, as before.
    assert.deepEqual((await view("bebas")).token, ["k1", "k2"]);
    assert.equal(await as("bebas", modul, "upsert", { id: "m6", nama: "x", aktif: true }), true);

    // Graders may not stop a running exam; the people who manage it may.
    const stop = (id, sesiId) => {
      callerId = id;
      return live.actionLiveSesiServer({ data: { sesiId, action: "forceSubmit" } });
    };
    assert.equal((await stop("korektor", "s1")).error, "Forbidden");
    assert.equal((await stop("prodi", "s2")).error, "Forbidden");
    assert.equal((await prisma.sesiUjian.findUnique({ where: { id: "s1" } })).status, "sedang");
    const own1 = await stop("prodi", "s1");
    assert.equal(own1.ok, true, own1.error);
    assert.equal(await as("korektor", modul, "upsert", { id: "m5", nama: "x", aktif: true, mataKuliahId: "mk1" }), false);
  } finally {
    await t.close();
  }
});
