# Todo Tasks API

API Node.js, Express, dan SQLite untuk CRUD task serta versi awal autentikasi sesi. Satu task memiliki `id` dari database, `title`, dan `completed` (nilai awal `false`).

## Menjalankan

Perlu Node.js 20 atau lebih baru. Dari terminal, buka folder `todo-api`, lalu jalankan:

```powershell
npm install
Copy-Item .env.example .env
npm start
```

Sebelum `npm start`, isi `SESSION_SECRET` di `.env` dengan nilai acak minimal 32 byte. Buat nilai dengan:

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Server berjalan di `http://localhost:3000`. Database dibuat otomatis di `data/tasks.sqlite`; data task, akun, dan sesi disimpan di sana. Untuk menghentikan server tekan `Ctrl+C`.

File `.env.example` mencantumkan variabel konfigurasi. Jangan commit `.env` atau membagikan rahasianya.

Untuk menjalankan pengujian:

```powershell
npm test
```

## Endpoint task

| Method | URL | Kegunaan |
| --- | --- | --- |
| `POST` | `/tasks` | Membuat task; kirim `{"title":"Baca materi"}` |
| `GET` | `/tasks` | Membaca semua task |
| `GET` | `/tasks/:id` | Membaca satu task |
| `PATCH` | `/tasks/:id` | Mengubah `title`, `completed`, atau keduanya |
| `DELETE` | `/tasks/:id` | Menghapus task |

`title` harus berupa teks yang tidak kosong dan maksimal 200 karakter. `completed` harus berupa boolean (`true` atau `false`). Respons kesalahan menggunakan JSON; ID yang tidak ditemukan mengembalikan status `404`.

## Akun dan sesi

| Method | URL | Kegunaan |
| --- | --- | --- |
| `POST` | `/auth/register` | Daftar dengan `email` dan `password`; peran selalu ditetapkan server sebagai `user` |
| `POST` | `/auth/login` | Memeriksa kata sandi dan membuat sesi |
| `POST` | `/auth/logout` | Menghapus sesi dari database dan menghapus cookie |
| `GET` | `/admin/users` | Hanya bisa dibuka oleh akun dengan peran `admin` |

Email disimpan dalam huruf kecil. Kata sandi harus memiliki minimal 12 karakter dan maksimal 72 byte UTF-8. Kata sandi disimpan sebagai hash bcrypt, bukan teks biasa. Saat login berhasil, server mengirim cookie sesi `HttpOnly` dengan masa berlaku sesuai `SESSION_TTL_SECONDS` (default 3600 detik). Di produksi cookie juga memakai atribut `Secure`.

Login dengan email yang tidak terdaftar atau kata sandi yang salah menghasilkan status dan pesan galat yang sama. `/admin/users` membalas `401` tanpa sesi yang valid, `403` untuk pengguna biasa, dan `200` untuk admin. Respons daftar akun hanya memuat `id`, `email`, dan `role`.

### Membuat akun admin lokal

Pendaftaran publik tidak menyediakan pilihan peran admin. Untuk membuat admin di komputer lokal, isi `ADMIN_EMAIL` dan `ADMIN_PASSWORD` di `.env`, lalu jalankan:

```powershell
npm run create-admin
```

Perintah ini hanya menambahkan akun admin ke SQLite dan akan gagal jika email sudah digunakan. Tidak ada endpoint publik untuk membuat atau mengubah peran admin. Hapus nilai `ADMIN_PASSWORD` dari `.env` setelah akun dibuat.

Contoh mengubah task:

```powershell
Invoke-RestMethod -Method Patch -Uri http://localhost:3000/tasks/1 `
  -ContentType 'application/json' -Body '{"completed":true}'
```

## File utama untuk dibaca

1. `src/app.js` — endpoint task dan pemeriksaan peran untuk `/admin/users`.
2. `src/auth.js` — daftar, login, sesi, logout, dan pemeriksaan autentikasi.
3. `src/authValidation.js` — aturan validasi email dan kata sandi.
4. `src/database.js` — tabel task, akun, dan sesi.
5. `src/server.js` — konfigurasi lingkungan dan menjalankan server.
6. `scripts/create-admin.js` — cara aman membuat admin secara lokal.
7. `test/tasks.test.js` — tes CRUD, peran, cookie, logout, dan kedaluwarsa sesi.

## Alur login → akses admin → logout

1. Kirim email dan kata sandi ke `POST /auth/login`. Server mencari akun, lalu bcrypt membandingkan kata sandi yang dikirim dengan hash di SQLite.
2. Jika cocok, server membuat ID sesi acak. Server menyimpan hash ID sesi dan waktu kedaluwarsanya di SQLite, lalu mengirim ID sesi asli di cookie `HttpOnly`. Browser mengirim cookie itu kembali pada permintaan berikutnya.
3. Saat membuka `GET /admin/users`, server mencari sesi di SQLite. Jika sesi valid, server memeriksa peran akun: admin mendapat daftar akun; user mendapat `403`.
4. Kirim `POST /auth/logout` dengan cookie. Server menghapus sesi dari SQLite dan meminta browser menghapus cookie. Cookie lama langsung ditolak, walaupun masih disalin dan dikirim lagi.
