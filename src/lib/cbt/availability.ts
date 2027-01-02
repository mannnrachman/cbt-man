import type { Ujian, WaktuKhusus } from "./types";
import { formatWaktu } from "./time.ts";

export type ExamAvailability = "upcoming" | "active" | "ended" | "open";

/**
 * Jadwal yang berlaku untuk satu peserta: jadwal umum, ditambah jam khususnya. Jam khusus tidak
 * pernah memendekkan jadwal umum, dan yang bersambung dengan jadwal umum menjadi satu rentang.
 */
export function jadwalPribadi(
  ujian: Pick<Ujian, "beginAt" | "endAt">,
  khusus: Pick<WaktuKhusus, "beginAt" | "endAt"> | null | undefined,
  now: number = Date.now(),
): Pick<Ujian, "beginAt" | "endAt"> {
  const { beginAt, endAt } = ujian;
  if (khusus && endAt !== undefined && khusus.endAt > endAt) {
    if (khusus.beginAt <= endAt) return { beginAt, endAt: khusus.endAt };
    if (now > endAt) return { beginAt: khusus.beginAt, endAt: khusus.endAt };
  }
  return { beginAt, endAt };
}

/**
 * Cek apakah ujian sedang dalam window waktu yang diizinkan.
 * - Jika `beginAt` dan `endAt` keduanya kosong → open (selalu tersedia).
 * - Jika hanya `beginAt` yang ada → aktif ketika `now >= beginAt`.
 * - Jika hanya `endAt` yang ada → aktif ketika `now <= endAt`.
 * - Jika keduanya ada → aktif ketika `beginAt <= now <= endAt`.
 * - Ujian dengan `endAt` di masa lalu dianggap sudah berakhir.
 */
export function isExamAvailable(
  ujian: Pick<Ujian, "beginAt" | "endAt">,
  now: number = Date.now(),
): boolean {
  const status = getExamAvailabilityStatus(ujian, now);
  return status === "active" || status === "open";
}

/**
 * Status ketersediaan ujian:
 * - "open": tidak ada window yang dikonfigurasi (selalu aktif).
 * - "upcoming": `beginAt` di masa depan.
 * - "active": sekarang berada di dalam window.
 * - "ended": `endAt` sudah terlewat.
 */
export function getExamAvailabilityStatus(
  ujian: Pick<Ujian, "beginAt" | "endAt">,
  now: number = Date.now(),
): ExamAvailability {
  const { beginAt, endAt } = ujian;

  if (beginAt === undefined && endAt === undefined) return "open";
  if (beginAt !== undefined && now < beginAt) return "upcoming";
  if (endAt !== undefined && now > endAt) return "ended";
  return "active";
}

/** Ujian terbit yang sedang berlangsung dan yang akan datang; paket draft belum dapat diikuti siapa pun. */
export function jadwalTerbit<T extends Pick<Ujian, "status" | "beginAt" | "endAt">>(ujians: T[], now: number) {
  const terbit = ujians.filter((u): u is T & { beginAt: number } => u.status === "published" && typeof u.beginAt === "number");
  return {
    berlangsung: terbit.filter((u): u is T & { beginAt: number; endAt: number } =>
      typeof u.endAt === "number" && now >= u.beginAt && now <= u.endAt),
    mendatang: terbit.filter((u) => now < u.beginAt).sort((a, b) => a.beginAt - b.beginAt),
  };
}

export function getExamAvailabilityMessage(
  status: ExamAvailability,
  ujian: Pick<Ujian, "beginAt" | "endAt">,
  locale: "id" | "en" = "id",
): string {
  if (locale === "en") {
    switch (status) {
      case "upcoming":
        return `This exam opens on ${ujian.beginAt ? formatWaktu(ujian.beginAt) : ""}.`;
      case "ended":
        return `This exam closed on ${ujian.endAt ? formatWaktu(ujian.endAt) : ""}.`;
      case "open":
      case "active":
        return "";
    }
  }

  switch (status) {
    case "upcoming":
      return `Ujian belum dimulai. Dibuka pada ${ujian.beginAt ? formatWaktu(ujian.beginAt) : ""}.`;
    case "ended":
      return `Ujian sudah berakhir pada ${ujian.endAt ? formatWaktu(ujian.endAt) : ""}.`;
    case "open":
    case "active":
      return "";
  }
}
