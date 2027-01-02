import assert from "node:assert/strict";
import test from "node:test";
import { addExam, addUser, adminRuntime } from "../helpers/admin-runtime.mjs";

const form = (id, role, extra = {}) => ({
  id, username: id, namaLengkap: `Nama ${id}`, role, aktif: true, allowedTopikIds: [], mataKuliahIds: [], createdAt: 1, ...extra,
});

/** Both mutations that can write an account must follow the same rules. */
function saves(server) {
  return {
    upsertUserServer: (data) => server.upsertUserServer({ data: { ...data, newPassword: "rahasia" } }),
    mutateUserServer: (data) => server.mutateUserServer({ data: { action: "upsert", payload: { ...data, passwordHash: "h" } } }),
  };
}

test("no account moves between staff and participant", async () => {
  const rt = adminRuntime();
  const { prisma } = rt;
  try {
    await addUser(prisma, "admin", "super_admin");
    await addUser(prisma, "admin2", "super_admin");
    await addUser(prisma, "pengelola", "admin_prodi");
    await addUser(prisma, "mhs", "mahasiswa");
    for (const [name, save] of Object.entries(saves(rt.users()))) {
      for (const input of [form("pengelola", "mahasiswa"), form("admin2", "mahasiswa"), form("mhs", "admin_prodi")]) {
        const result = await save(input);
        assert.equal(result.ok, false, `${name} ${input.id} -> ${input.role}`);
        assert.match(result.error, /peserta/i);
      }
      assert.equal((await save(form(`staf-${name}`, "evaluator"))).ok, true);
      assert.equal((await save(form(`peserta-${name}`, "mahasiswa"))).ok, true);
    }
    const roles = Object.fromEntries((await prisma.user.findMany()).map((user) => [user.id, user.role]));
    assert.deepEqual([roles.admin2, roles.pengelola, roles.mhs], ["super_admin", "admin_prodi", "mahasiswa"]);
    const wiped = await rt.users().mutateUserServer({ data: { action: "bulkSet", payload: [] } });
    assert.equal(wiped.ok, false);
    assert.ok(await prisma.user.count() > 0);
  } finally { await rt.close(); }
});

test("the last active super admin cannot be demoted, deactivated or deleted", async () => {
  const rt = adminRuntime();
  const { prisma } = rt;
  try {
    await addUser(prisma, "admin", "super_admin");
    await addUser(prisma, "lama", "super_admin", { aktif: false });
    const server = rt.users();
    for (const save of Object.values(saves(server))) {
      assert.match((await save(form("admin", "admin_prodi"))).error, /Super Admin aktif terakhir/);
      assert.match((await save(form("admin", "super_admin", { aktif: false }))).error, /Super Admin aktif terakhir/);
    }
    for (const data of [{ action: "remove", payload: { id: "admin" } }, { action: "bulkRemove", payload: { ids: ["admin", "lama"] } }]) {
      assert.match((await server.mutateUserServer({ data })).error, /Super Admin aktif terakhir/);
    }
    assert.equal(await prisma.user.count({ where: { role: "super_admin" } }), 2);

    await prisma.user.update({ where: { id: "lama" }, data: { aktif: true } });
    assert.equal((await server.mutateUserServer({ data: { action: "remove", payload: { id: "lama" } } })).ok, true);
  } finally { await rt.close(); }
});

test("deletion explains itself and cleans the removed id out of every class", async () => {
  const rt = adminRuntime();
  const { prisma } = rt;
  try {
    await addUser(prisma, "admin", "super_admin");
    await addUser(prisma, "mhs", "mahasiswa");
    await addUser(prisma, "pembuat", "admin_prodi");
    await addUser(prisma, "bebas", "admin_prodi");
    await addExam(prisma, "u", { createdBy: "pembuat" });
    await prisma.sesiUjian.create({ data: { id: "s", ujianId: "u", pesertaId: "mhs", status: "selesai", createdAt: 1n } });
    await prisma.mataKuliah.create({ data: { id: "mk", kode: "MK1", nama: "Anatomi" } });
    await prisma.penawaranMataKuliah.create({
      data: { id: "kelas", mataKuliahId: "mk", pengampuIds: '["bebas","pembuat"]', pesertaIds: '["mhs","bebas"]', createdAt: 1n },
    });
    const server = rt.users();
    const remove = (...ids) => server.mutateUserServer({ data: { action: "bulkRemove", payload: { ids } } });

    const participant = await remove("bebas", "mhs");
    assert.equal(participant.ok, false);
    assert.match(participant.error, /Nama mhs \(1 hasil ujian\)/);
    assert.match(participant.error, /[Nn]onaktifkan/);

    const creator = await remove("bebas", "pembuat");
    assert.equal(creator.ok, false);
    assert.match(creator.error, /Nama pembuat \(1 ujian\)/);
    assert.doesNotMatch(creator.error, /prisma|constraint|invocation/i);
    assert.equal(await prisma.user.count(), 4, "a refused bulk delete removes nobody");

    assert.match((await remove("hilang")).error, /tidak ditemukan/);
    assert.equal((await remove("bebas")).ok, true);
    const kelas = await prisma.penawaranMataKuliah.findUnique({ where: { id: "kelas" } });
    assert.equal(kelas.pengampuIds, '["pembuat"]');
    assert.equal(kelas.pesertaIds, '["mhs"]');
  } finally { await rt.close(); }
});
