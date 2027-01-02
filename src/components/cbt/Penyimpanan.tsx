import { AlertTriangle } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { ukuranFile } from "@/lib/cbt/batas";
import { usePenyimpanan } from "@/lib/cbt/penyimpanan";

/** Tidak menampilkan apa pun selama ruang masih cukup. */
export function PeringatanPenyimpanan() {
  const { data } = usePenyimpanan();
  if (!data?.hampirPenuh) return null;
  return (
    <Alert variant="destructive">
      <AlertTriangle className="h-4 w-4" />
      <AlertTitle>Penyimpanan hampir penuh</AlertTitle>
      <AlertDescription>
        Sisa ruang unggahan {ukuranFile(data.sisa)}. Hapus gambar atau audio yang tidak terpakai, atau minta pengelola
        server menambah ruang disk. Ujian tidak dapat menyimpan jawaban bila disk server penuh.
      </AlertDescription>
    </Alert>
  );
}
