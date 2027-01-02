# CBT-MAN

![License: MIT](https://img.shields.io/badge/license-MIT-green)
![Status](https://img.shields.io/badge/status-active-2ea44f)

**CBT-MAN** adalah aplikasi **Computer-Based Test (CBT)** untuk dunia pendidikan, dibangun dengan **TanStack Start, React, TypeScript, Prisma, dan SQLite**.

> Didedikasikan untuk pendidikan. Open source under lisensi MIT.

## Tampilan

Cuplikan dari data demo lokal. Gambar memakai tautan relatif sesuai [sintaks gambar GitHub](https://docs.github.com/en/get-started/writing-on-github/getting-started-with-writing-and-formatting-on-github/basic-writing-and-formatting-syntax#images).

| Landing | Login peserta |
| --- | --- |
| ![Jadwal ujian hari ini di halaman depan CBT-MAN](docs/screenshots/01-landing.png) | ![Modal login peserta](docs/screenshots/02-login-peserta.png) |
| **Login staf** | **Dasbor admin** |
| ![Halaman login staf CBT-MAN](docs/screenshots/03-login-admin.png) | ![Dasbor admin dengan ringkasan ujian dan daftar tugas penilaian](docs/screenshots/04-admin-dashboard.png) |
| **Paket ujian** | **Bank soal** |
| ![Daftar paket ujian dengan filter status dan tombol untuk memantau peserta](docs/screenshots/05-admin-ujian.png) | ![Bank soal admin dengan modul Algoritma, Basis Data, dan Pemrograman Web](docs/screenshots/06-admin-modul.png) |

![Portal peserta dengan daftar ujian yang dapat dikerjakan](docs/screenshots/07-peserta-portal.png)

---

## Kapabilitas

- Bank soal terstruktur: `Modul → Topik → Soal`
- Tipe soal: pilihan ganda, ganda benar, benar/salah, essay
- Konfigurasi ujian: durasi, penilaian, token, grup peserta, pengacakan, mode fullscreen, deteksi pindah tab
- Sesi peserta dengan status: belum mulai, berlangsung, selesai, kadaluarsa
- Penilaian essay manual untuk admin/operator
- Hasil, evaluasi, laporan, peringkat, dan monitoring peserta
- Persistensi SQLite via Prisma

## Teknologi

**Frontend:** TanStack Start, React 19, TypeScript, Tailwind CSS 4, Radix UI, Zustand
**Backend & DB:** Prisma, SQLite, TanStack server functions
**Tooling:** Vite, ESLint, Prettier, Node test runner

## Persistensi

Production saat ini memakai **SQLite single-node** (volume Compose, `DATABASE_URL=file:/app/data/cbt.db`). Runtime Prisma mengaktifkan `PRAGMA journal_mode=WAL` dan `PRAGMA busy_timeout=5000` pada URL `file:`.

Jika kelak meninggalkan SQLite (HA, lebih dari satu replica, atau database jaringan), target client/server adalah **PostgreSQL saja**, bukan MySQL. Alasan: Prisma native arrays, `jsonb`, dan MVCC sesuai pola tulis ujian.

Jangan ganti `provider` sekarang — belum ada bukti concurrent-write / `SQLITE_BUSY`. Normalisasi kolom JSON adalah pekerjaan terpisah (#155).

### Kolom JSON String (v0.1.x)

Untuk v0.1.x kolom berikut tetap `String` berisi JSON, bukan relasi atau tipe Prisma `Json`: scope pengguna (`User.allowedTopikIds`, `User.mataKuliahIds`), `Ujian.topicSets`, serta `SesiUjian.jawaban` / `soalSnapshot`. Normalisasi ke tabel join atau `Json` adalah PR migrasi additive kemudian (F-18 / #155), bukan slice ini. `docs/tasks.md` Fase 3 tetap unchecked sampai PR itu.

## Memulai

```bash
npm install
npm run prisma:migrate    # jalankan migrasi
npm run prisma:seed       # isi data demo
npm run dev               # mode pengembangan
```

### Verifikasi

```bash
npm run lint
npm run typecheck
npm run test:unit
npm run build
```

## Deployment Docker

```bash
docker compose up -d --build
```

Image hanya berisi hasil build, dependency production, dan migrasi. Aplikasi berjalan sebagai pengguna `node` (UID 1000) lewat `server.mjs` pada port 8080. `npm run preview` hanya untuk uji lokal dan E2E.

### Memperbarui dari versi yang berjalan sebagai root

Volume lama berisi file milik root. Layanan `izin-data` di `compose.yaml` mengubah pemiliknya pada setiap `up`, sebelum aplikasi dimulai. Hentikan versi lama lebih dulu agar tidak membuat file root baru, lalu cadangkan volumenya:

```bash
docker compose stop
docker run --rm --volumes-from cbt-man -v "$PWD:/backup" node:24-bookworm-slim tar czf /backup/cbt-data.tgz -C /app/data .
docker compose up -d --build
```

Tanpa Compose, jalankan sekali `docker run --rm -v <volume>:/app/data node:24-bookworm-slim chown -Rh node:node /app/data`. Bila terlewat, migrasi berhenti dengan galat `disk I/O error`. Kembali ke image lama tidak memerlukan perubahan pemilik.

### IP peserta di balik proxy

Batas IP ujian, batas percobaan login, dan audit log memakai satu sumber IP yang diatur `TRUSTED_PROXY_HOPS`:

| Nilai | IP yang dipakai |
|---|---|
| `0` (default) | Alamat koneksi; `X-Forwarded-For` diabaikan |
| `N` | Entri ke-N dari kanan pada `X-Forwarded-For`; bila entri kurang, IP dianggap tidak dikenal dan ujian dengan batas IP ditolak |

Isi dengan jumlah proxy di depan aplikasi yang menulis `X-Forwarded-For` (satu nginx: `1`; CDN lalu nginx: `2`). Untuk memastikan, login lalu buka **Audit Log** dan lihat `ip` pada `auth.login`:

- sama dengan IP komputer Anda menurut jaringan kampus: benar;
- IP proxy atau gateway Docker (misalnya `172.x.x.x`): nilai terlalu kecil;
- `unknown`: nilai terlalu besar, atau proxy tidak mengirim `X-Forwarded-For`.

Jangan menaikkan nilai melebihi jumlah proxy, dan pastikan port aplikasi hanya dapat dibuka oleh proxy. Dalam kedua keadaan itu peserta dapat memalsukan IP.

Proxy juga harus meneruskan `Host` asli (nginx: `proxy_set_header Host $host;`); tanpa itu pemulihan backup ditolak (403).

Satu ruangan dapat keluar lewat satu IP yang sama (NAT). Batas IP ujian hanya membuktikan jaringan, bukan komputer atau orangnya, dan batas percobaan login per IP berlaku untuk seluruh ruangan itu.

### Header keamanan

Semua jawaban membawa CSP, larangan bingkai, `nosniff`, `Referrer-Policy`, dan `Permissions-Policy`. Proxy tidak perlu menambahkannya lagi. Script inline hanya berjalan dengan nonce per permintaan. CSP masih mengizinkan style inline (dibutuhkan rumus dan komponen UI) dan gambar dari situs `https` mana pun (logo dan gambar soal boleh berupa tautan).

Isi `ENABLE_HSTS=true` bila HTTPS berakhir di proxy depan dan domain tidak akan kembali ke HTTP.

## Akun Demo

> Akun berikut hanya untuk development/demo. Pada production dengan database kosong, set
> `ADMIN_PASSWORD` sebelum aplikasi dimulai; proses seed akan berhenti bila nilainya kosong.

| Peran | Username | Password |
|-------|----------|----------|
| Admin | `admin` | `admin123` |
| Operator | `operator1` | `operator123` |
| Guru | `guru_mtk` | `guru123` |
| Peserta | `alif.mahendra` | `peserta123` |

> Lihat `src/lib/server/db/seed-shared.mjs` untuk daftar lengkap.

Demo Live Preview tersedia pada seed development/demo dengan semua jenis soal,
kalkulator, dan tabel nilai normal. Untuk menyiapkan atau memperbaikinya pada
**database lokal yang sudah berisi data**, jalankan:

```bash
# Periksa bahwa path ini benar-benar berisi data development/demo.
NODE_ENV=development DATABASE_URL="file:$(pwd)/prisma/dev.db" \
  node scripts/prepare-live-preview-demo.mjs \
  --confirm-database "$(realpath prisma/dev.db)"
```

Script menolak environment selain `development`, URL relatif/remote, dan
konfirmasi yang tidak cocok dengan path database sebenarnya. `DATABASE_URL`
wajib diberikan secara eksplisit; script tidak mengandalkan `.env`. Pastikan
sendiri file yang dikonfirmasi bukan database production: path lokal dan
`NODE_ENV` tidak membuktikan isi database aman untuk demo.

> **Peringatan:** penyiapan ini memakai **seluruh** baris `soal` di database
> target. Soal privat atau belum dipublikasikan di database itu akan dapat
> dikerjakan oleh peserta demo. Jalankan hanya pada database yang seluruh isi
> bank soalnya boleh dilihat peserta demo.

Perintah ini memakai bank soal yang tersedia dan unit peserta aktif, tanpa
menghapus sesi atau jawaban. Paket tidak memiliki batas tanggal; setiap sesi
berdurasi 180 menit. Untuk mencoba ulang setelah selesai, reset sesi melalui
admin. Jalankan ulang penyiapan bila isi bank soal atau unit peserta berubah.
Jangan menjalankan seed ulang pada database berisi data yang ingin dipertahankan.

## Struktur Proyek

```
prisma/              Skema & seeder database
src/components/      Komponen UI
src/lib/cbt/         Tipe, repo, auth, logika ujian
src/lib/server/      Server functions, DB, seed
src/routes/          Rute berbasis file (TanStack Start)
```

## Lisensi

Lisensi **MIT** — bebas digunakan, dimodifikasi, dan didistribusikan, termasuk untuk keperluan komersial, asal menyertakan notice lisensi.

Lihat [`LICENSE`](./LICENSE) untuk teks lengkap.

## Kontribusi

Baca [`CONTRIBUTING.md`](./CONTRIBUTING.md). Kontribusi yang meningkatkan kualitas dan keamanan dipersilakan.
