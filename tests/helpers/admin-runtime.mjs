import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServerFn, database, load, runtime } from "./security-runtime.mjs";

/** Server admin yang asli di atas database sementara; unggahan ditulis ke folder sementara. */
export function adminRuntime(callerId = () => "admin") {
  const home = process.cwd();
  const workdir = mkdtempSync(join(tmpdir(), "cbt-admin-test-"));
  const db = database();
  process.chdir(workdir);
  const { prisma } = db;
  const r = runtime(prisma, callerId);
  const start = { "@tanstack/react-start": { createServerFn, createServerOnlyFn: (fn) => fn } };
  const shared = {
    ...start, "../db/prisma": { prisma }, "../db/auth": r.auth, "../db/audit": r.audit,
    "../db/json": r.json, "../repos/mappers": r.mappers,
    "@/lib/cbt/types": r.types, "@/lib/cbt/roles": r.roles,
  };
  const hash = load("src/lib/cbt/hash.ts");
  const extension = load("src/lib/cbt/file-extension.ts");
  const format = load("src/lib/cbt/backup-format.ts", { "./types": r.types });
  const files = load("src/lib/server/files/functions.ts", {
    ...start, "@/lib/server/db/id.server": load("src/lib/server/db/id.server.ts"),
    "@/lib/server/db/prisma": { prisma }, "@/lib/server/db/json": r.json,
    "@/lib/server/db/session": {
      readSessionToken: callerId, validateSession: (id) => prisma.user.findUnique({ where: { id } }),
    },
    "@/lib/server/db/auth": r.auth, "@/lib/cbt/roles": r.roles, "@/lib/server/repos/mappers": r.mappers,
    "@/lib/cbt/file-extension": extension, "@/lib/cbt/backup-format": format,
  });
  const archive = load("src/lib/server/backup/archive.ts", {
    ...shared, "@/lib/cbt/backup-format": format, "../files/functions": files,
  });
  return {
    ...r, prisma, workdir, shared, hash, format, files, archive,
    uploads: join(workdir, "data", "uploads"),
    backup: () => load("src/lib/server/backup/functions.ts", {
      ...shared, "../files/functions": files, "./archive": archive,
    }),
    config: () => load("src/lib/server/config/functions.ts", shared),
    /** Handler route yang asli; `auth` dapat diganti untuk database yang masih kosong. */
    backupRoute: (auth = r.auth) => load("src/routes/api.backup.ts", {
      "@tanstack/react-router": { createFileRoute: () => (route) => route },
      "@/lib/cbt/backup-format": format, "@/lib/server/backup/archive": archive,
      "@/lib/server/db/auth": auth,
      "@/lib/server/db/same-origin": load("src/lib/server/db/same-origin.ts"),
    }).Route.server.handlers,
    users: (session = {}) => load("src/lib/server/users/functions.ts", {
      ...shared, "@/lib/cbt/hash": hash,
      "../db/session": {
        readSessionToken: () => null,
        deleteSessionsForUser: async (userId) => (await prisma.session.deleteMany({ where: { userId } })).count,
        ...session,
      },
    }),
    akademik: () => load("src/lib/server/akademik/functions.ts", {
      ...shared, "@/lib/cbt/penawaran-membership": load("src/lib/cbt/penawaran-membership.ts"),
    }),
    async close() {
      process.chdir(home);
      await db.close();
      rmSync(workdir, { recursive: true, force: true });
    },
  };
}

export async function addUser(prisma, id, role, extra = {}) {
  return prisma.user.create({
    data: { id, username: id, namaLengkap: `Nama ${id}`, role, passwordHash: "x", createdAt: 1n, ...extra },
  });
}

export async function addExam(prisma, id, extra = {}) {
  return prisma.ujian.create({
    data: { id, nama: `Ujian ${id}`, durasiMenit: 10, createdBy: "admin", createdAt: 1n, ...extra },
  });
}

export const SITE = "https://cbt.example";

export function restoreRequest(body, headers = { origin: SITE }) {
  return new Request(`${SITE}/api/backup`, { method: "POST", headers, body, duplex: "half" });
}
