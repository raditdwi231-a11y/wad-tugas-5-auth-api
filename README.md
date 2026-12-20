# Todo API — Tugas 5 WAD

## Deskripsi dan tujuan

Proyek ini adalah REST API sederhana untuk mengelola tugas (`tasks`) dan mempelajari autentikasi sesi serta peran pengguna. Setiap task memiliki `id`, `title`, dan `completed`. Task baru selalu dimiliki oleh akun yang sedang login dan dimulai dengan `completed: false`.

Pengguna biasa hanya dapat melihat dan mengubah task miliknya. Endpoint admin hanya dapat digunakan oleh akun berperan `admin`.

## Teknologi

- Node.js dan Express untuk server dan endpoint HTTP.
- SQLite dengan `better-sqlite3` untuk menyimpan task, akun, dan sesi.
- `bcryptjs` untuk meng-hash dan memeriksa kata sandi.
- `dotenv` untuk membaca konfigurasi lokal dari `.env`.
- `node:test` untuk automated test.
- Postman Collection untuk pengujian manual.

## Struktur folder

```text
todo-api/
├── data/                              # Dibuat otomatis; database lokal
├── scripts/
│   └── create-admin.js                # Membuat akun admin lokal
├── src/
│   ├── app.js                         # Route task dan admin
│   ├── auth.js                        # Register, login, sesi, logout
│   ├── authValidation.js              # Validasi email dan kata sandi
│   ├── database.js                    # Skema SQLite dan migrasi
│   ├── rateLimit.js                   # Pembatasan request berdasarkan IP
│   └── server.js                      # Konfigurasi dan startup server
├── test/
│   └── tasks.test.js                  # Automated integration test
├── .env.example                       # Contoh nama konfigurasi; tanpa rahasia
├── .gitignore                         # Mengabaikan file lokal/rahasia
├── package.json
├── package-lock.json
├── README.md
├── REVIEW.md
└── Todo API - Tugas 5.postman_collection.json
```

Database default berada di `data/tasks.sqlite`. Folder database, `.env`, `node_modules`, dan file rahasia lokal tidak disimpan di Git.

## Instalasi dan menjalankan API

Perlu Node.js 20 atau lebih baru. Jalankan perintah berikut di PowerShell:

```powershell
cd wad-tugas-5-todo-api
npm install
Copy-Item .env.example .env
```

Isi `SESSION_SECRET` dalam `.env` dengan nilai acak minimal 32 byte. Buat nilai acak dengan:

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Setelah mengisi konfigurasi, jalankan:

```powershell
npm start
```

API tersedia di `http://localhost:3000`. Hentikan server dengan `Ctrl+C`. Mode pengembangan dengan restart otomatis tersedia melalui `npm run dev`.

## Environment variable

Salin `.env.example` menjadi `.env`. Isi nilai rahasia hanya di `.env` lokal dan jangan commit atau membagikannya.

| Nama | Kegunaan |
| --- | --- |
| `PORT` | Port server; default `3000`. |
| `TASKS_DB_PATH` | Lokasi database SQLite; default `data/tasks.sqlite`. |
| `SESSION_SECRET` | Rahasia HMAC sesi; wajib minimal 32 byte. |
| `SESSION_TTL_SECONDS` | Masa berlaku sesi dalam detik; default `3600`. |
| `ADMIN_EMAIL` | Email untuk pembuatan admin lokal. |
| `ADMIN_PASSWORD` | Kata sandi admin lokal; minimal 12 karakter dan maksimal 72 byte UTF-8. |

Rate limit saat ini disimpan dalam memori proses: maksimal 5 pendaftaran dan 10 percobaan login per IP dalam 15 menit. Nilainya direset saat server dimulai ulang.

## Membuat akun admin

Pendaftaran publik selalu menetapkan peran `user`; tidak ada endpoint publik untuk membuat admin. Untuk membuat akun admin secara lokal:

1. Isi `ADMIN_EMAIL` dan `ADMIN_PASSWORD` di `.env`.
2. Jalankan:

   ```powershell
   npm run create-admin
   ```

3. Hapus nilai `ADMIN_PASSWORD` dari `.env` setelah akun dibuat.

Perintah gagal jika email admin sudah digunakan. Jangan memasukkan kredensial asli ke Postman Collection atau screenshot.

## Endpoint dan hak akses

Semua endpoint task memerlukan sesi login dan hanya mengakses task milik akun tersebut. Task yang tidak ada atau dimiliki akun lain menghasilkan `404`.

| Method | Endpoint | Hak akses | Hasil utama |
| --- | --- | --- | --- |
| `POST` | `/auth/register` | Publik; rate limit 5 request/15 menit/IP | `202`; pesan sama untuk email baru dan duplikat. Akun selalu berperan `user`. |
| `POST` | `/auth/login` | Publik; rate limit 10 request/15 menit/IP | `200` dan cookie sesi; kredensial salah menghasilkan `401`. |
| `POST` | `/auth/logout` | Publik; cookie sesi akan dicabut jika valid | `204`; cookie dihapus. |
| `GET` | `/tasks` | Login; daftar task milik sendiri | `200`; tanpa sesi `401`. |
| `GET` | `/tasks/:id` | Login; detail task milik sendiri | `200`; tanpa sesi `401`; task bukan milik/ tidak ada `404`. |
| `POST` | `/tasks` | Login; membuat task atas nama akun aktif | `201`; tanpa sesi `401`. |
| `PATCH` | `/tasks/:id` | Login; mengubah task milik sendiri | `200`; tanpa sesi `401`; task bukan milik/tidak ada `404`. |
| `DELETE` | `/tasks/:id` | Login; menghapus task milik sendiri | `204`; tanpa sesi `401`; task bukan milik/tidak ada `404`. |
| `GET` | `/admin/users` | Login dengan peran `admin` | `200`; sesi tidak valid `401`; pengguna biasa `403`. Respons tidak memuat hash kata sandi. |

Kata sandi di-hash memakai bcrypt sebelum disimpan. Cookie sesi menggunakan `HttpOnly` dan `SameSite=Lax`; saat `NODE_ENV=production`, cookie juga memakai `Secure`. Server memeriksa sesi dan peran dari data SQLite, bukan dari nilai yang dikirim client.

### Migrasi task lama

Saat database lama dibuka, aplikasi menambahkan `user_id` sebagai foreign key. Task yang dibuat sebelum fitur kepemilikan tidak memiliki informasi pemilik, sehingga tetap disimpan dengan `user_id` kosong dan tidak muncul melalui endpoint task. Aplikasi tidak menebak atau menetapkan pemiliknya secara otomatis.

## Automated test

Jalankan semua integration test dengan:

```powershell
npm test
```

Test menggunakan database sementara dan menghapusnya setelah selesai. Cakupannya meliputi CRUD dan restart server, autentikasi/peran, isolasi task, rate limit, hash kata sandi, serta migrasi task lama.

## Postman Collection

File [Todo API - Tugas 5.postman_collection.json](./Todo%20API%20-%20Tugas%205.postman_collection.json) dapat diimpor dari Postman melalui **Import**. Jalankan API terlebih dahulu.

- Akun biasa menggunakan data dummy; email unik dibuat otomatis saat request registrasi pertama.
- Postman Cookie Jar menangani cookie sesi. Collection tidak menyimpan ID sesi.
- Isi `adminEmail` dan `adminPassword` dalam Postman Environment lokal untuk tes admin. Jangan ekspor Environment yang berisi password.
- Untuk memeriksa penggunaan ulang sesi setelah logout atau sesi kedaluwarsa, instruksi pada request meminta ID cookie disalin sementara ke header `Cookie`. Kosongkan kembali setelah tes dan jangan simpan/export Collection saat token ditempel.
- Untuk rate limit, restart server agar penghitung memori bersih. Jalankan folder register sebanyak 6 iterasi atau folder login sebanyak 11 iterasi melalui Collection Runner. Skrip Postman memeriksa `429` tepat pada iterasi yang melewati batas.
- Hash kata sandi diverifikasi langsung di automated test. Untuk pemeriksaan manual, jalankan query SQLite yang tercantum pada deskripsi Collection; gunakan akun dummy dan tampilkan hanya awalan hash pada screenshot.

Request di Postman Collection belum dijalankan secara manual; Collection ini disiapkan untuk pengujian dan screenshot tahap laporan.
