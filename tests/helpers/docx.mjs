import * as XLSX from "xlsx";

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const M = "http://schemas.openxmlformats.org/officeDocument/2006/math";
const escape = (text) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;");

/** File .docx sungguhan dari daftar paragraf: teks, "" untuk baris kosong, atau objek untuk isi khusus (`potongan`: [teks, letak] per bagian). */
export function docx(paragraf) {
  const body = paragraf.map((isi) => {
    const { teks = "", otomatis, rumus, tabel, potongan } = typeof isi === "string" ? { teks: isi } : isi;
    const p = `<w:p>${otomatis ? '<w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr>' : ""}` +
      (potongan ?? []).map(([bagian, letak]) => `<w:r>${letak ? `<w:rPr><w:vertAlign w:val="${letak}"/></w:rPr>` : ""}<w:t xml:space="preserve">${escape(bagian)}</w:t></w:r>`).join("") +
      teks.split("\n").map((baris, i) => `<w:r>${i ? "<w:br/>" : ""}<w:t xml:space="preserve">${escape(baris)}</w:t></w:r>`).join("") +
      `${rumus ? "<m:oMath><m:r><m:t>x</m:t></m:r></m:oMath>" : ""}</w:p>`;
    return tabel ? `<w:tbl><w:tr><w:tc>${p}</w:tc></w:tr></w:tbl>` : p;
  }).join("");
  const zip = XLSX.CFB.utils.cfb_new({ fileType: "zip" });
  const tambah = (path, xml) => XLSX.CFB.utils.cfb_add(zip, path, Buffer.from(`<?xml version="1.0"?>${xml}`));
  tambah("/[Content_Types].xml", '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/></Types>');
  tambah("/_rels/.rels", '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  tambah("/word/_rels/document.xml.rels", '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/></Relationships>');
  tambah("/word/numbering.xml", `<w:numbering xmlns:w="${W}"><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`);
  tambah("/word/document.xml", `<w:document xmlns:w="${W}" xmlns:m="${M}"><w:body>${body}</w:body></w:document>`);
  return Buffer.from(XLSX.CFB.write(zip, { fileType: "zip", type: "buffer" }));
}
