import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { addExam, addUser, adminRuntime } from "../helpers/admin-runtime.mjs";

const unggah = (rt, name) =>
  rt.files.uploadStoredFile({ data: { name, mime: "image/png", dataBase64: "QUJD" } });

test("a file still used by the bank, an exam or a participant's own copy is not deleted", async () => {
  const rt = adminRuntime();
  try {
    await addUser(rt.prisma, "admin", "super_admin");
    await addUser(rt.prisma, "p", "mahasiswa");
    const [bank, petunjuk, beku, salinan, bebas] = await Promise.all(
      ["bank", "petunjuk", "beku", "salinan", "bebas"].map((nama) => unggah(rt, `${nama}.png`)),
    );
    const gambar = (file) => `<img src="file://${file.id}">`;
    await rt.prisma.modul.create({ data: { id: "m", nama: "M", topik: { create: { id: "t", nama: "T" } } } });
    await rt.prisma.soal.create({
      data: {
        id: "s", topikId: "t", detail: "Soal", tipe: "pg", kesulitan: "mudah", createdAt: 1n,
        jawaban: { create: { id: "j", detail: gambar(bank), benar: true } },
      },
    });
    await addExam(rt.prisma, "u", {
      deskripsi: gambar(petunjuk), soalBeku: JSON.stringify([{ id: "x", detail: "", audioFileId: beku.id, jawaban: [] }]),
    });
    await rt.prisma.sesiUjian.create({
      data: {
        id: "z", ujianId: "u", pesertaId: "p", status: "selesai", createdAt: 1n,
        soalSnapshot: JSON.stringify([{ id: "y", detail: gambar(salinan), jawaban: [] }]),
      },
    });
    for (const file of [bank, petunjuk, beku, salinan]) {
      const hasil = await rt.files.deleteStoredFile({ data: { id: file.id } });
      assert.match(hasil.error ?? "", /masih dipakai/, file.name);
    }
    assert.equal((await rt.files.deleteStoredFile({ data: { id: bebas.id } })).ok, true);
    assert.equal((await rt.files.listStoredFiles()).length, 4);
  } finally { await rt.close(); }
});

test("a record whose content is gone is empty instead of failing the other images", async () => {
  const rt = adminRuntime();
  try {
    await addUser(rt.prisma, "admin", "super_admin");
    const file = await unggah(rt, "hilang.png");
    rmSync(join(rt.uploads, `${file.id}.png`));
    assert.equal(await rt.files.getStoredFileUrl({ data: { id: file.id } }), null);
  } finally { await rt.close(); }
});

test("a manager without a prodi sees their own uploads, not those of others", async () => {
  let pelaku = "a";
  const rt = adminRuntime(() => pelaku);
  try {
    await addUser(rt.prisma, "a", "admin_prodi");
    await addUser(rt.prisma, "b", "admin_prodi");
    const file = await unggah(rt, "soal.png");
    assert.equal((await rt.files.listStoredFiles()).length, 1);
    assert.equal((await rt.files.getStoredFileUrl({ data: { id: file.id } })).dataBase64, "QUJD");
    pelaku = "b";
    assert.equal((await rt.files.listStoredFiles()).length, 0);
    await assert.rejects(rt.files.getStoredFileUrl({ data: { id: file.id } }));
  } finally { await rt.close(); }
});
