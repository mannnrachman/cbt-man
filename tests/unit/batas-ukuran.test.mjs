// Batas ukuran di server, dan bukti bahwa batas itu tidak mengganggu satu ruang ujian atau pemulihan backup.
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createProductionServer } from "../../server.mjs";
import { MAKS_KARAKTER_ESAI, MAKS_KARAKTER_SOAL } from "../../src/lib/cbt/batas.ts";
import { addUser, adminRuntime } from "../helpers/admin-runtime.mjs";
import { examRuntime, topicSets } from "../helpers/exam-runtime.mjs";

const MB = 1024 * 1024;

async function jalankanServer(t, fetchApp) {
  const clientDir = mkdtempSync(join(tmpdir(), "cbt-batas-"));
  const server = createProductionServer({ fetch: fetchApp, clientDir, staticHeaders: () => ({}) });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
    server.closeAllConnections();
    rmSync(clientDir, { recursive: true, force: true });
  });
  return `http://127.0.0.1:${server.address().port}`;
}

test("45 participants behind one IP start, autosave long essays and submit at the same second", async (t) => {
  const rt = await examRuntime();
  try {
    const ruang = Array.from({ length: 45 }, (_, i) => `k${i}`);
    await rt.prisma.user.createMany({
      data: ruang.map((id) => ({ id, username: id, namaLengkap: id, role: "mahasiswa", passwordHash: "x", createdAt: 1n })),
    });
    await rt.prisma.penawaranMataKuliah.update({ where: { id: "o1" }, data: { pesertaIds: JSON.stringify(ruang) } });
    for (const id of ["e1", "e2"]) await rt.addSoal(id, { tipe: "essay", jawaban: [] });
    await rt.addUjian("u1", { topicSets: topicSets("t1", 2) });
    const sesi = rt.server("sesi/functions");
    const base = await jalankanServer(t, async (request) => {
      const { oleh, fn, data } = await request.json();
      return Response.json(await rt.as(oleh, sesi[fn], data));
    });
    const kirim = async (oleh, fn, data) =>
      (await fetch(base, { method: "POST", body: JSON.stringify({ oleh, fn, data }) })).json();

    const mulai = await Promise.all(ruang.map((id) => kirim(id, "createSesiServer", { ujianId: "u1" })));
    assert.ok(mulai.every((hasil) => hasil.ok), JSON.stringify(mulai.find((hasil) => !hasil.ok)));
    const esai = "é".repeat(MAKS_KARAKTER_ESAI);
    const isi = (i, action) => ({
      sesiId: mulai[i].sesiId, action,
      jawaban: ["e1", "e2"].map((soalId) => ({ soalId, jawabanIds: [], jawabanEssay: esai, ragu: false })),
    });
    for (const action of ["save", "save", "submit"]) {
      const hasil = await Promise.all(ruang.map((id, i) => kirim(id, "saveParticipantSesiServer", isi(i, action))));
      assert.ok(hasil.every((item) => item.ok), JSON.stringify(hasil.find((item) => !item.ok)));
    }
    const rows = await rt.prisma.sesiUjian.findMany({ where: { pesertaId: { in: ruang } } });
    assert.equal(rows.filter((row) => row.status === "selesai" && JSON.parse(row.jawaban)[1].jawabanEssay === esai).length, 45);
  } finally {
    await rt.close();
  }
});

test("an essay over the limit is refused with its number, without touching the saved answers", async () => {
  const rt = await examRuntime();
  try {
    await rt.addSoal("e1", { tipe: "essay", jawaban: [] });
    await rt.addUjian("u1");
    const { createSesiServer, saveParticipantSesiServer } = rt.server("sesi/functions");
    const { sesiId } = await rt.as("a", createSesiServer, { ujianId: "u1" });
    const simpan = (jawabanEssay, action = "save") => rt.as("a", saveParticipantSesiServer, {
      sesiId, action, jawaban: [{ soalId: "e1", jawabanIds: [], jawabanEssay, ragu: false }],
    });
    const tersimpan = async () => JSON.parse((await rt.prisma.sesiUjian.findUnique({ where: { id: sesiId } })).jawaban)[0].jawabanEssay;
    assert.equal((await simpan("aman")).ok, true);
    const ditolak = await simpan("x".repeat(MAKS_KARAKTER_ESAI + 1));
    assert.match(ditolak.error, /esai nomor 1 melebihi 100\.000 karakter/);
    assert.equal(await tersimpan(), "aman");

    // Jawaban yang sudah terlanjur lebih panjang, misalnya sebelum ada batas, tetap dapat dikumpulkan.
    const lama = "y".repeat(MAKS_KARAKTER_ESAI + 50);
    await rt.prisma.sesiUjian.update({
      where: { id: sesiId },
      data: { jawaban: JSON.stringify([{ soalId: "e1", jawabanIds: [], jawabanEssay: lama, ragu: false }]) },
    });
    assert.equal((await simpan(`${lama}y`)).ok, false);
    assert.equal((await simpan(lama, "submit")).ok, true);
    assert.equal(await tersimpan(), lama);
  } finally {
    await rt.close();
  }
});

test("a question over the limit is refused, but an older oversized one can still be corrected", async () => {
  const rt = await examRuntime();
  try {
    const { mutateSoalServer } = rt.server("modul/functions");
    const simpan = (detail) => rt.as("pengelola", mutateSoalServer, { action: "upsert", payload: {
      id: "s1", topikId: "t1", detail, tipe: "essay", kesulitan: "mudah", jawaban: [], pembahasan: "", createdAt: 1,
    } });
    const besar = "x".repeat(MAKS_KARAKTER_SOAL + 10);
    assert.match((await simpan(besar)).error, /2\.000\.000 karakter/);
    assert.equal(await rt.prisma.soal.count(), 0);
    await rt.addSoal("s1", { detail: besar, tipe: "essay", jawaban: [], pembahasan: "" });
    assert.equal((await simpan(besar.replace(/^x/, "z"))).ok, true);
    assert.equal((await simpan(`${besar}x`)).ok, false);
  } finally {
    await rt.close();
  }
});

test("uploads accept only known images and audio, and stop at the total limit before the disk is full", async () => {
  const rt = adminRuntime();
  const lama = process.env.UPLOAD_MAX_TOTAL_MB;
  try {
    await addUser(rt.prisma, "admin", "super_admin");
    const unggah = (name, mime, bytes = 10) =>
      rt.files.uploadStoredFile({ data: { name, mime, dataBase64: Buffer.alloc(bytes, 1).toString("base64") } });
    for (const [name, mime] of [
      ["a.html", "text/html"], ["a.exe", "application/octet-stream"], ["a.pdf", "application/pdf"],
      ["foto.heic", "image/heic"], ["film.mp4", "video/mp4"], ["a.png", "text/html"],
    ]) await assert.rejects(unggah(name, mime), /Jenis file tidak didukung/, `${name} ${mime}`);
    assert.deepEqual(readdirSync(rt.workdir), []);

    for (const [name, mime, jadi] of [
      ["a.png", "image/png", "image/png"], ["b.jpg", "image/jpg", "image/jpeg"], ["c.svg", "image/svg+xml", "image/svg+xml"],
      ["d.wav", "audio/x-wav", "audio/wav"], ["e.M4A", "application/octet-stream", "audio/mp4"], ["f.ogg", "audio/ogg; codecs=opus", "audio/ogg"],
    ]) assert.equal((await unggah(name, mime)).mime, jadi);

    process.env.UPLOAD_MAX_TOTAL_MB = "2";
    assert.deepEqual({ ...(await rt.files.getPenyimpananServer()) }, { terpakai: 60, batas: 2 * MB, sisa: 2 * MB - 60, hampirPenuh: true });
    await unggah("besar.png", "image/png", 1.5 * MB);
    await assert.rejects(unggah("lagi.png", "image/png", MB), /Ruang unggahan tersisa \d+ MB/);
    assert.equal((await rt.files.listStoredFiles()).length, 7);
    await unggah("kecil.png", "image/png");
  } finally {
    if (lama === undefined) delete process.env.UPLOAD_MAX_TOTAL_MB;
    else process.env.UPLOAD_MAX_TOTAL_MB = lama;
    await rt.close();
  }
});

test("the production server refuses oversized requests with a readable message, and never limits a backup restore", async (t) => {
  let diterima = 0;
  const base = await jalankanServer(t, async (request) => {
    if (new URL(request.url).pathname === "/api/backup") {
      diterima = 0;
      for await (const chunk of request.body) diterima += chunk.byteLength;
      return Response.json({ ok: true });
    }
    try {
      return Response.json({ ok: true, bytes: (await request.arrayBuffer()).byteLength });
    } catch (error) {
      return new Response(error.message, { status: 500 });
    }
  });
  const kirim = (path, body) => fetch(`${base}${path}`, { method: "POST", body, duplex: "half" });
  const aliran = (mb) => {
    let sisa = mb;
    return new ReadableStream({ pull(c) { if (sisa-- > 0) c.enqueue(new Uint8Array(MB)); else c.close(); } });
  };

  // Unggahan terbesar yang sah: 10 MB sebagai base64.
  assert.equal((await (await kirim("/_serverFn/x", Buffer.alloc(14 * MB))).json()).bytes, 14 * MB);
  for (const body of [Buffer.alloc(40 * MB), aliran(40)]) {
    const response = await kirim("/_serverFn/x", body);
    assert.equal(response.status, 500);
    assert.match(await response.text(), /terlalu besar \(maksimal 24 MB\)/);
  }
  assert.equal((await kirim("/api/backup?x=1", aliran(60))).status, 200);
  assert.equal(diterima, 60 * MB);
  assert.notEqual((await kirim("/api/backup/lain", aliran(40))).status, 200);
});
