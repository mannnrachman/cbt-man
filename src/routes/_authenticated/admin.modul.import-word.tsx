import { createFileRoute, Link } from "@tanstack/react-router";
import { useRef, useState } from "react";
import mammoth from "mammoth";
import { fileImporTerlaluBesar } from "@/lib/cbt/batas";
import type { BarisImpor } from "@/lib/cbt/impor-soal";
import { barisDokumen, parseWordSoal, type BarisWord } from "@/lib/cbt/word-soal";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Info, Upload, Lock } from "lucide-react";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { PratinjauImpor } from "@/components/cbt/PratinjauImpor";
import { useAuthStore } from "@/lib/cbt/auth-store";
import { visibleModuls, visibleTopiks } from "@/lib/cbt/access";

export const Route = createFileRoute("/_authenticated/admin/modul/import-word")({
  component: ImportWord,
});

function ImportWord() {
  const user = useAuthStore((s) => s.user);
  const moduls = visibleModuls(user);
  const [modulId, setModulId] = useState(moduls[0]?.id ?? "");
  const topiks = visibleTopiks(user).filter((t) => t.modulId === modulId);
  const [topikId, setTopikId] = useState(topiks[0]?.id ?? "");
  const [parsed, setParsed] = useState<BarisImpor[]>([]);
  const [adaRumus, setAdaRumus] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  if (moduls.length === 0 || topiks.length === 0) {
    return (
      <div className="max-w-5xl space-y-4">
        <div>
          <Link to="/admin/modul" className="text-sm text-muted-foreground hover:underline">
            ← Modul
          </Link>
          <h1 className="text-2xl font-semibold tracking-tight">Import Soal dari Word (.docx)</h1>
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

  async function loadFile(file: File) {
    if (!topikId) {
      toast.error("Pilih topik dulu");
      return;
    }
    setParsed([]);
    setAdaRumus(false);
    const terlaluBesar = fileImporTerlaluBesar(file);
    if (terlaluBesar) {
      toast.error(terlaluBesar);
      return;
    }
    try {
      let baris: BarisWord[] = [];
      const { messages } = await mammoth.convertToHtml(
        { arrayBuffer: await file.arrayBuffer() },
        {
          transformDocument: (dokumen: unknown) => {
            baris = barisDokumen(dokumen as Parameters<typeof barisDokumen>[0]);
            return dokumen;
          },
        },
      );
      const items = parseWordSoal(baris, topikId);
      setParsed(items);
      setAdaRumus(messages.some((pesan) => pesan.message.includes("oMath")));
      if (items.length === 0) toast.error("Tidak ada soal terdeteksi");
      else toast.success(`${items.length} soal terdeteksi`);
    } catch {
      toast.error("File Word tidak dapat dibaca. Gunakan file .docx yang valid.");
    }
  }

  return (
    <div className="max-w-5xl space-y-4">
      <div>
        <Link to="/admin/modul" className="text-sm text-muted-foreground hover:underline">
          ← Modul
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight">Import Soal dari Word (.docx)</h1>
      </div>

      <Card>
        <CardContent className="space-y-3 p-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-sm font-medium">Modul tujuan</label>
              <Select
                disabled={isSaving}
                value={modulId}
                onValueChange={(v) => {
                  setModulId(v);
                  const ts = visibleTopiks(user).filter((t) => t.modulId === v);
                  setTopikId(ts[0]?.id ?? "");
                }}
              >
                <SelectTrigger>
                  <SelectValue />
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
            <div>
              <label className="text-sm font-medium">Topik tujuan</label>
              <Select value={topikId} onValueChange={setTopikId} disabled={isSaving}>
                <SelectTrigger>
                  <SelectValue />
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

          <div className="flex gap-2">
            <input
              ref={fileRef}
              type="file"
              accept=".docx"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) loadFile(f);
                e.target.value = "";
              }}
            />
            <Button disabled={isSaving} onClick={() => fileRef.current?.click()}>
              <Upload className="mr-1 h-4 w-4" />
              Pilih file .docx
            </Button>
          </div>

          <div className="rounded bg-muted/30 p-3 text-label">
            <p className="font-medium">Format yang didukung (per blok dipisah baris kosong):</p>
            <pre className="mt-1 whitespace-pre-wrap">{`1. Ibukota Indonesia adalah?
A. Bandung
B. Jakarta
C. Medan
D. Surabaya
Jawaban: B

2. Jelaskan fotosintesis.`}</pre>
            <p className="mt-1 text-muted-foreground">
              Soal tanpa opsi A/B/C dianggap essay. Multi-jawaban: <code>Jawaban: A,C</code>.
              Gambar, tabel, dan rumus Word tidak ikut terbaca.
            </p>
          </div>
        </CardContent>
      </Card>

      {adaRumus && (
        <Alert variant="destructive">
          <Info className="h-4 w-4" />
          <AlertDescription>
            Dokumen ini memuat rumus Word yang tidak dapat dibaca. Periksa setiap soal di bawah, dan tulis rumusnya sebagai teks
            seperti $x^2$ sebelum menyimpan.
          </AlertDescription>
        </Alert>
      )}

      <PratinjauImpor
        baris={parsed}
        onBaris={setParsed}
        topikId={topikId}
        sebutan="Soal"
        sibuk={isSaving}
        menyimpan={isSaving}
        onMenyimpan={setIsSaving}
      />
    </div>
  );
}
