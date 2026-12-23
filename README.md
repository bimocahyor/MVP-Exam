# ExamGuard — Ujian Daring Dua Peran

Paket pembaruan **ExamGuard-Update.zip** menyediakan dua portal: peserta dan admin. Repository ini perlu diisi dengan isi folder `ExamGuard-Update/` dari ZIP tersebut sebelum workflow deployment dapat membangun website.

## Fitur

### Peserta
- Login dengan NIM dan kata sandi yang dibuat admin.
- Melihat room yang ditugaskan kepadanya.
- Mengerjakan soal pilihan ganda dengan timer, navigasi, penyimpanan jawaban, dan permintaan fullscreen.
- Mendapat pencatatan indikasi pelanggaran dan dapat melihat hasil serta umpan balik miliknya.

### Admin
- Login admin.
- Membuat dan mengedit bank soal pilihan ganda beserta kunci jawaban.
- Menambah mahasiswa satu per satu atau impor CSV, mengatur tag/penanda, menonaktifkan akun, dan reset kata sandi.
- Membuat room, menentukan jadwal dan durasi, memilih peserta, serta membuka/menutup room.
- Memantau seluruh hasil, melihat jawaban dan kunci, memberi nilai akhir manual dan catatan, serta mengunduh CSV untuk dibuka di Google Sheets.
- Membuka ulang sesi tanpa menghapus riwayat percobaan sebelumnya.

## Pasang source code

1. Unduh `ExamGuard-Update.zip` dari percakapan tempat proyek ini dibuat.
2. Ekstrak ZIP pada komputer.
3. Buka folder `ExamGuard-Update/`.
4. Unggah **isi folder tersebut** ke root repository ini (bukan folder pembungkusnya). Gunakan GitHub Desktop atau **Add file → Upload files**. Pastikan folder tersembunyi `.github/` ikut terunggah dan file `README.md`, `render.yaml` serta workflow lama ditimpa.
5. Setelah folder `frontend/`, `backend/`, `.github/workflows/pages.yml` dan `render.yaml` tampak di root repository, lanjutkan publikasi.

## GitHub Pages

Buka **Settings → Pages → Build and deployment → Source**, pilih **GitHub Actions** satu kali. Workflow akan menerbitkan folder `frontend/`.

- Portal peserta: `https://bimocahyor.github.io/MVP-Exam/`
- Portal admin: `https://bimocahyor.github.io/MVP-Exam/admin.html`

URL aktif setelah workflow Actions berhasil.

## Backend Render

Buat Blueprint dari repository ini dengan file `render.yaml` di root. Atur `ADMIN_PASSWORD` menjadi kata sandi admin unik (minimal 10 karakter). Username awal: `admin`. Pastikan persistent disk tetap terpasang di `/var/data`.

Setelah backend live, buka `frontend/config.js` dan isi `API_BASE_URL` dengan URL HTTPS Render. Commit perubahan tersebut, lalu tunggu workflow Pages berhasil.

## Penggunaan pertama

1. Login ke `/admin.html` sebagai `admin` menggunakan `ADMIN_PASSWORD` dari Render.
2. Tambahkan mahasiswa atau impor CSV dengan kolom `studentCode,studentName,password,tags`. Jika password kosong, sistem membuat password awal otomatis.
3. Buat ujian pada **Bank soal & ujian**.
4. Buat room, pilih ujian, tentukan jadwal/durasi dan tetapkan mahasiswa.
5. Buka room. Peserta login di portal peserta.
6. Nilai jawaban dan beri umpan balik pada **Hasil & penilaian**. Unduh CSV bila ingin membuka rekap di Google Sheets.

## Batasan pengawasan

Fullscreen, perubahan visibilitas halaman, dan heartbeat hanya merupakan indikator. Website biasa tidak dapat mengunci perangkat atau mencegah semua aplikasi lain, tombol Home, notifikasi, screenshot, atau mematikan perangkat. Koneksi terputus juga tidak selalu dapat dibedakan dari browser yang ditutup. Untuk ujian berisiko tinggi, gunakan Safe Exam Browser atau kiosk/MDM institusi dan siapkan mekanisme pemeriksaan gangguan teknis.

**Jangan gunakan ujian resmi sebelum frontend Pages dan backend Render keduanya aktif, URL API benar, serta tes login, room, submit jawaban, penilaian, dan ekspor berhasil.**