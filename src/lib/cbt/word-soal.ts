// Membaca soal dari dokumen Word. Yang tidak terbaca dilaporkan per soal, tidak pernah dibuang diam-diam.
import { masalahSoal, type BarisImpor } from "./impor-soal.ts";
import { sanitizeSoal, teksKeHtml } from "./sanitize.ts";
import { uid } from "./storage.ts";
import type { TipeSoal } from "./types.ts";

/**
 * Satu baris dokumen; `teks` kosong tanpa `isi` adalah baris kosong pemisah soal. `pangkat` sepanjang
 * `teks`: "^" untuk huruf yang naik, "_" untuk yang turun.
 */
export type BarisWord = { teks: string; pangkat?: string; otomatis?: boolean; isi?: "gambar" | "tabel" };

type Simpul = { type?: string; value?: string; verticalAlignment?: string; numbering?: unknown; children?: Simpul[] };

/** Baris dokumen dari pohon mammoth (`transformDocument`). Teks biasa dari mammoth menghilangkan gambar dan penomoran. */
export function barisDokumen(dokumen: Simpul): BarisWord[] {
  const baris: BarisWord[] = [];
  const telusuri = (simpul: Simpul, diTabel: boolean) => {
    if (simpul.type !== "paragraph") {
      for (const anak of simpul.children ?? []) telusuri(anak, diTabel || simpul.type === "table");
      return;
    }
    let teks = "";
    let pangkat = "";
    let gambar = false;
    const kumpulkan = (bagian: Simpul, letak: string) => {
      if (bagian.verticalAlignment === "superscript") letak = "^";
      else if (bagian.verticalAlignment === "subscript") letak = "_";
      const isi = bagian.type === "text" ? bagian.value ?? "" : bagian.type === "tab" ? " " : bagian.type === "break" ? "\n" : "";
      teks += isi;
      pangkat += letak.repeat(isi.length);
      if (bagian.type === "image") gambar = true;
      bagian.children?.forEach((anak) => kumpulkan(anak, letak));
    };
    kumpulkan(simpul, " ");
    let awal = 0;
    teks.split("\n").forEach((potongan, i) => {
      const isi = potongan.trim();
      const mulai = awal + potongan.length - potongan.trimStart().length;
      const letak = pangkat.slice(mulai, mulai + isi.length);
      awal += potongan.length + 1;
      baris.push({
        teks: isi,
        ...(letak.trim() ? { pangkat: letak } : {}),
        ...(i === 0 && simpul.numbering ? { otomatis: true } : {}),
        ...(diTabel ? { isi: "tabel" as const } : i === 0 && gambar ? { isi: "gambar" as const } : {}),
      });
    });
  };
  telusuri(dokumen, false);
  return baris;
}

const OPSI = /^([A-Fa-f])[.)]\s*(.*)$/;
const KUNCI = /^(?:kunci(?:\s+jawaban)?|jawaban)\s*:\s*(.*)$/i;
const NOMOR = /^(\d+)[.)](?!\d)\s*/;

/** Teks sejak huruf ke-`mulai` sebagai HTML; isi Word selalu teks, jadi "<" tidak pernah menjadi tag. */
function htmlBaris({ teks, pangkat = "" }: BarisWord, mulai: number): string {
  let html = "";
  for (let i = mulai; i < teks.length;) {
    const letak = pangkat[i] ?? " ";
    let akhir = i + 1;
    while (akhir < teks.length && (pangkat[akhir] ?? " ") === letak) akhir++;
    const potongan = teksKeHtml(teks.slice(i, akhir));
    html += letak === "^" ? `<sup>${potongan}</sup>` : letak === "_" ? `<sub>${potongan}</sub>` : potongan;
    i = akhir;
  }
  return html.trim();
}

type Draf = {
  nomor?: number;
  detail: string[];
  opsi: { huruf: string; teks: string }[];
  kunci: string | null;
  masalah: Set<string>;
};

export function parseWordSoal(baris: BarisWord[], topikId: string): BarisImpor[] {
  const hasil: BarisImpor[] = [];
  let kini: Draf | null = null;
  let jeda = false;
  let adaNomor = false;

  const selesai = () => {
    if (!kini) return;
    const { detail, opsi, kunci, masalah } = kini;
    const huruf = (kunci ?? "").toUpperCase().split(/[,;\s]+|\bDAN\b/).filter(Boolean);
    let tipe: TipeSoal = "essay";
    if (opsi.length > 0) {
      tipe = new Set(huruf).size > 1 ? "multi" : "pg";
      const salah = huruf.find((item) => !opsi.some((o) => o.huruf === item));
      if (huruf.length === 0) masalah.add("Kunci jawaban belum ditentukan. Tambahkan baris \"Jawaban: B\"");
      else if (salah) masalah.add(`Kunci jawaban "${salah}" tidak cocok dengan pilihan yang ada`);
    } else if (huruf.length > 0) {
      masalah.add("Ada baris Jawaban tetapi tidak ada pilihan A., B., dan seterusnya. Soal esai tidak memakai baris Jawaban");
    }
    const soal = sanitizeSoal({
      id: uid("s_"),
      topikId,
      detail: detail.join(" ").trim(),
      tipe,
      kesulitan: "sedang" as const,
      audioPlayOnce: false,
      jawaban: opsi.map((o) => ({ id: uid("j_"), detail: o.teks, benar: huruf.includes(o.huruf) })),
      pembahasan: "",
      createdAt: Date.now(),
    });
    if (masalah.size === 0) {
      const lain = masalahSoal(soal);
      if (lain) masalah.add(lain);
    }
    const error = [...masalah].join("; ") || undefined;
    hasil.push({ soal, nomor: hasil.length + 1, valid: !error, error });
    kini = null;
  };

  for (const item of baris) {
    const { teks, otomatis, isi } = item;
    if (!teks && !isi) {
      jeda = true;
      continue;
    }
    const opsi = OPSI.exec(teks);
    const kunci = KUNCI.exec(teks);
    const nomor = NOMOR.exec(teks);
    const bernomor = !!nomor || !!otomatis;
    const lanjutan: Draf | null = kini;
    const soalLengkap = !!lanjutan && (lanjutan.opsi.length > 0 || lanjutan.kunci !== null);
    if (!lanjutan || (teks && !opsi && !kunci && (jeda || (bernomor && soalLengkap)))) {
      selesai();
      kini = { nomor: nomor ? Number(nomor[1]) : undefined, detail: [], opsi: [], kunci: null, masalah: new Set() };
      if (opsi || kunci) kini.masalah.add("Pilihan atau baris Jawaban ini tidak punya pertanyaan");
      if (adaNomor && !bernomor && !opsi && !kunci) {
        kini.masalah.add("Soal ini tidak bernomor. Beri nomor, atau hapus baris kosong di atasnya bila masih bagian dari soal sebelumnya");
      }
      if (bernomor && !adaNomor) {
        adaNomor = true;
        hasil.filter((lama) => lama.valid && lama.soal.tipe === "essay").forEach((lama) => {
          lama.valid = false;
          lama.error = "Bagian ini tidak bernomor dan berada sebelum soal bernomor. Bila ini judul atau petunjuk, abaikan saja; bila soal, beri nomor";
        });
      }
    } else if (otomatis) {
      lanjutan.masalah.add("Penomoran otomatis Word tidak terbaca. Ketik sendiri nomor soal dan huruf pilihannya (1., A., B.)");
    } else if (nomor && lanjutan.nomor !== undefined && Number(nomor[1]) === lanjutan.nomor + 1) {
      lanjutan.masalah.add(`Baris "${teks.slice(0, 40)}" tampak seperti soal berikutnya. Pisahkan dengan baris kosong, atau pakai (1), (2) untuk daftar di dalam soal`);
    }
    jeda = false;
    const draf = kini as unknown as Draf;
    if (isi === "gambar") draf.masalah.add("Gambar di Word tidak ikut terbaca. Tambahkan soal ini lewat editor atau impor Excel");
    if (isi === "tabel") draf.masalah.add("Tabel di Word tidak ikut terbaca. Tambahkan soal ini lewat editor");
    if (!teks) continue;
    if (opsi) {
      const huruf = opsi[1].toUpperCase();
      const seharusnya = String.fromCharCode(65 + draf.opsi.length);
      if (huruf !== seharusnya) draf.masalah.add(`Urutan pilihan tidak sesuai: ada "${huruf}" padahal seharusnya "${seharusnya}"`);
      if (draf.kunci !== null) draf.masalah.add("Ada pilihan yang ditulis setelah baris Jawaban");
      draf.opsi.push({ huruf, teks: htmlBaris(item, teks.length - opsi[2].length) });
    } else if (kunci) {
      if (draf.kunci !== null) draf.masalah.add("Baris Jawaban ditulis lebih dari sekali");
      draf.kunci = kunci[1].trim();
    } else if (draf.opsi.length > 0 || draf.kunci !== null) {
      draf.masalah.add(`Baris "${teks.slice(0, 40)}" tidak dikenali. Setelah pilihan hanya boleh ada baris Jawaban`);
    } else {
      draf.detail.push(htmlBaris(item, draf.detail.length === 0 && nomor ? nomor[0].length : 0));
    }
  }
  selesai();
  return hasil;
}
