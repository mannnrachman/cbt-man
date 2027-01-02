// Shared HTML sanitizer for rich-text rendered via `dangerouslySetInnerHTML`.
//
// Rich text (exam descriptions, questions, options, explanations) is authored
// and imported as raw HTML, so any render path must strip executable content
// before it reaches the DOM. `isomorphic-dompurify` works in both the browser
// and the TanStack Start server (it self-bundles jsdom under node), so the
// same helper is safe on every render path.
//
// IMPORTANT ordering (see RichView): file:// rewrite -> sanitizeHtml -> KaTeX.
// KaTeX output is trusted, code-generated HTML with required inline styles, so
// it MUST run after sanitization; sanitizing KaTeX output would strip those
// styles and break formula rendering.

import DOMPurify from "isomorphic-dompurify";
import type { Soal } from "./types";

// Explicit allowlist. We permit the formatting the editor can produce
// (text styling, lists, tables, links, images) and nothing that can execute.
// DOMPurify removes every `on*` handler and unsafe-scheme URL by default; the
// config below makes the intent explicit and constrains attributes.
const ALLOWED_TAGS = [
  "p",
  "br",
  "span",
  "div",
  "strong",
  "b",
  "em",
  "i",
  "u",
  "s",
  "sub",
  "sup",
  "ul",
  "ol",
  "li",
  "a",
  "img",
  "table",
  "thead",
  "tbody",
  "tr",
  "td",
  "th",
  "pre",
  "code",
  "blockquote",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
];

const ALLOWED_ATTR = ["href", "src", "alt", "title", "class", "colspan", "rowspan"];

// DOMPurify's default policy plus `file://<id>`, the File Manager reference that
// stored content must keep. Do NOT add `data:` here: DOMPurify already permits it
// ONLY on its built-in DATA_URI_TAGS (img/audio/video/...), which is what file://
// images rewritten to data: URLs need. Adding it globally would also re-enable
// data: on <a href> (a latent XSS vector in legacy/embedded webviews).
const ALLOWED_URI_REGEXP =
  /^(?:(?:(?:f|ht)tps?|mailto|tel|callto|sms|cid|xmpp|matrix):|file:\/\/[a-z0-9_-]+$|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i;

// A "<" that cannot open a tag is text: imported formulas such as `$a<b$` would
// otherwise be parsed as markup and lose everything after the sign.
const TEXT_LESS_THAN = /<(?![/]?[a-z][\w:.-]*[\s/>]|[!?])/gi;

export function sanitizeHtml(html: string): string {
  if (!html) return "";
  return DOMPurify.sanitize(html.replace(TEXT_LESS_THAN, "&lt;"), {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    ALLOWED_URI_REGEXP,
    // Defense-in-depth: never allow these even if added to the tag list.
    FORBID_TAGS: ["script", "style", "iframe", "object", "embed", "form", "input"],
    FORBID_ATTR: ["style"],
  });
}

/** Plain text as rich-text content: every character shows as it was typed. */
export const teksKeHtml = (teks: string) =>
  teks.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const TAG_IMPOR = new RegExp(
  `<(/?)(${ALLOWED_TAGS.join("|")})((?:\\s+[a-z][\\w-]*\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s"'<>]+))*)\\s*/?>|<`,
  "gi",
);

/**
 * Isi sel Excel boleh teks biasa atau HTML. Hanya tag yang utuh dan berpasangan dibaca sebagai format;
 * tanda "<" lain, misalnya pada "x<y" atau "fungsi tag <b>", tetap teks.
 */
export function htmlImpor(isi: string): string {
  const selisih = new Map<string, number>();
  for (const [, tutup, tag] of isi.matchAll(TAG_IMPOR)) {
    if (tag) selisih.set(tag.toLowerCase(), (selisih.get(tag.toLowerCase()) ?? 0) + (tutup ? -1 : 1));
  }
  const ada = (...tag: string[]) => tag.some((item) => selisih.has(item));
  const format = (tag: string, atribut: string) => {
    if (tag === "br") return true;
    if (tag === "img") return /\ssrc\s*=/i.test(atribut);
    if (tag === "li") return ada("ul", "ol");
    if (/^(thead|tbody|tr|td|th)$/.test(tag)) return ada("table");
    return selisih.get(tag) === 0;
  };
  return isi.replace(TAG_IMPOR, (utuh: string, _tutup?: string, tag?: string, atribut = "") =>
    tag && format(tag.toLowerCase(), atribut) ? utuh : `&lt;${utuh.slice(1)}`);
}

/** Question content as it may be stored: every rich-text field sanitized. */
export function sanitizeSoal<T extends Pick<Soal, "detail" | "pembahasan" | "jawaban">>(soal: T): T {
  return {
    ...soal,
    detail: sanitizeHtml(soal.detail),
    pembahasan: soal.pembahasan && sanitizeHtml(soal.pembahasan),
    jawaban: soal.jawaban.map((item) => ({ ...item, detail: sanitizeHtml(item.detail) })),
  };
}

/**
 * Ada yang terlihat: editor meninggalkan `<br>` atau `&nbsp;` setelah isinya dihapus. Juga dipakai sebelum
 * isinya dibersihkan, jadi `<` yang bukan pembuka tag tetap teks, dan waktunya tetap linear.
 */
export const adaIsi = (html: string) =>
  /<img\b/i.test(html) || html.replace(/<[/!a-z][^<>]*>/gi, " ").replace(/&nbsp;/g, " ").trim() !== "";

/** Readable text of rich content, for messages that must name a question. */
export function plainText(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}
