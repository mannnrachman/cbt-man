import assert from "node:assert/strict";
import test from "node:test";
import { addExam, addUser, adminRuntime } from "../helpers/admin-runtime.mjs";
import { examRuntime, topicSets } from "../helpers/exam-runtime.mjs";
import { load } from "../helpers/security-runtime.mjs";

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

test("a new password ends the older logins, but not the one making the change", async () => {
  const rt = adminRuntime();
  const { prisma } = rt;
  try {
    await addUser(prisma, "admin", "super_admin");
    await addUser(prisma, "staf", "evaluator", { passwordHash: await rt.hash.hashPassword("lama") });
    const login = (id, userId) => prisma.session.create({ data: { id, userId, expiresAt: new Date(Date.now() + 60_000) } });
    const sisa = async () => (await prisma.session.findMany({ orderBy: { id: "asc" } })).map((row) => row.id);
    for (const id of ["admin-ini", "admin-lain"]) await login(id, "admin");
    await login("staf-1", "staf");
    const server = rt.users({ readSessionToken: () => "admin-ini" });
    const simpan = (id, role, newPassword) => server.upsertUserServer({ data: { ...form(id, role), newPassword } });

    // Menyunting nama atau mengimpor ulang password yang sama tidak memutus siapa pun.
    assert.equal((await simpan("staf", "evaluator")).ok, true);
    assert.equal((await simpan("staf", "evaluator", "lama")).ok, true);
    assert.deepEqual(await sisa(), ["admin-ini", "admin-lain", "staf-1"]);

    assert.equal((await simpan("staf", "evaluator", "baru")).ok, true);
    assert.deepEqual(await sisa(), ["admin-ini", "admin-lain"]);
    assert.equal((await simpan("admin", "super_admin", "baru")).ok, true);
    assert.deepEqual(await sisa(), ["admin-ini"]);

    await login("staf-2", "staf");
    const ganti = await server.mutateUserServer({ data: { action: "upsert", payload: { ...form("staf", "evaluator"), passwordHash: "h" } } });
    assert.equal(ganti.ok, true);
    assert.deepEqual(await sisa(), ["admin-ini"]);
  } finally { await rt.close(); }
});

test("topic access of a course account never grows into every topic", async () => {
  const rt = adminRuntime();
  const { prisma } = rt;
  try {
    await addUser(prisma, "admin", "super_admin");
    await addUser(prisma, "staf", "evaluator", { mataKuliahIds: '["mk1"]' });
    await addUser(prisma, "bebas", "evaluator");
    for (const n of [1, 2, 3]) {
      await prisma.mataKuliah.create({ data: { id: `mk${n}`, kode: `mk${n}`, nama: `mk${n}` } });
      await prisma.modul.create({ data: { id: `m${n}`, nama: "M", mataKuliahId: `mk${n}`, topik: { create: { id: `t${n}`, nama: "T" } } } });
    }
    const ubah = async (userId, mode, ...topikIds) => {
      const hasil = await rt.users().patchUserTopikAccessServer({ data: { userId, mode, topikIds } });
      assert.equal(hasil.ok, true, hasil.error);
      return JSON.parse((await prisma.user.findUnique({ where: { id: userId } })).allowedTopikIds);
    };
    assert.deepEqual(await ubah("staf", "remove", "t3"), []);
    assert.deepEqual(await ubah("staf", "add", "t2"), ["t2"]);
    assert.deepEqual(await ubah("staf", "add", "t1", "t3"), ["t2", "t1", "t3"]);
    assert.deepEqual(await ubah("staf", "remove", "t1", "t2", "t3"), []);
    // Akun tanpa batas apa pun tetap seperti semula.
    assert.deepEqual(await ubah("bebas", "remove", "t3"), ["t1", "t2"]);
    assert.deepEqual(await ubah("bebas", "add", "t3"), []);
  } finally { await rt.close(); }
});

test("a participant whose password is reset mid-exam logs in again and continues with every answer", async () => {
  const t = await examRuntime();
  const { prisma } = t;
  let cookie;
  const web = { getCookie: () => cookie, setResponseHeader() {}, getRequestHeaders: () => new Headers() };
  const session = load("src/lib/server/db/session.ts", { "@tanstack/react-start/server": web, "./prisma": { prisma } });
  const auth = load("src/lib/server/db/auth.ts", {
    "../repos/mappers": t.mappers, "./prisma": { prisma }, "./json": t.json, "./session": session,
    "./seed-shared.mjs": {}, "@/lib/cbt/hash": {}, "./id.server": {},
  });
  const stubs = { "../db/auth": auth, "@/lib/server/db/auth": auth, "../db/session": session, "@/lib/server/db/session": session };
  const sesi = t.server("sesi/functions", stubs);
  const users = t.server("users/functions", stubs);
  try {
    await t.addSoal("s1");
    await t.addUjian("u1", { topicSets: topicSets("t1", 1) });
    const [admin, lama] = [await session.createSession("admin"), await session.createSession("a")];
    const sebagai = (token, fn, data) => { cookie = token; return fn({ data }); };

    const { sesiId } = await sebagai(lama, sesi.createSesiServer, { ujianId: "u1" });
    const jawaban = [{ soalId: "s1", jawabanIds: ["s1-x"], jawabanEssay: "", ragu: false }];
    const simpan = (token, action) => sebagai(token, sesi.saveParticipantSesiServer, { sesiId, action, jawaban });
    assert.equal((await simpan(lama, "save")).ok, true);

    const reset = await sebagai(admin, users.upsertUserServer, { ...form("a", "mahasiswa"), username: "peserta-a", newPassword: "baru" });
    assert.equal(reset.ok, true);
    // Layar lama diminta masuk lagi; ujiannya tidak ditutup.
    const ditolak = await simpan(lama, "save");
    assert.deepEqual([ditolak.ok, ditolak.closed, ditolak.error], [false, undefined, "Forbidden"]);

    const baru = await session.createSession("a");
    assert.equal((await sebagai(baru, sesi.createSesiServer, { ujianId: "u1" })).sesiId, sesiId);
    const row = await prisma.sesiUjian.findUnique({ where: { id: sesiId } });
    assert.deepEqual([row.status, row.pelanggaran, JSON.parse(row.jawaban)[0].jawabanIds], ["sedang", 0, ["s1-x"]]);
    assert.equal((await simpan(baru, "submit")).ok, true);
    assert.equal((await prisma.sesiUjian.findUnique({ where: { id: sesiId } })).skorTotal, 10);
  } finally { await t.close(); }
});
