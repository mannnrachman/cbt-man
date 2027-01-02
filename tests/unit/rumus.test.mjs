// Rumus dirender lewat RichView yang sebenarnya, dari isi yang tersimpan setelah impor atau dari editor.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { parseExcelSoalRows } from "../../src/lib/cbt/excel.ts";
import * as sanitize from "../../src/lib/cbt/sanitize.ts";
import { parseWordSoal } from "../../src/lib/cbt/word-soal.ts";

const require = createRequire(import.meta.url);
const { outputText } = ts.transpileModule(readFileSync(new URL("../../src/components/cbt/RichEditor.tsx", import.meta.url), "utf8"), {
  fileName: "RichEditor.tsx",
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
});
const modul = { exports: {} };
new Function("require", "module", "exports", outputText)(
  (nama) => nama === "@/lib/cbt/sanitize" ? sanitize : nama.startsWith("@/") || nama.endsWith(".css") ? {} : require(nama),
  modul, modul.exports,
);
const { createElement } = require("react");
const tampil = (html) => renderToStaticMarkup(createElement(modul.exports.RichView, { html }));
const rumus = (html) => {
  const hasil = tampil(html);
  assert.match(hasil, /class="katex"/, hasil);
  assert.doesNotMatch(hasil, /katex-error/, hasil);
  return hasil;
};

test("formulas with <, > and & render from Word, Excel and the editor", () => {
  const matriks = String.raw`$$\begin{pmatrix} a & b \\ c & d \end{pmatrix}$$`;
  for (const tex of ["$a<b$", "$a<b dan c>d$", "$x>y$", "$$a<b$$", "$f'(x)<0$", matriks]) {
    const [word] = parseWordSoal([{ teks: `1. Jika ${tex} maka?` }, { teks: `A. ${tex}` }, { teks: "B. x" }, { teks: "Jawaban: A" }], "t1");
    const [excel] = parseExcelSoalRows([{ Soal: `Jika ${tex} maka?`, "Opsi A": tex, "Opsi B": "x", "Kunci Jawaban": "A" }], "t1");
    for (const hasil of [word, excel]) {
      assert.equal(hasil.valid, true, hasil.error);
      const simpan = sanitize.sanitizeSoal(hasil.soal);
      assert.match(rumus(simpan.detail), /maka\?/);
      rumus(simpan.jawaban[0].detail);
    }
    // contentEditable menyimpan karakter yang diketik sebagai entitas.
    rumus(sanitize.sanitizeHtml(`<p>${sanitize.teksKeHtml(tex).replace(" ", "&nbsp;")}</p>`));
  }
  assert.match(rumus("$a&lt;b$"), /<span class="mrel">&lt;<\/span>/);
  assert.equal(rumus(matriks).match(/col-align-c/g).length, 2, "two matrix columns");
});

test("decoding a formula never produces live markup", () => {
  const serangan = "<img src=x onerror=1>";
  const ganda = sanitize.teksKeHtml(sanitize.teksKeHtml(serangan));
  for (const html of [
    String.raw`$\text{${sanitize.teksKeHtml(serangan)}}$`, String.raw`$$\text{${sanitize.teksKeHtml(serangan)}}$$`,
    String.raw`$\text{${ganda}}$`, String.raw`$\rusak{${sanitize.teksKeHtml(serangan)}$`, String.raw`$\text{"&quot; onmouseover=1 ${ganda}$`,
    String.raw`$\href{javascript:alert(1)}{x}$`, String.raw`$\htmlClass{x}{y}$`, String.raw`$\includegraphics{x.png}$`,
    "5$ &lt;img src=x onerror=1&gt; $$&lt;img src=x onerror=1&gt;$$ $",
  ]) {
    const hasil = tampil(html);
    const tag = hasil.match(/<[^>]*>/g);
    assert.ok(tag.every((item) => /^<\/?(div|span|svg|path)\b/.test(item)), hasil);
    assert.ok(tag.every((item) => !/\son\w+\s*=|href=/i.test(item.replace(/"[^"]*"/g, '""'))), hasil);
  }
  // Mentah di dalam rumus tetap melewati pembersih lebih dulu.
  assert.doesNotMatch(tampil(String.raw`$\text{${serangan}}$`), /onerror/);
  assert.match(tampil(String.raw`$\rusak{&lt;b&gt;}$`), /&lt;/);
  // `&amp;lt;` adalah tulisan "&lt;", jadi tidak boleh menjadi "<".
  assert.doesNotMatch(tampil("$a&amp;lt;b$"), /class="mrel">&lt;</);
});
