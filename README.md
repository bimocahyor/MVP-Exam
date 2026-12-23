# ExamGuard — Platform Ujian Daring

ExamGuard memiliki dua peran pengguna: **Admin** dan **Peserta**. Frontend statis di-host melalui GitHub Pages, sedangkan API dan database berjalan pada backend Node.js terpisah.

## Fitur per peran

### Peserta
- Login menggunakan NIM/kode mahasiswa dan kata sandi yang dibuat admin.
- Melihat room ujian yang ditugaskan kepada akun tersebut.
- Mengerjakan soal pilihan ganda dengan timer, navigasi soal, penyimpanan jawaban, dan permintaan fullscreen.
- Mendapat pencatatan indikasi pelanggaran sesuai aturan room.
- Melihat riwayat skor otomatis, nilai akhir dari admin, serta catatan/umpan balik.

### Admin
- Login admin dengan kredensial dari environment hosting.
- Dashboard ringkasan mahasiswa, paket ujian, room, sesi, dan hasil yang menunggu penilaian.
- Membuat/mengubah paket ujian pilihan ganda, opsi jawaban, dan kunci jawaban.
- Menambah/memperbarui mahasiswa satu per satu atau impor CSV hingga 500 baris; membuat kata sandi awal otomatis, memberi tag/penanda, menonaktifkan akun, dan reset kata sandi.
- Membuat room, mengatur jadwal dan durasi, memilih mahasiswa yang ditugaskan, lalu membuka/menutup room.
- Melihat seluruh hasil, meninjau jawaban dan kunci, memberi nilai akhir manual dan catatan, serta membuka ulang sesi tanpa menghapus riwayat percobaan lama.
- Mengunduh rekap CSV yang dapat dibuka atau diimpor ke Google Sheets.

## Susunan source code

Arsip source versi 2 berada di `source/v2/` dalam beberapa potongan Base64. Workflow Pages dan blueprint Render merekonstruksi arsip yang sama saat build.

Ekstrak manual:

```bash
cat source/v2/*.b64 | tr -d '\\n' | base64 --decode > examguard-v2.zip
unzip examguard-v2.zip
```

Setelah diekstrak, folder `ExamGuard-Update/` berisi `frontend/`, `backend/`, `render.yaml`, dan dokumentasi pengembangan.

## 1. Publikasi frontend — GitHub Pages

1. Buka **Settings → Pages** pada repository ini.
2. Pada **Build and deployment → Source**, pilih **GitHub Actions** dan simpan. Ini pengaturan satu kali oleh pemilik repository.
3. Workflow akan merekonstruksi source package dan menerbitkan folder frontend setiap ada push ke branch `main`.
4. URL peserta: `https://bimocahyor.github.io/MVP-Exam/`
5. URL admin: `https://bimocahyor.github.io/MVP-Exam/admin.html`

## 2. Publikasi backend — Render

GitHub Pages hanya meng-host frontend statis. Untuk menjalankan API dan database:

1. Buat **Blueprint** di Render dari repository ini menggunakan `render.yaml` pada root.
2. Atur `ADMIN_PASSWORD` menjadi kata sandi unik minimal 10 karakter. Username awal adalah `admin`.
3. Blueprint menyiapkan persistent disk pada `/var/data` untuk SQLite.
4. Setelah Web Service berstatus live, verifikasi `https://NAMA-SERVICE.onrender.com/api/health` menghasilkan `ok: true`.
5. Buka file root `examguard-config.js`, isi `API_BASE_URL` dengan URL HTTPS backend, lalu commit. Workflow menyalin konfigurasi itu ke frontend saat build.
6. Periksa tab **Actions** sampai deploy Pages sukses.

Jangan menghapus persistent disk setelah ujian digunakan karena database menyimpan akun, room, jawaban, pelanggaran, dan nilai.

## 3. Penggunaan awal

1. Login ke `/admin.html` dengan username `admin` dan kata sandi `ADMIN_PASSWORD` dari Render.
2. Pada **Data mahasiswa**, tambahkan mahasiswa atau impor CSV. Format kolom yang didukung:

```csv
studentCode,studentName,password,tags
231234001,Andi Pratama,rahasia123,Kelas A;Reguler
231234002,Siti Rahma,,Kelas A
```

Jika kolom password kosong, sistem membuat kata sandi acak dan menampilkannya setelah penyimpanan. Sampaikan kredensial melalui kanal privat. Ekspor roster tidak menyertakan password.

3. Pada **Bank soal & ujian**, buat paket ujian pilihan ganda dan tentukan kunci jawaban.
4. Pada **Room ujian**, pilih paket, jadwal, durasi, serta mahasiswa yang ditugaskan.
5. Tekan **Buka** pada room ketika ujian siap. Peserta login ke halaman utama dan mengerjakan room yang tersedia pada akunnya.
6. Pada **Hasil & penilaian**, tinjau jawaban, beri nilai akhir dan catatan, atau unduh CSV untuk Google Sheets.

## 4. API utama

- Auth: `POST /api/auth/login`, `GET /api/auth/me`, `POST /api/auth/logout`
- Peserta: `GET /api/student/rooms`, `GET /api/student/results`, `POST /api/rooms/:roomCode/start`
- Admin: CRUD ujian; roster mahasiswa dan impor bulk; manajemen room; hasil, rincian jawaban, penilaian manual, dan ekspor CSV.

Semua endpoint admin membutuhkan token Admin. Endpoint sesi mewajibkan token peserta pemilik sesi. Password di-hash dengan scrypt; token acak disimpan dalam bentuk hash.

## 5. Pengawasan dan batasan perangkat

Fullscreen, perubahan visibilitas halaman, dan heartbeat adalah indikator pelanggaran, bukan bukti pasti kecurangan. Browser website biasa tidak dapat memblokir semua aplikasi, tombol Home, notifikasi, screenshot, atau mematikan perangkat. Putus internet juga dapat terlihat sama seperti browser ditutup. Untuk ujian berisiko tinggi, gunakan Safe Exam Browser atau kiosk/MDM yang dikelola institusi dan sediakan proses peninjauan manual untuk gangguan teknis.

## Pengembangan lokal

Persyaratan Node.js 20+.

```bash
cd ExamGuard-Update/backend
npm install
cp .env.example .env
# atur ADMIN_PASSWORD dan FRONTEND_ORIGIN di .env
npm start
```

Sajikan folder `ExamGuard-Update/frontend` melalui server HTTP statis, misalnya `python -m http.server 5500`. Atur `API_BASE_URL` pada `frontend/config.js` ke `http://localhost:3000`. Jangan gunakan mode tanpa backend untuk ujian resmi.
