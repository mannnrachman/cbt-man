import { createFileRoute, Link } from "@tanstack/react-router";
import { useState, useRef } from "react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  downloadBackup,
  importBackup,
  inspectBackup,
  resetAllData,
  type BackupPreview,
} from "@/lib/cbt/backup";
import { BackupFormatError, type BackupIssue } from "@/lib/cbt/backup-format";
import { ensureSeed } from "@/lib/cbt/seed";
import { Download, Upload, Trash2, AlertTriangle, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { AdminPage, AdminPageHeader } from "@/components/cbt/AdminPage";
import { formatWaktu } from "@/lib/cbt/time";

export const Route = createFileRoute("/_authenticated/admin/tools")({
  component: ToolsPage,
});

function ToolsPage() {
  const fileRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<BackupPreview | null>(null);
  const [validationErrors, setValidationErrors] = useState<BackupIssue[] | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [confirmText, setConfirmText] = useState("");
  const [isReading, setIsReading] = useState(false);
  const [isRestoring, setIsRestoring] = useState(false);
  const [isResetting, setIsResetting] = useState(false);
  const [isSeeding, setIsSeeding] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);

  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    setIsReading(true);
    try {
      setPreview(await inspectBackup(f));
      setValidationErrors(null);
    } catch (error) {
      if (error instanceof BackupFormatError) setValidationErrors(error.issues);
      toast.error(error instanceof BackupFormatError ? error.message : "Berkas backup gagal dibaca");
    } finally {
      setIsReading(false);
    }
  }

  async function handleDownloadBackup() {
    setIsDownloading(true);
    try {
      const { missingFiles } = await downloadBackup();
      if (missingFiles > 0) {
        toast.warning(`Backup diunduh, tetapi ${missingFiles} file media tidak ditemukan di server dan tidak ikut.`);
      } else {
        toast.success("Backup berhasil diunduh.");
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Gagal mengunduh backup");
    } finally {
      setIsDownloading(false);
    }
  }

  async function doRestore() {
    if (!preview || isRestoring) return;
    setIsRestoring(true);
    try {
      const { clearedSemester } = await importBackup(preview.file);
      if (clearedSemester > 0) {
        toast.warning(
          `Restore berhasil, tetapi ${clearedSemester} rujukan semester dikosongkan karena backup lama ini tidak memuat data semester.`,
        );
      } else {
        toast.success("Restore berhasil! Aplikasi akan disegarkan...");
      }
      setTimeout(() => window.location.reload(), clearedSemester > 0 ? 6000 : 1500);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Gagal memulihkan backup");
      setIsRestoring(false);
    }
  }

  async function doReset() {
    if (confirmText !== "HAPUS") {
      toast.error("Ketik 'HAPUS' untuk konfirmasi");
      return;
    }
    if (isResetting) return;
    setIsResetting(true);
    try {
      await resetAllData();
      toast.success("Database berhasil dikosongkan. Akun Anda tetap dapat dipakai.");
      setTimeout(() => window.location.reload(), 1500);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Gagal mengatur ulang database");
      setIsResetting(false);
    }
  }

  async function handleSeed() {
    if (isSeeding) return;
    setIsSeeding(true);
    try {
      await ensureSeed();
      toast.success("Seed data dimuat (hanya jika kosong).");
      setTimeout(() => window.location.reload(), 600);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Gagal memuat seed data");
      setIsSeeding(false);
    }
  }

  return (
    <AdminPage className="">

      <AdminPageHeader
        title="Alat Sistem"
        description="Fasilitas pencadangan data (backup), pemulihan (restore), dan pengaturan ulang pangkalan data."
      />

      {/* Section 1: Backup & Restore */}
      <div className="space-y-6">
        <div className="space-y-2">
          <h2 id="backup-heading" className="text-lg font-semibold text-foreground">Pencadangan Data</h2>
          <p className="text-sm text-muted-foreground leading-relaxed">
            Amankan data aplikasi secara berkala atau pulihkan dari cadangan sebelumnya. Cadangan mencakup seluruh pengguna, data akademik, soal, ujian, hasil, file media, audit log, dan konfigurasi.
          </p>
        </div>
        <div role="region" aria-labelledby="backup-heading" className="bg-card rounded-lg border border-border overflow-hidden divide-y divide-border">

          
          {/* Export Backup Row */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-6 p-6 hover:bg-accent transition-colors">
            <div className="flex-1 space-y-1">
              <div className="flex items-center gap-2">
                <div className="p-1.5 rounded bg-muted text-muted-foreground">
                  <Download className="h-4 w-4" />
                </div>
                <h3 className="text-sm font-semibold text-foreground">Unduh Berkas Cadangan</h3>
              </div>
              <p className="text-label text-muted-foreground pl-8">Menghasilkan berkas JSON tunggal berisi snapshot pangkalan data saat ini.</p>
            </div>
            <div className="shrink-0">
              <Button onClick={handleDownloadBackup} disabled={isDownloading} className="w-full sm:w-auto">
                {isDownloading ? "Menyiapkan backup..." : "Unduh Backup"}
              </Button>
            </div>
          </div>

          {/* Restore Backup Row */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-6 p-6 hover:bg-accent transition-colors">
            <div className="flex-1 space-y-1">
              <div className="flex items-center gap-2">
                <div className="p-1.5 rounded bg-warn/10 text-warn">
                  <Upload className="h-4 w-4" />
                </div>
                <h3 className="text-sm font-semibold text-foreground">Pulihkan dari Cadangan</h3>
              </div>
              <p className="text-label text-muted-foreground pl-8">Pilih berkas JSON cadangan. Struktur data akan divalidasi terlebih dahulu.</p>
            </div>
            <div className="shrink-0 flex gap-2">
              <input
                ref={fileRef}
                type="file"
                accept="application/json,.json"
                className="hidden"
                aria-hidden="true"

                onChange={handleFile}
              />
              <Button variant="outline" onClick={() => fileRef.current?.click()} disabled={isReading} className="w-full sm:w-auto bg-card">
                {isReading ? "Memeriksa berkas..." : "Pilih Berkas JSON..."}
              </Button>
            </div>
          </div>

        </div>
      </div>

      <div className="h-px w-full bg-muted my-10" />

      {/* Section 2: Pemeliharaan Pangkalan Data */}
      <div className="space-y-6">
        <div className="space-y-2">
          <h2 id="advanced-heading" className="text-lg font-semibold text-foreground">Pengelolaan Lanjut</h2>
          <p className="text-sm text-muted-foreground leading-relaxed">
            Aksi-aksi kritikal untuk memanipulasi pangkalan data sistem secara langsung.
          </p>
        </div>
        <div role="region" aria-labelledby="advanced-heading" className="bg-card rounded-lg border border-border overflow-hidden divide-y divide-border">

          
          {/* Seed Data Row */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-6 p-6 hover:bg-accent transition-colors">
            <div className="flex-1 space-y-1">
              <div className="flex items-center gap-2">
                <div className="p-1.5 rounded bg-muted text-muted-foreground">
                  <RefreshCw className="h-4 w-4" />
                </div>
                <h3 className="text-sm font-semibold text-foreground">Inisialisasi Data Demo</h3>
              </div>
              <p className="text-label text-muted-foreground pl-8">Isi pangkalan data kosong dengan sampel otomatis (pengguna, soal, ujian).</p>
            </div>
            <div className="shrink-0">
              <Button variant="outline" onClick={handleSeed} disabled={isSeeding} className="w-full sm:w-auto bg-card">
                Muat Seed Data
              </Button>
            </div>
          </div>

          {/* Reset Data Row */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-6 p-6 bg-destructive/10 hover:bg-destructive/20 transition-colors">
            <div className="flex-1 space-y-1">
              <div className="flex items-center gap-2">
                <div className="p-1.5 rounded bg-destructive/10 text-destructive">
                  <AlertTriangle className="h-4 w-4" />
                </div>
                <h3 className="text-sm font-semibold text-destructive">Zona Berbahaya: Hapus Semua Data</h3>
              </div>
              <p className="text-label font-medium text-destructive pl-8">Tindakan ini akan mengosongkan seluruh pangkalan data dan file unggahan, kecuali akun Anda dan audit log. Tidak dapat dibatalkan!</p>

            </div>
            <div className="shrink-0">
              <Button variant="destructive" onClick={() => setConfirmReset(true)} className="w-full sm:w-auto font-semibold">
                <Trash2 className="mr-2 h-4 w-4" /> Reset Keseluruhan
              </Button>
            </div>
          </div>

        </div>
      </div>

      {/* Preview import */}
      <Dialog open={!!preview} onOpenChange={(o) => !o && setPreview(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Preview restore</DialogTitle>
            <DialogDescription>
              Data berikut akan menggantikan data saat ini. Jika backup memuat berkas, media lama juga diganti sepenuhnya. Audit log yang ada tetap disimpan. Semua pengguna perlu masuk kembali.
            </DialogDescription>
          </DialogHeader>
          {preview && (
            <div className="rounded border bg-muted/30 p-3 text-sm">
              <div className="mb-2 text-label text-muted-foreground">
                Diekspor: {formatWaktu(preview.exportedAt)}
              </div>
              <ul className="grid grid-cols-2 gap-1">
                {Object.entries(preview.summary).map(([k, v]) => (
                  <li key={k} className="flex justify-between">
                    <span className="text-muted-foreground capitalize">{k}</span>
                    <span className="font-mono">{v}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setPreview(null)}>
              Batal
            </Button>
            <Button onClick={doRestore} disabled={isRestoring}>{isRestoring ? "Memulihkan..." : "Terapkan restore"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Reset confirm */}
      <Dialog
        open={confirmReset}
        onOpenChange={(o) => {
          if (!o) {
            setConfirmReset(false);
            setConfirmText("");
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-destructive">Reset semua data?</DialogTitle>
            <DialogDescription>
              Semua pengguna lain, data akademik, soal, ujian, hasil, pengaturan, dan file unggahan akan terhapus.
              Akun Anda dan audit log tetap ada. Ketik <strong>HAPUS</strong>{" "}
              untuk konfirmasi.
            </DialogDescription>
          </DialogHeader>
          <div>
            <Label htmlFor="confirm">Konfirmasi</Label>
            <Input
              id="confirm"
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              placeholder="HAPUS"
            />
          </div>
          <DialogFooter>
            <Button
              variant="ghost"
              onClick={() => {
                setConfirmReset(false);
                setConfirmText("");
              }}
            >
              Batal
            </Button>
            <Button variant="destructive" onClick={doReset} disabled={isResetting}>
              Reset sekarang
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Validation errors */}
      <Dialog open={!!validationErrors} onOpenChange={(o) => !o && setValidationErrors(null)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle className="text-destructive flex items-center gap-2">
              <AlertTriangle className="h-5 w-5" /> Struktur backup tidak valid
            </DialogTitle>
            <DialogDescription>
              Data tidak ditimpa. Perbaiki file lalu coba lagi. Ditemukan{" "}
              {validationErrors?.length ?? 0} masalah:
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-80 overflow-auto rounded border bg-muted/30 text-sm">
            <table className="w-full">
              <thead className="sticky top-0 bg-muted text-left text-label">
                <tr>
                  <th className="p-2">#</th>
                  <th className="p-2">Path</th>
                  <th className="p-2">Pesan</th>
                  <th className="p-2">Kode</th>
                </tr>
              </thead>
              <tbody>
                {validationErrors?.map((iss, i) => (
                  <tr key={i} className="border-t align-top">
                    <td className="p-2 text-muted-foreground">{i + 1}</td>
                    <td className="p-2 font-mono text-label">{iss.path}</td>
                    <td className="p-2">{iss.message}</td>
                    <td className="p-2 font-mono text-label text-muted-foreground">{iss.code}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <DialogFooter>
            <Button onClick={() => setValidationErrors(null)}>Tutup</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AdminPage>
  );
}
