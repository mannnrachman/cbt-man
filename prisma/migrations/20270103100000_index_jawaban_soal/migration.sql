-- Mencari file di opsi jawaban memindai seluruh tabel untuk setiap soal: 6 detik pada 5000 soal, dan
-- selama itu semua peserta menunggu. Dengan index ini menjadi beberapa milidetik.
CREATE INDEX "Jawaban_soalId_idx" ON "Jawaban"("soalId");
