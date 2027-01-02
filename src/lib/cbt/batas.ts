// Batas ukuran yang sama di browser (memberi tahu lebih awal) dan di server (yang menentukan).
import type { Soal } from "./types.ts";

/** Sekitar 30 halaman teks; jawaban wajar tidak pernah mendekatinya. */
export const MAKS_KARAKTER_ESAI = 100_000;
/** Seluruh teks satu soal. Longgar karena gambar yang disisipkan langsung ikut terhitung. */
export const MAKS_KARAKTER_SOAL = 2_000_000;
export const MAKS_SOAL_IMPOR = 1_000;
export const MAKS_BYTE_IMPOR = 10 * 1024 * 1024;

/** Satu gambar atau audio di Penyimpanan. Pemulihan backup tidak dibatasi. */
export const MAKS_BYTE_FILE = 10 * 1024 * 1024;

export const angka = (value: number) => value.toLocaleString("id-ID");

export const ukuranFile = (bytes: number) =>
  bytes >= 1024 ** 3
    ? `${(bytes / 1024 ** 3).toLocaleString("id-ID", { maximumFractionDigits: 1 })} GB`
    : `${angka(Math.round(bytes / 1024 ** 2))} MB`;

export const panjangSoal = (soal: Pick<Soal, "detail" | "pembahasan" | "jawaban">) =>
  soal.detail.length + (soal.pembahasan?.length ?? 0) + soal.jawaban.reduce((total, item) => total + item.detail.length, 0);

export const SOAL_TERLALU_PANJANG =
  `Isi soal melebihi ${angka(MAKS_KARAKTER_SOAL)} karakter. Gambar yang besar sebaiknya diunggah ke Penyimpanan lalu dipilih dari sana.`;

export const fileImporTerlaluBesar = (file: File) =>
  file.size > MAKS_BYTE_IMPOR ? `File ${file.name} lebih dari ${ukuranFile(MAKS_BYTE_IMPOR)}. Bagi menjadi beberapa file.` : null;
