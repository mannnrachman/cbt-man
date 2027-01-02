import assert from "node:assert/strict";
import test from "node:test";
import { addExam, addUser, adminRuntime } from "../helpers/admin-runtime.mjs";

const DAY = 86_400_000;

async function course(prisma) {
  await prisma.tahunAkademik.create({ data: { id: "ta", nama: "2026/2027" } });
  await prisma.semester.create({ data: { id: "smt", nama: "Ganjil", tahunAkademikId: "ta" } });
  await prisma.mataKuliah.create({ data: { id: "mk", kode: "MK1", nama: "Anatomi", semesterId: "smt" } });
}

test("a course in use is never deleted and the message names every count", async () => {
  const rt = adminRuntime();
  const { prisma } = rt;
  try {
    await addUser(prisma, "admin", "super_admin");
    await course(prisma);
    await prisma.penawaranMataKuliah.create({
      data: { id: "kelas", mataKuliahId: "mk", pesertaIds: '["s1"]', createdAt: 1n },
    });
    await prisma.modul.create({ data: { id: "m", nama: "Modul", mataKuliahId: "mk" } });
    await prisma.topik.create({ data: { id: "t1", nama: "T1", modulId: "m", mataKuliahId: "mk" } });
    await prisma.topik.create({ data: { id: "t2", nama: "T2", modulId: "m", mataKuliahId: "mk" } });
    await addExam(prisma, "u", { penawaranId: "kelas" });

    const { mutateMataKuliahServer } = rt.akademik();
    const remove = () => mutateMataKuliahServer({ data: { action: "remove", payload: { id: "mk" } } });
    const refused = await remove();
    assert.equal(refused.ok, false);
    assert.match(refused.error, /1 kelas, 1 modul, 2 topik, 1 paket ujian/);
    assert.equal(await prisma.penawaranMataKuliah.count(), 1);

    await prisma.ujian.deleteMany();
    await prisma.penawaranMataKuliah.deleteMany();
    await prisma.topik.deleteMany();
    await prisma.modul.deleteMany();
    assert.equal((await remove()).ok, true);
    assert.equal(await prisma.mataKuliah.count(), 0);
  } finally { await rt.close(); }
});

test("deleting a row that does not exist is an error for every academic entity", async () => {
  const rt = adminRuntime();
  try {
    await addUser(rt.prisma, "admin", "super_admin");
    const server = rt.akademik();
    for (const name of ["mutateUnitAkademikServer", "mutateTahunAkademikServer", "mutateSemesterServer",
      "mutateMataKuliahServer", "mutatePenawaranMataKuliahServer"]) {
      const result = await server[name]({ data: { action: "remove", payload: { id: "hilang" } } });
      assert.equal(result.ok, false, name);
      assert.match(result.error, /tidak ditemukan/, name);
    }
  } finally { await rt.close(); }
});

test("a semester still used by a class is not silently detached", async () => {
  const rt = adminRuntime();
  const { prisma } = rt;
  try {
    await addUser(prisma, "admin", "super_admin");
    await course(prisma);
    await prisma.mataKuliah.update({ where: { id: "mk" }, data: { semesterId: null } });
    await prisma.penawaranMataKuliah.create({ data: { id: "kelas", mataKuliahId: "mk", semesterId: "smt", createdAt: 1n } });
    const result = await rt.akademik().mutateSemesterServer({ data: { action: "remove", payload: { id: "smt" } } });
    assert.equal(result.ok, false);
    assert.match(result.error, /1 Kelas/);
  } finally { await rt.close(); }
});

test("a class is locked only while a published exam has not ended, and members can always be added", async () => {
  const rt = adminRuntime();
  const { prisma } = rt;
  try {
    await addUser(prisma, "admin", "super_admin");
    await addUser(prisma, "s1", "mahasiswa");
    await course(prisma);
    await prisma.penawaranMataKuliah.create({ data: { id: "kelas", mataKuliahId: "mk", kodeKelas: "A", createdAt: 1n } });
    await addExam(prisma, "u", { penawaranId: "kelas", status: "published", endAt: BigInt(Date.now() + DAY) });
    const server = rt.akademik();
    const save = (kodeKelas, pesertaIds = []) => server.mutatePenawaranMataKuliahServer({
      data: { action: "upsert", payload: { id: "kelas", mataKuliahId: "mk", kodeKelas, pengampuIds: [], pesertaIds, createdAt: 1 } },
    });
    const locked = await save("B");
    assert.equal(locked.ok, false);
    assert.match(locked.error, /Ujian u/);

    // The form saves the class first, then its members: an unchanged class must not block that.
    assert.equal((await save("A", ["s1"])).ok, true);
    const added = await server.mutatePenawaranMembershipServer({
      data: { id: "kelas", expectedPengampuIds: [], expectedPesertaIds: [], pengampuIds: [], pesertaIds: ["s1"] },
    });
    assert.equal(added.ok, true);

    await prisma.ujian.update({ where: { id: "u" }, data: { endAt: null } });
    assert.equal((await save("B")).ok, false, "an exam without an end never ends by itself");

    await prisma.ujian.update({ where: { id: "u" }, data: { endAt: BigInt(Date.now() - 90 * DAY) } });
    // A session that was never submitted must not lock the class forever.
    await prisma.sesiUjian.create({ data: { id: "s", ujianId: "u", pesertaId: "s1", status: "sedang", createdAt: 1n } });
    assert.equal((await save("B")).ok, true);
    const row = await prisma.penawaranMataKuliah.findUnique({ where: { id: "kelas" } });
    assert.equal(row.kodeKelas, "B");
    assert.equal(row.pesertaIds, '["s1"]');
  } finally { await rt.close(); }
});
