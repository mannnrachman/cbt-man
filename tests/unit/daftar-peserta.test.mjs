import assert from "node:assert/strict";
import test from "node:test";
import { addExam, addUser, adminRuntime } from "../helpers/admin-runtime.mjs";

test("staff see the participants of their own courses only, without account details", async () => {
  let caller = "admin";
  const rt = adminRuntime(() => caller);
  const { prisma } = rt;
  try {
    for (const id of ["unitA", "unitB"]) await prisma.unitAkademik.create({ data: { id, nama: id, tipe: "kelas" } });
    for (const id of ["mk1", "mk2"]) await prisma.mataKuliah.create({ data: { id, kode: id, nama: id } });
    await addUser(prisma, "admin", "super_admin");
    await addUser(prisma, "pengelola", "admin_prodi", { mataKuliahIds: '["mk1"]' });
    await addUser(prisma, "bebas", "admin_prodi");
    for (const [id, unitId] of [["a", null], ["b", null], ["c", "unitA"], ["d", "unitB"]]) await addUser(prisma, id, "mahasiswa", { unitId });
    for (const [n, peserta] of [[1, "a"], [2, "b"]]) {
      await prisma.penawaranMataKuliah.create({ data: { id: `k${n}`, mataKuliahId: `mk${n}`, pesertaIds: JSON.stringify([peserta]), createdAt: 1n } });
    }
    await addExam(prisma, "u1", { mataKuliahId: "mk1", groupIds: '["unitA"]' });
    await addExam(prisma, "u2", { mataKuliahId: "mk2", groupIds: '["unitB"]' });
    // Mata kuliah ujian dan kelasnya berbeda: pengelola salah satunya tidak dapat membuka ujian ini.
    await addExam(prisma, "u3", { mataKuliahId: "mk1", penawaranId: "k2", groupIds: '["unitB"]' });
    const daftar = async (id) => {
      caller = id;
      return [...await rt.users().getPesertaList()];
    };
    const ids = async (id) => (await daftar(id)).map((item) => item.id).sort();
    assert.deepEqual(await ids("pengelola"), ["a", "c"]);
    assert.deepEqual(await ids("bebas"), ["a", "b", "c", "d"]);
    assert.deepEqual(await ids("admin"), ["a", "b", "c", "d"]);
    assert.deepEqual(Object.keys((await daftar("pengelola"))[0]).sort(), ["aktif", "id", "namaLengkap", "unit", "unitId", "username"]);
    await prisma.user.update({ where: { id: "pengelola" }, data: { mataKuliahIds: "rusak" } });
    assert.deepEqual(await ids("pengelola"), []);
  } finally { await rt.close(); }
});
