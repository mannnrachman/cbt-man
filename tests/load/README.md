# Uji beban sesi ujian

Jalankan dari root proyek dengan Node.js 24 setelah `npm ci` dan `npx prisma generate`. Setiap tahap memakai SQLite sementara, migrasi proyek, dan akun sintetis. Skrip menghapus database sementara saat selesai. Gunakan lingkungan pengembangan lokal.

```sh
node tests/load/exam.mjs 50 100 250 500 1000
LOAD_TOKEN=1 node tests/load/exam.mjs 500 1000
LOAD_SECONDS=60 node tests/load/exam.mjs 1000
QUESTION_COPIES=4 node tests/load/exam.mjs 50 100 250 500 1000
QUESTION_COPIES=4 LOAD_SECONDS=30 node tests/load/exam.mjs 1000
```

`LOAD_TOKEN=1` mengaktifkan persyaratan token. Skrip memastikan peserta tanpa klaim ditolak, lalu menyiapkan klaim sintetis sebelum mengukur pembuatan sesi. Waktu distribusi dan penukaran token tidak termasuk. Jalankan tahap 500 dan 1.000 peserta untuk mendeteksi regresi batas parameter SQLite (P2029) ketika Prisma menggabungkan banyak pencarian berdasarkan pasangan ujian dan peserta.

Setiap gelombang memanggil satu operasi untuk semua peserta sekaligus. Urutannya adalah membuat sesi (`start`), memuat data ujian (`open`), memeriksa status (`poll`), menyimpan dua versi jawaban (`save`, `save2`), mengumpulkan (`submit`), dan memuat hasil (`result`). Waktu dalam milidetik dihitung dari awal gelombang sampai operasi selesai, termasuk antrean. Angka p95 menunjukkan waktu ketika 95% operasi selesai.

`LOAD_SECONDS` menambahkan beban di antara penyimpanan kedua dan pengumpulan. Setiap peserta mengubah esai dan menyimpan semua jawaban tiap dua detik serta memeriksa status tiap sepuluh detik. Waktu mulai peserta disebar merata. Latensi dihitung dari jadwal operasi. Bandingkan `elapsedMs` dengan durasi target untuk mendeteksi penumpukan pekerjaan. `QUESTION_COPIES` menggandakan soal demo dengan ID baru, tanpa memperpanjang teks atau menambah media.

Skrip memeriksa jawaban tersimpan setelah setiap gelombang penyimpanan, di akhir beban berkelanjutan, dan setelah submit. Skrip juga memeriksa skor, akses peserta ke salinan soal, pemulihan sesi aktif, penolakan penyimpanan setelah submit, serta pemuatan salinan parsial dan kosong. Kegagalan menghentikan tahap berikutnya. Baris `verified` menandakan tahap selesai.

Pengujian memanggil fungsi server dalam satu proses dengan Prisma, validasi sesi, dan pemeriksaan akses. Sesi login disiapkan sebelum pengukuran. HTTP, login serentak, jaringan, browser, dan aktivitas pengawas tidak diukur. Ulangi pada perangkat yang menyerupai server tujuan sebelum menentukan kapasitas operasional.
