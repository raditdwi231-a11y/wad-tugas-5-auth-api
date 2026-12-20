# Review keamanan dan hasil pengujian

Dokumen ini merangkum empat kelemahan pada versi awal dan perbaikan yang diterapkan. Hasil di bawah berasal dari automated test yang benar-benar dijalankan; request manual melalui Postman belum dijalankan.

| No. | Kelemahan keamanan | Dampak | Kondisi sebelum perbaikan | Perubahan yang dilakukan | Hasil pengujian aktual |
| --- | --- | --- | --- | --- | --- |
| 1 | Operasi tambah, ubah, dan hapus task tidak memerlukan login. | Pemanggil tanpa akun dapat mengubah atau menghapus data task. | `POST`, `PATCH`, dan `DELETE /tasks` tidak memeriksa sesi. | Semua route task memakai middleware sesi. Pembuatan memakai ID pengguna dari sesi; perubahan/penghapusan dibatasi dengan `id` dan `user_id`. | Automated test mendapatkan `401` untuk operasi CRUD tanpa sesi. Pemilik dapat membuat (`201`), membaca/mengubah (`200`), dan menghapus (`204`) task miliknya. |
| 2 | Daftar dan detail task dapat dibaca tanpa login dan tanpa pemeriksaan pemilik. | Judul dan status task dapat dilihat pengguna lain. | `GET /tasks` dan `GET /tasks/:id` membaca semua task tanpa sesi. | Kedua route memerlukan sesi dan query hanya mengambil task dengan `user_id` dari sesi terverifikasi. Task milik akun lain menghasilkan `404`. | Automated test mendapatkan `401` tanpa sesi; akun kedua melihat daftar kosong dan mendapat `404` saat membaca task akun pertama. |
| 3 | Tabel task tidak mencatat pemilik. | Sistem tidak dapat memisahkan data antar pengguna. | Skema lama hanya memiliki `id`, `title`, dan `completed`. | Migrasi menambahkan `user_id` sebagai foreign key. Task lama dipertahankan dengan `user_id` kosong karena pemiliknya tidak diketahui; pemilik tidak ditebak. Task tersebut tidak muncul lewat API. | Automated test migrasi memastikan baris lama masih ada, `user_id` bernilai `NULL`, foreign key tersedia, dan task lama tidak terlihat oleh akun baru. |
| 4 | Pendaftaran membedakan email baru dan email yang sudah terdaftar. | Orang luar dapat menebak apakah suatu email memiliki akun. | Email baru mendapat `201`, sedangkan email duplikat mendapat `409` dengan pesan berbeda. | Kedua kondisi valid memberi status `202` dan pesan generik yang sama. Ditambahkan rate limit per IP: 5 registrasi dan 10 login per 15 menit. | Automated test memastikan status dan body registrasi baru/duplikat sama. Test rate limit memastikan pendaftaran berikutnya mendapat `429` setelah batas, dan login mendapat `429` setelah batas. |

## Hasil `npm test`

Perintah yang dijalankan pada 20 Desember 2026:

```text
✔ CRUD berjalan, input divalidasi, dan data bertahan setelah server restart
✔ register, login, akses admin, logout, dan sesi kedaluwarsa
✔ migrasi mempertahankan task lama tanpa menebak pemiliknya
ℹ tests 3
ℹ pass 3
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
```

Ketiga tes tingkat atas tersebut mencakup skenario yang diminta: registrasi dan duplikasi email, login berhasil/gagal, logout dan sesi lama, sesi kedaluwarsa, CRUD tanpa sesi dan milik sendiri, isolasi task pengguna lain, akses admin untuk user/admin, rate limit `429`, password tersimpan sebagai hash, serta penolakan role admin dari pendaftaran publik.

## Pengujian manual

Postman Collection sudah disiapkan, tetapi belum dijalankan dari aplikasi Postman. Karena itu tidak ada hasil manual atau screenshot yang diklaim dalam dokumen ini.
