# ExamGuard — Web Ujian Daring

ExamGuard adalah sistem ujian berbasis web dengan **satu akun Admin**. Peserta tidak membuat akun dan tidak memasukkan password. Mereka masuk menggunakan kode room, mengisi identitas yang ditentukan dosen, lalu mengerjakan ujian.

## Alur peserta

1. Peserta membuka portal dan memasukkan kode room.
2. Server memeriksa keberadaan room, status pembukaan, serta jadwal.
3. Peserta mengisi formulir identitas sesuai kolom yang diatur Admin (nama, NIM, WhatsApp, email, alamat, instansi, dan kolom tambahan lainnya).
4. Server membuat sesi peserta tanpa akun/password.
5. Peserta mengerjakan soal. Jawaban tersimpan ke server.
6. Setelah dikumpulkan, skor pilihan ganda otomatis langsung tersedia; soal manual dan esai menunggu pemeriksaan dosen.
7. Admin dapat menghubungi peserta melalui WhatsApp atau email dari halaman hasil.

## Jenis pertanyaan

Admin dapat mencampur beberapa tipe soal dalam satu paket:

- **Pilihan ganda — nilai otomatis:** dosen menentukan opsi A–H yang benar dan bobot poin. Jawaban benar memperoleh poin; jawaban salah atau kosong mendapat 0.
- **Pilihan ganda — dinilai dosen:** tidak menggunakan kunci jawaban dan tidak memiliki poin otomatis. Dosen melihat pilihan peserta lalu menentukan skor.
- **Esai pendek:** peserta menulis jawaban singkat; dosen memeriksa dan memberi nilai.
- **Esai panjang:** peserta mengisi uraian; dosen memeriksa dan memberi nilai.

Pada lembar pemeriksaan, Admin melihat jawaban peserta, memasukkan skor dan skor maksimal untuk setiap soal manual, menambahkan catatan per soal, serta menulis umpan balik umum. Nilai akhir dihitung dari total poin otomatis dan poin manual yang diberikan dosen.

## Pengelolaan room dan formulir

Admin membuat room, memilih paket ujian, menentukan waktu mulai dan berakhir, serta durasi pengerjaan. Kode room dapat dibuat otomatis atau diisi sendiri. Room harus dibuka Admin sebelum peserta dapat mendaftar dan mulai mengerjakan.

Kolom identitas bawaan: nama lengkap, NIM, nomor WhatsApp, dan email. Admin dapat menambah, menghapus, mengganti label, memilih tipe kolom, serta menetapkan apakah kolom wajib diisi.

## Portal

- Peserta: https://bimocahyor.github.io/MVP-Exam/
- Admin: https://bimocahyor.github.io/MVP-Exam/admin.html
- Cloudflare Worker: https://examguard-platform.bimocahyor01.workers.dev/
- API Health: https://examguard-platform.bimocahyor01.workers.dev/api/health

Username Admin: `cassruinsgd`. Password diatur melalui repository secret `EXAMGUARD_ADMIN_PASSWORD`; jangan menyimpan password atau API token di source code.

## Deployment

Hosting menggunakan Cloudflare Workers dengan SQLite-backed Durable Objects. GitHub Pages juga menerbitkan frontend yang sama dan mengarah ke API Cloudflare.

Repository secrets yang diperlukan:

| Secret | Isi |
|---|---|
| `CLOUDFLARE_API_TOKEN` | Cloudflare Account API Token dengan izin Workers Admin |
| `CLOUDFLARE_ACCOUNT_ID` | Account ID Cloudflare |
| `EXAMGUARD_ADMIN_PASSWORD` | Password Admin minimal 10 karakter |

Workflow:
1. Buka **Actions**.
2. Jalankan **Deploy ExamGuard to Cloudflare** atau tunggu deployment otomatis saat file backend/override diperbarui.
3. Pastikan semua langkah termasuk pemeriksaan API dan login Admin berhasil.
4. Workflow mengatur `examguard-config.js` dan menjalankan deployment GitHub Pages.

## Pengamanan dan keterbatasan

ExamGuard mencatat keluar fullscreen, halaman tidak terlihat, kehilangan fokus jendela, serta penggunaan beberapa pintasan clipboard yang dapat dideteksi browser. Sanksi mengikuti aturan ujian yang ditetapkan Admin.

**Browser biasa tidak dapat mengunci Android/iOS atau menonaktifkan floating window, split-screen, aplikasi lain, maupun perangkat kedua.** Pengawasan web hanya mencatat sebagian indikator dan tidak menjamin pencegahan kecurangan 100%. Untuk ujian berisiko tinggi, kombinasikan dengan pengawas langsung atau secure exam browser yang sesuai.

## Catatan hasil

Tombol WhatsApp membuka percakapan dengan ringkasan hasil yang sudah diisi; tombol Email membuka draft email. Admin perlu menekan tombol kirim pada aplikasi terkait. Pengiriman notifikasi otomatis melalui WhatsApp Business API atau layanan email belum dihubungkan, karena memerlukan akun/provider dan kredensial terpisah.

Ekspor hasil CSV dapat diimpor ke Google Sheets. Sinkronisasi langsung dengan Google Sheets belum diaktifkan.


## Impor soal, duplikasi, pembagian poin, dan pengacakan

Pembuat soal menerima file **Word .docx**, **PDF dengan teks yang dapat dipilih**, **TXT**, dan **Markdown**. Isi dokumen dibaca di browser, lalu soal dan pilihan dimasukkan ke editor paket ujian untuk diperiksa sebelum disimpan. Format yang paling mudah dibaca adalah:

```text
1. Pertanyaan pertama?
A. Pilihan A
B. Pilihan B
C. Pilihan C
D. Pilihan D

2. Pertanyaan kedua?
A. Pilihan A
B. Pilihan B
C. Pilihan C
D. Pilihan D

Kunci Jawaban
1. B
2. D
```

Kunci yang terdeteksi tetap perlu diperiksa dosen. Dokumen hasil scan/gambar tidak otomatis dibaca oleh parser teks; gunakan PDF dengan teks yang dapat dipilih atau salin teksnya ke DOCX/TXT. File Word format lama `.doc` belum didukung. Pembaca DOCX/PDF memuat library dari CDN sehingga membutuhkan koneksi internet saat impor.

Tombol **Duplikat** menyalin pertanyaan, opsi, tipe, kunci, dan bobot. Pembagian poin otomatis dimatikan setelah duplikasi agar salinan mempertahankan bobot yang sama; dosen dapat menyesuaikan bobot atau menekan **Bagi poin ke semua soal** lagi.

Jika total ujian 100 poin dan terdapat 6 soal, sistem membagikan sisa poin secara merata dengan pembulatan ke bawah, lalu memberikan sisa satu poin ke soal-soal awal: 17, 17, 17, 17, 16, 16. Jumlahnya tepat 100. Sistem tidak mengizinkan paket disimpan jika jumlah bobot semua soal berbeda dari target total.

Fitur **Acak urutan pertanyaan** menyimpan susunan acak khusus pada setiap sesi peserta. Ketika peserta melanjutkan sesi, urutan yang sama dipertahankan. Jawaban dan penilaian tetap dipetakan ke ID soal asli.

## Persiapan, ragu-ragu, dan peringatan

Setelah mengisi identitas, peserta melihat halaman **Siap mulai?** yang menampilkan jumlah soal, durasi, batas pelanggaran, pilihan pengacakan, serta konsekuensi. Peserta harus menyetujui pernyataan aturan sebelum tombol mulai diaktifkan.

Pada navigasi soal, hijau menandakan sudah dijawab, putih belum dijawab, dan merah menandakan ragu-ragu. Penanda ragu-ragu tersimpan di server dan dipulihkan ketika sesi dilanjutkan.

Ketika browser mendeteksi keluar fullscreen, halaman tersembunyi, atau kehilangan fokus, sistem mencatat pelanggaran dan menampilkan peringatan. Setelah menekan OK, peserta diarahkan ke layar **Lanjut mengerjakan** tanpa soal. Peserta perlu menekan tombol lanjut untuk meminta fullscreen kembali. Peringatan hanya dapat ditampilkan ketika browser kembali terlihat; browser tidak dapat menggambar dialog saat halaman benar-benar ditutup atau aplikasinya berada di latar belakang.

## Penghapusan peserta

Admin harus menonaktifkan peserta terlebih dahulu. Tombol **Hapus permanen** kemudian meminta konfirmasi. Setelah disetujui, data peserta, sesi, jawaban, catatan pelanggaran, penanda ragu-ragu, dan hasil yang terkait dihapus dari database. Tindakan ini tidak dapat dibatalkan. Penghapusan logis tidak selalu langsung mengurangi angka kapasitas penyimpanan fisik SQLite.

## Bukti hasil peserta

Setelah pengumpulan, peserta dapat mengunduh gambar PNG sebagai bukti pengumpulan dan poin otomatis. Bila browser tidak mendukung pembuatan gambar, halaman hasil dapat ditangkap layar. Jika ada soal esai atau pilihan ganda manual, gambar hanya menunjukkan poin otomatis dan status bahwa nilai akhir masih menunggu penilaian dosen.


### Revisi pengelolaan room dan paket ujian

- Room yang ditutup manual dapat dibuka kembali selama belum melewati waktu berakhir. Room yang kedaluwarsa tetap terkunci dan tidak dapat dibuka kembali.
- Room yang sudah ditutup manual maupun kedaluwarsa dapat dihapus oleh admin setelah konfirmasi; riwayat sesi dan penilaian tetap disimpan.
- Paket ujian yang belum pernah dipakai dapat dihapus permanen. Paket yang sudah menjadi referensi room/sesi diarsipkan dari Library agar foreign key dan riwayat hasil ujian tetap utuh.
- Tautan Portal Admin disembunyikan setelah sesi ujian peserta berhasil dimulai.
