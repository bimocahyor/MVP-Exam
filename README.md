# ExamGuard — Platform Ujian Daring Dua Peran

ExamGuard menyediakan portal Admin dan Peserta. Admin dapat mengelola mahasiswa, bank soal, ujian, room, jadwal, penugasan, jawaban, hasil, penilaian manual, umpan balik, dan ekspor CSV. Peserta hanya melihat ujian yang ditugaskan kepada akunnya.

## Hosting gratis

Deployment sasaran adalah **Cloudflare Workers Free + SQLite-backed Durable Objects**. Database Durable Objects bersifat persisten dan tidak bergantung pada filesystem sementara. Kuota SQLite Free adalah 5 GB total per akun; sasaran 2 GB berada di bawah kuota itu. Kuota harian utama: 100.000 request Worker per akun, 5 juta baris SQL dibaca, dan 100.000 baris SQL ditulis untuk SQLite Durable Objects. Kuota bukan tanpa batas; operasi dapat ditolak ketika batas gratis terlampaui.

Dokumentasi resmi:
- https://developers.cloudflare.com/durable-objects/platform/pricing/
- https://developers.cloudflare.com/durable-objects/platform/limits/

## Akun admin

- Username: `cassruinsgd`
- Password: dikelola sebagai secret `EXAMGUARD_ADMIN_PASSWORD` di GitHub Actions dan dipasang ke Worker sebagai `ADMIN_PASSWORD`.
- Jangan menyimpan password, API token, atau kredensial peserta di source code atau commit.

Akun admin dibuat saat database pertama kali diinisialisasi. Pastikan ketiga GitHub Secrets di bagian deployment sudah tersedia sebelum menjalankan workflow.

## Siapkan dan deploy

### 1. Akun Cloudflare Free

1. Masuk/buat akun di https://dash.cloudflare.com/.
2. Tetap gunakan paket Workers **Free**. Jangan mengaktifkan paket berbayar.
3. Catat Account ID dari halaman Overview akun Cloudflare.
4. Buat Account API Token khusus deployment. Pada izin Cloudflare, pilih **Workers → Admin** pada cakupan produk/account (bukan hanya Editor atau akses ke satu Worker tertentu, karena Worker baru perlu dibuat). Jangan menggunakan Global API Key. Token hanya disimpan sebagai GitHub Secret.

### 2. Simpan tiga GitHub Actions Secrets

Di repository ini, buka **Settings → Secrets and variables → Actions → New repository secret**, lalu tambahkan:

| Nama secret | Isi |
|---|---|
| `CLOUDFLARE_API_TOKEN` | API Token Cloudflare |
| `CLOUDFLARE_ACCOUNT_ID` | Account ID Cloudflare |
| `EXAMGUARD_ADMIN_PASSWORD` | Password admin yang ingin dipakai (minimal 10 karakter) |

Masukkan token dan password langsung ke kolom Secret. Jangan kirimkan ke chat, jangan buat file .env yang di-commit, dan jangan menaruhnya pada issue publik.

### 3. Jalankan workflow

1. Buka tab **Actions** pada repository.
2. Pilih **Deploy ExamGuard to Cloudflare**.
3. Pilih **Run workflow** pada branch `main`.
4. Workflow akan memeriksa SHA-256 source bundle, memvalidasi kode, deploy Worker dan frontend, memasang password admin sebagai Cloudflare Secret, kemudian menguji API dan login admin.
5. Deployment dinyatakan siap hanya jika seluruh langkah sukses.

## Portal setelah deployment

Worker menyajikan UI dan API pada satu domain:

- Peserta: `https://examguard-platform.<subdomain-cloudflare>.workers.dev/`
- Admin: `https://examguard-platform.<subdomain-cloudflare>.workers.dev/admin.html`
- Health check: `https://examguard-platform.<subdomain-cloudflare>.workers.dev/api/health`
- Alternatif GitHub Pages: `https://bimocahyor.github.io/MVP-Exam/` dan `https://bimocahyor.github.io/MVP-Exam/admin.html`

Ganti subdomain dengan URL aktual yang dicetak workflow. Setelah API dan login admin lolos pemeriksaan, workflow otomatis mengisi alamat API Cloudflare pada konfigurasi GitHub Pages dan menjalankan ulang deployment Pages. Jadi kedua alamat portal dapat menggunakan database backend yang sama.

## Alur penggunaan admin

1. Login dengan username `cassruinsgd` dan password dari Secret.
2. Tambahkan peserta satu per satu atau impor CSV.
3. Buat paket ujian, pertanyaan, opsi, kunci jawaban, dan bobot nilai di **Bank soal & ujian**.
4. Buat **Room ujian**, tetapkan jadwal, durasi, paket soal, dan peserta yang berhak masuk.
5. Buka room ketika ujian siap.
6. Periksa jawaban peserta di **Hasil & penilaian**, berikan nilai manual atau umpan balik, lalu ekspor CSV untuk Google Sheets.

## Kapasitas, cadangan, dan pengawasan

- Cloudflare Free menyediakan hingga 5 GB penyimpanan SQLite Durable Objects per akun. Batas ini mencukupi target penggunaan 2 GB, tetapi kuota akun dapat dipakai bersama oleh produk lain. Request API tetap mengikuti batas 100.000 per hari; file static yang disajikan dari assets tidak termasuk hitungan request Worker ketika memenuhi ketentuan Cloudflare.
- Pantau pemakaian request, durasi komputasi, baris SQL, dan ukuran storage dari dashboard Cloudflare.
- Ekspor hasil ujian secara berkala dan simpan backup di tempat terpisah. Batas gratis bukan pengganti prosedur backup.
- Heartbeat, fullscreen, dan perubahan visibilitas halaman adalah indikator yang dapat dicatat, bukan bukti pasti kecurangan atau penguncian perangkat.
- CSV bisa dibuka di Google Sheets; sinkronisasi langsung melalui Google Sheets API belum diaktifkan.
- Uji login, penugasan room, autosave jawaban, timer, hasil, reset, penilaian, dan ekspor sebelum ujian resmi.

## Pengembangan lokal

```bash
npm install
npm run dev
```

Validasi bundel:

```bash
npm run check
```

Source backend, adapter SQLite Durable Objects, konfigurasi Wrangler, dan frontend lengkap berada di root setelah workflow mengekstrak source archive. Jangan pernah commit file secret lokal.
