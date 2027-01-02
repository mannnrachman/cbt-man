/**
 * Satu aturan ekstensi untuk unggah dan pemulihan backup. Nama lama seperti
 * "foto.jpg (1)" menyimpan ".jpg (1)"; bagian depannya yang aman dipertahankan.
 * ".json" dipakai untuk metadata, jadi tidak pernah menjadi ekstensi isi file.
 */
export function safeFileExtension(extension: string): string {
  const match = /^\.?([A-Za-z0-9]{1,15})/.exec(extension);
  if (!match || match[1].toLowerCase() === "json") return "";
  return `.${match[1]}`;
}
