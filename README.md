# ExamGuard — MVP Ujian Daring

ExamGuard adalah prototipe ujian daring dengan frontend statis (GitHub Pages) dan REST API Node.js terpisah.

## Fitur
- Identitas peserta, kode akses, daftar soal pilihan ganda, navigasi soal, timer, dan penyimpanan jawaban.
- Pencatatan indikasi pelanggaran: keluar fullscreen, tab/halaman tidak aktif, dan heartbeat terputus.
- Tiga kali pelanggaran memicu penghentian sesi; mode bawaan backend memblokir peserta selama 60 menit.
- Mode alternatif mengurangi poin per pelanggaran.
- Endpoint administrasi dasar untuk melihat hasil dan mengatur sesi.

## Penting tentang pengawasan
Browser tidak dapat mengunci seluruh perangkat atau mencegah pengguna menekan Home, membuka aplikasi lain, melihat notifikasi, mematikan perangkat, atau menghentikan browser. Aplikasi hanya dapat meminta fullscreen dan mencatat sebagian perubahan visibilitas/fokus. Heartbeat yang terputus juga tidak dapat membedakan perangkat mati, browser ditutup, atau internet terputus. Untuk ujian resmi, gunakan Safe Exam Browser pada perangkat yang didukung atau kiosk mode/MDM institusi, serta sediakan prosedur keberatan dan pemulihan jika terjadi gangguan jaringan.

## Struktur
```text
.github/workflows/pages.yml  # Deploy folder frontend ke GitHub Pages
frontend/                    # HTML, CSS, JavaScript untuk peserta
backend/                     # Node.js REST API dan konfigurasi Render
README.md
```

## Publikasi frontend (GitHub Pages)
1. Buka **Settings → Pages** pada repository ini.
2. Pilih **GitHub Actions** sebagai Build and deployment source.
3. Workflow akan menerbitkan isi folder `frontend/` setiap ada push ke branch `main`.
4. URL situs biasanya `https://bimocahyor.github.io/MVP-Exam/`.

## Publikasi backend (Render)
GitHub Pages hanya menjalankan frontend statis. Untuk API:
1. Buat Web Service baru di Render dari repository ini.
2. Gunakan Blueprint file `backend/render.yaml` (atau sesuaikan root directory menjadi `backend`).
3. Atur environment variables rahasia: `EXAM_ACCESS_CODE`, `FRONTEND_ORIGIN`, dan `ADMIN_KEY`.
4. Pastikan persistent disk terpasang di `/var/data` agar database SQLite tidak hilang saat deploy/restart.
5. Setelah backend aktif, isi `frontend/config.js` dengan URL API produksi pada `API_BASE_URL`, lalu commit perubahan.

## Pengembangan lokal
Persyaratan: Node.js 20+.
```bash
cd backend
npm install
cp .env.example .env
npm start
```
Atur nilai `FRONTEND_ORIGIN` di `.env` sesuai alamat frontend lokal. Untuk menjalankan frontend, sajikan folder `frontend/` melalui server HTTP statis (misalnya `python -m http.server 5500` dari folder frontend).

**Jangan gunakan mode demo browser untuk ujian resmi.** Jika `API_BASE_URL` kosong, data hanya tersimpan di browser peserta dan tidak aman sebagai sumber nilai resmi. Isi URL backend produksi sebelum digunakan.
