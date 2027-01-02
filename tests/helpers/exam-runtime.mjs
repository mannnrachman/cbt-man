import { AsyncLocalStorage } from "node:async_hooks";
import { createServerFn, database, load, runtime } from "./security-runtime.mjs";

export const HOUR = 3_600_000;

/** Two courses, their staff, and the real bank/exam/session handlers on a temp database. */
export async function examRuntime() {
  const db = database();
  const { prisma } = db;
  // Per call, so simultaneous requests keep their own caller.
  const store = new AsyncLocalStorage();
  const caller = () => store.getStore() ?? "admin";
  const r = runtime(prisma, caller);
  const deps = {
    "@tanstack/react-start": { createServerFn, createServerOnlyFn: (fn) => fn },
    "@tanstack/start-server-core": { getRequestIP: () => "127.0.0.1", setResponseHeader() {} },
    "../db/prisma": { prisma }, "@/lib/server/db/prisma": { prisma },
    "../db/auth": r.auth, "../db/audit": r.audit,
    "@/lib/cbt/rate-limit": { checkRateLimit: () => ({ ok: true }), clearRateLimit() {} },
    "../db/session": { deleteSessionsForUser: async () => {}, readSessionToken: caller },
    "@/lib/server/db/auth": r.auth,
    "@/lib/server/db/session": {
      readSessionToken: caller, validateSession: (id) => prisma.user.findUnique({ where: { id } }),
    },
  };
  const server = (path, stubs = {}) => load(`src/lib/server/${path}.ts`, { ...deps, ...stubs });
  const people = [
    ["admin", "super_admin"], ["pengelola", "admin_prodi", "mk1"], ["lain", "admin_prodi", "mk2"],
    ["korektor", "evaluator", "mk1"], ["a", "mahasiswa"], ["b", "mahasiswa"],
  ];
  for (const [id, role, mk] of people) {
    await prisma.user.create({
      data: {
        id, username: id, namaLengkap: `Nama ${id}`, role, passwordHash: "x", createdAt: 1n,
        mataKuliahIds: JSON.stringify(mk ? [mk] : []),
      },
    });
  }
  for (const n of [1, 2]) {
    await prisma.mataKuliah.create({ data: { id: `mk${n}`, kode: `mk${n}`, nama: `mk${n}` } });
    await prisma.penawaranMataKuliah.create({
      data: { id: `o${n}`, mataKuliahId: `mk${n}`, pesertaIds: '["a","b"]', createdAt: 1n },
    });
    await prisma.modul.create({ data: { id: `m${n}`, nama: `m${n}`, mataKuliahId: `mk${n}` } });
    await prisma.topik.create({ data: { id: `t${n}`, modulId: `m${n}`, nama: `Topik ${n}` } });
  }
  const as = (id, fn, data) => store.run(id, () => fn({ data }));
  const addSoal = (id, overrides = {}) => {
    const { jawaban = [["x", true], ["y", false]], ...rest } = overrides;
    return prisma.soal.create({
      data: {
        id, topikId: "t1", detail: `<p>Soal ${id}</p>`, tipe: "pg", kesulitan: "sedang",
        pembahasan: `Rahasia ${id}`, createdAt: 1n, ...rest,
        jawaban: { create: jawaban.map(([key, benar]) => ({ id: `${id}-${key}`, detail: key, benar })) },
      },
    });
  };
  const addUjian = (id, overrides = {}) => prisma.ujian.create({
    data: {
      id, nama: `Ujian ${id}`, status: "published", durasiMenit: 30, poinBenar: 10, poinSalah: 0,
      beginAt: BigInt(Date.now() - HOUR), endAt: BigInt(Date.now() + HOUR),
      mataKuliahId: "mk1", penawaranId: "o1", topicSets: topicSets("t1", 1),
      showResult: true, showResultDetail: true, createdBy: "admin", createdAt: 1n, ...overrides,
    },
  });
  return { ...db, ...r, server, as, addSoal, addUjian };
}

export const topicSets = (topikId, jumlah) =>
  JSON.stringify([{ id: `ts-${topikId}`, topikId, jumlah, jumlahOpsi: 4, acakSoal: true, acakJawaban: true }]);
