// Gambar dan audio yang dapat ditampilkan browser. Jenis lain ditolak server.
const JENIS: Record<string, string[]> = {
  "image/png": ["png"],
  "image/jpeg": ["jpg", "jpeg", "jfif"],
  "image/gif": ["gif"],
  "image/webp": ["webp"],
  "image/avif": ["avif"],
  "image/bmp": ["bmp"],
  "image/svg+xml": ["svg"],
  "audio/mpeg": ["mp3"],
  "audio/wav": ["wav"],
  "audio/ogg": ["ogg", "oga", "opus"],
  "audio/mp4": ["m4a"],
  "audio/aac": ["aac"],
  "audio/flac": ["flac"],
  "audio/webm": ["weba"],
};

/** Nama lain yang dikirim browser dan sistem operasi untuk jenis yang sama. */
const ALIAS: Record<string, string> = {
  "image/jpg": "image/jpeg",
  "image/pjpeg": "image/jpeg",
  "image/x-png": "image/png",
  "image/x-ms-bmp": "image/bmp",
  "audio/mp3": "audio/mpeg",
  "audio/x-wav": "audio/wav",
  "audio/wave": "audio/wav",
  "audio/vnd.wave": "audio/wav",
  "audio/opus": "audio/ogg",
  "application/ogg": "audio/ogg",
  "audio/x-m4a": "audio/mp4",
  "audio/m4a": "audio/mp4",
  "audio/x-aac": "audio/aac",
  "audio/x-flac": "audio/flac",
};

/** Jenis baku sebuah unggahan, atau null bila tidak diterima. Ekstensi hanya dipakai bila browser tidak tahu jenisnya. */
export function jenisFile(mime: string, nama: string): string | null {
  const dasar = mime.split(";", 1)[0].trim().toLowerCase();
  const jenis = ALIAS[dasar] ?? dasar;
  if (jenis in JENIS) return jenis;
  if (jenis !== "" && jenis !== "application/octet-stream") return null;
  const ekstensi = /\.([a-z0-9]+)$/i.exec(nama)?.[1].toLowerCase() ?? "";
  return Object.keys(JENIS).find((item) => JENIS[item].includes(ekstensi)) ?? null;
}
