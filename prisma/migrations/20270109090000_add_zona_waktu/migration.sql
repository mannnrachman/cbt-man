-- Nama zona IANA yang dipakai semua jam di aplikasi. Instalasi lama tetap WIB (Asia/Jakarta).
ALTER TABLE "AppConfig" ADD COLUMN "zonaWaktu" TEXT NOT NULL DEFAULT 'Asia/Jakarta';
