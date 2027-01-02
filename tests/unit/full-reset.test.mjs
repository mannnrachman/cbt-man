import assert from "node:assert/strict";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { addExam, addUser, adminRuntime } from "../helpers/admin-runtime.mjs";

async function fill(rt) {
  const { prisma } = rt;
  await prisma.tahunAkademik.create({ data: { id: "ta", nama: "2026" } });
  await prisma.semester.create({ data: { id: "smt", nama: "Ganjil", tahunAkademikId: "ta" } });
  await prisma.unitAkademik.create({ data: { id: "unit", nama: "Prodi", tipe: "prodi" } });
  await addUser(prisma, "admin", "super_admin", { unitId: "unit" });
  await addUser(prisma, "admin2", "super_admin");
  await addUser(prisma, "mhs", "mahasiswa", { unitId: "unit" });
  await prisma.mataKuliah.create({ data: { id: "mk", kode: "1", nama: "MK", semesterId: "smt" } });
  await addExam(prisma, "u", { mataKuliahId: "mk" });
  await prisma.tokenClaim.create({ data: { id: "k", ujianId: "u", pesertaId: "mhs", kode: "K", claimedAt: 1n } });
  await prisma.sesiUjian.create({ data: { id: "s", ujianId: "u", pesertaId: "mhs", status: "selesai", createdAt: 1n } });
  for (const userId of ["admin", "mhs"])
    await prisma.session.create({ data: { id: `login-${userId}`, userId, expiresAt: new Date(Date.now() + 60_000) } });
  await prisma.auditLog.create({ data: { id: "al", userId: "mhs", userRole: "mahasiswa", action: "auth.login", entity: "session" } });
  mkdirSync(rt.uploads, { recursive: true });
  writeFileSync(join(rt.uploads, "f.png"), "x");
}

const TABLES = ["tahunAkademik", "semester", "unitAkademik", "mataKuliah", "penawaranMataKuliah", "modul", "topik",
  "soal", "jawaban", "ujian", "tokenUjian", "tokenClaim", "sesiUjian"];

test("a full reset keeps the calling super admin signed in and the site usable without ADMIN_PASSWORD", async () => {
  const rt = adminRuntime();
  const { prisma } = rt;
  const previous = { NODE_ENV: process.env.NODE_ENV, ADMIN_PASSWORD: process.env.ADMIN_PASSWORD };
  try {
    process.env.NODE_ENV = "production";
    delete process.env.ADMIN_PASSWORD;
    await fill(rt);
    assert.equal((await rt.backup().resetAllDataServer()).ok, true);

    for (const table of TABLES) assert.equal(await prisma[table].count(), 0, table);
    assert.deepEqual((await prisma.user.findMany()).map((user) => [user.id, user.aktif, user.unitId]), [["admin", true, null]]);
    assert.deepEqual((await prisma.session.findMany()).map((session) => session.id), ["login-admin"]);
    assert.deepEqual(readdirSync(rt.uploads), []);
    assert.deepEqual(readdirSync(join(rt.workdir, "data")), ["uploads"]);
    assert.ok(await prisma.auditLog.findUnique({ where: { id: "al" } }));
    assert.equal(await prisma.auditLog.count({ where: { action: "backup.reset" } }), 2);

    // The next request must not try to seed again, and the role access page needs a config row.
    assert.equal((await rt.auth.requireCaller()).id, "admin");
    assert.ok((await rt.config().getFullConfigServer()).roleAccess.admin_prodi.length > 0);
  } finally {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await rt.close();
  }
});

test("a reset that cannot prepare the upload folder deletes nothing", async () => {
  const rt = adminRuntime();
  const { prisma } = rt;
  try {
    await addUser(prisma, "admin", "super_admin");
    await addUser(prisma, "mhs", "mahasiswa");
    writeFileSync(join(rt.workdir, "data"), "bukan folder");
    await assert.rejects(rt.backup().resetAllDataServer());
    assert.equal(await prisma.user.count(), 2);
  } finally { await rt.close(); }
});
