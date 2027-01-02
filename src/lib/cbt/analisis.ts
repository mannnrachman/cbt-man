// Analisis butir soal — pure functions
import type { SesiAnalisis, Soal } from "./types";

export type ButirSoalStat = {
  soalId: string;
  soal: Soal;
  jumlahMengerjakan: number;
  jumlahBenar: number;
  tingkatKesukaran: number; // 0..1 (proporsi benar)
  indeksDiskriminasi: number; // -1..1
  dayaPengecoh: Record<string, number>; // optionId -> jumlah dipilih
};

function isCorrect(j: { jawabanIds: string[] }, soal: Soal): boolean {
  if (soal.tipe === "essay") return false;
  const benar = soal.jawaban.filter((x) => x.benar).map((x) => x.id);
  if (benar.length === 0 || j.jawabanIds.length === 0) return false;
  return (
    benar.length === j.jawabanIds.length &&
    benar.every((id) => j.jawabanIds.includes(id))
  );
}

export function analisisButir(
  sesisSelesai: SesiAnalisis[],
  soalUntuk: (sesi: SesiAnalisis) => (soalId: string) => Soal | undefined,
): ButirSoalStat[] {
  // Dinilai dengan soal yang diterima tiap peserta, bukan isi bank saat ini.
  const cari = new Map(sesisSelesai.map((sesi) => [sesi, soalUntuk(sesi)]));
  const benarPada = (sesi: SesiAnalisis, soalId: string) => {
    const j = sesi.jawaban.find((x) => x.soalId === soalId);
    const soal = cari.get(sesi)?.(soalId);
    return !!j && !!soal && isCorrect(j, soal);
  };
  // urutkan sesi berdasarkan skorTotal desc untuk diskriminasi
  const sorted = [...sesisSelesai].sort(
    (a, b) => (b.skorTotal ?? 0) - (a.skorTotal ?? 0),
  );
  const N = sorted.length;
  const cut = Math.max(1, Math.round(N * 0.27));
  const upper = sorted.slice(0, cut);
  const lower = sorted.slice(N - cut);

  const out: ButirSoalStat[] = [];
  // ambil semua soalId yang muncul di sesi
  const soalIds = new Set<string>();
  sesisSelesai.forEach((s) => s.jawaban.forEach((j) => soalIds.add(j.soalId)));

  for (const sid of soalIds) {
    const pemilik = sesisSelesai.find((sesi) => sesi.jawaban.some((j) => j.soalId === sid) && cari.get(sesi)?.(sid));
    const soal = pemilik && cari.get(pemilik)?.(sid);
    if (!soal) continue;

    let benarCount = 0;
    let totalCount = 0;
    const dayaPengecoh: Record<string, number> = {};
    soal.jawaban.forEach((o) => (dayaPengecoh[o.id] = 0));

    for (const sesi of sesisSelesai) {
      const j = sesi.jawaban.find((x) => x.soalId === sid);
      if (!j) continue;
      totalCount++;
      if (benarPada(sesi, sid)) benarCount++;
      j.jawabanIds.forEach((oid) => {
        dayaPengecoh[oid] = (dayaPengecoh[oid] ?? 0) + 1;
      });
    }

    const upperBenar = upper.filter((sesi) => benarPada(sesi, sid)).length;
    const lowerBenar = lower.filter((sesi) => benarPada(sesi, sid)).length;

    const indeksDiskriminasi = cut > 0 ? (upperBenar - lowerBenar) / cut : 0;
    const tingkatKesukaran = totalCount > 0 ? benarCount / totalCount : 0;

    out.push({
      soalId: sid,
      soal,
      jumlahMengerjakan: totalCount,
      jumlahBenar: benarCount,
      tingkatKesukaran,
      indeksDiskriminasi,
      dayaPengecoh,
    });
  }

  return out;
}

export function labelKesukaran(p: number): string {
  if (p < 0.3) return "Sulit";
  if (p > 0.7) return "Mudah";
  return "Sedang";
}

export function labelDiskriminasi(d: number): string {
  if (d < 0.2) return "Jelek";
  if (d < 0.4) return "Cukup";
  if (d < 0.7) return "Baik";
  return "Sangat Baik";
}
