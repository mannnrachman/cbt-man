// Pemeriksaan bersama semua impor soal (Excel, Word, bank JSON), di browser dan di server.
import { z } from "zod";
import { angka, MAKS_KARAKTER_SOAL, MAKS_SOAL_IMPOR, panjangSoal, SOAL_TERLALU_PANJANG } from "./batas.ts";
import { adaIsi, sanitizeSoal } from "./sanitize.ts";
import { getKeyError } from "./scoring.ts";
import { uid } from "./storage.ts";
import { ModulSchema, SoalSchema, TopikSchema, type Soal } from "./types.ts";

export interface BarisImpor {
  soal: Soal;
  /** Nomor baris di Excel, atau urutan soal di dokumen Word. */
  nomor: number;
  valid: boolean;
  error?: string;
}

/** Mengapa soal ini belum boleh disimpan, atau null. */
export function masalahSoal(soal: Pick<Soal, "detail" | "pembahasan" | "tipe" | "jawaban">): string | null {
  if (!adaIsi(soal.detail)) return "Pertanyaan kosong";
  if (soal.jawaban.some((item) => !adaIsi(item.detail))) return "Ada pilihan jawaban yang kosong";
  if (panjangSoal(soal) > MAKS_KARAKTER_SOAL) return SOAL_TERLALU_PANJANG;
  const kunci = getKeyError(soal);
  return kunci && `Soal ${kunci}`;
}

/** "&" dan ">" dapat tersimpan dengan dua penulisan HTML yang tampilannya sama. */
const samakan = (html: string) => html.replace(/&gt;/g, ">").replace(/&amp;(?!#?\w+;)/g, "&");

/** Dua soal dengan kunci isi yang sama adalah soal yang sama, walaupun ID-nya berbeda. */
export const kunciIsi = (soal: Pick<Soal, "detail" | "tipe" | "jawaban">) =>
  JSON.stringify([samakan(soal.detail), soal.tipe, soal.jawaban.map((item) => [samakan(item.detail), item.benar]).sort()]);

/** Tandai soal yang berulang di file, atau yang sudah ada di topik tujuan dari impor sebelumnya. */
export function tandaiGanda(baris: BarisImpor[], diTopik: Soal[]): BarisImpor[] {
  const ada = new Set(diTopik.map(kunciIsi));
  const diFile = new Map<string, number>();
  return baris.map((item) => {
    if (!item.valid) return item;
    const kunci = kunciIsi(sanitizeSoal(item.soal));
    const kembar = diFile.get(kunci);
    if (kembar !== undefined) return { ...item, valid: false, error: `Sama persis dengan nomor ${kembar}` };
    diFile.set(kunci, item.nomor);
    return ada.has(kunci) ? { ...item, valid: false, error: "Sudah ada di topik ini, tidak disimpan lagi" } : item;
  });
}

const BankSchema = z.object({
  app: z.literal("cbtman-bank"),
  version: z.literal(1),
  modul: ModulSchema,
  topik: z.array(TopikSchema),
  soal: z.array(SoalSchema),
});
export type Bank = z.infer<typeof BankSchema>;

const sebutan = (path: PropertyKey[]) => {
  const [bagian, nomor, ...kolom] = path;
  if (typeof nomor !== "number") return path.join(".");
  return `${bagian === "soal" ? "Soal" : "Topik"} nomor ${nomor + 1}${kolom.length > 0 ? ` (${kolom.join(".")})` : ""}`;
};

/** Bank JSON dengan ID baru, atau semua masalahnya beserta nomor soal. */
export function bacaBank(teks: string): { bank: Bank } | { masalah: string[] } {
  let isi: unknown;
  try {
    isi = JSON.parse(teks);
  } catch {
    return { masalah: ["File ini bukan JSON yang utuh. Ekspor ulang bank soalnya."] };
  }
  if ((isi as { app?: unknown } | null)?.app !== "cbtman-bank") {
    return { masalah: ["File ini bukan ekspor bank soal CBT-MAN."] };
  }
  const hasil = BankSchema.safeParse(isi);
  if (!hasil.success) {
    return { masalah: hasil.error.issues.map((issue) => `${sebutan(issue.path)}: isinya kosong atau tidak sesuai format`) };
  }
  const { modul, topik, soal } = hasil.data;
  const topikBaru = new Map(topik.map((item) => [item.id, uid("t_")]));
  const masalah = soal.flatMap((item, i) => {
    const pesan = topikBaru.has(item.topikId) ? masalahSoal(item) : "Topiknya tidak ada di file ini";
    return pesan ? [`Soal nomor ${i + 1}: ${pesan}`] : [];
  });
  if (topikBaru.size !== topik.length) masalah.unshift("Ada topik dengan ID yang sama");
  if (soal.length > MAKS_SOAL_IMPOR) masalah.unshift(`File ini memuat ${angka(soal.length)} soal. Sekali impor paling banyak ${angka(MAKS_SOAL_IMPOR)}`);
  if (masalah.length > 0) return { masalah };
  const modulId = uid("m_");
  return {
    bank: {
      ...hasil.data,
      modul: { ...modul, id: modulId, nama: `${modul.nama} (import)` },
      topik: topik.map((item) => ({ ...item, id: topikBaru.get(item.id)!, modulId })),
      soal: soal.map((item) => ({
        ...item,
        id: uid("s_"),
        topikId: topikBaru.get(item.topikId)!,
        jawaban: item.jawaban.map((j) => ({ ...j, id: uid("j_") })),
      })),
    },
  };
}
