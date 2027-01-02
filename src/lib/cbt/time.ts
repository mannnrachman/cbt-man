// Semua jam di aplikasi ditampilkan, diisi, diekspor, dan disaring menurut zona waktu kampus, apa pun
// zona waktu komputer atau servernya. Zonanya dipilih Super Admin di Pengaturan. Waktu disimpan sebagai
// saat yang mutlak, jadi mengganti zona hanya mengubah tulisan jamnya, bukan kapan ujian berlangsung.

const ZONA_INDONESIA: Record<string, string> = {
  "Asia/Jakarta": "WIB", "Asia/Pontianak": "WIB", "Asia/Makassar": "WITA", "Asia/Jayapura": "WIT",
};
export const ZONA_BAWAAN = "Asia/Jakarta";

/** Tulisan zona: `WIB`, `UTC`, atau `waktu Tokyo`. Nama kota tetap benar saat jam musiman berganti. */
const tulisanZona = (nama: string) =>
  ZONA_INDONESIA[nama] ?? (nama.includes("/") ? `waktu ${nama.slice(nama.lastIndexOf("/") + 1).replaceAll("_", " ")}` : nama);

/** Nama zona IANA seperti `Asia/Tokyo`. Selisih jam mentah seperti `+09:00` ditolak karena tidak mengenal jam musiman. */
export function zonaSah(nama: string): boolean {
  if (!/^[A-Za-z]/.test(nama)) return false;
  try {
    return !!new Intl.DateTimeFormat("en-US", { timeZone: nama });
  } catch {
    return false;
  }
}

const pembacaZona = (nama: string) => new Intl.DateTimeFormat("en-US", {
  timeZone: nama, hourCycle: "h23",
  year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric",
});

let TIME_ZONE = ZONA_BAWAAN;
let pembaca = pembacaZona(TIME_ZONE);
export let ZONA = tulisanZona(TIME_ZONE);

export const zonaSekarang = () => TIME_ZONE;

/** Berlaku untuk seluruh tab, atau seluruh proses server. Nama yang tidak dikenal memakai zona bawaan. */
export function aturZona(nama: string | null | undefined): string {
  const baru = nama && zonaSah(nama) ? nama : ZONA_BAWAAN;
  if (baru !== TIME_ZONE) {
    TIME_ZONE = baru;
    pembaca = pembacaZona(baru);
    ZONA = tulisanZona(baru);
  }
  return TIME_ZONE;
}

/** Selisih zona terhadap UTC pada saat itu (ms). Bukan angka tetap: banyak negara memajukan jamnya setengah tahun. */
function selisihUtc(saat: number, format = pembaca): number {
  const b = Object.fromEntries(format.formatToParts(saat).map(({ type, value }) => [type, Number(value)]));
  return Date.UTC(b.year, b.month - 1, b.day, b.hour, b.minute, b.second) - Math.floor(saat / 1000) * 1000;
}

/** Jam dinding kampus sebagai teks `2027-01-01T09:00:00.000Z`; akhiran Z-nya tidak bermakna. */
const jamDinding = (saat: number) => new Date(saat + selisihUtc(saat)).toISOString();

/**
 * Jam dinding kampus menjadi saat yang mutlak. Jam yang muncul dua kali saat jam dimundurkan dibaca sebagai yang
 * pertama; jam yang dilompati saat jam dimajukan digeser ke sesudah lompatan.
 */
function dariJamDinding(teks: string): number {
  const utc = Date.parse(`${teks}Z`);
  if (!Number.isFinite(utc)) return NaN;
  const sehari = 86_400_000;
  const calon = [selisihUtc(utc - sehari), selisihUtc(utc + sehari)].map((selisih) => ({ selisih, saat: utc - selisih }));
  return (calon.find(({ selisih, saat }) => selisihUtc(saat) === selisih) ?? calon[0]).saat;
}

/** Semua zona untuk pilihan di Pengaturan, zona Indonesia lebih dulu. */
export function daftarZona(saat: number): { nama: string; label: string }[] {
  const indonesia = Object.keys(ZONA_INDONESIA);
  const lain = Intl.supportedValuesOf("timeZone").filter((nama) => !indonesia.includes(nama) && nama !== "UTC");
  return [...indonesia, "UTC", ...lain].map((nama) => {
    const menit = Math.round(selisihUtc(saat, pembacaZona(nama)) / 60_000);
    const jam = `${Math.floor(Math.abs(menit) / 60)}${menit % 60 ? `.${String(Math.abs(menit) % 60).padStart(2, "0")}` : ""}`;
    return { nama, label: `${tulisanZona(nama)}, UTC${menit < 0 ? "-" : "+"}${jam}` };
  });
}

/** `1 Jan 2027, 09.00 WIB`. Bentuk `short`: `01/01/27, 09.00 WIB`. */
export function formatWaktu(value: number | string | Date, dateStyle: "full" | "long" | "medium" | "short" = "medium", detik = false) {
  const teks = new Date(value).toLocaleString("id-ID", { dateStyle, timeStyle: detik ? "medium" : "short", timeZone: TIME_ZONE });
  return `${teks} ${ZONA}`;
}

export const formatTanggal = (value: number, options: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" }) =>
  new Date(value).toLocaleDateString("id-ID", { ...options, timeZone: TIME_ZONE });

/** `09.00`, tanpa zona: pemanggil menulis `ZONA` sendiri, misalnya setelah rentang jam. */
export const formatJam = (value: number, detik = false) =>
  new Date(value).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", ...(detik && { second: "2-digit" }), timeZone: TIME_ZONE });

/** `09.00 – 10.30 WITA`, atau dengan tanggalnya bila mulai dan selesai di hari yang berbeda. */
export const formatRentang = (mulai: number, selesai: number) =>
  tanggalDari(mulai) === tanggalDari(selesai)
    ? `${formatJam(mulai)} – ${formatJam(selesai)} ${ZONA}`
    : `${formatTanggal(mulai)}, ${formatJam(mulai)} – ${formatWaktu(selesai)}`;

/** `2027-01-01 09:00:00` untuk kolom ekspor yang judulnya menyebut zonanya. */
export const formatWaktuEkspor = (value: number | undefined | null) =>
  value ? jamDinding(value).slice(0, 19).replace("T", " ") : "-";

/** `2027-01-01`, tanggal di kampus pada saat ini. */
export const tanggalDari = (value: number) => jamDinding(value).slice(0, 10);

/** Awal hari dari isian `<input type="date">`. */
export const awalHari = (tanggal: string) => dariJamDinding(`${tanggal}T00:00:00`);

/** Awal hari berikutnya. Panjang satu hari bisa 23 atau 25 jam, jadi tidak dihitung dengan menambah 24 jam. */
export const akhirHari = (tanggal: string) =>
  awalHari(new Date(Date.parse(`${tanggal}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10));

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

/** Nilai untuk `<input type="datetime-local">`. */
export function toDateTimeLocal(value?: number) {
  return value === undefined ? "" : jamDinding(value).slice(0, 16);
}

export function fromDateTimeLocal(value: string) {
  const timestamp = dariJamDinding(value);
  return Number.isFinite(timestamp) ? timestamp : undefined;
}

const jam = (value: number) => formatWaktu(value, "short");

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
