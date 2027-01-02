import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { Prisma } from "@prisma/client";
import { addExam, addUser, adminRuntime, restoreRequest, SITE } from "../helpers/admin-runtime.mjs";
import { load } from "../helpers/security-runtime.mjs";

const ADMIN = { id: "admin", role: "super_admin" };
const emptyServerAuth = { requireCaller: async () => ADMIN };
// Login sessions are secrets of the source server and are deliberately left out.
const TABLES = Prisma.dmmf.datamodel.models.map((model) => model.name).filter((name) => name !== "Session");

function putFile(rt, id, extension, body, extra = {}) {
  mkdirSync(rt.uploads, { recursive: true });
  const meta = { id, name: `asli${extension}`, mime: "image/jpeg", size: body.length, createdAt: 5, extension, ...extra };
  writeFileSync(join(rt.uploads, `${id}${extension}`), body);
  writeFileSync(join(rt.uploads, `${id}.json`), JSON.stringify(meta));
}

/** Every table and every column filled, so a forgotten one cannot hide behind a default. */
async function fillEverything(rt) {
  const { prisma } = rt;
  const passwordHash = await rt.hash.hashPassword("rahasia");
  const question = (id) => ({
    id, topikId: "topik", detail: `<p>Soal "${id}" \\ é 😀</p>`, tipe: "pg", kesulitan: "sulit", audioFileId: "f_audio",
    audioPlayOnce: true, jawaban: [{ id: `${id}-a`, detail: "A", benar: true }], pembahasan: "Karena", createdAt: 10,
  });
  await prisma.tahunAkademik.create({ data: { id: "ta", nama: "2026/2027", aktif: true } });
  await prisma.semester.create({ data: { id: "smt", nama: "Ganjil", tahunAkademikId: "ta" } });
  await prisma.unitAkademik.create({ data: { id: "z-fakultas", nama: "Fakultas", tipe: "fakultas" } });
  await prisma.unitAkademik.create({ data: { id: "a-prodi", nama: "Prodi", tipe: "prodi", parentId: "z-fakultas" } });
  await prisma.user.create({ data: {
    id: "admin", username: "admin", passwordHash, namaLengkap: "Admin", role: "super_admin", createdAt: 1n,
  } });
  await prisma.user.create({ data: {
    id: "mhs", username: "m1", passwordHash, namaLengkap: "Mahasiswa", role: "mahasiswa",
    allowedTopikIds: '["topik"]', unitId: "a-prodi", mataKuliahIds: '["mk"]', detail: "catatan",
    aktif: false, createdAt: 2n,
  } });
  await prisma.mataKuliah.create({ data: { id: "mk", kode: "MK1", nama: "Anatomi", sks: 4, unitId: "a-prodi", semesterId: "smt" } });
  await prisma.penawaranMataKuliah.create({ data: {
    id: "kelas", mataKuliahId: "mk", semesterId: "smt", kodeKelas: "A", pengampuIds: '["admin"]', pesertaIds: '["mhs"]', createdAt: 3n,
  } });
  await prisma.modul.create({ data: { id: "modul", nama: "Modul", aktif: false, mataKuliahId: "mk" } });
  await prisma.topik.create({ data: { id: "topik", modulId: "modul", mataKuliahId: "mk", nama: "Topik" } });
  const { jawaban, ...soal } = question("soal");
  await prisma.soal.create({ data: { ...soal, createdAt: 10n, jawaban: { create: jawaban } } });
  await addExam(prisma, "ujian", {
    status: "published", deskripsi: "Ujian", durasiMenit: 90, poinBenar: 2.5, poinSalah: -0.5, poinKosong: 0.25,
    beginAt: 100n, endAt: 200n, tokenAktif: true, ipRange: "10.0.0.0/8", groupIds: '["a-prodi"]', mataKuliahId: "mk",
    semesterId: "smt", penawaranId: "kelas", showResult: false, showResultDetail: true, fullscreenWajib: false,
    topicSets: JSON.stringify([{ id: "ts", topikId: "topik", tipe: "pg", kesulitan: "sulit", jumlah: 1, jumlahOpsi: 5, acakSoal: false, acakJawaban: false }]),
    soalBeku: JSON.stringify([{ ...question("soal"), kolomBaru: 1 }]),
    maxPindahTab: 9, blokirShortcut: false, mode: "offline", allowCalculator: true, allowNilaiNormal: true,
  });
  await prisma.tokenUjian.create({ data: { id: "tok", ujianId: "ujian", kode: "ABC", dipakaiOleh: "mhs", dipakaiAt: 120n, expireAt: 190n } });
  await prisma.tokenClaim.create({ data: { id: "klaim", ujianId: "ujian", pesertaId: "mhs", kode: "ABC", claimedAt: 121n } });
  await prisma.waktuKhusus.create({ data: { id: "wk", ujianId: "ujian", pesertaId: "mhs", beginAt: 210n, endAt: 290n } });
  await prisma.sesiUjian.create({ data: {
    id: "sesi", ujianId: "ujian", pesertaId: "mhs", status: "selesai", mulaiAt: 110n, selesaiAt: 150n, endsAt: 180n, tambahanMenit: 7,
    soalIds: '["soal"]', soalSnapshot: JSON.stringify([question("soal")]), jawabanOrder: '{"soal":["soal-a"]}',
    jawaban: JSON.stringify([{ soalId: "soal", jawabanIds: ["soal-a"], jawabanEssay: "teks", ragu: true, skor: 2.5, catatanGrader: "baik", kolomBaru: 1 }]),
    pelanggaran: 3, skorTotal: 2.5, maxSkor: 5, gradedAt: 160n, gradedBy: "admin", createdAt: 109n,
  } });
  await prisma.appConfig.create({ data: {
    id: "app", appName: "Kampus", appLogo: "logo", appDeskripsi: "Deskripsi", pesanLogin: "Halo", mobileLock: true,
    multiDevice: true, zonaWaktu: "Europe/London", roleAccess: '{"admin_prodi":["ujian"],"evaluator":["hasil"]}',
  } });
  await prisma.auditLog.create({ data: {
    id: "al_lama", userId: "admin", userRole: "super_admin", action: "users.upsert", entity: "users", entityId: "mhs",
    details: '{"x":1}', createdAt: new Date(1_700_000_000_123),
  } });
}

async function dump(prisma) {
  const tables = {};
  for (const table of TABLES) {
    const rows = await prisma.$queryRawUnsafe(`SELECT * FROM "${table}" ORDER BY id`);
    tables[table] = rows.map((row) => Object.fromEntries(Object.entries(row).map(([column, value]) => [
      column, typeof value === "string" && /^[[{]/.test(value) ? JSON.parse(value) : value,
    ])));
  }
  return tables;
}

const leftovers = (rt) => readdirSync(dirname(rt.uploads)).filter((name) => name !== "uploads");

test("export then restore into an empty database keeps every column of every table", async () => {
  const source = adminRuntime();
  try {
    await fillEverything(source);
    const photo = Buffer.from([0xff, 0xd8, 0, 1, 2, 0xff]);
    putFile(source, "f_foto", ".jpg (1)", photo, { jurusanId: "a-prodi", bucketId: "bucket" });
    putFile(source, "f_audio", ".mp3", Buffer.from("suara"));

    const response = await source.backupRoute().GET();
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-disposition"), /^attachment; filename="cbtman-backup-.+\.json"$/);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("x-backup-missing-files"), "0");
    const body = Buffer.from(await response.arrayBuffer());
    const expected = await dump(source.prisma);
    for (const model of Prisma.dmmf.datamodel.models.filter((item) => TABLES.includes(item.name))) {
      for (const field of model.fields.filter((item) => item.kind !== "object")) {
        assert.ok(expected[model.name].some((row) => row[field.name] !== null), `fixture leaves ${model.name}.${field.name} empty`);
      }
    }

    const target = adminRuntime();
    try {
      assert.equal(await target.prisma.user.count(), 0);
      const restored = await target.backupRoute(emptyServerAuth).POST({ request: restoreRequest(body) });
      assert.deepEqual(await restored.json(), { ok: true, clearedSemester: 0 });
      const actual = await dump(target.prisma);
      const { AuditLog: expectedAudit, ...expectedTables } = expected;
      const { AuditLog: actualAudit, ...actualTables } = actual;
      assert.deepEqual(actualTables, expectedTables);
      for (const row of expectedAudit) assert.deepEqual(actualAudit.find((item) => item.id === row.id), row);

      assert.deepEqual(readFileSync(join(target.uploads, "f_foto.jpg")), photo);
      assert.equal(readFileSync(join(target.uploads, "f_audio.mp3"), "utf8"), "suara");
      const meta = JSON.parse(readFileSync(join(target.uploads, "f_foto.json"), "utf8"));
      assert.deepEqual(meta, {
        id: "f_foto", name: "asli.jpg (1)", mime: "image/jpeg", size: photo.length, createdAt: 5,
        extension: ".jpg", jurusanId: "a-prodi", bucketId: "bucket",
      });
      assert.deepEqual(leftovers(target), []);

      // Restoring again keeps what this server logged in the meantime.
      const count = actualAudit.length;
      assert.equal((await target.backupRoute().POST({ request: restoreRequest(body) })).status, 200);
      assert.equal(await target.prisma.auditLog.count(), count + 2);
    } finally { await target.close(); }
  } finally { await source.close(); }
});

test("restoring a backup sanitizes questions and exam descriptions", async () => {
  const rt = adminRuntime();
  const active = 'Isi $x^2$ <b onclick="void 0">tebal</b>';
  const clean = "Isi $x^2$ <b>tebal</b>";
  try {
    await fillEverything(rt);
    await rt.prisma.soal.update({
      where: { id: "soal" },
      data: { detail: active, pembahasan: active, jawaban: { updateMany: { where: {}, data: { detail: active } } } },
    });
    const soalBeku = JSON.stringify([{
      id: "soal", topikId: "topik", tipe: "pg", kesulitan: "sulit", createdAt: 1, detail: active, pembahasan: active,
      jawaban: [{ id: "soal-a", detail: active, benar: true }],
    }]);
    await rt.prisma.ujian.update({ where: { id: "ujian" }, data: { deskripsi: active, soalBeku } });
    const body = Buffer.from(await (await rt.backupRoute().GET()).arrayBuffer());
    assert.equal((await rt.backupRoute().POST({ request: restoreRequest(body) })).status, 200);
    const row = await rt.prisma.soal.findUnique({ where: { id: "soal" }, include: { jawaban: true } });
    assert.deepEqual([row.detail, row.pembahasan, row.jawaban[0].detail], [clean, clean, clean]);
    assert.equal((await rt.prisma.ujian.findUnique({ where: { id: "ujian" } })).deskripsi, clean);
    const beku = await rt.prisma.ujian.findUnique({ where: { id: "ujian" }, select: { soalBeku: true } });
    const [soal] = JSON.parse(beku.soalBeku);
    assert.deepEqual([soal.detail, soal.pembahasan, soal.jawaban[0].detail], [clean, clean, clean]);
  } finally { await rt.close(); }
});

test("a backup above 40 MiB is streamed through the route and restored", async () => {
  const source = adminRuntime();
  try {
    await addUser(source.prisma, "admin", "super_admin", { passwordHash: await source.hash.hashPassword("x") });
    const media = Buffer.alloc(9.5 * 1024 * 1024, "suara");
    for (let i = 0; i < 4; i++) putFile(source, `f_${i}`, ".mp3", media);
    const response = await source.backupRoute().GET();
    const chunks = [];
    for await (const chunk of response.body) chunks.push(chunk);
    const size = chunks.reduce((total, chunk) => total + chunk.length, 0);
    assert.ok(size > 40 * 1024 * 1024, `only ${size} bytes`);
    assert.ok(Math.max(...chunks.map((chunk) => chunk.length)) < 20 * 1024 * 1024, "the export is never one single buffer");

    const target = adminRuntime();
    try {
      const body = new Blob(chunks).stream();
      const restored = await target.backupRoute(emptyServerAuth).POST({ request: restoreRequest(body) });
      assert.equal(restored.status, 200);
      for (let i = 0; i < 4; i++) assert.ok(readFileSync(join(target.uploads, `f_${i}.mp3`)).equals(media));
    } finally { await target.close(); }
  } finally { await source.close(); }
});

/** Shape written by releases that had no calendar, token claims, exam status, or audit log in the file. */
function legacyBackup(passwordHash) {
  return {
    app: "cbtman", version: 1, exportedAt: 1,
    groups: [{ id: "kelompok", nama: "Kelompok" }],
    users: [
      { id: "admin", username: "admin", passwordHash, namaLengkap: "Admin", role: "super_admin", createdAt: 1 },
      { id: "mhs", username: "mhs", passwordHash, namaLengkap: "M", role: "mahasiswa", groupId: "kelompok", createdAt: 1 },
    ],
    mataKuliah: [
      { id: "mk1", kode: "1", nama: "Ada", semesterId: "smt-ada" },
      { id: "mk2", kode: "2", nama: "Hilang", semesterId: "smt-hilang" },
    ],
    modul: [], topik: [], soal: [],
    ujian: [{ id: "u", nama: "U", durasiMenit: 10, createdBy: "admin", createdAt: 1, semesterId: "smt-hilang" }],
    token: [{ id: "t", ujianId: "u", kode: "K", dipakaiOleh: "mhs", dipakaiAt: 9 }],
    sesi: [], config: { appName: "Lama", roleAccess: {} },
    files: [
      { id: "f1", name: "a.jpg (1)", mime: "image/jpeg", size: 1, createdAt: 1, extension: ".jpg (1)", dataBase64: "YQ==" },
      { id: "f2", name: "b", mime: "text/plain", size: 1, createdAt: 1, extension: ".???", dataBase64: "Yg==" },
    ],
  };
}

test("older backup files stay restorable", async () => {
  const rt = adminRuntime();
  const { prisma } = rt;
  try {
    await prisma.tahunAkademik.create({ data: { id: "ta", nama: "2025" } });
    await prisma.semester.create({ data: { id: "smt-ada", nama: "Ganjil", tahunAkademikId: "ta" } });
    putFile(rt, "f_lama", ".png", Buffer.from("lama"));
    const backup = legacyBackup(await rt.hash.hashPassword("x"));
    const route = rt.backupRoute(emptyServerAuth);
    const restore = async (data) => (await route.POST({ request: restoreRequest(JSON.stringify(data, null, 2)) })).json();

    const { files: _files, ...withoutFiles } = backup;
    assert.equal((await restore(withoutFiles)).ok, true);
    assert.deepEqual(readdirSync(rt.uploads).sort(), ["f_lama.json", "f_lama.png"], "a backup without media keeps the current media");

    assert.deepEqual(await restore(backup), { ok: true, clearedSemester: 2 });
    assert.equal((await prisma.mataKuliah.findUnique({ where: { id: "mk1" } })).semesterId, "smt-ada");
    assert.equal((await prisma.mataKuliah.findUnique({ where: { id: "mk2" } })).semesterId, null);
    assert.equal((await prisma.ujian.findUnique({ where: { id: "u" } })).status, "published");
    assert.equal((await prisma.user.findUnique({ where: { id: "mhs" } })).unitId, "kelompok");
    assert.equal((await prisma.tokenClaim.findFirst()).pesertaId, "mhs");
    assert.deepEqual(readdirSync(rt.uploads).sort(), ["f1.jpg", "f1.json", "f2", "f2.json"]);
  } finally { await rt.close(); }
});

test("a token used by someone who no longer exists does not block a restore", async () => {
  const rt = adminRuntime();
  try {
    const backup = legacyBackup(await rt.hash.hashPassword("x"));
    backup.token[0].dipakaiOleh = "sudah-dihapus";
    for (const data of [backup, { ...backup, tokenClaims: [] }]) {
      const response = await rt.backupRoute(emptyServerAuth).POST({ request: restoreRequest(JSON.stringify(data)) });
      assert.equal(response.status, 200);
      assert.equal(await rt.prisma.tokenUjian.count(), 1);
      assert.equal(await rt.prisma.tokenClaim.count(), 0);
    }
  } finally { await rt.close(); }
});

test("a refused restore leaves the data, the media, and the disk untouched", async () => {
  const rt = adminRuntime();
  const { prisma } = rt;
  try {
    await fillEverything(rt);
    putFile(rt, "f_asli", ".png", Buffer.from("asli"));
    const before = await dump(prisma);
    const good = legacyBackup(await rt.hash.hashPassword("x"));
    const text = JSON.stringify(good);
    const route = rt.backupRoute();
    const cases = {
      truncated: text.slice(0, -40),
      "not json": "bukan json",
      "other app": JSON.stringify({ ...good, app: "lain" }),
      "missing section": JSON.stringify({ ...good, sesi: undefined }),
      "bad row": JSON.stringify({ ...good, modul: [{ id: 1 }] }),
      "file path escape": JSON.stringify({ ...good, files: [{ ...good.files[0], id: "../x" }] }),
      "no active super admin": JSON.stringify({ ...good, users: good.users.map((user) => ({ ...user, aktif: false })) }),
      "broken relation": JSON.stringify({ ...good, ujian: [{ ...good.ujian[0], createdBy: "hilang" }] }),
    };
    for (const [name, body] of Object.entries(cases)) {
      const response = await route.POST({ request: restoreRequest(body) });
      assert.ok(response.status >= 400, name);
      const result = await response.json();
      assert.equal(result.ok, false, name);
      assert.doesNotMatch(result.error, /prisma|constraint|invocation/i, name);
      const { AuditLog: _before, ...expected } = before;
      const { AuditLog: _after, ...actual } = await dump(prisma);
      assert.deepEqual(actual, expected, name);
      assert.deepEqual(readdirSync(rt.uploads).sort(), ["f_asli.json", "f_asli.png"], name);
      assert.deepEqual(leftovers(rt), [], name);
    }
  } finally { await rt.close(); }
});

test("only a super admin on the same origin reaches the backup route, and every export is audited", async () => {
  let caller = "pengelola";
  const rt = adminRuntime(() => caller);
  const { prisma } = rt;
  try {
    for (const [id, role] of [["admin", "super_admin"], ["pengelola", "admin_prodi"], ["mhs", "mahasiswa"]])
      await addUser(prisma, id, role);
    const route = rt.backupRoute();
    for (const id of ["pengelola", "mhs", "tidak-login"]) {
      caller = id;
      assert.equal((await route.GET()).status, 403);
      assert.equal((await route.POST({ request: restoreRequest("{}") })).status, 403);
    }
    caller = "admin";
    for (const headers of [{}, { origin: "https://evil.example" }]) {
      assert.equal((await route.POST({ request: restoreRequest("{}", headers) })).status, 403);
    }
    assert.equal((await route.POST({ request: restoreRequest("{}", { origin: SITE }) })).status, 400);
    assert.equal(await prisma.auditLog.count(), 0);

    putFile(rt, "f_ada", ".png", Buffer.from("ada"));
    putFile(rt, "f_hilang", ".png", Buffer.from("x"));
    rmSync(join(rt.uploads, "f_hilang.png"));
    const response = await route.GET();
    assert.equal(response.headers.get("x-backup-missing-files"), "1");
    const backup = await response.json();
    assert.deepEqual(backup.files.map((file) => file.id), ["f_ada"]);
    const [log] = await prisma.auditLog.findMany();
    assert.deepEqual([log.action, log.userId, JSON.parse(log.details).missingFiles], ["backup.export", "admin", 1]);
  } finally { await rt.close(); }
});

test("a download that breaks halfway fails instead of ending normally", async () => {
  const rt = adminRuntime();
  try {
    await addUser(rt.prisma, "admin", "super_admin");
    putFile(rt, "f_a", ".png", Buffer.from("x"));
    const response = await rt.backupRoute().GET();
    rmSync(join(rt.uploads, "f_a.png"));
    await assert.rejects(response.text());
  } finally { await rt.close(); }
});

test("the reader gives the same entries however the bytes are split", async () => {
  const rt = adminRuntime();
  try {
    await fillEverything(rt);
    const bytes = Buffer.from(JSON.stringify(JSON.parse(await (await rt.backupRoute().GET()).text()), null, 2));
    const read = async (size) => {
      const source = new ReadableStream({
        start(controller) {
          for (let i = 0; i < bytes.length; i += size) controller.enqueue(bytes.subarray(i, i + size));
          controller.close();
        },
      });
      const entries = [];
      for await (const entry of rt.format.readBackup(source)) entries.push(entry);
      return JSON.stringify(entries);
    };
    const whole = await read(bytes.length);
    assert.ok(whole.includes("😀"));
    for (const size of [1, 2, 7]) assert.equal(await read(size), whole);
  } finally { await rt.close(); }
});

test("upload and restore share one filename extension rule", async () => {
  const rt = adminRuntime();
  try {
    await addUser(rt.prisma, "admin", "super_admin");
    const upload = (name) => rt.files.uploadStoredFile({ data: { name, mime: "image/jpeg", dataBase64: "YQ==" } });
    for (const [name, extension] of [["a.jpg (1)", ".jpg"], ["a.PNG", ".PNG"], ["a", ""], ["a.é", ""], ["a.json (1)", ""]]) {
      const meta = await upload(name);
      assert.equal(meta.extension, extension, name);
      assert.ok(existsSync(join(rt.uploads, `${meta.id}${extension}`)));
    }
    await assert.rejects(upload("a.json"), /\.json/);
  } finally { await rt.close(); }
});

/** Pemulihan dan reset yang asli, tetapi prosesnya "mati" sebelum atau sesudah commit. */
function terputus(rt, sebelumCommit) {
  const mati = new Error("server mati");
  const files = {
    ...rt.files,
    promoteFileRestore: async (plan) => {
      const folder = await rt.files.promoteFileRestore(plan);
      if (sebelumCommit) throw mati;
      return folder;
    },
    rollbackFileRestore: async () => {},
    finalizeFileRestore: async () => { throw mati; },
  };
  const archive = load("src/lib/server/backup/archive.ts", { ...rt.shared, "@/lib/cbt/backup-format": rt.format, "../files/functions": files });
  return {
    restore: (data) => archive.restoreBackup(new Blob([JSON.stringify(data)]).stream(), ADMIN),
    reset: load("src/lib/server/backup/functions.ts", { ...rt.shared, "../files/functions": files, "./archive": archive }).resetAllDataServer,
  };
}

test("media follow the database when the server dies during a restore or reset", async () => {
  for (const cara of ["restore", "reset"]) for (const sebelumCommit of [true, false]) {
    const rt = adminRuntime();
    try {
      await addUser(rt.prisma, "admin", "super_admin", { namaLengkap: "Lama" });
      putFile(rt, "f_lama", ".png", Buffer.from("lama"));
      const backup = { ...legacyBackup(await rt.hash.hashPassword("x")), mataKuliah: [] };
      await assert.rejects(terputus(rt, sebelumCommit)[cara](backup), /server mati/);
      assert.ok(!existsSync(join(rt.uploads, "f_lama.png")), "the folders were already swapped");

      await rt.files.recoverFileRestore();
      const baru = cara === "restore" ? ["f1.jpg", "f1.json", "f2", "f2.json"] : [];
      assert.deepEqual(readdirSync(rt.uploads).sort(), sebelumCommit ? ["f_lama.json", "f_lama.png"] : baru, `${cara} ${sebelumCommit}`);
      assert.deepEqual(leftovers(rt).filter((name) => name.startsWith("uploads.previous")), []);
    } finally { await rt.close(); }
  }
});

test("media whose origin is unclear are kept, and only old staging folders are removed", async () => {
  const rt = adminRuntime();
  const data = dirname(rt.uploads);
  try {
    await addUser(rt.prisma, "admin", "super_admin");
    putFile(rt, "f_lama", ".png", Buffer.from("lama"));
    const backup = { ...legacyBackup(await rt.hash.hashPassword("x")), mataKuliah: [] };

    // Ditinggalkan versi sebelumnya; pemulihan berikutnya pun tidak boleh menghapusnya.
    mkdirSync(join(data, "uploads.previous"));
    writeFileSync(join(data, "uploads.previous", "satu-satunya.png"), "x");
    assert.equal((await rt.backupRoute(emptyServerAuth).POST({ request: restoreRequest(JSON.stringify(backup)) })).status, 200);
    await rt.files.recoverFileRestore();
    assert.ok(existsSync(join(data, "uploads.previous", "satu-satunya.png")));
    assert.ok(existsSync(join(rt.uploads, "f1.jpg")));

    // Setelah folder ditukar ada unggahan baru, jadi folder mana pun berisi satu-satunya salinan sesuatu.
    await assert.rejects(terputus(rt, true).restore(backup));
    const nanti = new Date(Date.now() + 5_000);
    writeFileSync(join(rt.uploads, "f_baru.png"), "baru");
    utimesSync(rt.uploads, nanti, nanti);
    await rt.files.recoverFileRestore();
    assert.ok(existsSync(join(rt.uploads, "f_baru.png")));
    const disimpan = leftovers(rt).filter((name) => name.startsWith("uploads.previous-"));
    assert.equal(disimpan.length, 1);

    // Mati di antara dua penggantian nama: folder unggahan tidak ada sama sekali.
    renameSync(rt.uploads, join(data, "lain"));
    rmSync(join(data, "uploads.previous"), { recursive: true });
    await rt.files.recoverFileRestore();
    assert.ok(existsSync(join(rt.uploads, "f1.jpg")));

    for (const name of [".uploads-restore-lama", ".uploads-restore-baru"]) mkdirSync(join(data, name));
    const kemarin = new Date(Date.now() - 25 * 3_600_000);
    utimesSync(join(data, ".uploads-restore-lama"), kemarin, kemarin);
    await rt.files.recoverFileRestore();
    assert.deepEqual(leftovers(rt).filter((name) => name.startsWith(".uploads")), [".uploads-restore-baru"]);
  } finally { await rt.close(); }
});
