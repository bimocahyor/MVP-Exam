# ExamGuard — MVP Ujian Daring

ExamGuard adalah prototipe ujian daring: frontend statis dipublikasikan melalui GitHub Pages, sedangkan REST API Node.js dijalankan pada hosting backend terpisah.

## Fitur
- Identitas peserta, kode akses, soal pilihan ganda, navigasi soal, timer, dan penyimpanan jawaban.
- Pencatatan indikasi pelanggaran: keluar fullscreen, halaman tidak aktif, dan heartbeat terputus.
- Tiga kali pelanggaran menghentikan sesi; mode bawaan backend memblokir peserta selama 60 menit.
- Mode alternatif mengurangi poin pada setiap pelanggaran.
- Endpoint administrasi dasar untuk melihat hasil dan mengatur sesi.

## Batas pengawasan
Browser tidak dapat mengunci seluruh perangkat atau mencegah pengguna menekan Home, membuka aplikasi lain, melihat notifikasi, mematikan perangkat, atau menghentikan browser. Website hanya meminta fullscreen dan mencatat sebagian perubahan visibilitas/fokus. Heartbeat terputus juga tidak dapat membedakan perangkat mati, browser ditutup, atau internet terputus. Untuk ujian resmi, gunakan Safe Exam Browser pada perangkat yang didukung atau kiosk mode/MDM institusi, serta sediakan prosedur keberatan dan pemulihan gangguan jaringan.

## Penyimpanan source code
Paket proyek saat ini disimpan sebagai arsip ZIP terkompresi yang dibagi menjadi file teks Base64 di `source/chunks/`. Workflow GitHub Pages dan Blueprint Render merekonstruksi arsip itu saat build. Untuk mengekstrak secara manual:

```bash
cat source/chunks/*.b64 | tr -d '\n' | base64 --decode > examguard-source.zip
unzip examguard-source.zip
```

Setelah diekstrak, struktur proyek aslinya berada di folder `examguard-github-pages/`:
- `.github/workflows/pages.yml`: contoh workflow Pages di dalam paket.
- `frontend/`: HTML, CSS, JavaScript peserta.
- `backend/`: REST API Node.js dan konfigurasi contoh Render.

## Publikasi frontend (GitHub Pages)
1. Buka **Settings → Pages** pada repository, lalu pada **Build and deployment → Source** pilih **GitHub Actions** dan simpan. Pengaturan awal ini perlu dilakukan satu kali oleh pemilik repository.
2. Setelah itu, workflow otomatis merekonstruksi arsip dan menerbitkan folder `frontend/` setiap ada push ke `main`.
3. URL proyek biasanya `https://bimocahyor.github.io/MVP-Exam/`.
4. Pantau tab **Actions**. Situs baru aktif setelah workflow selesai dengan status sukses.

## Publikasi backend (Render)
GitHub Pages hanya meng-host frontend. Untuk API:
1. Buat Web Service/Blueprint baru di Render dari repository ini, lalu gunakan `render.yaml` pada root repository.
2. Isi environment variables rahasia `EXAM_ACCESS_CODE` dan `ADMIN_KEY`. `FRONTEND_ORIGIN` telah diarahkan ke `https://bimocahyor.github.io`.
3. Pastikan persistent disk terpasang di `/var/data` agar database SQLite bertahan saat restart/deploy.
4. Setelah backend aktif, ubah `API_BASE_URL` pada file root `examguard-config.js` menjadi URL backend produksi, lalu commit. Workflow otomatis menyalin konfigurasi ini ke frontend saat build.
5. Verifikasi endpoint `/api/health` sebelum membuka ujian untuk peserta.

## Pengembangan lokal
Persyaratan: Node.js 20+.

```bash
cd examguard-github-pages/backend
npm install
cp .env.example .env
npm start
```

Atur `FRONTEND_ORIGIN` di `.env` sesuai alamat frontend lokal. Sajikan folder `examguard-github-pages/frontend` melalui server HTTP statis, misalnya `python -m http.server 5500`.

**Jangan gunakan mode demo browser untuk ujian resmi.** Jika `API_BASE_URL` kosong, data hanya tersimpan di browser peserta dan dapat diubah atau dihapus melalui browser. Isi URL backend produksi sebelum penggunaan resmi.
