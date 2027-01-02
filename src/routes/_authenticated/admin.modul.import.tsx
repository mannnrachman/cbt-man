import { createFileRoute, Link } from "@tanstack/react-router";
import { useState, useRef } from "react";
import * as XLSX from "xlsx";
import { putFile } from "@/lib/cbt/files";
import { angka, fileImporTerlaluBesar, MAKS_SOAL_IMPOR } from "@/lib/cbt/batas";
import type { BarisImpor } from "@/lib/cbt/impor-soal";
import { pesanGagal } from "@/lib/cbt/pesan-gagal";
import { Card, CardContent } from "@/components/ui/card";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Upload, Lock, Download, Info, ImagePlus, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useAuthStore } from "@/lib/cbt/auth-store";
import { visibleModuls, visibleTopiks } from "@/lib/cbt/access";
import { bacaLembarSoal, kolomTidakDibaca, parseExcelSoalRows } from "@/lib/cbt/excel";
import { PratinjauImpor } from "@/components/cbt/PratinjauImpor";

export const Route = createFileRoute("/_authenticated/admin/modul/import")({
  component: ImportPage,
});

function ImportPage() {
  const user = useAuthStore((s) => s.user);
  const moduls = visibleModuls(user);
  const [modulId, setModulId] = useState<string>(moduls[0]?.id ?? "");
  const allowedTopiks = visibleTopiks(user);
  const topiks = allowedTopiks.filter((t) => t.modulId === modulId);
  const [topikId, setTopikId] = useState<string>(topiks[0]?.id ?? "");
  const [preview, setPreview] = useState<BarisImpor[]>([]);
  const [catatan, setCatatan] = useState<string[]>([]);
  const [imageMap, setImageMap] = useState<Record<string, string>>({});
  const [isUploadingImages, setIsUploadingImages] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isReading, setIsReading] = useState(false);
  const isBusy = isSaving || isReading || isUploadingImages;
  const fileRef = useRef<HTMLInputElement>(null);
  const imageRef = useRef<HTMLInputElement>(null);

  if (moduls.length === 0 || allowedTopiks.length === 0) {
    return (
      <div className="space-y-4 max-w-5xl">
        <div>
          <Link to="/admin/modul" className="text-sm text-muted-foreground hover:underline">
            ← Modul
          </Link>
          <h1 className="text-2xl font-semibold tracking-tight">Import Soal dari Excel</h1>
        </div>
        <Card>
          <CardContent className="space-y-3 p-4">
            <div className="rounded-md border bg-muted/30 p-4 text-sm">
              <div className="flex items-center gap-2 font-medium">
                <Lock className="h-4 w-4" />
                Tidak ada topik yang dapat Anda importi.
              </div>
              <p className="mt-1 text-muted-foreground">
                Operator dengan cakupan topik terbatas hanya dapat import soal ke topik yang
                termasuk dalam <code>allowedTopikIds</code>. Minta admin untuk menambah akses jika
                diperlukan.
              </p>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  function downloadTemplate() {
    const ws = XLSX.utils.json_to_sheet([
      {
        No: 1,
        "Tipe Soal": "PG",
        Soal: "Siapakah penemu jaringan komputer berbasis ARPANET?",
        Gambar: "",
        "Opsi A": "Alan Turing",
        "Opsi B": "Tim Berners-Lee",
        "Opsi C": "Vint Cerf & Bob Kahn",
        "Opsi D": "Charles Babbage",
        "Opsi E": "Steve Jobs",
        "Kunci Jawaban": "C",
        "Tingkat Kesulitan": 1,
        Pembahasan: "Vint Cerf dan Bob Kahn merancang protokol TCP/IP jaringan ARPANET.",
      },
      {
        No: 2,
        "Tipe Soal": "Multi",
        Soal: "Pilih bahasa pemrogramannya yang tergolong Strongly Typed!",
        Gambar: "",
        "Opsi A": "TypeScript",
        "Opsi B": "Rust",
        "Opsi C": "Python",
        "Opsi D": "Go",
        "Opsi E": "JavaScript",
        "Kunci Jawaban": "A, B, D",
        "Tingkat Kesulitan": 2,
        Pembahasan: "TypeScript, Rust, dan Go menerapkan sistem tipe data kuat.",
      },
      {
        No: 3,
        "Tipe Soal": "BS",
        Soal: "Bumi mengelilingi matahari merupakan peristiwa revolusi bumi.",
        Gambar: "",
        "Opsi A": "Benar",
        "Opsi B": "Salah",
        "Opsi C": "",
        "Opsi D": "",
        "Opsi E": "",
        "Kunci Jawaban": "Benar",
        "Tingkat Kesulitan": 1,
        Pembahasan: "Revolusi bumi adalah peredaran bumi mengelilingi matahari.",
      },
      {
        No: 4,
        "Tipe Soal": "Essay",
        Soal: "Jelaskan prinsip kerja dari algoritma Dijkstra secara singkat!",
        Gambar: "",
        "Opsi A": "",
        "Opsi B": "",
        "Opsi C": "",
        "Opsi D": "",
        "Opsi E": "",
        "Kunci Jawaban": "",
        "Tingkat Kesulitan": 3,
        Pembahasan: "Dijkstra menggunakan pendekatan greedy untuk mencari lintasan terpendek.",
      },
    ]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "template_soal");
    XLSX.writeFile(wb, "template-soal-standar.xlsx");
  }

  async function handleImageUpload(files: FileList) {
    setIsUploadingImages(true);
    let success = 0;
    const newMap = { ...imageMap };
    
    toast.info(`Mengunggah ${files.length} gambar lampiran...`);
    
    for (const f of Array.from(files)) {
      try {
        const meta = await putFile(f);
        newMap[f.name.toLowerCase()] = `file://${meta.id}`;
        success++;
      } catch (err) {
        toast.error(`Gagal mengunggah ${f.name}: ${pesanGagal(err)}`);
      }
    }
    
    setImageMap(newMap);
    setIsUploadingImages(false);
    if (success > 0) toast.success(`${success} gambar berhasil diunggah. Tulis nama filenya di kolom Gambar, lalu pilih file Excel.`);
  }

  async function loadFile(file: File) {
    if (isBusy) return;
    if (!topikId) {
      toast.error("Pilih topik tujuan terlebih dahulu");
      return;
    }
    setPreview([]);
    setCatatan([]);
    const terlaluBesar = fileImporTerlaluBesar(file);
    if (terlaluBesar) {
      toast.error(terlaluBesar);
      return;
    }
    setIsReading(true);
    try {
      const { baris, lembar, lembarLain, terpotong } = bacaLembarSoal(await file.arrayBuffer());

      if (baris.length === 0) {
        toast.error("File Excel kosong atau tidak terbaca");
        return;
      }
      if (terpotong) {
        toast.error(`File ini punya terlalu banyak baris. Sekali impor paling banyak ${angka(MAKS_SOAL_IMPOR)} soal; bagi menjadi beberapa file.`);
        return;
      }

      const out = parseExcelSoalRows(baris, topikId, imageMap);
      const kolom = kolomTidakDibaca(baris);
      setPreview(out);
      setCatatan([
        ...(kolom.length > 0 ? [`Kolom ini tidak dikenali, jadi isinya tidak ikut diimpor: ${kolom.join(", ")}.`] : []),
        ...(lembarLain.length > 0 ? [`Hanya lembar "${lembar}" yang dibaca. Lembar lain tidak ikut: ${lembarLain.join(", ")}.`] : []),
      ]);
      if (out.length === 0) toast.error("Tidak ada soal yang terbaca. Samakan nama kolomnya dengan template.");
      else toast.success(`${out.length} baris soal berhasil diproses`);
    } catch {
      toast.error("File Excel tidak dapat dibaca. Gunakan template .xlsx atau .xls yang valid.");
    } finally {
      setIsReading(false);
    }
  }

  return (
    <div className="space-y-6 max-w-5xl pb-12">
      <div>
        <Link to="/admin/modul" className="text-sm font-medium text-muted-foreground hover:text-primary transition-colors">
          ← Kembali ke Bank Soal
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight text-foreground mt-1">
          Import Soal dari Excel
        </h1>
        <p className="text-sm text-muted-foreground">
          Upload file spreadsheet Excel dengan format standar untuk menambahkan banyak soal sekaligus.
        </p>
      </div>

      {/* Target Module & Topic Selection */}
      <Card className="border-border">
        <CardContent className="space-y-4 p-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="import-modul" className="text-label font-semibold text-muted-foreground">Modul Tujuan</label>
              <Select
                disabled={isBusy}
                value={modulId}
                onValueChange={(v) => {
                  setModulId(v);
                  const ts = allowedTopiks.filter((t) => t.modulId === v);
                  setTopikId(ts[0]?.id ?? "");
                }}
              >
                <SelectTrigger id="import-modul" className="h-10">
                  <SelectValue placeholder="Pilih modul" />
                </SelectTrigger>
                <SelectContent>
                  {moduls.map((m) => (
                    <SelectItem key={m.id} value={m.id}>
                      {m.nama}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="import-topik" className="text-label font-semibold text-muted-foreground">Topik / Bab Tujuan *</label>
              <Select value={topikId} onValueChange={setTopikId} disabled={isBusy || topiks.length === 0}>
                <SelectTrigger id="import-topik" className="h-10">
                  <SelectValue placeholder={topiks.length === 0 ? "Modul ini belum memiliki topik" : "Pilih topik"} />
                </SelectTrigger>
                <SelectContent>
                  {topiks.map((t) => (
                    <SelectItem key={t.id} value={t.id}>
                      {t.nama}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="flex flex-wrap gap-3 pt-2">
            <Button variant="outline" onClick={downloadTemplate} className="h-10 font-semibold border-border hover:bg-accent text-muted-foreground">
              <Download className="mr-2 h-4 w-4" /> Download Template Standar (.xlsx)
            </Button>
            
            <div className="h-10 w-px bg-muted mx-1 hidden sm:block"></div>

            <input
              ref={imageRef}
              type="file"
              multiple
              accept="image/*"
              disabled={isBusy}
              hidden
              onChange={(e) => {
                if (e.target.files) handleImageUpload(e.target.files);
                e.target.value = "";
              }}
            />
            <Button 
              variant="outline" 
              onClick={() => imageRef.current?.click()} 
              disabled={isBusy}
              className="h-10 font-semibold border-warn/30 hover:bg-warn/10 text-warn"
            >
              {isUploadingImages ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ImagePlus className="mr-2 h-4 w-4" />}
              {Object.keys(imageMap).length > 0 ? `${Object.keys(imageMap).length} Gambar Tersimpan` : "Upload Gambar (Opsional)"}
            </Button>

            <input
              ref={fileRef}
              type="file"
              accept=".xlsx,.xls"
              disabled={isBusy}
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) loadFile(f);
                e.target.value = "";
              }}
            />
            <Button disabled={isBusy} onClick={() => fileRef.current?.click()} className="h-10 font-semibold bg-foreground hover:bg-foreground/90">
              <Upload className="mr-2 h-4 w-4" /> {isReading ? "Membaca Excel..." : "Pilih File Excel"}
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Prominent UX Standard & Constraint Guide */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-lg border border-border bg-muted/40 p-5 space-y-3">
          <div className="flex items-center gap-2 font-semibold text-sm text-muted-foreground">
            <Info className="h-4 w-4 text-muted-foreground" />
            Format Standar Excel (Horizontal)
          </div>
          <ul className="text-label text-muted-foreground space-y-1.5 list-disc pl-4 leading-relaxed">
            <li><strong>Soal</strong>: Tuliskan teks pertanyaan soal.</li>
            <li><strong>Opsi A s/d Opsi E</strong>: Isikan teks pilihan jawaban. Kosongkan untuk soal <em>Essay</em>.</li>
            <li><strong>Kunci Jawaban</strong>: Isikan huruf opsi (<code>A</code>, <code>B</code>, dll.) atau teks jawaban (misal <code>Benar</code>). Untuk <em>Multi Jawaban</em> isikan terpisah koma (contoh: <code>A, C</code>). Kosongkan untuk soal <em>Essay</em>.</li>
            <li><strong>Tingkat Kesulitan</strong>: <code>1</code> (Mudah), <code>2</code> (Sedang), <code>3</code> (Sulit).</li>
            <li><strong>Pembahasan</strong> (Opsional): Teks pembahasan atau penjelasan solusi soal.</li>
            <li>Tag HTML yang berpasangan seperti <code>{"<b>teks</b>"}</code> dibaca sebagai format. Untuk menampilkan tagnya sendiri, ketik <code>&amp;lt;b&amp;gt;</code>.</li>
          </ul>
        </div>

        <div className="rounded-lg border border-warn/60 bg-warn/10 p-5 space-y-3">
          <div className="flex items-center gap-2 font-semibold text-sm text-warn">
            <ImagePlus className="h-4 w-4 text-warn" />
            Cara Mudah Memasukkan Gambar
          </div>
          <p className="text-label text-warn leading-relaxed">
            Gambar yang di-<em>copy-paste</em> langsung ke dalam sel Excel <strong>TIDAK DAPAT DIBACA</strong> oleh sistem. 
            <strong>Solusi Praktis:</strong> 
            Klik tombol <strong className="text-warn">Upload Gambar</strong> di atas, lalu pilih gambar-gambar dari komputer Anda. Setelah itu, cukup ketikkan <strong>nama file</strong> (contoh: <code>gambar1.jpg</code>) di kolom <strong>Gambar</strong> pada Excel. Sistem akan otomatis menyambungkannya!
          </p>
        </div>
      </div>

      {catatan.length > 0 && (
        <Alert>
          <Info className="h-4 w-4" />
          <AlertDescription>{catatan.map((item) => <p key={item}>{item}</p>)}</AlertDescription>
        </Alert>
      )}

      <PratinjauImpor
        baris={preview}
        onBaris={setPreview}
        topikId={topikId}
        sebutan="Baris"
        sibuk={isBusy}
        menyimpan={isSaving}
        onMenyimpan={setIsSaving}
      />
    </div>
  );
}
