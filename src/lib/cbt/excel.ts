// Helper export Excel ringkas pakai SheetJS
import * as XLSX from "xlsx";

export function exportSheet(
  filename: string,
  sheets: { name: string; aoa: (string | number | null | undefined)[][]; merges?: XLSX.Range[] }[],
): void {
  const wb = XLSX.utils.book_new();
  for (const s of sheets) {
    const ws = XLSX.utils.aoa_to_sheet(s.aoa);
    
    if (s.merges) {
      ws['!merges'] = s.merges;
    }

    // Auto-calculate column widths
    const colWidths: { wch: number }[] = [];
    for (const row of s.aoa) {
      row.forEach((cell, i) => {
        const str = cell !== null && cell !== undefined ? cell.toString() : "";
        const len = str.length;
        const current = colWidths[i]?.wch || 10;
        // Cap max width at 60 characters so it doesn't get ridiculously wide for long paragraphs
        colWidths[i] = { wch: Math.min(Math.max(current, len + 2), 60) };
      });
    }
    ws['!cols'] = colWidths;
    
    XLSX.utils.book_append_sheet(wb, ws, s.name.slice(0, 31));
  }
  XLSX.writeFile(wb, filename);
}

// Strip HTML tags simple — biar ekspor Excel bersih
export function stripHtml(html: string): string {
  return (html || "")
    .replace(/<style[^>]*>.*?<\/style>/gi, "")
    .replace(/<script[^>]*>.*?<\/script>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

import type { Soal, TipeSoal, Kesulitan } from "./types.ts";
import { MAKS_SOAL_IMPOR } from "./batas.ts";
import { masalahSoal, type BarisImpor } from "./impor-soal.ts";
import { htmlImpor, plainText, sanitizeHtml, sanitizeSoal } from "./sanitize.ts";
import { uid } from "./storage.ts";

type BarisExcel = Record<string, unknown>;

/** Lembar pertama sebagai baris, dengan nilai seperti yang terlihat di Excel (50%, bukan 0,5). */
export function bacaLembarSoal(data: ArrayBuffer | Uint8Array): { baris: BarisExcel[]; lembar: string; lembarLain: string[]; terpotong: boolean } {
  // Format lama memakai sekitar enam baris per soal.
  // Tanpa dateNF, tanggal pendek Excel selalu dibaca dengan urutan bulan/hari.
  const wb = XLSX.read(data, { sheetRows: MAKS_SOAL_IMPOR * 10, dateNF: "dd/mm/yyyy" });
  const [lembar, ...lembarLain] = wb.SheetNames;
  const sheet = wb.Sheets[lembar];
  return {
    baris: XLSX.utils.sheet_to_json<BarisExcel>(sheet, { defval: "", raw: false }),
    lembar,
    lembarLain,
    terpotong: !!sheet["!fullref"] && sheet["!fullref"] !== sheet["!ref"],
  };
}

const rapikan = (kolom: string) => kolom.toLowerCase().replace(/[\s_]+/g, "");

/** Isi kolom tanpa peduli huruf besar, spasi, atau garis bawah pada namanya; yang terisi lebih dulu dipakai. */
function pembacaKolom(baris: BarisExcel) {
  const isi = new Map<string, string>();
  for (const [kolom, nilai] of Object.entries(baris)) {
    const nama = rapikan(kolom);
    if (!isi.get(nama)) isi.set(nama, String(nilai ?? "").trim());
  }
  return (...nama: string[]) => nama.map((item) => isi.get(rapikan(item))).find(Boolean) ?? "";
}

const KOLOM_TINGKAT = ["Tingkat Kesulitan", "Tingkat Kesulitan Soal", "Kesulitan"];
const KOLOM_PEMBAHASAN = ["Pembahasan", "Penjelasan"];
const KOLOM_KUNCI = ["Kunci Jawaban", "Kunci", "Jawaban"];
const KOLOM_TIPE = ["Tipe Soal", "Tipe", "Jenis Soal"];
const KOLOM_SOAL = ["Soal", "Pertanyaan", "Isi"];
const HURUF_OPSI = ["A", "B", "C", "D", "E"];
const KOLOM_HORIZONTAL = [
  "No", "Nomor", "Gambar", ...KOLOM_SOAL, ...KOLOM_TIPE, ...KOLOM_KUNCI, ...KOLOM_TINGKAT, ...KOLOM_PEMBAHASAN,
  ...HURUF_OPSI.flatMap((huruf) => [`Opsi ${huruf}`, `Pilihan ${huruf}`, huruf]),
].map(rapikan);

const isHorizontal = (baris: BarisExcel) =>
  Object.keys(baris).some((k) => /^(soal|pertanyaan|(opsi|pilihan)[\s_]*[a-e]|kunci)/i.test(k.trim()));

/** Kolom berisi yang tidak dibaca importir, supaya isinya tidak hilang tanpa diketahui. */
export function kolomTidakDibaca(rows: BarisExcel[]): string[] {
  if (rows.length === 0 || !isHorizontal(rows[0])) return [];
  return Object.keys(rows[0]).filter((kolom) =>
    !KOLOM_HORIZONTAL.includes(rapikan(kolom)) && rows.some((baris) => String(baris[kolom] ?? "").trim() !== ""));
}

function bacaTingkat(nilai: string, masalah: string[]): Kesulitan {
  const teks = nilai.toLowerCase();
  if (teks === "" || teks === "2" || teks.includes("sedang")) return "sedang";
  if (teks === "1" || teks.includes("mudah")) return "mudah";
  if (teks === "3" || teks.includes("sulit")) return "sulit";
  masalah.push(`Tingkat kesulitan "${nilai}" tidak dikenali. Isi 1 (mudah), 2 (sedang), atau 3 (sulit)`);
  return "sedang";
}

/** Sumber gambar dari kolom Gambar; nama file harus sudah diunggah di halaman impor. */
function bacaGambar(nilai: string, imageMap: Record<string, string>, masalah: string[]): string {
  if (!nilai) return "";
  const sumber = imageMap[nilai.toLowerCase()] ?? nilai;
  if (/^(file:\/\/[\w-]+|https?:\/\/[^\s"<>]+|data:image\/[^\s"<>]+)$/i.test(sumber)) return sumber;
  masalah.push(`Gambar "${nilai.slice(0, 60)}" belum diunggah. Unggah gambarnya, lalu pilih file Excel ini lagi`);
  return "";
}

/** Isi sel sebagai HTML; format tanpa isi, misalnya `<br>` saja, dilaporkan karena akan tampil kosong. */
function bacaIsi(teks: string, masalah: string[]): string {
  const html = sanitizeHtml(htmlImpor(teks));
  if (teks && !plainText(html) && !html.includes("<img")) {
    masalah.push(`Isi "${teks.slice(0, 40)}" terbaca sebagai format, jadi tampil kosong. Untuk menulis tag sebagai teks, ketik &lt; sebagai ganti <`);
  }
  return html;
}

const nomorBaris = (baris: BarisExcel, index: number) =>
  ((baris as { __rowNum__?: number }).__rowNum__ ?? index + 1) + 1;

function soalBaru(topikId: string, isi: Pick<Soal, "detail" | "tipe" | "kesulitan" | "jawaban" | "pembahasan">): Soal {
  return { id: uid("s_"), topikId, audioPlayOnce: false, createdAt: Date.now(), ...isi };
}

function hasilBaris(isi: Soal, nomor: number, masalah: string[]): BarisImpor {
  const soal = sanitizeSoal(isi);
  const error = masalah.join("; ") || masalahSoal(soal) || undefined;
  return { soal, nomor, valid: !error, error };
}

export function parseExcelSoalRows(
  rows: BarisExcel[],
  topikId: string,
  imageMap: Record<string, string> = {},
): BarisImpor[] {
  if (rows.length === 0) return [];
  return isHorizontal(rows[0]) ? barisHorizontal(rows, topikId, imageMap) : barisVertikal(rows, topikId, imageMap);
}

function barisHorizontal(rows: BarisExcel[], topikId: string, imageMap: Record<string, string>): BarisImpor[] {
  const out: BarisImpor[] = [];
  rows.forEach((r, index) => {
    // Baris yang hanya berisi nomor urut dianggap kosong.
    if (!Object.entries(r).some(([k, v]) => !/^(no|nomor)\.?$/i.test(k.trim()) && String(v ?? "").trim() !== "")) return;
    const kolom = pembacaKolom(r);
    const masalah: string[] = [];
    const isiRaw = kolom(...KOLOM_SOAL);
    const gambar = bacaGambar(kolom("Gambar"), imageMap, masalah);
    if (!isiRaw && !kolom("Gambar")) masalah.push("Kolom Soal kosong");
    const teksSoal = bacaIsi(isiRaw, masalah);
    const isi = gambar
      ? `<div class="mb-4"><img src="${gambar}" alt="Gambar Soal" class="max-w-full h-auto rounded-md shadow-sm border border-slate-200 dark:border-slate-800" /></div>${teksSoal}`
      : teksSoal;
    const kunciRaw = kolom(...KOLOM_KUNCI).replace(/^-$/, "").toUpperCase();
    const kesulitan = bacaTingkat(kolom(...KOLOM_TINGKAT), masalah);

    const tipeTeks = kolom(...KOLOM_TIPE);
    const tipeField = tipeTeks.toLowerCase();
    const isExplicitBS = /bs|b\/s|benar|true/.test(tipeField);
    const isExplicitEssay = /^(essay|esai|esay|uraian)/.test(tipeField);
    const isExplicitMulti = /^multi(?!ple\s*choice)/.test(tipeField);
    const isExplicitPG = /^(pg|pilihan\s*ganda)/.test(tipeField);
    const isExplicitChoice = isExplicitPG || /^multi/.test(tipeField);
    if (tipeField && !isExplicitBS && !isExplicitEssay && !isExplicitChoice) {
      masalah.push(`Tipe soal "${tipeTeks}" tidak dikenali. Isi PG, Multi, BS, atau Essay`);
    }

    const optionEntries: { letter: string; text: string }[] = [];
    for (const letter of HURUF_OPSI) {
      const text = kolom(`Opsi ${letter}`, `Pilihan ${letter}`, letter);
      if (text) optionEntries.push({ letter, text });
    }
    const opsiLebih = Object.keys(r).filter((k) => /^(opsi|pilihan)[\s_]*[f-z]$/i.test(k.trim()) && String(r[k] ?? "").trim());
    if (opsiLebih.length > 0) masalah.push(`${opsiLebih.join(", ")} tidak didukung. Pilihan jawaban paling banyak lima (A sampai E)`);

    // Auto-populate Benar / Salah options if explicitly designated as BS and options were omitted
    if (optionEntries.length === 0 && isExplicitBS) {
      optionEntries.push({ letter: "A", text: "Benar" });
      optionEntries.push({ letter: "B", text: "Salah" });
      // "B" bisa berarti huruf opsi kedua (Salah) atau singkatan Benar.
      if (/^[BS]$/.test(kunciRaw)) masalah.push("Tulis kunci soal benar/salah sebagai Benar atau Salah, bukan satu huruf");
    }

    const singleLetterKey = /^[A-E]$/.test(kunciRaw) ? kunciRaw : null;
    const matchingOptions = singleLetterKey
      ? []
      : optionEntries.filter((option) => option.text.toLowerCase() === kunciRaw.toLowerCase());
    const rawTokens = singleLetterKey
      ? [singleLetterKey]
      : matchingOptions.length > 0
        ? matchingOptions.map((option) => option.letter)
        : kunciRaw.split(/[,;\s]+/).filter(Boolean);

    const resolvedLetters = rawTokens.map((token) => {
      // 1. Direct letter match (A, B, C, D, E)
      if (HURUF_OPSI.includes(token)) return token;
      // 2. Exact text match with one of the options
      const byText = optionEntries.find((o) => o.text.toLowerCase() === token.toLowerCase());
      if (byText) return byText.letter;
      // 3. True/False semantic resolution
      const sama = [/^(benar|true|betul)$/i, /^(salah|false)$/i].find((pola) => pola.test(token));
      // Keep unrecognized token to report meaningful validation error
      return (sama && optionEntries.find((o) => sama.test(o.text))?.letter) ?? token;
    });
    const correctLetters = [...new Set(resolvedLetters)];

    let tipe: TipeSoal;
    if (isExplicitEssay || (optionEntries.length === 0 && !isExplicitChoice)) {
      tipe = "essay";
      if (optionEntries.length > 0) masalah.push("Soal esai tidak boleh punya isi di kolom Opsi");
      else if (kunciRaw && isExplicitEssay) masalah.push("Kunci jawaban soal esai tidak disimpan. Pindahkan ke kolom Pembahasan");
      else if (kunciRaw) masalah.push("Ada kunci jawaban, tetapi kolom Opsi A dan Opsi B kosong atau tidak ditemukan");
    } else if (
      isExplicitBS ||
      (optionEntries.length === 2 &&
        optionEntries.some((o) => /^(benar|true|b|betul)$/i.test(o.text)) &&
        optionEntries.some((o) => /^(salah|false|s)$/i.test(o.text)))
    ) {
      tipe = "bs";
    } else {
      tipe = isExplicitMulti || correctLetters.length > 1 ? "multi" : "pg";
    }

    if (tipe !== "essay") {
      // Validate that the key letters actually match existing options
      const missingKey = correctLetters.find((letter) => !optionEntries.some((o) => o.letter === letter));
      if (optionEntries.length < 2) {
        masalah.push("Pilihan ganda minimal 2 opsi (Opsi A dan Opsi B)");
      } else if (correctLetters.length === 0) {
        masalah.push("Kunci jawaban belum ditentukan");
      } else if (missingKey) {
        masalah.push(`Kunci jawaban tidak cocok dengan pilihan opsi yang tersedia (${missingKey})`);
      } else if (isExplicitPG && correctLetters.length > 1) {
        masalah.push("Tipe PG hanya boleh punya satu kunci jawaban. Ubah tipenya menjadi Multi bila kuncinya memang lebih dari satu");
      } else if (tipe === "bs" && optionEntries.length !== 2) {
        masalah.push("Soal benar/salah harus punya tepat dua opsi");
      }
    }

    out.push(hasilBaris(soalBaru(topikId, {
      detail: isi,
      tipe,
      kesulitan,
      jawaban: tipe === "essay"
        ? []
        : optionEntries.map((opt) => ({ id: uid("j_"), detail: bacaIsi(opt.text, masalah), benar: correctLetters.includes(opt.letter) })),
      pembahasan: bacaIsi(kolom(...KOLOM_PEMBAHASAN), masalah),
    }), nomorBaris(r, index), masalah));
  });
  return out;
}

/** Legacy Vertical Parsing Fallback: satu baris SOAL diikuti baris-baris JAWABAN. */
function barisVertikal(rows: BarisExcel[], topikId: string, imageMap: Record<string, string>): BarisImpor[] {
  if (!Object.keys(rows[0]).some((k) => ["jenis", "kode"].includes(rapikan(k)))) return [];
  const out: BarisImpor[] = [];
  let kini: { soal: Soal; nomor: number; masalah: string[] } | null = null;

  const commitCurrentSoal = () => {
    if (!kini) return;
    const { soal, nomor, masalah } = kini;
    kini = null;
    if (soal.jawaban.length === 0) {
      soal.tipe = "essay";
    } else {
      const correctCount = soal.jawaban.filter((j) => j.benar).length;
      const isBs =
        soal.jawaban.length === 2 &&
        soal.jawaban.some((j) => /^(benar|true|b|betul)$/i.test(j.detail.trim())) &&
        soal.jawaban.some((j) => /^(salah|false|s)$/i.test(j.detail.trim()));
      soal.tipe = isBs ? "bs" : correctCount > 1 ? "multi" : "pg";
      if (soal.jawaban.length < 2) masalah.push("Soal pilihan ganda minimal 2 opsi jawaban");
      else if (correctCount === 0) masalah.push("Kunci jawaban belum ditentukan (tidak ada opsi yang bernilai benar)");
    }
    out.push(hasilBaris(soal, nomor, masalah));
  };

  const kosong = () => soalBaru(topikId, { detail: "", tipe: "essay", kesulitan: "sedang", jawaban: [], pembahasan: "" });

  rows.forEach((r, index) => {
    if (!Object.values(r).some((v) => String(v ?? "").trim() !== "")) return;
    const kolom = pembacaKolom(r);
    const nomor = nomorBaris(r, index);
    const jenis = kolom("Jenis").toUpperCase();
    const kode = kolom("Kode").toUpperCase();
    const isiRaw = kolom("Isi");

    if (jenis === "SOAL" || kode === "Q") {
      commitCurrentSoal();
      const masalah: string[] = [];
      const gambar = bacaGambar(kolom("Gambar"), imageMap, masalah);
      if (!isiRaw && !kolom("Gambar")) masalah.push("Isi pertanyaan kosong");
      const isi = bacaIsi(isiRaw, masalah);
      kini = {
        nomor,
        masalah,
        soal: soalBaru(topikId, {
          detail: gambar
            ? `<div class="mb-4"><img src="${gambar}" alt="Gambar Soal" class="max-w-full h-auto rounded-md shadow-sm border border-slate-200 dark:border-slate-800" /></div>${isi}`
            : isi,
          tipe: "pg",
          kesulitan: bacaTingkat(kolom(...KOLOM_TINGKAT), masalah),
          jawaban: [],
          pembahasan: bacaIsi(kolom("Pembahasan"), masalah),
        }),
      };
      return;
    }
    if (jenis !== "JAWABAN" && kode !== "A") {
      commitCurrentSoal();
      out.push({ soal: kosong(), nomor, valid: false, error: "Kolom Jenis harus berisi SOAL atau JAWABAN" });
      return;
    }
    if (!kini) {
      out.push({ soal: kosong(), nomor, valid: false, error: "Baris JAWABAN ini tidak punya baris SOAL di atasnya" });
      return;
    }
    const masalah: string[] = [];
    const gambar = bacaGambar(kolom("Gambar"), imageMap, masalah);
    if (!isiRaw && !kolom("Gambar")) masalah.push("isi jawaban kosong");
    const isi = bacaIsi(isiRaw, masalah);
    const status = kolom("Status Jawaban").toLowerCase();
    if (!["", "0", "1", "benar", "salah", "true", "false"].includes(status)) {
      masalah.push(`status jawaban "${status}" tidak dikenali. Isi 1 untuk benar atau 0 untuk salah`);
    }
    kini.masalah.push(...masalah.map((item) => `Baris ${nomor}: ${item}`));
    kini.soal.jawaban.push({
      id: uid("j_"),
      detail: gambar
        ? `<div class="mb-2"><img src="${gambar}" alt="Gambar Opsi" class="max-w-xs h-auto rounded shadow-sm border border-slate-200 dark:border-slate-800" /></div>${isi}`
        : isi,
      benar: ["1", "benar", "true"].includes(status),
    });
  });
  commitCurrentSoal();
  return out;
}
