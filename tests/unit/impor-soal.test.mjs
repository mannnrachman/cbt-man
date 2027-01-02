// Impor melaporkan setiap masalah beserta nomornya, lalu menyimpan semuanya atau tidak sama sekali.
import assert from "node:assert/strict";
import test from "node:test";
import mammoth from "mammoth";
import * as XLSX from "xlsx";
import { bacaLembarSoal, kolomTidakDibaca, parseExcelSoalRows } from "../../src/lib/cbt/excel.ts";
import { bacaBank, tandaiGanda } from "../../src/lib/cbt/impor-soal.ts";
import { sanitizeSoal } from "../../src/lib/cbt/sanitize.ts";
import { barisDokumen, parseWordSoal } from "../../src/lib/cbt/word-soal.ts";
import { docx } from "../helpers/docx.mjs";
import { examRuntime, topicSets } from "../helpers/exam-runtime.mjs";

function excel(rows, lembarLain) {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, Array.isArray(rows[0]) ? XLSX.utils.aoa_to_sheet(rows) : XLSX.utils.json_to_sheet(rows), "Soal");
  if (lembarLain) XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([["x"]]), lembarLain);
  return bacaLembarSoal(XLSX.write(book, { type: "buffer", bookType: "xlsx" }));
}
const PG = { Soal: "Ibu kota?", "Opsi A": "Jakarta", "Opsi B": "Bandung", "Kunci Jawaban": "A" };
const satu = (isi, gambar) => parseExcelSoalRows([isi], "t1", gambar)[0];

test("Excel rows that used to be dropped or guessed are reported instead", () => {
  for (const [isi, pesan] of [
    [{ ...PG, Soal: "" }, /Kolom Soal kosong/],
    [{ ...PG, "Tipe Soal": "Isian" }, /Tipe soal "Isian" tidak dikenali/],
    [{ ...PG, "Tingkat Kesulitan": "9" }, /Tingkat kesulitan "9" tidak dikenali/],
    [{ ...PG, Gambar: "peta.png" }, /Gambar "peta.png" belum diunggah/],
    [{ ...PG, "Opsi F": "Medan" }, /Opsi F tidak didukung/],
    [{ ...PG, "Tipe Soal": "Essay" }, /esai tidak boleh punya isi di kolom Opsi/],
    [{ Soal: "Jelaskan", "Tipe Soal": "Essay", "Kunci Jawaban": "karena" }, /Pindahkan ke kolom Pembahasan/],
    [{ Soal: "Ibu kota?", "Jawab A": "Jakarta", "Kunci Jawaban": "A" }, /kolom Opsi A dan Opsi B kosong atau tidak ditemukan/],
    [{ ...PG, "Tipe Soal": "PG", "Kunci Jawaban": "A,B" }, /Tipe PG hanya boleh punya satu kunci/],
    [{ Soal: "Bumi bulat", "Tipe Soal": "BS", "Kunci Jawaban": "B" }, /Tulis kunci soal benar\/salah sebagai Benar atau Salah/],
    [{ ...PG, "Tipe Soal": "BS", "Opsi C": "Medan" }, /tepat dua opsi/],
  ]) {
    const hasil = satu(isi);
    assert.equal(hasil.valid, false, String(pesan));
    assert.match(hasil.error, pesan);
  }
  // Semua masalah satu baris tampil sekaligus.
  assert.match(satu({ ...PG, Soal: "", "Kunci Jawaban": "E", "Tingkat Kesulitan": "x" }).error, /Tingkat.*; .*Kunci|Kolom Soal kosong; .*Tingkat.*; .*Kunci/);
});

test("accepted variations keep working: column spelling, images, an explicit Multi with one key", () => {
  const ejaan = satu({ " soal ": "Ibu kota?", opsi_a: "Jakarta", "OPSI B": "Bandung", kunci_jawaban: "a" });
  assert.deepEqual([ejaan.valid, ejaan.soal.tipe, ejaan.soal.jawaban.map((j) => j.benar)], [true, "pg", [true, false]]);
  // Nama kolom yang pernah ditulis di halaman Panduan.
  assert.equal(satu({ Nomor: 1, Pertanyaan: "Ibu kota?", "Pilihan A": "Jakarta", "Pilihan B": "Bandung", Kunci: "B" }).soal.jawaban[1].benar, true);
  assert.equal(satu({ ...PG, "Tipe Soal": "Multi" }).soal.tipe, "multi");
  assert.match(satu({ ...PG, Gambar: "Peta.PNG" }, { "peta.png": "file://f_a-1" }).soal.detail, /src="file:\/\/f_a-1"/);
  assert.equal(satu({ ...PG, Gambar: "https://contoh.id/a.png" }).valid, true);
});

test("the sheet is read as it looks, with its real row numbers, and nothing unread stays hidden", () => {
  const { baris, lembarLain } = excel([
    ["No", "Soal", "Opsi A", "Opsi B", "Kunci Jawaban", "Bobot"],
    [1, "Satu?", "x", "y", "A", 5],
    [], [2, null, null, null, null, null],
    [3, "Empat?", "x", "y", "Z", 5],
  ], "Petunjuk");
  const hasil = parseExcelSoalRows(baris, "t1");
  assert.deepEqual(hasil.map((item) => [item.nomor, item.valid]), [[2, true], [5, false]]);
  assert.deepEqual(kolomTidakDibaca(baris), ["Bobot"]);
  assert.deepEqual(lembarLain, ["Petunjuk"]);

  const sheet = XLSX.utils.aoa_to_sheet([["Soal", "Opsi A", "Opsi B", "Kunci"], ["Setengah?", 0.5, 0.25, "A"]]);
  sheet.B2.z = "0%";
  const buku = XLSX.write({ SheetNames: ["s"], Sheets: { s: sheet } }, { type: "buffer" });
  assert.equal(parseExcelSoalRows(bacaLembarSoal(buku).baris, "t1")[0].soal.jawaban[0].detail, "50%");

  const panjang = excel([["Soal"], ...Array.from({ length: 10_050 }, (_, i) => [`Soal ${i}`])]);
  assert.equal(panjang.terpotong, true);
});

test("the legacy vertical format still imports, and reports rows it cannot place", () => {
  const soal = (Isi) => ({ Jenis: "SOAL", Isi, "Status Jawaban": "", "Tingkat kesulitan Soal": "1" });
  const jawab = (Isi, status) => ({ Jenis: "JAWABAN", Isi, "Status Jawaban": status, "Tingkat kesulitan Soal": "" });
  const baik = parseExcelSoalRows([soal("Satu?"), jawab("x", 1), jawab("y", 0), soal("Jelaskan")], "t1");
  assert.deepEqual(baik.map((r) => [r.nomor, r.valid, r.soal.tipe, r.soal.kesulitan]), [[2, true, "pg", "mudah"], [5, true, "essay", "mudah"]]);
  const buruk = parseExcelSoalRows([
    jawab("yatim", 1), soal("Satu?"), jawab("x", "ya"), jawab("", 0), jawab("z", 1), { ...soal("?"), Jenis: "CATATAN" },
  ], "t1");
  assert.deepEqual(buruk.map((r) => [r.nomor, r.valid]), [[2, false], [3, false], [7, false]]);
  assert.match(buruk[0].error, /tidak punya baris SOAL/);
  assert.match(buruk[1].error, /Baris 4: status jawaban "ya" tidak dikenali.*Baris 5: isi jawaban kosong/);
  assert.match(buruk[2].error, /harus berisi SOAL atau JAWABAN/);
  assert.deepEqual(parseExcelSoalRows([{ Nama: "x" }], "t1"), []);
});

async function word(paragraf) {
  let baris;
  await mammoth.convertToHtml({ buffer: docx(paragraf) }, { transformDocument: (d) => { baris = barisDokumen(d); return d; } });
  return parseWordSoal(baris, "t1");
}

test("the documented Word format is read with its options, whether lines are paragraphs or soft breaks", async () => {
  const hasil = await word([
    "1. Ibu kota Indonesia?", "A. Bandung", "B. Jakarta", "Jawaban: B",
    "2. Pilih bilangan genap\nA. 2\nB. 3\nC. 4\nJawaban: A, C", "", "3. Jelaskan fotosintesis.", "Sertakan contoh.",
  ]);
  assert.deepEqual(hasil.map((r) => [r.nomor, r.valid, r.soal.tipe, r.soal.detail]), [
    [1, true, "pg", "Ibu kota Indonesia?"], [2, true, "multi", "Pilih bilangan genap"],
    [3, true, "essay", "Jelaskan fotosintesis. Sertakan contoh."],
  ]);
  assert.deepEqual(hasil[0].soal.jawaban.map((j) => [j.detail, j.benar]), [["Bandung", false], ["Jakarta", true]]);
});

test("Word content that cannot be read is reported on its question", async () => {
  for (const [paragraf, pesan] of [
    [["1. Ibu kota?", "A. x", "B. y"], /Kunci jawaban belum ditentukan/],
    [["1. Ibu kota?", "A. x", "B. y", "Jawaban: Jakarta"], /"JAKARTA" tidak cocok/],
    [["1. Ibu kota?", "A. x", "B. y", "Jawaban: C"], /"C" tidak cocok/],
    [["1. Ibu kota?", "A. x", "C. y", "Jawaban: A"], /ada "C" padahal seharusnya "B"/],
    [["1. Ibu kota?", "A. x", "sambungan", "B. y", "Jawaban: A"], /Baris "sambungan" tidak dikenali/],
    [["1. Ibu kota?", { teks: "x", otomatis: true }, { teks: "y", otomatis: true }], /Penomoran otomatis Word tidak terbaca/],
    [["1. Ibu kota?", "Jawaban: B"], /tidak ada pilihan A/],
    [["1. Jelaskan x", "2. Jelaskan y"], /tampak seperti soal berikutnya/],
    [["A. x", "B. y", "Jawaban: A"], /tidak punya pertanyaan/],
    [["1. Baca tabel", { teks: "isi", tabel: true }], /Tabel di Word tidak ikut terbaca/],
  ]) {
    const [hasil] = await word(paragraf);
    assert.equal(hasil.valid, false, String(pesan));
    assert.match(hasil.error, pesan);
  }
  const [, terpisah] = await word(["1. Baca teks berikut.", "", "Apa pokok pikirannya?"]);
  assert.match(terpisah.error, /tidak bernomor/);
  const gambar = parseWordSoal(barisDokumen({ type: "document", children: [
    { type: "paragraph", children: [{ type: "run", children: [{ type: "text", value: "1. Lihat " }, { type: "image" }] }] },
  ] }), "t1");
  assert.match(gambar[0].error, /Gambar di Word tidak ikut terbaca/);
});

test("repeated questions are named, in the file and against the topic", () => {
  const baris = parseExcelSoalRows([PG, { ...PG, Soal: "a < b?" }, PG], "t1");
  const tersimpan = { ...baris[1].soal, id: "lama", detail: "a &lt; b?", jawaban: baris[1].soal.jawaban.toReversed() };
  const hasil = tandaiGanda(baris, [tersimpan]);
  assert.deepEqual(hasil.map((r) => r.valid), [true, false, false]);
  assert.match(hasil[1].error, /Sudah ada di topik ini/);
  assert.match(hasil[2].error, /Sama persis dengan nomor 2/);
  // Impor Word yang lama menyimpan "&" dan ">" tanpa diubah menjadi entitas.
  const [teks] = parseWordSoal(["1. R&D > x?"].map((item) => ({ teks: item })), "t1");
  assert.match(tandaiGanda([teks], [{ ...teks.soal, id: "lama", detail: "R&D > x?" }])[0].error, /Sudah ada di topik ini/);
});

const isi = ({ soal: { detail, jawaban } }) => [detail, ...jawaban.map((j) => j.detail)];

test("Word text is stored as typed, with its superscripts and literal tags", async () => {
  const [banding, pangkat, tag] = await word([
    "1. Jika x<y dan y<z & z>w maka?", "A. x<z", "B. x>z", "Jawaban: A", "",
    { potongan: [["2. Hasil 10"], ["2", "superscript"], [" x H"], ["2", "subscript"], ["O?"]] },
    { potongan: [["  A. 10"], ["5", "superscript"]] }, "B. 105", "Jawaban: A", "",
    "3. Tag teks tebal selain &lt;b&gt;?", "A. <b>", "B. <br>", "Jawaban: A",
  ]);
  assert.deepEqual(isi(banding), ["Jika x&lt;y dan y&lt;z &amp; z&gt;w maka?", "x&lt;z", "x&gt;z"]);
  assert.deepEqual(isi(pangkat), ["Hasil 10<sup>2</sup> x H<sub>2</sub>O?", "10<sup>5</sup>", "105"]);
  assert.deepEqual(isi(tag), ["Tag teks tebal selain &amp;lt;b&amp;gt;?", "&lt;b&gt;", "&lt;br&gt;"]);
  for (const hasil of [banding, pangkat, tag]) {
    assert.equal(hasil.valid, true, hasil.error);
    assert.deepEqual(hasil.soal.jawaban.map((j) => j.benar), [true, false]);
    assert.deepEqual(sanitizeSoal(hasil.soal), hasil.soal, "the preview shows what the server stores");
  }
});

test("a Word title before the numbered questions is not a question, an unnumbered document still is", async () => {
  const hasil = await word([
    "UJIAN TENGAH SEMESTER", "", "Petunjuk: kerjakan semua", "", "Ibu kota?", "A. x", "B. y", "Jawaban: A", "", "1. Jelaskan x",
  ]);
  assert.deepEqual(hasil.map((r) => r.valid), [false, false, true, true]);
  assert.match(hasil[0].error, /tidak bernomor dan berada sebelum soal bernomor/);
  assert.deepEqual((await word(["Jelaskan x", "", "Jelaskan y"])).map((r) => r.valid), [true, true]);
});

test("an Excel cell keeps its text and its complete HTML, and never turns blank unnoticed", () => {
  const samakan = (html) => html.replaceAll("&gt;", ">");
  const baca = (Soal) => satu({ Soal, "Tipe Soal": "Essay", Pembahasan: Soal }).soal;
  for (const [sel, tersimpan] of [
    ["Jika a<b dan b<c, maka?", "Jika a&lt;b dan b&lt;c, maka?"],
    ["a<b dan b>c", "a&lt;b dan b>c"],
    ["Beda <b> dan <strong>, <li>, <td>, <img>?", "Beda &lt;b&gt; dan &lt;strong&gt;, &lt;li&gt;, &lt;td&gt;, &lt;img&gt;?"],
    ["<script>alert(1)</script>", "&lt;script&gt;alert(1)&lt;/script&gt;"],
    ["R&D dan &lt;b&gt;", "R&D dan &lt;b&gt;"],
    ["<p class=\"x\">Hasil <b>10</b><sup>2</sup><br>baris</p>", "<p class=\"x\">Hasil <b>10</b><sup>2</sup><br>baris</p>"],
    ["<ul><li>satu<li>dua</ul>", "<ul><li>satu</li><li>dua</li></ul>"],
    ["<table><tbody><tr><td colspan=2>x</td></tr></tbody></table>", "<table><tbody><tr><td colspan=\"2\">x</td></tr></tbody></table>"],
    ["<img src=\"file://f_1\" alt=\"a>b\">", "<img src=\"file://f_1\" alt=\"a>b\">"],
  ]) {
    const hasil = baca(sel);
    // ">" dan "&gt;" tampil sama.
    assert.deepEqual([hasil.detail, hasil.pembahasan].map(samakan), [tersimpan, tersimpan].map(samakan));
    assert.equal(baca(hasil.detail).detail, hasil.detail, "stored content can be imported again");
    assert.deepEqual(sanitizeSoal(hasil), hasil);
  }
  const tag = satu({ Soal: "Tag tebal?", "Opsi A": "<b>", "Opsi B": "x<y", "Kunci Jawaban": "x<y" });
  assert.deepEqual([tag.valid, ...isi(tag)], [true, "Tag tebal?", "&lt;b>", "x&lt;y"]);
  assert.deepEqual(tag.soal.jawaban.map((j) => j.benar), [false, true]);
  assert.match(satu({ ...PG, "Opsi A": "<br>" }).error, /"<br>" terbaca sebagai format, jadi tampil kosong/);
  const lama = parseExcelSoalRows([{ Jenis: "SOAL", Isi: "a<b dan b<c?" }, { Jenis: "JAWABAN", Isi: "<i>", "Status Jawaban": "1" }, { Jenis: "JAWABAN", Isi: "y", "Status Jawaban": "0" }], "t1");
  assert.deepEqual([lama[0].valid, ...isi(lama[0])], [true, "a&lt;b dan b&lt;c?", "&lt;i>", "y"]);
});

test("an Excel short date is read as day/month/year, and other date formats as they look", () => {
  for (const bookType of ["xlsx", "biff8"]) {
    const sheet = XLSX.utils.aoa_to_sheet([["Soal", "Opsi A", "Opsi B", "Kunci"], ["Proklamasi?", 16666, 16666, "A"]]);
    sheet.B2.z = "m/d/yy";
    sheet.C2.z = "d mmmm yyyy";
    const buku = XLSX.write({ SheetNames: ["s"], Sheets: { s: sheet } }, { type: "buffer", bookType });
    assert.deepEqual(isi(parseExcelSoalRows(bacaLembarSoal(buku).baris, "t1")[0]), ["Proklamasi?", "17/08/1945", "17 August 1945"]);
  }
});

const soal = (id, isi = {}) => ({
  id, topikId: "t1", detail: `Soal ${id}`, tipe: "pg", kesulitan: "mudah", audioPlayOnce: false, pembahasan: "", createdAt: 1,
  jawaban: [{ id: `${id}-a`, detail: "x", benar: true }, { id: `${id}-b`, detail: "y", benar: false }], ...isi,
});

test("an import is stored completely or not at all, and sending it again adds nothing", async () => {
  const t = await examRuntime();
  const { prisma, as } = t;
  try {
    const { importSoalServer } = t.server("modul/functions");
    const impor = (daftar, oleh = "pengelola") => as(oleh, importSoalServer, { soal: daftar });
    const jumlah = async () => [await prisma.soal.count(), await prisma.jawaban.count()];

    const banyak = Array.from({ length: 1000 }, (_, i) => soal(`s${i}`));
    assert.deepEqual({ ...(await impor(banyak)) }, { ok: true, jumlah: 1000 });
    assert.deepEqual(await jumlah(), [1000, 2000]);
    assert.equal((await impor(banyak)).ok, true, "the response was lost, so the browser sends it again");
    assert.deepEqual(await jumlah(), [1000, 2000]);
    const log = await prisma.auditLog.findMany({ where: { action: "soal.import" } });
    assert.deepEqual([log.length, JSON.parse(log[0].details).jumlah], [1, 1000]);

    for (const [daftar, pesan] of [
      [[soal("n1"), soal("n2", { jawaban: [] })], /soal nomor 2: Soal harus punya minimal dua pilihan/],
      [[soal("n1"), soal("n9", { detail: "Soal s5" })], /Soal nomor 2 sudah ada di topik ini/],
      [[soal("n1"), soal("s5")], /berubah saat impor diproses/],
      [[...banyak, soal("n1")], /paling banyak 1\.000 soal/],
      [[], /Tidak ada soal untuk disimpan/],
      [[soal("n1"), soal("n2", { topikId: "t2" })], /Forbidden/],
    ]) assert.match((await impor(daftar)).error, pesan);
    assert.match((await impor([soal("n1")], "korektor")).error, /Forbidden/);
    assert.match((await impor([soal("n1")], "a")).error, /Forbidden/);

    // Database gagal di tengah jalan: baris yang sudah masuk ikut dibatalkan.
    await prisma.$executeRawUnsafe(`CREATE TRIGGER rusak BEFORE INSERT ON "Jawaban" WHEN NEW.id = 'n2-b' BEGIN SELECT RAISE(ABORT, 'disk rahasia'); END`);
    const gagal = await impor([soal("n1"), soal("n2")]);
    assert.match(gagal.error, /^Impor gagal\. Tidak ada soal yang disimpan\..*\(kode \w{8}\)$/);
    await prisma.$executeRawUnsafe("DROP TRIGGER rusak");

    await t.addUjian("u1", { topicSets: topicSets("t1", 1) });
    assert.match((await impor([soal("n1")])).error, /dipakai ujian "Ujian u1"/);
    await prisma.ujian.deleteMany();
    assert.deepEqual(await jumlah(), [1000, 2000]);

    const bersamaan = await Promise.all([impor([soal("n1"), soal("n2")]), impor([soal("n1"), soal("n2")])]);
    assert.ok(bersamaan.every((hasil) => hasil.ok), JSON.stringify(bersamaan));
    assert.deepEqual(await jumlah(), [1002, 2004]);
  } finally {
    await t.close();
  }
});

test("a JSON bank lists every broken question, and is otherwise stored with its module as one unit", async () => {
  const t = await examRuntime();
  try {
    const ekspor = (isi) => JSON.stringify({
      app: "cbtman-bank", version: 1, modul: { id: "m", nama: "Bank", aktif: true, mataKuliahId: "mk1" },
      topik: [{ id: "t1", modulId: "m", nama: "Bab 1" }, { id: "t2", modulId: "m", nama: "Bab 2" }], soal: isi,
    });
    assert.match(bacaBank("{").masalah[0], /bukan JSON/);
    assert.match(bacaBank('{"app":"lain"}').masalah[0], /bukan ekspor bank soal/);
    assert.deepEqual(bacaBank(ekspor([soal("a"), { ...soal("b"), tipe: "x", kesulitan: "y" }])).masalah.map((m) => m.slice(0, 26)),
      ["Soal nomor 2 (tipe): isiny", "Soal nomor 2 (kesulitan): "]);
    const rusak = bacaBank(ekspor([soal("a", { jawaban: [] }), soal("b"), soal("c", { topikId: "hilang" })])).masalah;
    assert.deepEqual(rusak.map((m) => m.slice(0, 13)), ["Soal nomor 1:", "Soal nomor 3:"]);

    const { bank } = bacaBank(ekspor([soal("a"), soal("b", { topikId: "t2", detail: "Soal a" })]));
    const { importSoalServer } = t.server("modul/functions");
    const kirim = (oleh) => t.as(oleh, importSoalServer, { soal: bank.soal, bank: { modul: bank.modul, topik: bank.topik } });
    assert.match((await kirim("pengelola")).error, /Forbidden/);
    for (let i = 0; i < 2; i++) assert.equal((await kirim("admin")).ok, true);
    const modul = await t.prisma.modul.findMany({ where: { nama: "Bank (import)" }, include: { topik: { include: { soal: true } } } });
    assert.deepEqual(modul.map((m) => m.topik.map((item) => [item.mataKuliahId, item.soal.length])), [[["mk1", 1], ["mk1", 1]]]);

    const yatim = { ...bank.modul, id: "m_baru", mataKuliahId: "hilang" };
    const ditolak = await t.as("admin", importSoalServer, { soal: [], bank: { modul: yatim, topik: [] } });
    assert.match(ditolak.error, /Mata kuliah pada file impor tidak ditemukan/);
  } finally {
    await t.close();
  }
});
