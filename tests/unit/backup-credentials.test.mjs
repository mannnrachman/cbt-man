import assert from "node:assert/strict";
import { pbkdf2Sync } from "node:crypto";
import test from "node:test";
import { database, load, runtime } from "../helpers/security-runtime.mjs";

test("privileged backup preserves current credentials and rejects unsafe restores", async () => {
  const db = database();
  let caller = "admin";
  const r = runtime(db.prisma, () => caller);
  const hashing = load("src/lib/cbt/hash.ts");
  const hash = await hashing.hashPassword("original-password");
  await db.prisma.unitAkademik.create({ data: { id: "unit", nama: "Unit", tipe: "prodi" } });
  for (const [id, role] of [["admin", "super_admin"], ["operator", "admin_prodi"], ["evaluator", "evaluator"], ["student", "mahasiswa"]]) {
    await db.prisma.user.create({ data: { id, username: id, namaLengkap: id, role, passwordHash: hash, unitId: "unit", createdAt: 1n } });
  }
  const salt = Buffer.alloc(16, 1);
  const legacyHash = `pbkdf2$10000$${salt.toString("base64")}$${pbkdf2Sync("legacy-password", salt, 10000, 32, "sha256").toString("base64")}`;
  await db.prisma.user.create({ data: { id: "legacy", username: "legacy", namaLengkap: "Legacy", role: "mahasiswa", passwordHash: legacyHash, unitId: "unit", createdAt: 1n } });
  await db.prisma.ujian.create({ data: { id: "exam", nama: "Exam", durasiMenit: 10, createdBy: "admin", createdAt: 1n } });
  await db.prisma.tokenUjian.create({ data: { id: "token", ujianId: "exam", kode: "ABC", dipakaiOleh: "student", dipakaiAt: 2n } });
  await db.prisma.tokenClaim.create({ data: { id: "claim", ujianId: "exam", pesertaId: "student", kode: "ABC", claimedAt: 2n } });
  const snapshot = load("src/lib/server/repos/snapshot.ts", {
    "@/lib/server/db/prisma": { prisma: db.prisma }, "@/lib/server/db/json": r.json,
    "@/lib/cbt/session-answers": load("src/lib/cbt/session-answers.ts", {
      "./state-machines.ts": load("src/lib/cbt/state-machines.ts", {
        "./availability.ts": load("src/lib/cbt/availability.ts"),
      }),
    }), "@/lib/cbt/ujian-scope": r.scope, "@/lib/cbt/roles": r.roles, "@/lib/cbt/scoring": load("src/lib/cbt/scoring.ts"), "./mappers": r.mappers,
  });
  const files = [{ id: "file", name: "test", mime: "text/plain", size: 1, createdAt: 1, extension: "txt", dataBase64: "YQ==" }];
  const format = load("src/lib/cbt/backup-format.ts", { "./types": r.types });
  const archive = load("src/lib/server/backup/archive.ts", {
    "@/lib/cbt/backup-format": format, "../db/prisma": { prisma: db.prisma },
    "../db/audit": r.audit, "../db/json": r.json, "../repos/mappers": r.mappers,
    "../files/functions": {
      listFilesForBackup: async () => ({ files, missing: 0 }), readFileForBackup: async (file) => file,
      stageFileRestore: async (items) => { for await (const _ of items); return {}; },
      withFileOperationLock: (run) => run(), rollbackFileRestore: async () => {}, finalizeFileRestore: async () => {},
    },
  });
  const { Route } = load("src/routes/api.backup.ts", {
    "@tanstack/react-router": { createFileRoute: () => (route) => route },
    "@/lib/cbt/backup-format": format, "@/lib/server/backup/archive": archive, "@/lib/server/db/auth": r.auth,
    "@/lib/server/db/same-origin": { isSameOriginRequest: () => true },
  });
  const { GET, POST } = Route.server.handlers;
  const post = (body) => POST({ request: new Request("https://cbt.example/api/backup", { method: "POST", body }) });
  const exportBackup = async () => (await GET()).json();
  const importBackup = async (data) => (await post(JSON.stringify(data))).json();
  try {
    const rows = await snapshot.loadSnapshotRows();
    const stale = snapshot.adminSnapshot(rows);
    for (const user of rows.users) {
      const publicSnapshot = await snapshot.buildSnapshotForUser(user);
      assert.equal(publicSnapshot.users.every(item => item.passwordHash === ""), true);
    }
    assert.equal(stale.users[0].passwordHash, "");
    const newHash = await hashing.hashPassword("current-password");
    await db.prisma.user.update({ where: { id: "admin" }, data: { passwordHash: newHash } });
    const backup = await exportBackup();
    assert.equal(backup.users.find(u => u.id === "admin").passwordHash, newHash);
    assert.deepEqual(backup.files, files);
    assert.equal(backup.tokenClaims[0].claimedAt, 2);
    assert.equal(backup.token[0].dipakaiOleh, "student");
    for (const id of ["operator", "evaluator", "student", "missing-session-user"]) {
      caller = id;
      assert.equal((await GET()).status, 403);
      const deniedRestore = await importBackup({ ...backup, files: undefined });
      assert.equal(deniedRestore.ok, false);
      assert.equal((await db.prisma.user.findUnique({ where: { id: "admin" } })).passwordHash, newHash);
    }
    caller = "admin";
    for (const bad of ["", "plain-password", "pbkdf2$0$c2FsdA==$aGFzaA==", "pbkdf2$100000$bad$bad",
      newHash.replace("$100000$", "$100001$"), newHash.replace("$100000$", "$4294967295$")]) {
      const result = await importBackup({ ...backup, files: undefined, users: backup.users.map(u => ({ ...u, passwordHash: bad })) });
      assert.equal(result.ok, false);
      assert.match(result.error, /kredensial/i);
      assert.equal((await db.prisma.user.findUnique({ where: { id: "admin" } })).passwordHash, newHash);
    }
    const result = await importBackup({ ...backup, files: undefined });
    assert.equal(result.ok, true);
    assert.equal((await db.prisma.tokenClaim.findUnique({ where: { id: "claim" } })).claimedAt, 2n);
    assert.equal(await hashing.verifyPassword("current-password", (await db.prisma.user.findUnique({ where: { id: "admin" } })).passwordHash), true);
    assert.equal(await hashing.verifyPassword("legacy-password", (await db.prisma.user.findUnique({ where: { id: "legacy" } })).passwordHash), true);
    for (const id of ["operator", "evaluator", "student"]) {
      assert.equal(await hashing.verifyPassword("original-password", (await db.prisma.user.findUnique({ where: { id } })).passwordHash), true);
    }
    // The UI path parses the file first: users without a unit (the seeded admin) must survive it,
    // and the sessions wiped by the restore must not turn success into a failure.
    await db.prisma.user.update({ where: { id: "admin" }, data: { unitId: null } });
    const exported = JSON.stringify({ ...(await exportBackup()), files: undefined });
    const uiClient = load("src/lib/cbt/backup.ts", {
      "./repos": { invalidateReposCache() {}, hydrateRepos: async () => { throw new Error("Unauthorized"); } },
      "./backup-format": format, "@/lib/server/backup/functions": {},
    }, { fetch: (_url, { body }) => post(body) });
    const preview = await uiClient.inspectBackup(new Blob([exported]));
    assert.equal(preview.summary.users, 5);
    await uiClient.importBackup(preview.file);
    assert.equal((await db.prisma.user.findUnique({ where: { id: "admin" } })).unitId, null);
  } finally { await db.close(); }
});
