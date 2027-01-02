import { createFileRoute } from "@tanstack/react-router";
import { prisma } from "@/lib/server/db/prisma";
import { sweepExpiredSesiServer } from "@/lib/server/sesi/functions";

export const Route = createFileRoute("/api/health")({
  server: {
    handlers: {
      GET: async () => {
        try {
          await prisma.$queryRaw`SELECT 1`;
          // Docker memanggil endpoint ini tiap 30 detik; itulah jadwal penutupan ujian yang lewat waktu.
          void sweepExpiredSesiServer().catch((error) => console.error("[sweepExpiredSesi]", error));
          return Response.json(
            { status: "ok" },
            { headers: { "cache-control": "no-store" } },
          );
        } catch {
          return Response.json(
            { status: "not_ready" },
            { status: 503, headers: { "cache-control": "no-store" } },
          );
        }
      },
    },
  },
});
