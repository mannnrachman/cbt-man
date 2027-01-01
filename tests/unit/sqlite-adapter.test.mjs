import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";
import { resolveSqliteUrl } from "../../src/lib/server/db/sqlite-adapter.mjs";
import { database } from "../helpers/security-runtime.mjs";

test("relative SQLite URLs keep pointing at the prisma folder, as in Prisma 6", () => {
  assert.equal(resolveSqliteUrl("file:./dev.db"), `file:${resolve("prisma/dev.db")}`);
  assert.equal(resolveSqliteUrl("file:/app/data/cbt.db"), "file:/app/data/cbt.db");
  assert.equal(resolveSqliteUrl("file:/app/data/cbt.db?connection_limit=1"), "file:/app/data/cbt.db");
  for (const invalid of [undefined, "", "postgresql://localhost/db"]) {
    assert.throws(() => resolveSqliteUrl(invalid), /DATABASE_URL/);
  }
});

test("DateTime stays in the millisecond format written by Prisma 6", async () => {
  const db = database();
  const now = Date.now();
  try {
    await db.prisma.user.create({
      data: { id: "u", username: "u", namaLengkap: "u", role: "mahasiswa", passwordHash: "x", createdAt: 1n },
    });
    // Rows exactly as Prisma 6 stored them.
    for (const [id, expiresAt] of [["valid", now + 60_000], ["expired", now - 60_000]]) {
      await db.prisma.$executeRawUnsafe(
        `INSERT INTO "Session" ("id", "userId", "createdAt", "expiresAt") VALUES ('${id}', 'u', ${now}, ${expiresAt})`,
      );
    }
    await db.prisma.session.create({ data: { id: "new", userId: "u", expiresAt: new Date(now + 60_000) } });

    const active = await db.prisma.session.findMany({
      where: { expiresAt: { gt: new Date(now) } },
      orderBy: { id: "asc" },
    });
    assert.deepEqual(active.map((session) => session.id), ["new", "valid"]);
    assert.equal(active[1].expiresAt.getTime(), now + 60_000);
    const types = await db.prisma.$queryRawUnsafe(
      `SELECT DISTINCT typeof("createdAt") AS c, typeof("expiresAt") AS e FROM "Session"`,
    );
    assert.deepEqual(types, [{ c: "integer", e: "integer" }]);
  } finally {
    await db.close();
  }
});
