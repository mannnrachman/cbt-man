# Changelog

Semua perubahan penting CBT-MAN didokumentasikan dalam file ini.

Format ini mengikuti prinsip [Keep a Changelog](https://keepachangelog.com/id/1.1.0/) dan menggunakan [Semantic Versioning](https://semver.org/lang/id/).

## [Unreleased]

### Added

- Tombol "Kembalikan ke draf" di editor paket ujian. Paket yang telanjur terbit dapat diubah lagi, misalnya untuk mewajibkan token, selama belum ada peserta yang mulai. Token dan pengaturannya tetap tersimpan.
- Pengaturan > Tema & Tampilan kini memiliki pilihan warna tema (Biru bawaan, Hitam, Hijau), ukuran font (Kecil 15 px, Normal 16 px, Besar 18 px, Sangat besar 20 px), dan jenis font (SN Pro, Sistem, Serif, Monospace). Pilihan disimpan per browser di `localStorage` dan diterapkan sebelum render pertama lewat skrip kecil di `<head>`, sehingga tidak berkedip; sebelumnya pilihan font hanya berlaku setelah halaman Pengaturan dibuka. Tidak ada perubahan server atau Prisma. Kontras setiap palet tema (termasuk sidebar, terang dan gelap) diuji di `tests/unit/ui-contrast.test.mjs`.

### Changed

- Upgrade Prisma 6 ke 7.10.1 dengan driver adapter `better-sqlite3`. Format data SQLite tidak berubah, sehingga database lama langsung dipakai dan dapat kembali ke Prisma 6. Penulisan bersamaan tidak lagi berakhir dengan timeout pada beban tinggi. `DATABASE_URL` relatif tetap dihitung dari folder `prisma/`. Prisma 7 tidak membuat client saat `npm ci`, jadi `dev`, `build`, `typecheck`, dan `test:unit` menjalankan `prisma generate` lebih dulu.
- Perbarui seluruh dependency ke rilis terbaru yang kompatibel, termasuk Vite 8, `@vitejs/plugin-react` 6, TanStack Start 1.170, TypeScript 6.0, lucide-react 1, react-day-picker 10, dan Nitro. Konflik peer TanStack yang membuat `npm install` gagal ikut teratasi. Prisma ditangani terpisah.
- Warna bawaan berpindah dari hijau ke biru: aksen `#2F4FC4`, sidebar admin biru tua `#2A45B0` (navy `#16214F` di mode gelap) dengan teks menu semibold, dan logo/nama aplikasi di dalam kotak putih. Tombol utama (`Button` default/primary) kini memakai warna teks utama (hitam di mode terang, putih di mode gelap), dan ikon yang tadinya berwarna aksen kini memakai warna teks utama. Angka pada kartu ringkasan dashboard diperbesar menjadi 48 px. Palet hijau lama tetap tersedia sebagai pilihan tema Hijau.
- Palet warna dipindah ke token semantik di `src/styles.css` (terang dan gelap). Tombol utama, tautan, dan cincin fokus memakai token aksen `--action` (biru `#2F4FC4` pada palet bawaan terang, biru muda pada palet gelap, hijau `#047A43` hanya pada tema Hijau), kuning tidak lagi menjadi warna hover/terpilih (kini abu netral), dan ungu dihapus dari palet grafik mode gelap. Kartu "Analisis Butir Soal" di halaman Analitik memakai warna aksen yang sama dengan kartu di sebelahnya.
- Tes unit `tests/unit/ui-contrast.test.mjs` memeriksa rasio kontras token terang dan gelap pada setiap `npm run test:unit`.
- Komponen dasar (`Button`, `Input`, `Textarea`, `Select`, `Label`, `Card`, `Badge`, `Table`, `Dialog`, `Tabs`, `Checkbox`, `Switch`, `Alert`) mengikuti sistem baru: tinggi kontrol 40 px (44 px untuk `size="lg"`), tepi kolom isian dengan kontras 3:1, tanpa bayangan kecuali lapisan melayang, tanpa animasi masuk dialog/menu, teks tidak di bawah 13 px. Efek tekan global `scale(0.97)` pada semua tombol dan tautan diganti geser 1 px pada tombol. Tombol mendapat nama varian `primary`, `danger`; `default`, `outline`, `destructive` tetap berlaku.
- Halaman masuk staf dan formulir masuk peserta dirancang ulang: satu kolom polos tanpa latar gradien, kaca buram, atau animasi masuk. Teks disederhanakan ("Masuk sebagai staf", "Nama pengguna", "Kata sandi", tombol "Masuk") dan setelah masuk berhasil staf langsung dialihkan tanpa jeda 500 ms dan tanpa toast. Pesan galat login tidak berubah makna.
- Beranda jadwal ujian dirancang ulang: tabel langsung di atas latar polos tanpa kartu kaca, latar gradien, pil "LIVE SYSTEM", atau denyut animasi. Tombol "Login Peserta" pindah ke bilah atas agar selalu terlihat, status ujian memakai satu bentuk lencana, dan semua teks berukuran minimal 13 px. Komponen landing `ExamTabs` dan `ExamScheduleTable` yang tidak dipakai dihapus.
- Portal peserta dan halaman pra-ujian dirancang ulang: daftar ujian berupa tabel dengan kolom status berteks (Dibuka, Sedang dikerjakan, Selesai, Ditutup) dan satu tombol aksi per baris; halaman pra-ujian memisahkan petunjuk, aturan, dan panel token dengan persetujuan memakai komponen `Checkbox` berlabel. Sapaan berwarna, pil "Live System", dan tombol berhuruf besar dihapus. Logika akses, token, dan pembuatan sesi tidak berubah.
- Halaman pengerjaan ujian dirancang ulang tanpa mengubah logika autosave, timer, penguncian sesi, atau pemblokiran shortcut: bilah atas tanpa kaca buram, timer dengan label teks ("Sisa waktu", "Kurang dari 5 menit", "Kurang dari 1 menit"), pilihan jawaban dengan huruf bertanda, navigasi soal yang membedakan status dengan bentuk dan teks (tanda `?` untuk ragu-ragu, `aria-label` memuat status) selain warna, dan tombol berbahasa biasa ("Soal sebelumnya", "Soal berikutnya", "Tandai ragu-ragu", "Kumpulkan ujian"). Dialog konfirmasi kumpul tetap dan kini berbunyi "Ya, kumpulkan".
- Halaman hasil peserta dirancang ulang: skor sebagai angka besar dengan rincian di bawahnya (tanpa cincin berwarna dan ikon piala), pembahasan per soal dengan status "Benar"/"Salah" berteks, serta penanda "Kunci jawaban" dan "Jawaban Anda" pada pilihan. Aturan kapan nilai dan pembahasan ditampilkan tidak berubah.
- Kerangka admin dirancang ulang: sidebar dengan item aktif berlatar `bg-accent` tanpa garis hijau di kiri, label grup berhuruf kalimat, breadcrumb tanpa kotak, dan kontrol bilah atas (menu, tema, keluar) tanpa petak hijau berisi ikon putih. Bilah atas kini mengikuti tema gelap (sebelumnya tetap putih), tooltip logo/inisial tidak lagi "Z" tetap melainkan huruf pertama nama aplikasi. Judul halaman memakai skala `text-title`.
- Dashboard admin dirancang ulang: tanpa banner sambutan gelap, kartu KPI berikon warna-warni, dan kotak ikon. Urutannya kini ringkasan angka, hal yang perlu ditindaklanjuti, ujian berlangsung (maksimal 6 baris dengan tautan ke semua ujian), dan ujian mendatang. Semua pemeriksaan akses `canAccess` per tautan tetap.
- Daftar paket ujian, halaman peserta ujian, dan halaman token memakai token warna dan komponen `Button`/`Input`: tombol aksi baris yang sebelumnya tautan berkelas kini `Button`, ubin ikon status dihapus, dan pencarian memakai `Input` berlabel. Tombol "Paket Baru" tidak lagi mengubah ukuran sendiri.
- Editor paket ujian memakai token warna dan komponen dasar baru; susunan dan logikanya tidak berubah.
- Bank soal (modul, topik, daftar soal) dan editor teks kaya memakai token warna; tidak ada perubahan perilaku.
- Halaman impor soal (Excel, Word) dan manajer berkas memakai token warna; tidak ada perubahan perilaku.
- Halaman akademik (struktur, mata kuliah, semester, tahun, kelas) serta peserta (daftar, kartu, online) memakai token warna; tidak ada perubahan perilaku.
- Halaman evaluasi, analitik, dan leaderboard memakai token warna; tidak ada perubahan perilaku atau rumus.
- Halaman pengguna, peran, pengaturan, alat, audit, panduan, serta halaman galat dasar, grafik, dan toast memakai token warna; tidak ada perubahan perilaku.
- Layar pengerjaan ujian kini menampilkan indikator autosave di bilah atas (Belum tersimpan / Menyimpan… / Tersimpan / Gagal menyimpan) yang digerakkan oleh state machine eksplisit baru di `src/lib/cbt/state-machines.ts`; logika penyimpanan tidak berubah.
- Halaman `admin/pengaturan` dan `admin/tools`: judul section kini berada di atas konten dengan lebar penuh, bukan menyamping di kolom kiri dengan konten di sebelah kanan.
- Tabel `admin/audit` kini muat di layar sempit tanpa menggeser otomatis: kolom waktu memakai format singkat (WIB), kolom aktor/entitas dipotong dengan ellipsis, dan kolom detail menyempit di layar kecil (`max-w-[14rem]`, melebar kembali di `lg`).
- Tombol "Keluar" di shell peserta saat mengerjakan ujian tidak lagi memakai `confirm()` bawaan browser, melainkan dialog konfirmasi desain sistem (`useConfirmDialog`) dengan judul "Keluar dari ujian?" dan pesan "Waktu akan terus berjalan.".
- Sidebar admin berlatar biru tua `#2A45B0` pada mode terang dan navy lebih gelap `#16214F` pada mode gelap. Ia mendeklarasi ulang palet secara lokal (`.shell-sidebar` di `src/styles.css`), jadi tombol, lencana, dan cincin fokus di dalamnya otomatis memakai token putih-di-atas-biru tanpa kelas per komponen; warna hover/terpilih `#1A2D7A` (terang) dan `#2B3B86` (gelap) jelas lebih gelap dari latar dengan teks putih di atasnya; rasio kontrasnya diperiksa di `tests/unit/ui-contrast.test.mjs`. Tema Hijau dan Hitam mengganti warna sidebar lewat blok `data-accent`.
- Warna hover dan item terpilih memakai token `--hover` tersendiri yang jelas lebih terang/gelap dari latar: terang `#D9E3DC` (1,31:1 terhadap putih), gelap `#2A3832`, dan di sidebar/header biru `#1A2D7A` (terang) atau `#2B3B86` (gelap). Hover baris tabel, menu, tombol hantu, dan item sidebar kini memakainya (`hover:bg-accent`, sebelumnya `hover:bg-muted` yang nyaris tak terlihat). Teks di atasnya diperiksa di `tests/unit/ui-contrast.test.mjs`.
- Ikon sidebar admin diperbesar menjadi 24 px dengan goresan lebih tebal (2,25), jarak antar-item lebih lega, dan ikon item aktif berwarna aksen. Sidebar dilebarkan dari 256 px ke 288 px agar label terpanjang ("Akademik & Pengguna") tidak terpotong.
- Bilah atas admin kini transparan (mengikuti latar halaman) dan menampilkan ikon, judul, dan deskripsi halaman yang sedang dibuka; `AdminPageHeader` memindahkan judulnya ke sana dan tombol aksi tetap di atas konten. Breadcrumb menjadi baris kecil di atas judul. Bagian dashboard (tindak lanjut, ujian berlangsung, ujian mendatang) masing-masing dibungkus kotak. Sidebar tetap biru tua.
- `cn()` mengenali skala ukuran huruf baru (`text-ui`, `text-body`, dst.) agar `tailwind-merge` tidak menghapus warna teks.
- `npm run check:ui` (juga di CI) menolak warna palet mentah, teks di bawah 13 px, huruf kapital berjarak, gradien, kaca buram, bayangan, dan animasi hias di `src/**/*.tsx`. Jumlah pelanggaran per berkas dicatat di `scripts/ui-baseline.json` dan hanya boleh turun.

### Fixed

- Kotak opsi yang tidak diisi di form soal tidak lagi ikut tersimpan sebagai pilihan kosong di layar peserta. Soal lama yang masih memilikinya ditolak saat ujian diterbitkan, dengan nomor soalnya; buka lalu simpan soal itu untuk membersihkannya.
- Halaman hasil peserta tidak lagi menulis "Esai" pada soal multi jawaban.
- Ujian yang selesai di hari lain kini ditampilkan dengan tanggalnya di jadwal halaman depan dan dashboard.
- Login serentak dari satu ruangan tidak pernah ditolak selama passwordnya benar, dan batas percobaan salah kini berlaku tepat juga untuk percobaan yang datang bersamaan.
- Bila server mati di tengah pemulihan backup atau reset, file unggahan disesuaikan kembali dengan databasenya saat server dimulai. File yang asalnya tidak pasti tidak pernah dihapus.
- Jam tidak lagi berpindah ke zona bawaan saat satu permintaan gagal, misalnya di layar pantau ujian.
- Staf yang semua menunya dimatikan kini melihat keterangan dan tombol keluar, bukan halaman yang terus memuat.
- Hak akses topik untuk staf yang dibatasi mata kuliah kini hanya menambah atau mengurangi topik yang dipilih, dan halaman Hak Akses Role menampilkan akses yang sebenarnya.
- "Terapkan token ke semua ujian" kini juga berlaku untuk kode acak, melewati ujian yang sudah berakhir, dan menyebut jumlah ujian yang menerima token.
- Setiap layar ujian hanya menyimpan soal yang diubah di layar itu, jadi tab lama atau kiriman yang terlambat tidak lagi menghapus jawaban lain.
- Tambahan menit kini dapat membuka lagi sesi yang ditutup otomatis karena waktu habis, misalnya setelah listrik padam. Jawaban yang belum sempat terkirim tetap disimpan di komputer peserta dan dikirim setelah dibuka, dan layar peserta kembali ke soal dengan sendirinya. Waktu yang sudah habis ditambah mulai saat itu.
- Perpanjang Jadwal menyebutkan berapa peserta yang sudah ditutup otomatis dan tetap tertutup.
- Waktu yang ditambah tepat saat peserta menekan mulai kini ikut berlaku untuk peserta itu.
- Peserta yang pengerjaannya dihapus pengawas mendapat penjelasan dan tautan ke daftar ujian.
- Memuat ulang halaman ujian tidak lagi dapat tercatat sebagai meninggalkan halaman.
- **Perlu dicek:** menu yang dimatikan untuk suatu role kini juga menutup fungsinya di server. Token memerlukan menu Paket Ujian, pantauan ujian memerlukan menu Peserta atau Paket Ujian, dan menghapus hasil memerlukan menu Paket Ujian atau Hasil.
- Kode token tidak lagi terkirim ke Evaluator atau role tanpa menu Paket Ujian.
- Login hanya memberi tahu bahwa akun nonaktif bila passwordnya benar.
- Admin Jurusan dapat melihat daftar peserta mata kuliahnya dan mencetak kartunya; sebelumnya kedua halaman itu kosong. Tombol panel tidak ikut tercetak.
- File yang masih dipakai di soal, petunjuk ujian, atau lembar jawaban peserta tidak dapat dihapus, dan satu file yang hilang tidak lagi menggagalkan gambar lain.
- Statistik ujian memakai peserta ujian itu sendiri, persentase nilai, dan nilai esai yang sebenarnya; batas lulus dan lebar rentang dapat diatur di halaman laporan.
- Tab "Wawasan AI" yang berisi contoh tetap diganti "Penguasaan Topik" yang dihitung dari jawaban peserta.
- Data panel staf diperbarui saat berpindah halaman, saat kembali ke tab, atau lewat tombol "Perbarui data", tanpa menghapus isian yang belum disimpan.
- Anggota kelas yang ditambah orang lain tidak lagi tertimpa oleh formulir yang sudah lama terbuka.
- **Perlu dicek:** sakelar menu Hasil dan Laporan kini benar-benar membuka dan menutup halaman analitik, juga di server. Role yang sakelarnya mati akan kehilangan halaman itu. Tautan Hasil Ujian, Rekap Nilai, Analisis Butir Soal, dan Import Word ditambahkan.
- Panjang esai, isi soal, jenis dan total unggahan, serta ukuran permintaan dibatasi di server. Sisa penyimpanan tampil di File Manager dan peringatan muncul sebelum penuh. Batas totalnya `UPLOAD_MAX_TOTAL_MB`.
- Galat internal tidak lagi tampil ke pengguna; yang muncul pesan umum dengan kode rujukan untuk log server.
- Jawaban esai pada Lembar Koreksi tampil utuh sebagai teks beserta baris barunya; sebelumnya bagian setelah tanda `<` dapat hilang dari layar. Jawaban yang tersimpan tidak pernah berubah.
- Impor soal Word dan Excel mempertahankan tanda `<` seperti pada `x<y`. Word juga membaca pangkat dan indeks, menampilkan tag seperti `<b>` apa adanya, dan tidak lagi menyimpan judul atau petunjuk di awal dokumen sebagai soal esai. Tanggal pendek Excel dibaca dengan urutan hari/bulan/tahun. Pratinjau menampilkan soal, pilihan, dan pembahasan persis seperti yang akan disimpan. Soal yang diimpor sebelumnya perlu diperiksa bila memuat tanda `<` atau pangkat.
- Rumus yang memuat `<`, `>`, atau pemisah kolom matriks `&` kini tampil sebagai rumus, bukan sebagai galat.
- Daya pembeda hanya dihitung dari peserta yang esainya sudah selesai dinilai dan memerlukan sedikitnya enam peserta. Halaman dan ekspor menyebut jumlah peserta yang belum ikut.
- Dashboard hanya menghitung ujian yang sudah terbit sebagai berlangsung atau mendatang. Draft tetap ada di Paket Ujian.
- Impor soal Excel, Word, dan JSON tersimpan seluruhnya atau tidak sama sekali, menampilkan setiap masalah beserta nomornya, dan tidak menggandakan soal saat diulang. Impor Word kembali membaca pilihan dan kunci jawaban.
- Modul, topik, dan ujian baru langsung tampil dan dapat dipakai tanpa memuat ulang halaman. Admin Jurusan dengan beberapa mata kuliah memilih mata kuliahnya saat membuat ujian.
- Panel staf tetap terbuka normal pada ribuan sesi ujian; salinan soal dan jawaban hanya diambil saat halaman membutuhkannya.
- Membuka panel staf tidak lagi membuat penyimpanan jawaban peserta tertahan belasan detik.
- Kegagalan memuat data panel selalu tampil sebagai galat dengan tombol "Coba lagi", dan pengaturan tidak dapat disimpan pada keadaan itu.
- File tidak dapat dihapus selama pemakaiannya belum diketahui.
- **Migrasi database:** index baru pada opsi jawaban agar membuka file soal tidak menahan server.
- Zona waktu kini dapat dipilih Super Admin di Pengaturan, untuk zona mana pun di dunia termasuk yang mengenal jam musim panas. Semua jam, isian jadwal, dan laporan mengikutinya, apa pun zona komputernya. Jadwal yang sudah dibuat tetap berlangsung pada saat yang sama. Instalasi yang ada memakai WIB.
- Soal, kunci, dan pilihan jawaban dibekukan sejak peserta pertama mulai. Peserta setelah perpanjangan atau susulan menerima soal yang sama walaupun bank soal sudah diubah atau dihapus.
- Jam mulai, jam selesai, dan durasi ujian terbit dapat diubah selama ujian belum mulai; setelah itu waktu hanya dapat ditambah.
- Admin Jurusan dan Super Admin dapat memberi tambahan menit atau jam masuk khusus kepada satu atau beberapa peserta, dengan alasan yang tercatat di audit log.
- Nilai dan kunci ditahan sampai waktu khusus terakhir lewat, dan peringatan muncul bila hasil sudah terbuka sebelum waktu ditambah.
- **Migrasi database:** kolom `Ujian.soalBeku` dan `SesiUjian.tambahanMenit`, serta tabel `WaktuKhusus`. Data lama tidak diubah dan backup lama tetap dapat dipulihkan.
- Nilai terbuka begitu semua peserta selesai, termasuk susulan, tanpa menunggu jam khususnya habis.
- Jam khusus dapat diperbaiki atau dibatalkan selama pesertanya belum mulai, dan ikut bergeser bila jadwal ujian diubah.
- Jawaban yang sudah diganti dari komputer lain tidak lagi tertimpa salinan lama di komputer sebelumnya.
- Nilai yang baru terbuka setelah ujian berakhir tampil tanpa memuat ulang halaman, dan total nilai esai dibulatkan dua desimal.
- Gambar dan audio soal pada hasil dan penilaian tetap terbuka setelah soalnya dihapus dari bank. Analisis butir memakai kunci yang dipakai saat menilai.
- Backup yang memuat token milik pengguna yang sudah dihapus dapat dipulihkan.
- Semua jawaban server membawa CSP, larangan bingkai, nosniff, Referrer-Policy, dan Permissions-Policy; HSTS dapat diaktifkan dengan `ENABLE_HSTS`.
- Aplikasi berjalan sebagai pengguna biasa dengan server Node khusus production; kepemilikan volume lama disesuaikan otomatis oleh Compose.
- **Perlu dicek saat memperbarui:** IP peserta kini diambil dari alamat koneksi. Bila aplikasi berada di belakang proxy, isi `TRUSTED_PROXY_HOPS` (satu nginx: `1`); tanpa itu ujian dengan batas IP menolak peserta. Petunjuknya ada di README.
- Batas percobaan login salah per IP menjadi 60 per 10 menit karena satu lab dapat memakai satu IP. Batas per akun tetap 5.
- Menghentikan server tidak lagi tertahan koneksi yang menganggur, dan kiriman di atas 24 MB ditolak dengan pesan yang jelas.
- Backup kini memuat tahun akademik, semester, dan audit log, serta dapat diunduh dan dipulihkan di atas 32 MiB. Backup lama tetap dapat dipulihkan. Proxy perlu mengizinkan unggahan besar ke `/api/backup`.
- Menyimpan Pengaturan tidak lagi mengubah hak akses role; kedua perubahan dicatat di audit log.
- Mata kuliah yang masih memiliki kelas, modul, topik, atau ujian tidak dapat dihapus, dan jumlahnya disebutkan.
- Kelas hanya terkunci selama ujian yang terbit belum berakhir; anggota selalu dapat ditambah.
- Reset Keseluruhan mempertahankan akun Super Admin yang menjalankannya dan audit log, serta menghapus data akademik dan file unggahan.
- Pesan gagal hapus menyebutkan penyebabnya dan hanya tampil sekali, dan ID yang dihapus dibersihkan dari daftar kelas.
- Impor Excel peserta tidak lagi dapat mengubah akun staf menjadi peserta. Super Admin aktif terakhir tidak dapat dihapus atau dinonaktifkan, dan akun yang masih memiliki ujian atau hasil ujian tidak dapat dihapus.
- Peserta kini dapat melihat, memulai, dan mengumpulkan ujian yang pesertanya hanya dari kelas mata kuliah.
- Jawaban tidak lagi hilang saat koneksi putus: jawaban disimpan ulang otomatis, bertahan setelah halaman dimuat ulang, dan jumlah yang belum tersimpan ditampilkan.
- Perubahan kelas, unit, atau prodi tidak lagi memutus ujian yang sudah dimulai, dan peserta yang sedang mengerjakan tidak dapat dikeluarkan dari kelas.
- Paksa kumpulkan selalu menilai jawaban terakhir yang tersimpan.
- Waktu ujian mengikuti jam server. Ujian yang lewat waktu ditutup dan dinilai otomatis, perpanjangan jadwal menambah waktu semua peserta yang sedang mengerjakan, dan durasi yang melebihi jadwal diberi peringatan.
- Soal dan kunci ujian yang sudah terbit hanya dapat dikoreksi sebelum ujian mulai. Selama ujian berjalan bank soalnya terkunci, dan nilai pilihan ganda tidak pernah dihitung ulang setelah ujian. Perubahan kunci dicatat di audit log beserta kunci lama dan barunya.
- Kunci, pembahasan, dan nilai baru terbuka setelah ujian berakhir dan tidak ada peserta yang masih mengerjakan.
- Ujian yang sudah memiliki hasil peserta tidak dapat dihapus.
- Isi soal dan deskripsi ujian dibersihkan di editor, saat disimpan, diimpor, dan dipulihkan dari backup.
- Data modul, topik, soal, ujian, dan token diperiksa dengan skema ketat; kolom yang tidak dikenal ditolak.
- Poin dan kunci jawaban diperiksa sebelum ujian terbit, dan total nilai dibulatkan dua desimal.
- Dua penilai dapat menilai sesi yang sama tanpa saling menghapus nilai. Penilaian yang sudah berubah ditolak dan nilai terbarunya ditampilkan.
- Nilai esai dibatasi 0 sampai poin soal di server, dan pesan berhasil hanya muncul setelah server menyimpan. Nilai kini disimpan dengan tombol "Simpan Nilai", bukan setiap ketikan.
- Esai tetap muncul dan dapat dinilai walaupun soalnya sudah diubah atau dihapus dari bank soal. Sesi lama yang belum menyimpan salinan soal masih memerlukan soal di bank.
- Jumlah benar dihitung server, dan nilai yang esainya belum dinilai ditandai "Menunggu penilaian" serta tidak dihitung ke rata-rata dan kelulusan.
- Halaman Hak Akses Role kini dapat dibuka; sebelumnya selalu menampilkan daftar pengguna.
- Admin Jurusan dapat menambah dan mengubah modul serta topik pada mata kuliahnya sendiri, dan modul baru tanpa topik tetap terlihat.
- Backup yang memuat pengguna tanpa unit (termasuk admin awal) kini dapat dipulihkan, dan restore atau reset yang berhasil tidak lagi dilaporkan gagal karena sesi ikut terhapus.
- Layar "Sesi ujian dikunci" kembali tampil setelah peserta melewati batas meninggalkan halaman; sebelumnya muncul halaman galat karena data pengguna sudah dikosongkan.
- Preferensi tampilan (jenis font, ukuran font, warna tema) tetap berlaku di sesi browser saat `localStorage` menolak penulisan (kuota penuh atau mode privat): penyimpanan gagal tidak lagi menghentikan pembaruan tampilan; pilihan hanya tidak bertahan setelah halaman dimuat ulang.
- Demo Live Preview memakai jumlah soal aktual per topik, mencakup semua jenis soal serta alat bantu, dan tidak kedaluwarsa. Penyiapan ulang lokal mempertahankan sesi dan jawaban.

- Impor soal Excel memakai topik yang dipilih saat menyimpan, memeriksa hasil setiap penyimpanan, dan mempertahankan baris yang belum tersimpan untuk dicoba ulang. File yang gagal dibaca menghapus preview lama dan menampilkan pesan error.
- Memilih modul tanpa topik di halaman impor soal tidak lagi menghilangkan pemilih modul.
- Baris Excel dengan tipe PG/Multi eksplisit tanpa opsi ditolak, bukan diubah diam-diam menjadi esai.
- Backup memakai kredensial pengguna terbaru dari server khusus super admin; restore menolak backup lama dengan kredensial kosong/tidak valid sebelum mengganti data.

### Security

- Staf hanya menerima token, sesi, dan peserta dari ujian yang seluruhnya dalam cakupannya, dan satu topik tambahan tidak lagi cukup untuk menghapus modulnya. Evaluator tidak dapat menghentikan ujian yang sedang berjalan.
- Gunakan override `effect@3.22.1` untuk `@prisma/config@7.10.1` (celah ReDoS) dan `mysql2@3.27.0` (celah SQL injection). Keduanya paket bawaan CLI Prisma; aplikasi ini tidak memakai MySQL.
- Penyiapan demo wajib memakai `NODE_ENV=development`, URL SQLite lokal absolut, dan konfirmasi path database sebenarnya sebelum Prisma diinisialisasi.
- File bank soal dan petunjuk ujian kini mengikuti cakupan mata kuliah secara konsisten, termasuk saat menyimpan dan mengimpor soal serta untuk salinan soal pada ujian. File yang Anda unggah sendiri dan isi lama tetap dapat dipakai.
- Mengganti password mengakhiri login lama akun itu. Peserta yang sedang ujian cukup masuk lagi dan melanjutkan dengan jawaban yang sudah tersimpan.
- Peserta tidak lagi menerima data pemakai sebelumnya saat memasukkan token bersama.

### Deprecated

### Removed

- Utilitas CSS `.shadow-sleek` dan `.shadow-popover-sleek` serta easing `--ease-bouncy` dihapus karena tidak dipakai lagi; baseline `scripts/ui-baseline.json` kini kosong, sehingga `npm run check:ui` menolak setiap pola lama di `src/**/*.tsx` tanpa pengecualian.
- Tema "Neumorphism" dan pemilihnya di Pengaturan dihapus; antarmuka kini hanya terang dan gelap. Pilihan tema tersimpan di peramban lama diabaikan dan tampilan kembali ke default; pilihan font tetap tersimpan.

## [0.2.3] - 2026-10-14

### Changed
- Upgrade `recharts` ke v3. Tipe props `ChartTooltipContent`/`ChartLegendContent` di `src/components/ui/chart.tsx` disesuaikan dengan API v3; grafik distribusi nilai di Laporan Ujian tetap tampil sama (#221).
- Upgrade toolchain lint ke ESLint 10, `@eslint/js` 10, `eslint-plugin-react-hooks` 7, dan `eslint-plugin-react-refresh` 0.5. Aturan React Compiler dari preset baru tidak diaktifkan karena proyek tidak memakai React Compiler; hanya `rules-of-hooks` dan `exhaustive-deps` yang berlaku seperti sebelumnya (#214, #215, #220).

### Fixed
- `npm install` kembali berjalan: `@eslint/js` 10 sebelumnya membutuhkan ESLint 10 sebagai peer, sementara proyek masih memakai ESLint 9 (#220).
- Kontrak body PR di CI kini juga menerima update Dependabot untuk devDependency (judul `chore(deps-dev): bump ...`), sama seperti `chore(deps)` (#219).

## [0.2.2] - 2026-10-11

### Changed
- Perbarui framework routing TanStack dan plugin ke patch/minor terbaru dalam rentang semver yang telah dinyatakan (#212).

## [0.2.1] - 2026-10-11

### Added

- Fitur perpanjangan waktu tutup paket ujian published melalui aksi server terbatas (`extendJadwalUjianServer`), untuk peserta yang belum memulai sesi. Batas waktu sesi yang sudah berjalan tidak berubah.
- Fitur hapus sesi satuan (`mutateSesiServer` aksi `remove`) dan massal (`deleteAllExamSessionsServer`) di halaman monitoring peserta dan analitik, dengan konfirmasi. Tindakan ini **menghapus permanen** jawaban dan nilai sesi serta klaim token; gunakan hanya bila memang perlu mengulang dari awal.

### Changed

- Batasi pemilihan akses unit peserta menjadi satu mode: per kelas atau per jurusan/prodi; server menolak unit tidak valid dan campuran kedua mode.
- Perbarui shell admin dengan sidebar desktop yang dapat diciutkan menjadi jalur ikon, breadcrumb halaman aktif, dan header putih dengan identitas admin; cegah `aria-current` ganda pada rute bertumpang tindih melalui pencocokan Link yang tepat dan regresi browser pada aplikasi asli.
- Perbarui dependency transitif DOMPurify dari 3.4.15 ke 3.4.16 untuk perbaikan upstream sanitasi `IN_PLACE` dan deklarasi modul, tanpa mengubah allowlist HTML atau kebijakan URI aplikasi (#192).

- Penyederhanaan interaksi daftar paket ujian (`/admin/ujian`): seluruh area baris/kartu paket ujian kini dapat diklik langsung untuk membuka editor (`/admin/ujian/$id`), mendukung pembukaan di tab baru (klik tengah atau Cmd/Ctrl+klik), dengan efek sorot hover pada judul dan ikon, serta tombol aksi sekunder yang tetap terlindungi.
- Perombakan tata letak editor paket ujian (`/admin/ujian/$id`) menjadi 2 kolom terstruktur yang bersih, menyederhanakan konfigurasi waktu dan identitas, mengintegrasikan dialog konfirmasi penghapusan ujian bertema, dan menghilangkan banner peringatan mode berlangsung yang mengganggu.
- Pembersihan antarmuka kotak teks soal esai peserta (`/peserta/ujian/$id/kerjakan`): menghilangkan lapisan gradien neon kabur (*glow blur*) dan latar belakang semi-transparan, beralih ke kontainer kartu solid ergonomis dengan indikator autosave dan penghitung kata serta karakter real-time.
- Navigasi tombol "Kembali" pada halaman daftar peserta ujian (`/admin/ujian/$id/peserta`) kini kembali secara konsisten ke halaman editor paket ujian terkait (`/admin/ujian/$id`).
- Integrasi kalkulator ilmiah pada layar pengerjaan ujian peserta (`/peserta/ujian/$id/kerjakan`): memindahkan kalkulator dari modal popup dialog menjadi tab tersemat (*embedded*) di panel kanan (*right sidebar*) berdampingan dengan navigasi nomor soal, memungkinkan peserta menghitung sambil tetap membaca soal dan memilih jawaban tanpa terhalang backdrop modal.

### Fixed

- Validasi integritas impor Excel soal bank soal (`parseExcelSoalRows`): pencegahan silent error skor 0 permanen akibat kunci jawaban tidak cocok dengan opsi yang tersedia, pencocokan kunci jawaban teks multi-kata terhadap teks opsi, klasifikasi tipe soal esai yang ketat untuk mencegah baris beropsi tanpa kunci menjadi esai, dukungan resolusi semantik kunci jawaban teks/dwibahasa untuk tipe Benar/Salah, ekstraksi kolom `Pembahasan` ke data soal, serta penanganan asynchronous save dengan `soalRepo.flush()` dan state loading pada tombol simpan impor.
- Resolusi status aktif navigasi sidebar admin yang tumpang tindih antara "Struktur Akademik" dan "Kelas Mata Kuliah" (`/admin/akademik/kelas-mata-kuliah`), serta antara "Mahasiswa / Peserta" dan "Pantau Ujian Live" (`/admin/peserta/online`) menggunakan algoritma pencocokan rute paling spesifik (*longest match precedence*) dan status aktif terkontrol pada `SidebarLink`.
- Portal peserta tidak lagi menawarkan melanjutkan sesi saat jadwal ujian atau batas waktu sesinya sudah habis, karena server menolak penyimpanan jawaban setelah tenggat.
- Sinkronisasi korelasi status ujian berlangsung dan selesai antara portal peserta dan ringkasan operasional admin.
- Deteksi perpindahan tab pada halaman ujian peserta (`/peserta/ujian/$id/kerjakan`) kini memiliki toleransi debouncing, membersihkan timer saat unmount, dan mengabaikan respons pelanggaran setelah cleanup/submit guna menghindari *false positive*; alarm buzzer berhenti otomatis setelah 3 detik dan dibersihkan saat berpindah halaman.

### Security
- Perketat CI agar dependency rentan moderate ke atas gagal pada scope `unknown`, runtime, dan development; terima deskripsi update Dependabot standar tanpa melewati gate teknis; jadwalkan update dependency mingguan dan kelompokkan patch/minor tooling terpilih.
- Perbarui KaTeX ke 0.18.2 untuk perbaikan prototype pollution pada settings; konfigurasi renderer aplikasi tetap memakai `trust: false` (#194).
- Perbarui Seroval ke 1.6.9 untuk menghapus advisory runtime critical dan high yang terdeteksi pada dependency graph (#195).
- Perbarui brace-expansion ke 1.1.21 dan 5.0.12 untuk perbaikan denial-of-service dari nested-brace parsing dan ekspansi yang tidak terkendali (#196).
- Perbarui `source-map-js` ke 1.2.2 untuk menutup denial-of-service pada indexed source map (CVE-2026-93749), termasuk pada jalur konsumsi source map di browser (#197).
- Batasi override `argparse` 2.0.1 hanya untuk Mammoth; hapus `sprintf-js` rentan dari lockfile sambil mempertahankan ekstraksi DOCX dan CLI (#208). GHSA-hp3w-g68c-fv3c tidak memiliki rilis `sprintf-js` upstream yang telah ditambal.

### Deprecated

### Removed

## [0.1.3] - 2026-09-17

Patch setelah seed Dockerfile, pembersihan helper exam client, perbaikan crash `process.cwd`, dan bucket penyimpanan manual merapat ke `main`. Ini **bukan** klaim siap produksi.

Yang dikerjakan sejak `v0.1.2`:

- **#150 / #180** — seed demo image tidak memaksa `NODE_ENV=development`; `SEED_DEMO=true` tetap wajib `ADMIN_PASSWORD` (F-11).
- **#151 / #181** — hapus helper client `exam.ts` / `grading.ts`; `recomputeSkor` di `scoring.ts` (F-20).
- **#182** — tunda `process.cwd()` ke resolusi path server agar route authenticated tidak crash saat hydration.
- **#183** — bucket penyimpanan manual (`kategori_bebas`) di drive admin, metadata `bucketId`, filter jurusan/prodi.

Sengaja belum masuk: hop PostgreSQL, lazy snapshot admin/operator, F-02 `npm audit`, F-12 `z.any()`, F-13 mobile lock, F-04/F-05 lifecycle sesi.

### Added

- Tambah bucket penyimpanan manual di `/admin/files` (tipe `kategori_bebas`), metadata `bucketId`, dan sort tanggal (#183).

### Changed

- Hapus helper sesi/penilaian client legacy (`buildSesi`, `findOrCreateSesi`, `gradeSesi`) dan pindahkan `recomputeSkor` ke `scoring.ts` untuk evaluasi/analitik; penilaian otoritatif tetap `gradeAnswers` + `gradeSesiServerSide` (#151, #181).

### Fixed

- Tunda evaluasi `process.cwd()` sampai fungsi server file berjalan; detail error SSR hanya di development dan di-escape (#182).

### Security

- Seed demo di image production tidak lagi memaksa `NODE_ENV=development`; `SEED_DEMO=true` tetap mengisi dataset demo penuh dan mewajibkan `ADMIN_PASSWORD` (#150, #180).

## [0.1.2] - 2026-09-13

Patch setelah sisa F-06, F-10, F-16, F-18, F-21, F-22, dan WAL merapat ke `main`. Ini **bukan** klaim siap produksi.

Yang dikerjakan sejak `v0.1.1`:

- **#154 / #172** — freeze acceptance baseline `v0.1.1` di PRD dan tasks (F-21).
- **#150 / #173** — tolak unggah file tersimpan di atas 10 MB (F-16).
- **#155 / #174** — snapshot mahasiswa tanpa seluruh bank soal (F-06).
- **#159 / #175** — SQLite `WAL` dan `busy_timeout=5000` (bukan hop PostgreSQL).
- **#155 / #176** — kontrak kolom JSON `String` untuk v0.1.x (F-18).
- **#156 / #177** — kunci sesi setelah pindah tab, cabut session, audit tanpa isi jawaban (F-22 / F-24 / F-25).
- **#154 / #178** — smoke Playwright landing publik di CI (F-10).

Sengaja belum masuk saat rilis ini: hop PostgreSQL, lazy snapshot admin/operator, F-02 `npm audit`, F-12 `z.any()`, F-11 seed Dockerfile.

### Added

- Tambahkan smoke Playwright landing publik di CI setelah build (#154, #178).

### Changed

- Catat kontrak kolom JSON `String` untuk v0.1.x; normalisasi ditunda ke migrasi additive (#155, #176).
- Bekukan acceptance baseline `v0.1.1` di PRD dan tasks: yang sudah diterima vs yang sengaja belum masuk (#154, #172).

### Fixed

- Aktifkan SQLite `WAL` dan `busy_timeout=5000` pada Prisma jika `DATABASE_URL` berawalan `file:` (#159, #175).
- Muat snapshot mahasiswa tanpa seluruh bank soal: hanya soal+jawaban yang dirujuk sesi peserta (#155, #174).

### Security

- Catat pindah tab di kerjakan, kunci sesi setelah `maxPindahTab`, cabut session, dan audit tanpa isi jawaban (#156, #177).
- Tolak unggah file tersimpan di atas 10 MB setelah decode, sebelum ditulis ke disk (#150, #173).

### Deprecated

### Removed

## [0.1.1] - 2026-09-13

Patch snapshot setelah antrian audit #150–#156 dan keputusan mesin #159 merapat ke `main`. Ini **bukan** klaim siap produksi.

Yang dikerjakan sejak `v0.1.0`:

- **#153 / #160** — jejak audit, restore/reset satu alur, readiness tanpa membocorkan dependensi, metadata `jurusanId` pada backup.
- **#151 / #163** — dialog konfirmasi admin yang dapat diakses; `aria-label` pada toolbar ikon RichEditor (F-17).
- **#152 / #164** — ambang login gagal 5 percobaan / 10 menit; kuota hanya bertambah setelah gagal (F-03).
- **#150 / #165** — baca file langsung operator ter-scope jurusan dan topik/mata kuliah (F-08).
- **#151 / #166** — rollback cache (dan UI bila belum ada edit baru) segera setelah autosave peserta gagal (F-14).
- **#154 / #167** — ignore `.zed/`, `scratch/`, `data/uploads/`; cabut media lokal yang sempat ter-commit (F-01).
- **#155 / #168** — monitor live menyelesaikan `operatorCanTouchUjian` sekali per ujian unik (F-15).
- **#156 / #169** — batalkan copy/cut/paste/klik kanan di halaman kerjakan bila `blokirShortcut` (F-23).
- **#159 / #170** — README: SQLite single-node sekarang; target berikutnya PostgreSQL, bukan MySQL.

Sengaja belum masuk: snapshot penuh (F-06), normalisasi JSON (F-18), Playwright (F-10), freeze PRD (F-21), alarm/force-logout ujian (F-22/F-24/F-25), hop PostgreSQL, pengukuran WAL, dan beberapa batas upload/audit dependensi.

### Added

### Changed

- Catat keputusan persistensi: SQLite single-node untuk production sekarang; target client/server berikutnya PostgreSQL, bukan MySQL (#159, #170).

### Fixed

- Batalkan copy, cut, paste, dan menu klik kanan di halaman kerjakan saat sesi `sedang` dan `blokirShortcut` aktif (#156, #169).
- Batch pemeriksaan scope operator pada monitor live sekali per ujian unik, bukan per sesi aktif (#155, #168).
- Abaikan `.zed/`, `scratch/`, dan `data/uploads/` di working tree, dan cabut media lokal yang sempat ter-commit (#154, #167).
- Kembalikan potongan sesi cache (dan UI bila belum ada edit baru) segera setelah autosave peserta gagal, tanpa menunggu hydrate penuh (#151, #166).
- Ganti konfirmasi destruktif admin dari `confirm()` native ke dialog bersama yang dapat diakses, dan tambahkan `aria-label` pada toolbar ikon RichEditor (#151, #163).
- Jangan hapus cookie logout bila sesi server gagal dihapus; audit mutation pengguna wajib; baca media tidak diblokir lock restore; cleanup folder restore bersifat best-effort (#153, #160).
- Catat keberhasilan restore/reset dalam transaksi yang sama dan batasi respons readiness publik tanpa detail dependensi (#153, #160).
- Jadikan restore database dan media satu alur yang tervalidasi, menghapus media stale, dan mengembalikan folder lama saat promosi gagal (#153, #160).
- Lindungi mutation audit, token, sesi, pengguna, akademik, modul, dan ujian dengan audit precondition yang eksplisit (#153, #160).

### Security

- Terapkan scope jurusan dan topik/mata kuliah pada pembacaan file langsung operator, sama seperti daftar file dan operasi server lain (#150, #165).
- Batasi login gagal menjadi 5 percobaan per 10 menit dan hanya catat kegagalan, bukan percobaan yang masih dicek atau yang berhasil (#152, #164).
- Pertahankan metadata `jurusanId` saat backup/restore, serialisasi operasi file, dan cadangkan ekstensi `.json` untuk metadata internal (#153, #160).

### Deprecated

### Removed

## [0.1.0] - 2026-09-10

Rilis awal: snapshot bertanda dari `main`, bukan klaim siap produksi. Issue audit #150–#156 masih terbuka.

### Added

- Tambahkan cuplikan layar landing, login, dasbor admin, paket ujian, bank soal, dan portal peserta pada README (#157).
- Tambahkan aturan satu PR aktif per kontributor dan penggunaan CodeRabbit pada head final untuk mengurangi fragmentasi review (#146).
- Tambahkan pilihan font SN Pro atau font sistem serta tema Neumorphism pada halaman Pengaturan admin (diekstrak dari #104).
- Tambahkan pedoman kontribusi, instruksi agen AI, dan template pull request untuk menjaga perubahan tetap fokus, tervalidasi, dan aman.
- Tambahkan gate CI CBT-MAN untuk kontrak PR, hygiene/artifact/branding, integritas generated route tree, dan parity Prisma migration-schema.
- Tingkatkan kalkulator ujian menjadi Kalkulator Ilmiah lengkap dengan fungsi trigonometri, logaritma, eksponensial, faktorial, memori kalkulator, dan unit test komprehensif.
- Tambahkan dukungan Master Token (kode kustom), pengaturan batas waktu kedaluwarsa token (expireAt), opsi penyebaran token ke semua ujian, dan tabel klaim token (TokenClaim).
- Tambahkan opsi `allowNilaiNormal` pada ujian: tabel rujukan nilai normal laboratorium opsional yang dapat dibuka peserta selama ujian (diekstrak dari #119).

### Changed

- Perjelas form pembuatan modul bank soal dan sederhanakan toolbar menjadi search bar saja (#147).
- Perbarui header dan layout editor paket ujian admin agar menggunakan ruang layar lebih luas serta menampilkan ringkasan total soal; tambahkan akses Kelola Token untuk semua status ujian, render nested route token, dan rapikan halaman token (#130).
- Sederhanakan pengelolaan struktur akademik admin menjadi tab Fakultas, Program Studi, dan Kelas/Rombel (diekstrak dari #118).
- Rapikan jarak heading ke navbar, perlebar kontainer halaman peserta/ujian, dan bersihkan mesh gradient berlebih pada portal peserta (diekstrak dari #97).

### Fixed

- Sembunyikan aksi hapus file dari operator karena endpoint penghapusan hanya menerima super admin (#145).
- Jaga polling sesi tetap berjalan saat jawaban berubah, tampilkan status pemulihan saat polling gagal, dan cegah respons spesifik pengguna disimpan oleh cache (#138).
- Kurangi polling ruang ujian peserta menjadi pembacaan status sesi sempit tanpa memuat snapshot seluruh database, dan cegah respons polling stale menurunkan deadline (#137).
- Sinkronkan ulang data kelas setelah mutation server dan gunakan update keanggotaan yang terlindungi agar UI tidak menyimpan state lokal yang stale (#134).
- Tolak `topicSets` legacy yang malformed sebelum remediation menulis data, gunakan ownership topik langsung, dan cegah update penawaran menimpa membership concurrent (#133).
- Perbaiki sintaks nilai arbitrer negatif Tailwind (`translate-y-[-0.5px]`, `top-[-40%]`) agar utilitas CSS ter-generate (diekstrak dari #98).
- Perbaiki label tombol pembuka modal login landing menjadi "Login Peserta" dan render jawaban essay hasil ujian sebagai plain text (diekstrak dari #120).
- Pindahkan inisialisasi pembuatan sesi ujian ke server-side (`createSesiServer`) dan perbaiki stale cache snapshot sebelum navigasi ke ruang ujian peserta.
- Satukan kalkulasi penilaian ujian (gradeAnswers dan gradeSesi) untuk memperhitungkan bobot poinBenar, poinSalah, dan poinKosong secara konsisten di client dan server.

### Security

- Perbarui dependensi sanitizer, import Word, dan build melalui lockfile; gunakan override `deepmerge-ts@8.0.0` khusus `@prisma/config@6.19.3` untuk menutup GHSA-ggr8-5vv4-36mx tanpa mengganti versi Prisma. Override perlu ditinjau ulang ketika Prisma diperbarui; sertakan tes objek melingkar dan pemuatan konfigurasi.
- Wajibkan `ADMIN_PASSWORD` saat seed production agar akun admin tidak dibuat dengan password acak yang tidak dapat dipulihkan operator (#144).
- Sembunyikan kredensial akun demo dari halaman login admin pada build production (#143).
- Hapus endpoint daftar ujian penuh yang tidak digunakan agar tidak menjadi permukaan baca di luar scope operator (#142).
- Perbarui SheetJS ke 0.20.3 untuk menutup prototype pollution dan ReDoS saat membaca file Excel buatan khusus (#141).
- Batasi endpoint daftar modul dan topik untuk pengaturan role hanya kepada super admin (#140).
- Tolak akses operator ketika data scope topik atau mata kuliah rusak atau bukan array string, alih-alih memperlakukannya sebagai akses tanpa batas.
- Tutup bypass status published melalui upsert, samakan otorisasi peserta pada fetch/file/snapshot, redaksi metadata nilai server-side, dan batasi submit terlambat dengan grace period.
- Kunci perubahan kelas mata kuliah setelah ujian dipublikasikan/berjalan, serta jaga sinkronisasi kepemilikan mata kuliah antara modul dan topik.

- Batasi autosave dan submit peserta ke mutation jawaban khusus yang memvalidasi sesi, soal, dan opsi dari database serta menolak full-record session upsert.
- Terapkan validasi Zod discriminated union dan pemeriksaan integritas relasi sebelum penghapusan data induk akademik untuk mencegah orphaned records dan eksploitasi payload.
- Terapkan penegakan otorisasi server lengkap pada pembuatan sesi ujian (validasi kepesertaan, jadwal, rentang IP, dan token claim).
- Terapkan validasi klaim token atomik di sisi server menggunakan model TokenClaim untuk memastikan token yang dapat digunakan kembali tetap terikat aman pada otorisasi sesi.
- Terapkan penilaian otoritatif di sisi server saat pengumpulan ujian dan tutup celah race condition (TOCTOU) agar autosave tidak menimpa sesi yang telah diselesaikan pengawas.
- Redaksi kunci jawaban (`benar`) dan `pembahasan` dari snapshot peserta serta akses file pembahasan sampai sesi selesai dan ujian mempublikasikan detail hasil; persempit DTO jadwal ujian publik di landing page (temuan review #120).
- Perketat scope update paket ujian, pisahkan snapshot soal per sesi, dan tolak overwrite anggota kelas dari state klien yang stale (#132).

### Deprecated

### Removed

## Catatan pemeliharaan

- Tambahkan item ke **Unreleased** bila perubahan memengaruhi pengguna, administrator, keamanan, data/migrasi, atau cara kontributor menjalankan proyek.
- Gunakan kalimat singkat, berorientasi dampak, dan sertakan nomor PR/issue bila tersedia: `- Perbaiki ... (#123)`.
- Jangan mencatat formatting/refactor internal murni kecuali perilaku atau risiko operasional ikut berubah.
- Saat membuat rilis, pindahkan item `Unreleased` ke heading versi bertanggal, misalnya `## [1.2.0] - 2026-08-09`.

[Unreleased]: https://github.com/mannnrachman/cbt-man/compare/v0.2.3...HEAD
[0.2.3]: https://github.com/mannnrachman/cbt-man/compare/v0.2.2...v0.2.3
[0.2.2]: https://github.com/mannnrachman/cbt-man/compare/v0.2.1...v0.2.2
[0.2.1]: https://github.com/mannnrachman/cbt-man/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/mannnrachman/cbt-man/compare/v0.1.3...v0.2.0
[0.1.3]: https://github.com/mannnrachman/cbt-man/releases/tag/v0.1.3
[0.1.2]: https://github.com/mannnrachman/cbt-man/releases/tag/v0.1.2
[0.1.1]: https://github.com/mannnrachman/cbt-man/releases/tag/v0.1.1
[0.1.0]: https://github.com/mannnrachman/cbt-man/releases/tag/v0.1.0
