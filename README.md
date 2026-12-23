# ExamGuard — Platform Ujian Daring Dua Peran

ExamGuard memisahkan akses **Admin** dan **Peserta**. Frontend disajikan melalui GitHub Pages, sedangkan autentikasi, soal, room, jawaban, pelanggaran, dan nilai diproses oleh API Node.js. Konfigurasi Render saat ini diarahkan ke paket **Free** tanpa persistent disk; SQLite disimpan pada filesystem sementara.

## Portal

- Peserta: `https://bimocahyor.github.io/MVP-Exam/`
- Admin: `https://bimocahyor.github.io/MVP-Exam/admin.html`

Alamat di atas menjadi aktif setelah GitHub Pages diaktifkan dan workflow deployment berhasil.

## Fitur peserta

- Login memakai NIM/kode mahasiswa dan kata sandi yang dibuat admin.
- Hanya melihat room ujian yang ditugaskan ke akunnya.
- Mengerjakan soal pilihan ganda dengan timer, navigasi nomor soal, dan penyimpanan jawaban ke server.
- Mendapat pencatatan indikator pelanggaran sesuai konfigurasi room.
- Melihat hasil ujian, nilai akhir, dan catatan admin untuk dirinya sendiri.

## Fitur admin

- Login admin yang terpisah dari akun mahasiswa.
- Membuat dan mengedit paket ujian pilihan ganda beserta opsi dan kunci jawaban.
- Menambah mahasiswa, impor CSV, mengatur tag/penanda kelas, menonaktifkan akun, dan reset kata sandi.
- Membuat room dengan jadwal, durasi, paket ujian, serta daftar peserta yang ditugaskan.
- Membuka dan menutup room ujian.
- Melihat jawaban setiap mahasiswa, skor otomatis, indikasi pelanggaran, dan status sesi.
- Memberikan nilai akhir manual dan catatan/umpan balik.
- Mengekspor seluruh hasil ke CSV agar dapat dibuka atau diimpor ke Google Sheets.

## Struktur source

Source code lengkap disimpan sebagai arsip terkompresi di `source/examguard-v2/` dalam delapan bagian Base64. Workflow memeriksa SHA-256 sebelum mengekstrak paket. Untuk mengekstrak secara manual:

```bash
cat source/examguard-v2/part*.b64 | tr -d '\\n' | base64 --decode > examguard-v2.tar.gz
tar -xzf examguard-v2.tar.gz
```

Folder hasil ekstraksi bernama `ExamGuard-Update/` dan berisi frontend, backend, konfigurasi, serta dokumentasi pengembangan.

## 1. Aktivasi GitHub Pages

Ini perlu dilakukan satu kali oleh pemilik repository:

1. Buka **Settings → Pages**.
2. Pada bagian **Build and deployment → Source**, pilih **GitHub Actions** lalu simpan.
3. Periksa tab **Actions** sampai workflow **Deploy ExamGuard to GitHub Pages** selesai dengan status sukses.

Workflow Pages membangun frontend dari source archive yang telah diverifikasi. Portal admin berada pada `/admin.html`.

## 2. Deploy backend ke Render

1. Buat layanan **Blueprint** di Render dari repository ini, menggunakan file `render.yaml` pada root.
2. Pada environment variables layanan, isi `ADMIN_PASSWORD` dengan kata sandi admin yang unik dan kuat (minimal 10 karakter). Jangan menaruh password ini di file publik.
3. Pastikan persistent disk terpasang di `/var/data`; database SQLite menyimpan akun, room, soal, sesi, hasil, dan penilaian.
4. Tunggu backend berstatus live dan periksa `https://NAMA-SERVICE.onrender.com/api/health`. Respons seharusnya menyatakan `ok: true`.

Username admin adalah `cassruinsgd`. Kata sandi admin harus disimpan sebagai secret pada environment variable `ADMIN_PASSWORD` di layanan hosting, bukan di repository.

## 3. Hubungkan frontend ke backend

Setelah Render memberikan URL publik HTTPS:

1. Buka file root `examguard-config.js`.
2. Isi `API_BASE_URL` dengan URL backend Render, misalnya `https://examguard-api.onrender.com` (gunakan URL layanan Anda yang sebenarnya).
3. Commit perubahan tersebut ke branch utama.
4. Tunggu workflow Pages selesai dengan status sukses, lalu uji login admin dan peserta.

Jangan menggunakan portal untuk ujian sebelum kedua layanan berjalan dan API sudah tersambung.

## 4. Penggunaan pertama

1. Login ke portal admin dengan username `admin` dan password dari `ADMIN_PASSWORD`.
2. Buka **Data mahasiswa**, tambahkan mahasiswa satu per satu atau impor CSV. Kolom yang didukung: `studentCode,studentName,password,tags`.
3. Jika password CSV dikosongkan, sistem membuat password awal acak dan menampilkannya setelah proses impor. Bagikan setiap kredensial melalui kanal privat. File ekspor roster tidak mengungkap password.
4. Buka **Bank soal & ujian**, buat ujian, tambahkan pertanyaan, opsi, dan kunci jawaban.
5. Buka **Room ujian**, pilih paket ujian, atur jadwal/durasi, kemudian tentukan mahasiswa yang berhak masuk.
6. Buka room ketika ujian siap. Mahasiswa login dari portal peserta.
7. Setelah sesi selesai, buka **Hasil & penilaian** untuk memeriksa jawaban, memberi nilai akhir dan catatan, atau mengekspor CSV untuk Google Sheets.

## Catatan penting paket gratis\n\nRender Free menidurkan layanan web setelah 15 menit tanpa trafik masuk; permintaan berikutnya dapat membutuhkan sekitar satu menit untuk membangunkan layanan. Filesystem layanan bersifat sementara dan dapat dihapus saat spin down, restart, atau deploy ulang. Karena database ExamGuard saat ini masih SQLite lokal, akun peserta, room, jawaban, dan nilai dapat hilang pada kejadian tersebut. Mode ini hanya cocok untuk demonstrasi dan uji coba teknis, **bukan untuk ujian resmi atau penyimpanan nilai yang harus permanen**. Render Free juga tidak menyediakan persistent disk; database gratis Render Postgres memiliki masa berlaku 30 hari.\n\nPada 23 Desember 2026, upaya pembuatan layanan Free di workspace Render yang terhubung dikembalikan dengan pesan `Payment information is required`. Tidak ada layanan API yang berhasil dibuat. Jangan memilih paket berbayar hanya untuk melewati pesan tersebut.\n\n## Pengawasan dan keterbatasan

Fullscreen, perubahan visibilitas halaman, dan heartbeat merupakan indikator yang dapat dicatat browser, bukan bukti pasti kecurangan. Website biasa tidak dapat mengunci seluruh perangkat, mencegah tombol Home, notifikasi, screenshot, membuka semua aplikasi lain, atau mematikan ponsel. Internet yang terputus juga dapat terlihat seperti browser ditutup. Untuk ujian berisiko tinggi, gunakan Safe Exam Browser pada perangkat yang didukung atau kiosk/MDM institusi, serta siapkan prosedur keberatan dan pemulihan bila terjadi gangguan teknis.

## Keamanan dan operasional

- Jangan menyimpan password admin, token, atau data rahasia mahasiswa ke repository publik.
- Gunakan HTTPS, password unik, dan akses admin terbatas. Pada konfigurasi Free saat ini, database lokal tidak persisten.
- Uji login, penugasan room, penyimpanan jawaban, timer, sanksi, penilaian manual, dan ekspor sebelum ujian yang sebenarnya.
- CSV adalah ekspor manual; sinkronisasi langsung ke Google Sheets melalui OAuth/Google API belum diaktifkan.
- Jika `API_BASE_URL` kosong atau backend tidak tersedia, portal tidak dapat digunakan sebagai sistem ujian produksi.
