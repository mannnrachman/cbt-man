import type { SesiUjian, Soal, Ujian } from "./types";

export interface GradeOutcome {
  jawaban: SesiUjian["jawaban"];
  skorTotal: number;
  maxSkor: number;
}

/** Jawaban objektif benar hanya bila pilihannya persis sama dengan kunci; kosong tidak pernah benar. */
export function jawabanBenar(soal: Soal, jawabanIds: string[]): boolean {
  if (soal.tipe === "essay") return false;
  const benarIds = soal.jawaban.filter((x) => x.benar).map((x) => x.id);
  return (
    benarIds.length > 0 &&
    benarIds.length === jawabanIds.length &&
    benarIds.every((id) => jawabanIds.includes(id))
  );
}

/** Why an objective question cannot be graded, or null. */
export function getKeyError(soal: { tipe: string; jawaban: { benar: boolean }[] }): string | null {
  if (soal.tipe === "essay") return null;
  if (soal.jawaban.length < 2) return "harus punya minimal dua pilihan jawaban";
  const benar = soal.jawaban.filter((item) => item.benar).length;
  if (soal.tipe === "multi") return benar > 0 ? null : "harus punya minimal satu kunci jawaban";
  return benar === 1 ? null : "harus punya tepat satu kunci jawaban";
}

type CariSoal = (soalId: string) => Soal | undefined;

/** Soal seperti saat dikerjakan peserta. Bank hanya untuk sesi lama yang belum punya salinan. */
export function soalSesi(sesi: Pick<SesiUjian, "soalSnapshot">, bank: CariSoal): CariSoal {
  if (sesi.soalSnapshot.length === 0) return bank;
  const salinan = new Map(sesi.soalSnapshot.map((soal) => [soal.id, soal]));
  return (soalId) => salinan.get(soalId);
}

type SesiDinilai = Pick<SesiUjian, "soalSnapshot" | "jawaban">;

export function esaiSesi(sesi: SesiDinilai, bank: CariSoal): SesiUjian["jawaban"] {
  const cari = soalSesi(sesi, bank);
  return sesi.jawaban.filter((j) => cari(j.soalId)?.tipe === "essay");
}

export function hitungEsaiBelumDinilai(sesi: SesiDinilai, bank: CariSoal): number {
  const cari = soalSesi(sesi, bank);
  // Soal yang tidak ditemukan lagi dan belum punya nilai bisa jadi esai, jadi nilainya belum final.
  return sesi.jawaban.filter((j) => typeof j.skor !== "number" && (cari(j.soalId)?.tipe ?? "essay") === "essay").length;
}

export function hitungJawabanBenar(sesi: SesiDinilai, bank: CariSoal): number {
  const cari = soalSesi(sesi, bank);
  return sesi.jawaban.filter((j) => {
    const soal = cari(j.soalId);
    return !!soal && jawabanBenar(soal, j.jawabanIds);
  }).length;
}

/** Keterangan nilai yang sama di semua halaman dan ekspor. */
export function statusNilai(esaiBelumDinilai: number): string {
  return esaiBelumDinilai > 0 ? `Menunggu penilaian (${esaiBelumDinilai} esai)` : "Final";
}

/** Nilai final lebih dulu, lalu skor tertinggi, lalu pengerjaan tercepat. */
export function urutkanPeringkat<
  T extends Pick<SesiUjian, "skorTotal" | "mulaiAt" | "selesaiAt"> & { menunggu: number },
>(items: T[]): T[] {
  const durasi = (s: T) => (s.selesaiAt ?? 0) - (s.mulaiAt ?? 0);
  return [...items].sort(
    (a, b) =>
      Number(a.menunggu > 0) - Number(b.menunggu > 0) ||
      (b.skorTotal ?? 0) - (a.skorTotal ?? 0) ||
      durasi(a) - durasi(b),
  );
}

/**
 * Authoritative auto-grading for a participant's answer list.
 *
 * Objective questions (pg/multi/bs):
 * - empty selection -> `ujian.poinKosong`
 * - exact match     -> `ujian.poinBenar`
 * - anything else   -> `ujian.poinSalah`
 *
 * Essay answers are NOT auto-graded: the existing `skor` is preserved
 * (`undefined` = "belum dinilai", to be filled by the evaluator).
 *
 * `maxSkor` counts every question at `ujian.poinBenar` (essays included)
 * so percentages stay comparable across the whole exam.
 *
 * This is the single source of truth for scoring. It is intentionally
 * pure (no DB / repo access) so the client submit path, the server-side
 * authoritative grading, and the unit tests all share the same rules.
 */
export function gradeAnswers(
  ujian: Pick<Ujian, "poinBenar" | "poinSalah" | "poinKosong">,
  soalById: ReadonlyMap<string, Soal>,
  jawaban: SesiUjian["jawaban"],
): GradeOutcome {
  let total = 0;
  let maxSkor = 0;
  const jawabanGraded = (jawaban || []).map((j) => {
    const soal = soalById.get(j.soalId);
    if (!soal) return j;
    maxSkor += ujian.poinBenar;
    if (soal.tipe === "essay") {
      // Tunda penilaian essay sampai evaluator memberi skor
      return { ...j, skor: j.skor ?? undefined };
    }
    const selected = j.jawabanIds || [];
    let skor: number;
    if (selected.length === 0) {
      skor = ujian.poinKosong;
    } else if (jawabanBenar(soal, selected)) {
      skor = ujian.poinBenar;
    } else {
      skor = ujian.poinSalah;
    }
    total += skor;
    return { ...j, skor };
  });

  // Tambahkan skor essay yang sudah dinilai (jika ada)
  for (const j of jawabanGraded) {
    const soal = soalById.get(j.soalId);
    if (soal?.tipe === "essay" && typeof j.skor === "number") {
      total += j.skor;
    }
  }

  return { jawaban: jawabanGraded, skorTotal: Math.round(total * 100) / 100, maxSkor: Math.round(maxSkor * 100) / 100 };
}

/**
 * Recompute skorTotal from already-assigned jawaban[].skor after manual
 * essay grading. This is not a substitute for gradeAnswers /
 * gradeSesiServerSide — it does not look up answer keys.
 */
export function recomputeSkor(
  sesi: SesiUjian,
  ujian: Pick<Ujian, "poinBenar">,
): SesiUjian {
  const total = sesi.jawaban.reduce((a, j) => a + (j.skor ?? 0), 0);
  const maxSkor = sesi.jawaban.length * ujian.poinBenar;
  return { ...sesi, skorTotal: Math.round(total * 100) / 100, maxSkor: Math.round(maxSkor * 100) / 100 };
}
