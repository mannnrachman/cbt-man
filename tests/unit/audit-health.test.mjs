import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { z } from "zod";

function load(relativePath, dependencies) {
  const source = readFileSync(new URL(relativePath, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  });
  const exports = {};
  runInNewContext(outputText, {
    exports, Response, console: { error() {} }, process, setTimeout, Promise,
    require(name) {
      assert.ok(name in dependencies, `Unexpected import: ${name}`);
      return dependencies[name];
    },
  });
  return exports;
}

test("audit uses the transaction client and reports write failures", async () => {
  const { writeAuditLog } = load("../../src/lib/server/db/audit.ts", {
    "./prisma": { prisma: { auditLog: { create() { assert.fail("Global client used"); } } } },
  });
  const entry = { userId: "admin", userRole: "super_admin", action: "backup.restore", entity: "backup", details: '{"phase":"succeeded"}' };
  let stored;
  const result = await writeAuditLog(entry, { auditLog: { async create({ data }) { stored = data; } } });
  assert.equal(result.ok, true);
  assert.equal(stored.details, entry.details);
  const failed = await writeAuditLog(entry, { auditLog: { async create() { throw new Error("private database error"); } } });
  assert.equal(failed.ok, false);
  assert.equal(failed.error, "Audit log tidak dapat disimpan");
});

test("readiness retains dependency failure status without disclosing internals", async () => {
  let unavailable = false;
  let sweeps = 0;
  const { Route } = load("../../src/routes/api.health.ts", {
    "@tanstack/react-router": { createFileRoute: () => (route) => route },
    "@/lib/server/db/prisma": { prisma: { async $queryRaw() { if (unavailable) throw new Error("private database path"); } } },
    "@/lib/server/sesi/functions": { async sweepExpiredSesiServer() { sweeps++; throw new Error("sweep failed"); } },
  });
  const healthy = await Route.server.handlers.GET();
  assert.equal(healthy.status, 200);
  assert.deepEqual(await healthy.json(), { status: "ok" });
  assert.equal(sweeps, 1, "a failing sweep must not fail readiness");
  unavailable = true;
  const failed = await Route.server.handlers.GET();
  assert.equal(failed.status, 503);
  assert.equal(failed.headers.get("cache-control"), "no-store");
  assert.deepEqual(await failed.json(), { status: "not_ready" });
});

test("restore and reset roll back when their completion audit fails", async () => {
  for (const operation of ["restoreBackup", "resetAllDataServer"]) {
    const events = [];
    const tx = new Proxy({}, { get: () => ({
      async deleteMany() {}, async create() {}, async createMany() {}, async findMany() { return []; },
      async updateMany() { return { count: 1 }; },
    }) });
    const prisma = { async $transaction(run) {
      try { await run(tx); events.push("commit"); }
      catch (error) { events.push("rollback-db"); throw error; }
    } };
    const dependencies = {
      "@tanstack/react-start": { createServerOnlyFn: (fn) => fn, createServerFn: () => ({ validator() { return this; }, handler: (fn) => fn }) },
      zod: { z },
      "../db/prisma": { prisma },
      "../db/auth": { requireAdminResult: async () => ({ ok: true }), requireCaller: async () => ({ id: "admin", role: "super_admin" }) },
      "../db/galat": {},
      "../db/audit": { async writeAuditLog(entry, db) {
        if (JSON.parse(entry.details).phase === "attempt") return { ok: true };
        assert.equal(db, tx);
        return { ok: false, error: "Audit failed" };
      } },
      "../db/json": { stringifyJson: JSON.stringify },
      "../repos/mappers": { parseRoleAccess: () => ({}) },
      "@/lib/cbt/backup-format": {
        BackupFormatError: Error,
        async *readBackup() {
          yield { section: "files" };
          yield { section: "config", config: {} };
          yield { section: "users", item: {
            role: "super_admin", aktif: true, createdAt: 1,
            passwordHash: `pbkdf2$100000$${"A".repeat(22)}==$${"A".repeat(43)}=`,
          } };
        },
      },
      "@/lib/cbt/sanitize": { sanitizeHtml: (html) => html, sanitizeSoal: (soal) => soal },
      "../files/functions": {
        withFileOperationLock: (run) => run(),
        stageFileRestore: async (items) => { for await (const _ of items); return {}; },
        promoteFileRestore: async () => events.push("promote-files"),
        rollbackFileRestore: async () => events.push("rollback-files"),
        finalizeFileRestore: async () => events.push("cleanup"),
      },
    };
    const archive = load("../../src/lib/server/backup/archive.ts", dependencies);
    const run = operation === "restoreBackup"
      ? () => archive.restoreBackup({}, { id: "admin", role: "super_admin" })
      : load("../../src/lib/server/backup/functions.ts", { ...dependencies, "./archive": archive })[operation];
    await assert.rejects(run(), /Audit failed/);
    assert.deepEqual(events, ["promote-files", "rollback-db", "rollback-files"]);
  }
});

test("deleteSession treats a missing row as success and surfaces other failures", async () => {
  let deleted = 0;
  const { deleteSession } = load("../../src/lib/server/db/session.ts", {
    "node:crypto": { randomBytes() { throw new Error("unused"); } },
    "@tanstack/react-start/server": {
      getCookie() { return null; },
      setResponseHeader() {},
      getRequestHeaders() { return new Headers(); },
    },
    "./prisma": {
      prisma: {
        session: {
          async delete() {
            deleted += 1;
            if (deleted === 1) {
              const error = new Error("missing");
              error.code = "P2025";
              throw error;
            }
            throw new Error("database offline");
          },
        },
      },
    },
  });
  assert.equal((await deleteSession(null)).ok, true);
  assert.equal((await deleteSession("gone")).ok, true);
  const failed = await deleteSession("live");
  assert.equal(failed.ok, false);
  assert.equal(failed.error, "Sesi tidak dapat dihapus");
});

test("file read locks can overlap while writes stay exclusive", async () => {
  const { withFileReadLock, withFileOperationLock } = load("../../src/lib/server/files/functions.ts", {
    "@tanstack/react-start": { createServerOnlyFn: (fn) => fn, createServerFn: () => ({ validator() { return this; }, handler: (fn) => fn }) },
    "@/lib/server/db/id.server": { uid: () => "f_test" },
    "@/lib/server/db/audit": {},
    "@/lib/server/db/galat": {},
    zod: { z },
    "@/lib/server/db/prisma": { prisma: {} },
    "@/lib/server/db/json": { parseJson: JSON.parse },
    "@/lib/server/db/session": { readSessionToken() { return null; }, validateSession: async () => null },
    "@/lib/server/db/auth": { pesertaCanTouchUjian: async () => false },
    "@/lib/cbt/roles": {},
    "@/lib/cbt/backup-format": {},
    "@/lib/cbt/file-extension": {},
    "@/lib/cbt/batas": {},
    "@/lib/cbt/jenis-file": {},
    "@/lib/cbt/session-policy": {},
    "@/lib/server/repos/mappers": {},
    "@/lib/server/repos/snapshot": {},
  });
  let overlapping = 0;
  let maxOverlap = 0;
  await Promise.all([1, 2, 3].map(() => withFileReadLock(async () => {
    overlapping += 1;
    maxOverlap = Math.max(maxOverlap, overlapping);
    await new Promise((resolve) => setTimeout(resolve, 10));
    overlapping -= 1;
  })));
  assert.ok(maxOverlap > 1);
  const order = [];
  const write = withFileOperationLock(async () => {
    order.push("write-start");
    await new Promise((resolve) => setTimeout(resolve, 15));
    order.push("write-end");
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  await withFileReadLock(async () => {
    order.push("read");
  });
  await write;
  assert.deepEqual(order, ["write-start", "write-end", "read"]);
});
