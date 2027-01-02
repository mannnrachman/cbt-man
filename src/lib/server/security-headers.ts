// Header keamanan untuk semua jawaban: halaman, fungsi server, server route, aset, dan halaman galat.

/** Tanpa nonce (aset statis), tidak ada script inline yang diizinkan. */
export function contentSecurityPolicy(nonce?: string): string {
  return [
    "default-src 'self'",
    `script-src 'self'${nonce ? ` 'nonce-${nonce}'` : ""}`,
    // KaTeX dan Radix memakai atribut style; Sonner menyisipkan <style> tanpa nonce.
    "style-src 'self' 'unsafe-inline'",
    // Logo aplikasi dan gambar pada impor soal boleh berupa tautan https.
    "img-src 'self' data: blob: https:",
    "media-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "object-src 'none'",
    "frame-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

export function securityHeaders(): Record<string, string> {
  return {
    "x-frame-options": "DENY",
    "x-content-type-options": "nosniff",
    "referrer-policy": "same-origin",
    "permissions-policy":
      "fullscreen=(self), autoplay=(self), camera=(), microphone=(), geolocation=(), display-capture=(), payment=(), usb=(), serial=(), hid=(), midi=()",
    ...(process.env.ENABLE_HSTS === "true" && {
      "strict-transport-security": "max-age=31536000",
    }),
  };
}
