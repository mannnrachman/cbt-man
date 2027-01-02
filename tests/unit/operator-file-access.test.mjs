import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { addExam, addUser, adminRuntime } from "../helpers/admin-runtime.mjs";
import { load } from "../helpers/security-runtime.mjs";

function read(rel) {
  return readFileSync(new URL(`../../${rel}`, import.meta.url), "utf8");
}

test("direct file reads reuse operator topic and jurusan scope", () => {
  const src = read("src/lib/server/files/functions.ts");
  assert.match(src, /async function operatorCanAccessFile/);
  assert.match(src, /operatorCanTouchTopikId/);
  assert.match(src, /operatorCanTouchUjian/);
  assert.match(src, /meta\.jurusanId && meta\.jurusanId !== caller\.unitId/);
  assert.match(
    src,
    /if \(isOperatorRole\(caller\.role\)\) \{\s*if \(!\(await operatorCanAccessFile/,
  );
  assert.doesNotMatch(
    src,
    /if \(caller\.role === "super_admin" \|\| isOperatorRole\(caller\.role\)\) \{\s*\/\/ allowed/,
  );
});

/** Dua pengelola satu unit dengan mata kuliah berbeda. */
async function duaPengelola() {
  let pelaku = "admin";
  const rt = adminRuntime(() => pelaku);
  const { prisma } = rt;
  const menu = ["files", "modul", "ujian"];
  await prisma.appConfig.create({ data: { id: "app", roleAccess: JSON.stringify({ admin_prodi: menu }) } });
  await prisma.unitAkademik.create({ data: { id: "unit", nama: "Unit", tipe: "prodi" } });
  await addUser(prisma, "admin", "super_admin");
  for (const n of [1, 2]) {
    await addUser(prisma, `p${n}`, "admin_prodi", { unitId: "unit", mataKuliahIds: `["mk${n}"]` });
    await prisma.mataKuliah.create({ data: { id: `mk${n}`, kode: `mk${n}`, nama: `mk${n}` } });
    await prisma.modul.create({ data: { id: `m${n}`, nama: "M", mataKuliahId: `mk${n}`, topik: { create: { id: `t${n}`, nama: "T" } } } });
  }
  const stub = {
    ...rt.shared, "../files/functions": rt.files, "@/lib/cbt/rate-limit": {},
    "@/lib/cbt/cidr": {}, "@tanstack/start-server-core": {},
  };
  const modul = load("src/lib/server/modul/functions.ts", stub);
  const ujian = load("src/lib/server/ujian/functions.ts", stub);
  const sebagai = (id, fn, data) => { pelaku = id; return fn({ data }); };
  const soal = (id, n, extra = {}) => ({
    id, topikId: `t${n}`, detail: `Soal ${id}`, tipe: "essay", kesulitan: "sedang", audioPlayOnce: false,
    pembahasan: "", createdAt: 1, jawaban: [], ...extra,
  });
  return {
    ...rt, sebagai, soal,
    unggah: (id) => sebagai(id, rt.files.uploadStoredFile, { name: `${id}.png`, mime: "image/png", dataBase64: "QUJD" }),
    baca: (id, file) => sebagai(id, rt.files.getStoredFileUrl, { id: file }).then((r) => r?.dataBase64 ?? null, (e) => e.message),
    simpan: (id, item) => sebagai(id, modul.mutateSoalServer, { action: "upsert", payload: item }),
    impor: (id, items) => sebagai(id, modul.importSoalServer, { soal: items }),
    paket: (id, item) => sebagai(id, ujian.mutateUjianServer, { action: "upsert", payload: item }),
  };
}
const gambar = (id) => `<p><img src="file://${id}"></p>`;

test("a file of another course cannot be taken over by referring to it", async () => {
  const t = await duaPengelola();
  try {
    const milik2 = (await t.unggah("p2")).id;
    assert.equal((await t.simpan("p2", t.soal("s2", 2, { detail: gambar(milik2) }))).ok, true);
    assert.equal(await t.baca("p1", milik2), "Forbidden");

    for (const isi of [
      { detail: gambar(milik2) }, { pembahasan: gambar(milik2) }, { audioFileId: milik2 },
      { tipe: "pg", jawaban: [{ id: "x", detail: gambar(milik2), benar: true }, { id: "y", detail: "y", benar: false }] },
    ]) {
      assert.match((await t.simpan("p1", t.soal("s1", 1, isi))).error ?? "", /milik mata kuliah lain/, Object.keys(isi)[0]);
    }
    const hasilImpor = await t.impor("p1", [t.soal("i1", 1), t.soal("i2", 1, { detail: gambar(milik2) })]);
    assert.match(hasilImpor.error ?? "", /milik mata kuliah lain/);
    assert.equal(await t.prisma.soal.count({ where: { topikId: "t1" } }), 0);

    await addExam(t.prisma, "u1", { mataKuliahId: "mk1", createdBy: "p1" });
    const draf = t.mappers.mapUjian(await t.prisma.ujian.findUnique({ where: { id: "u1" } }));
    assert.match((await t.paket("p1", { ...draf, deskripsi: gambar(milik2) })).error ?? "", /milik mata kuliah lain/);

    // ID yang hanya mirip lolos dari pencarian teks di database, tetapi tidak membuka file aslinya.
    for (const mirip of [`${milik2}x`, milik2.toUpperCase(), milik2.replace("_", "-")]) {
      assert.equal((await t.simpan("p1", t.soal("mirip", 1, { detail: gambar(mirip) }))).ok, true);
      assert.equal(await t.baca("p1", milik2), "Forbidden", mirip);
    }
    assert.equal(await t.baca("p2", milik2), "QUJD");
  } finally { await t.close(); }
});

test("own uploads, earlier references and Super Admin are not held back", async () => {
  const t = await duaPengelola();
  try {
    const punya1 = (await t.unggah("p1")).id;
    assert.equal((await t.simpan("p1", t.soal("s1", 1, { detail: gambar(punya1) }))).ok, true);
    // Rekan satu unit memakai unggahan yang belum terpakai; pengunggahnya tetap dapat memakainya.
    const bersama = (await t.unggah("p1")).id;
    assert.equal((await t.simpan("p2", t.soal("s2", 2, { detail: gambar(bersama) }))).ok, true);
    assert.equal((await t.impor("p1", [t.soal("i1", 1, { detail: gambar(bersama) })])).ok, true);

    const milik2 = (await t.unggah("p2")).id;
    assert.equal((await t.simpan("p2", t.soal("s3", 2, { detail: gambar(milik2) }))).ok, true);
    await t.prisma.soal.create({
      data: { id: "lama", topikId: "t1", detail: gambar(milik2), tipe: "essay", kesulitan: "sedang", createdAt: 1n },
    });
    assert.equal((await t.simpan("p1", t.soal("lama", 1, { detail: `${gambar(milik2)}<p>Diperbaiki</p>` }))).ok, true);
    assert.equal((await t.simpan("admin", t.soal("s4", 1, { detail: gambar(milik2) }))).ok, true);
    assert.equal(await t.baca("p1", milik2), "QUJD");
  } finally { await t.close(); }
});

test("a file kept only in another course's exam copy stays with that course", async () => {
  const t = await duaPengelola();
  try {
    await addUser(t.prisma, "mhs", "mahasiswa");
    const [beku, sesi] = [(await t.unggah("admin")).id, (await t.unggah("admin")).id];
    // Dicatat sebagai file unit, sehingga terlihat di daftar kedua pengelola.
    const { readFileSync: baca, writeFileSync } = await import("node:fs");
    for (const id of [beku, sesi]) {
      const meta = `${t.uploads}/${id}.json`;
      writeFileSync(meta, JSON.stringify({ ...JSON.parse(baca(meta, "utf8")), jurusanId: "unit" }));
    }
    const salinan = (id) => JSON.stringify([{ id: "x", detail: gambar(id), jawaban: [] }]);
    await addExam(t.prisma, "u2", { mataKuliahId: "mk2", soalBeku: salinan(beku) });
    await t.prisma.sesiUjian.create({
      data: { id: "z", ujianId: "u2", pesertaId: "mhs", status: "selesai", createdAt: 1n, soalSnapshot: salinan(sesi) },
    });
    for (const id of [beku, sesi]) {
      assert.equal(await t.baca("p1", id), "Forbidden");
      assert.equal(await t.baca("p2", id), "QUJD");
    }
  } finally { await t.close(); }
});

test("only the exact file id is accepted", async () => {
  const t = await duaPengelola();
  try {
    const { id } = await t.unggah("admin");
    for (const ejaan of [`./${id}`, `x/../${id}`, `../uploads/${id}`]) {
      assert.equal(await t.baca("admin", ejaan), null, ejaan);
    }
    assert.equal(await t.baca("admin", id), "QUJD");
  } finally { await t.close(); }
});
