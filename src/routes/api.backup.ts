import { createFileRoute } from "@tanstack/react-router";
import { BackupFormatError } from "@/lib/cbt/backup-format";
import { exportBackup, restoreBackup } from "@/lib/server/backup/archive";
import { requireCaller } from "@/lib/server/db/auth";
import { isSameOriginRequest } from "@/lib/server/db/same-origin";
import { pesanGalat } from "@/lib/server/db/galat";

const NO_STORE = { "cache-control": "no-store" };

function failed(status: number, error: string, issues?: BackupFormatError["issues"]) {
  return Response.json({ ok: false, error, issues }, { status, headers: NO_STORE });
}

async function requireSuperAdmin() {
  const caller = await requireCaller();
  return caller?.role === "super_admin" ? caller : null;
}

// Route biasa, bukan server function: serializer server function menolak data di atas 32 MiB.
export const Route = createFileRoute("/api/backup")({
  server: {
    handlers: {
      GET: async () => {
        const caller = await requireSuperAdmin();
        if (!caller) return failed(403, "Hanya Super Admin yang dapat mengunduh backup.");
        try {
          const { stream, missingFiles } = await exportBackup(caller);
          const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
          return new Response(stream, {
            headers: {
              ...NO_STORE,
              "content-type": "application/json; charset=utf-8",
              "content-disposition": `attachment; filename="cbtman-backup-${stamp}.json"`,
              // Kompresi `vite preview` tidak meneruskan pembatalan unduhan ke stream ini.
              "content-encoding": "identity",
              "x-content-type-options": "nosniff",
              "x-backup-missing-files": String(missingFiles),
            },
          });
        } catch (error) {
          return failed(500, pesanGalat("backup.export", error, "Backup gagal dibuat. Coba lagi atau periksa log server."));
        }
      },
      POST: async ({ request }) => {
        if (!isSameOriginRequest(request)) return failed(403, "Permintaan ditolak.");
        const caller = await requireSuperAdmin();
        if (!caller) return failed(403, "Hanya Super Admin yang dapat memulihkan backup.");
        if (!request.body) return failed(400, "Berkas backup kosong.");
        try {
          const { clearedSemester } = await restoreBackup(request.body, caller);
          return Response.json({ ok: true, clearedSemester }, { headers: NO_STORE });
        } catch (error) {
          if (error instanceof BackupFormatError) {
            const detail = error.issues[0]?.message;
            return failed(400, detail ? `${error.message}: ${detail}` : error.message, error.issues);
          }
          return failed(500, pesanGalat("backup.restore", error, "Backup gagal dipulihkan. Data saat ini tidak diubah."));
        }
      },
    },
  },
});
