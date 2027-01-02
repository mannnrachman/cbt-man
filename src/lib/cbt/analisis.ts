// Analisis butir soal dan statistik nilai — pure functions
import { jawabanBenar } from "./scoring";
import type { SesiAnalisis, SesiUjian, Soal } from "./types";

export type ButirSoalStat = {
  soalId: string;
  soal: Soal;
  jumlahMengerjakan: number;
  /** Esai yang belum dinilai tidak ikut; soal lain selalu dihitung. */
  jumlahDinilai: number;
  /** Jawaban dengan nilai penuh. */
  jumlahBenar: number;
  /** 0..1, rata-rata bagian nilai yang diperoleh; null bila belum ada yang dinilai. */
  tingkatKesukaran: number | null;
  /** -1..1; null bila pesertanya terlalu sedikit atau salah satu kelompok tidak mendapat soal ini. */
  indeksDiskriminasi: number | null;
  dayaPengecoh: Record<string, number>; // optionId -> jumlah dipilih
};

type JawabanAnalisis = SesiAnalisis["jawaban"][number];

/** Bagian nilai yang diperoleh: 0 atau 1 untuk soal berkunci, 0..1 untuk esai yang sudah dinilai. */
export function nilaiButir(soal: Soal, j: JawabanAnalisis, poinMaks: number): number | undefined {
  if (soal.tipe !== "essay") return jawabanBenar(soal, j.jawabanIds) ? 1 : 0;
  if (typeof j.skor !== "number" || poinMaks <= 0) return undefined;
  return Math.min(1, Math.max(0, j.skor / poinMaks));
}

/** Paling banyak dua angka di belakang koma, seperti skor. */
const bulatkan = (nilai: number) => Math.round(nilai * 100) / 100;
const rataRata = (nilai: number[]) => (nilai.length > 0 ? nilai.reduce((a, b) => a + b, 0) / nilai.length : null);

const MIN_PESERTA_PEMBEDA = 6;
const menungguNilai = (sesi: Pick<SesiAnalisis, "esaiBelumDinilai">) => sesi.esaiBelumDinilai > 0;

/** Keterangan di halaman dan ekspor bila sebagian peserta tidak ikut perhitungan daya pembeda. */
export function catatanPembeda(sesis: Pick<SesiAnalisis, "esaiBelumDinilai">[]): string | null {
  const menunggu = sesis.filter(menungguNilai).length;
  return menunggu === 0 ? null
    : `${menunggu} dari ${sesis.length} peserta belum ikut perhitungan daya pembeda karena esainya belum selesai dinilai.`;
}

/** `poinMaks` adalah poin tertinggi satu soal pada ujian itu (`poinBenar`). */
export function analisisButir(
  sesisSelesai: SesiAnalisis[],
  soalUntuk: (sesi: SesiAnalisis) => (soalId: string) => Soal | undefined,
  poinMaks: number,
): ButirSoalStat[] {
  // Peringkat hanya dari nilai final: nilai sementara membuat peserta yang kuat masuk kelompok bawah.
  const sorted = sesisSelesai.filter((sesi) => !menungguNilai(sesi)).sort(
    (a, b) => (b.skorTotal ?? 0) - (a.skorTotal ?? 0),
  );
  const N = sorted.length;
  // Di bawah enam peserta tiap kelompok hanya berisi satu orang, jadi daya pembedanya tidak berarti.
  const cut = N < MIN_PESERTA_PEMBEDA ? 0 : Math.round(N * 0.27);
  const upper = new Set(sorted.slice(0, cut));
  const lower = new Set(sorted.slice(N - cut));

  // Dinilai dengan soal yang diterima tiap peserta, bukan isi bank saat ini.
  const perSoal = new Map<string, { soal: Soal; isi: { sesi: SesiAnalisis; j: JawabanAnalisis; nilai?: number }[] }>();
  for (const sesi of sesisSelesai) {
    const cari = soalUntuk(sesi);
    for (const j of sesi.jawaban) {
      const soal = cari(j.soalId);
      if (!soal) continue;
      const butir = perSoal.get(j.soalId) ?? { soal, isi: [] };
      butir.isi.push({ sesi, j, nilai: nilaiButir(soal, j, poinMaks) });
      perSoal.set(j.soalId, butir);
    }
  }

  return [...perSoal].map(([soalId, { soal, isi }]) => {
    const nilaiDari = (sesis?: Set<SesiAnalisis>) =>
      isi.flatMap(({ sesi, nilai }) => (nilai !== undefined && (!sesis || sesis.has(sesi)) ? [nilai] : []));
    const semua = nilaiDari();
    const atas = rataRata(nilaiDari(upper));
    const bawah = rataRata(nilaiDari(lower));
    const dayaPengecoh: Record<string, number> = Object.fromEntries(soal.jawaban.map((o) => [o.id, 0]));
    for (const id of isi.flatMap(({ j }) => j.jawabanIds)) dayaPengecoh[id] = (dayaPengecoh[id] ?? 0) + 1;
    return {
      soalId,
      soal,
      jumlahMengerjakan: isi.length,
      jumlahDinilai: semua.length,
      jumlahBenar: semua.filter((nilai) => nilai === 1).length,
      tingkatKesukaran: rataRata(semua),
      indeksDiskriminasi: atas === null || bawah === null ? null : atas - bawah,
      dayaPengecoh,
    };
  });
}

/** Nilai satu peserta untuk tiap butir pada ekspor; kosong bila soalnya tidak didapat atau esainya belum dinilai. */
export function barisButir(
  sesi: SesiAnalisis,
  stats: ButirSoalStat[],
  cari: (soalId: string) => Soal | undefined,
  poinMaks: number,
): (number | "")[] {
  return stats.map(({ soalId }) => {
    const soal = cari(soalId);
    const j = sesi.jawaban.find((x) => x.soalId === soalId);
    const nilai = soal && j && nilaiButir(soal, j, poinMaks);
    return nilai === undefined ? "" : bulatkan(nilai);
  });
}

export type KesukaranTopik = { topikId: string; jumlahSoal: number; rataRata: number };

/** Rata-rata tingkat kesukaran soal per topik, dari yang paling sulit. */
export function kesukaranPerTopik(stats: ButirSoalStat[]): KesukaranTopik[] {
  const perTopik = new Map<string, number[]>();
  for (const { soal, tingkatKesukaran } of stats) {
    if (tingkatKesukaran === null) continue;
    perTopik.set(soal.topikId, [...(perTopik.get(soal.topikId) ?? []), tingkatKesukaran]);
  }
  return [...perTopik]
    .map(([topikId, nilai]) => ({ topikId, jumlahSoal: nilai.length, rataRata: rataRata(nilai) ?? 0 }))
    .sort((a, b) => a.rataRata - b.rataRata);
}

/** `62.5%`; proporsi 0..1 yang belum ada nilainya tampil sebagai `-`. */
export const teksPersen = (proporsi: number | null) =>
  proporsi === null ? "-" : `${Math.round(proporsi * 1000) / 10}%`;

/** Nilai sesi sebagai persentase dari skor maksimumnya. */
export function persenNilai(sesi: Pick<SesiUjian, "skorTotal" | "maxSkor">): number {
  return sesi.maxSkor ? bulatkan(((sesi.skorTotal ?? 0) / sesi.maxSkor) * 100) : 0;
}

export function ringkasNilai(nilai: number[]) {
  const rata = rataRata(nilai);
  return rata === null ? null : { rata: bulatkan(rata), tertinggi: Math.max(...nilai), terendah: Math.min(...nilai) };
}

/**
 * Jumlah peserta per rentang persentase. Batas atas termasuk rentangnya; nilai di luar 0–100
 * (pengurangan poin, poin bonus) masuk ke rentang ujung, jadi setiap peserta selalu terhitung sekali.
 */
export function sebaranNilai(persen: number[], lebar: number): { name: string; count: number }[] {
  const rentang = Array.from({ length: Math.ceil(100 / lebar) }, (_, i) => ({
    name: `${i === 0 ? "" : ">"}${i * lebar}–${Math.min(100, (i + 1) * lebar)}%`,
    count: 0,
  }));
  for (const p of persen) {
    rentang[Math.min(rentang.length - 1, Math.max(0, Math.ceil(p / lebar) - 1))].count += 1;
  }
  return rentang;
}

export function labelKesukaran(p: number | null): string {
  if (p === null) return "Belum dinilai";
  if (p < 0.3) return "Sulit";
  if (p > 0.7) return "Mudah";
  return "Sedang";
}

export function labelDiskriminasi(d: number | null): string {
  if (d === null) return "Belum dapat dihitung";
  if (d < 0.2) return "Jelek";
  if (d < 0.4) return "Cukup";
  if (d < 0.7) return "Baik";
  return "Sangat Baik";
}
