import { useEffect, useMemo, useState } from "react";
import { Check, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { RichView } from "@/components/cbt/RichEditor";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { angka, MAKS_SOAL_IMPOR } from "@/lib/cbt/batas";
import { muatSoalTopik } from "@/lib/cbt/detail";
import { tandaiGanda, type BarisImpor } from "@/lib/cbt/impor-soal";
import { imporSoal } from "@/lib/cbt/repos";
import type { Soal } from "@/lib/cbt/types";

const kunci = (soal: Soal) =>
  soal.jawaban.flatMap((item, i) => (item.benar ? [String.fromCharCode(65 + i)] : [])).join(", ");

/** Tepat seperti yang akan disimpan, dalam satu tampilan agar seribu soal tetap ringan. */
const isiSoal = ({ detail, jawaban, pembahasan }: Soal) =>
  detail +
  (jawaban.length > 0 ? `<ol class="mt-1 list-[upper-alpha] pl-5 font-normal">${jawaban.map((item) => `<li>${item.detail}</li>`).join("")}</ol>` : "") +
  (pembahasan ? `<div class="mt-1 font-normal text-muted-foreground">Pembahasan: ${pembahasan}</div>` : "");

/** Hasil baca file impor: semua masalah terlihat sebelum disimpan, dan yang disimpan masuk sekaligus. */
export function PratinjauImpor({
  baris,
  onBaris,
  topikId,
  sebutan,
  sibuk,
  menyimpan,
  onMenyimpan,
}: {
  baris: BarisImpor[];
  onBaris: (baris: BarisImpor[]) => void;
  topikId: string;
  /** Arti nomornya: "Baris" untuk Excel, "Soal" untuk Word. */
  sebutan: string;
  sibuk: boolean;
  menyimpan: boolean;
  onMenyimpan: (menyimpan: boolean) => void;
}) {
  const [diTopik, setDiTopik] = useState<{ topikId: string; soal: Soal[] } | null>(null);

  useEffect(() => {
    if (baris.length === 0) return;
    let batal = false;
    setDiTopik(null);
    // Bila gagal dimuat, server tetap menolak soal yang sudah ada.
    muatSoalTopik(topikId)
      .catch((): Soal[] => [])
      .then((soal) => { if (!batal) setDiTopik({ topikId, soal }); });
    return () => { batal = true; };
  }, [baris, topikId]);

  const siap = diTopik?.topikId === topikId;
  const tampil = useMemo(() => tandaiGanda(baris, siap ? diTopik.soal : []), [baris, siap, diTopik]);
  const valid = tampil.filter((item) => item.valid);
  const bermasalah = tampil.length - valid.length;

  async function simpan() {
    if (sibuk || valid.length === 0) return;
    onMenyimpan(true);
    try {
      const hasil = await imporSoal({ soal: valid.map((item) => ({ ...item.soal, topikId })) });
      if (!hasil.ok) {
        toast.error(hasil.error ?? "Gagal menyimpan soal ke server. Silakan coba lagi.");
        return;
      }
      const tersimpan = new Set(valid.map((item) => item.soal.id));
      onBaris(baris.filter((item) => !tersimpan.has(item.soal.id)));
      toast.success(`${valid.length} soal berhasil disimpan ke bank soal`);
    } catch (error) {
      console.error("Impor belum terkirim", error);
      toast.error("Gagal menyimpan soal ke server. Silakan coba lagi.");
    } finally {
      onMenyimpan(false);
    }
  }

  if (baris.length === 0) return null;

  return (
    <Card className="border-border overflow-hidden">
      <CardContent className="p-0">
        <div className="flex items-center justify-between gap-4 border-b border-border p-4 bg-muted/50">
          <div className="text-sm font-medium text-foreground">
            Preview: <strong>{tampil.length}</strong> soal ·{" "}
            <span className="text-primary font-semibold">{valid.length} valid</span> ·{" "}
            <span className="text-destructive font-semibold">{bermasalah} tidak disimpan</span>
            {bermasalah > 0 && (
              <p className="mt-1 text-label font-normal text-muted-foreground">
                Perbaiki yang bermasalah di file Anda, lalu pilih file itu lagi. Soal yang sudah tersimpan tidak akan masuk dua kali.
              </p>
            )}
          </div>
          <Button
            size="sm"
            onClick={simpan}
            disabled={!siap || valid.length === 0 || valid.length > MAKS_SOAL_IMPOR || sibuk}
            className="font-semibold bg-foreground hover:bg-foreground/85 text-background"
          >
            {menyimpan ? (
              <>
                <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                Menyimpan...
              </>
            ) : (
              <>
                <Check className="mr-1.5 h-4 w-4" />
                Simpan Soal Valid ({valid.length})
              </>
            )}
          </Button>
        </div>
        {valid.length > MAKS_SOAL_IMPOR && (
          <p role="alert" className="border-b border-border p-4 text-ui font-medium text-destructive">
            Sekali impor paling banyak {angka(MAKS_SOAL_IMPOR)} soal. Bagi file ini menjadi beberapa file.
          </p>
        )}
        <div className="overflow-x-auto">
          <table className="w-full text-label">
            <thead className="border-b border-border bg-muted/50 text-left font-semibold text-muted-foreground">
              <tr>
                <th className="p-3 w-16 text-center">{sebutan}</th>
                <th className="p-3">Pertanyaan</th>
                <th className="p-3 w-28">Tipe</th>
                <th className="p-3 w-24">Kesulitan</th>
                <th className="p-3 w-32">Opsi/Kunci</th>
                <th className="p-3 w-72">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {tampil.map(({ soal, nomor, valid: boleh, error }) => (
                <tr key={soal.id} className="hover:bg-accent transition-colors">
                  <td className="p-3 text-center font-mono font-medium text-muted-foreground">{nomor}</td>
                  <td className="p-3 max-w-md font-medium text-foreground"><RichView html={isiSoal(soal) || "-"} className="break-words [&_img]:max-h-24" /></td>
                  <td className="p-3 font-semibold text-muted-foreground">{soal.tipe}</td>
                  <td className="p-3 capitalize">{soal.kesulitan}</td>
                  <td className="p-3 font-mono">{soal.jawaban.length} opsi{kunci(soal) && ` · ${kunci(soal)}`}</td>
                  <td className="p-3">
                    {boleh ? (
                      <span className="inline-flex items-center gap-1 text-primary font-semibold">
                        <Check className="h-3.5 w-3.5" /> Siap disimpan
                      </span>
                    ) : (
                      <span className="text-destructive font-medium">✗ {error}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  );
}
