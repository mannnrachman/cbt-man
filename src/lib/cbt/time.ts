export function getExamStatus(beginAt: number | undefined, endAt: number | undefined, now: number) {
  if (!beginAt || !endAt) return { text: "Belum Ditentukan", color: "text-slate-500" };

  if (now > endAt) {
    return {
      text: "Ujian Sudah Berlalu",
      color:
        "bg-red-500/10 text-red-600 dark:text-red-400 border-red-200/50 dark:border-red-900/30",
    };
  } else if (now >= beginAt && now <= endAt) {
    return {
      text: "Ujian Sedang Berlangsung",
      color:
        "bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-200/50 dark:border-blue-900/30",
    };
  } else {
    return {
      text: "Ujian Akan Berlangsung",
      color:
        "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-200/50 dark:border-amber-900/30",
    };
  }
}

export function getExamCountdown(beginAt: number | undefined, endAt: number | undefined, now: number) {
  if (!beginAt || !endAt) return { text: "—", color: "text-slate-400 dark:text-slate-500 font-medium" };

  if (now > endAt) {
    return {
      text: "—",
      color: "text-slate-400 dark:text-slate-500 font-medium",
    };
  } else if (now >= beginAt && now <= endAt) {
    const diffSeconds = Math.floor((endAt - now) / 1000);
    const hours = Math.floor(diffSeconds / 3600);
    const minutes = Math.floor((diffSeconds % 3600) / 60);
    const seconds = diffSeconds % 60;

    const formatted = [
      hours > 0 ? String(hours).padStart(2, "0") : null,
      String(minutes).padStart(2, "0"),
      String(seconds).padStart(2, "0"),
    ]
      .filter(Boolean)
      .join(":");

    return {
      text: `${formatted} (Sisa)`,
      color:
        "text-blue-600 dark:text-blue-400 font-bold font-mono animate-pulse",
    };
  } else {
    const diffSeconds = Math.floor((beginAt - now) / 1000);
    const hours = Math.floor(diffSeconds / 3600);
    const minutes = Math.floor((diffSeconds % 3600) / 60);
    const seconds = diffSeconds % 60;

    const formatted = [
      hours > 0 ? String(hours).padStart(2, "0") : null,
      String(minutes).padStart(2, "0"),
      String(seconds).padStart(2, "0"),
    ]
      .filter(Boolean)
      .join(":");

    return {
      text: `${formatted} (Mulai)`,
      color: "text-amber-600 dark:text-amber-400 font-bold font-mono",
    };
  }
}

/** Nilai untuk `<input type="datetime-local">`, menurut zona waktu browser. */
export function toDateTimeLocal(value?: number) {
  if (value === undefined) return "";
  const date = new Date(value);
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function fromDateTimeLocal(value: string) {
  if (!value) return undefined;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : undefined;
}

const jam = (value: number) => new Date(value).toLocaleString("id-ID", { dateStyle: "short", timeStyle: "short" });

/** Keterangan waktu khusus seorang peserta untuk daftar peserta dan layar pantau. */
export function labelWaktuKhusus(
  sesi: { tambahanMenit?: number; endsAt?: number } | undefined,
  khusus: { beginAt: number; endAt: number } | undefined,
): string | null {
  const bagian = [
    khusus && `Jam khusus ${jam(khusus.beginAt)} – ${jam(khusus.endAt)}`,
    sesi?.tambahanMenit && `+${sesi.tambahanMenit} menit${sesi.endsAt ? `, sampai ${jam(sesi.endsAt)}` : ""}`,
  ].filter(Boolean);
  return bagian.length > 0 ? bagian.join(" · ") : null;
}
