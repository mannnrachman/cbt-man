-- Soal beku per ujian dan waktu khusus per peserta. Hanya menambah; data lama tidak diubah.
-- Ujian yang sudah memiliki sesi mendapat salinan soal saat sesi berikutnya dimulai.
ALTER TABLE "Ujian" ADD COLUMN "soalBeku" TEXT;
ALTER TABLE "SesiUjian" ADD COLUMN "tambahanMenit" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "WaktuKhusus" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "ujianId" TEXT NOT NULL,
    "pesertaId" TEXT NOT NULL,
    "beginAt" BIGINT NOT NULL,
    "endAt" BIGINT NOT NULL,
    CONSTRAINT "WaktuKhusus_ujianId_fkey" FOREIGN KEY ("ujianId") REFERENCES "Ujian" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "WaktuKhusus_pesertaId_fkey" FOREIGN KEY ("pesertaId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "WaktuKhusus_ujianId_pesertaId_key" ON "WaktuKhusus"("ujianId", "pesertaId");
