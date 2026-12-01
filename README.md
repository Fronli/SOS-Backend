# SOS (Student On Study) API

Backend REST API untuk platform mahasiswa yang ingin membuat dan mencari permintaan bantuan pekerjaan atau proyek. Saat ini API mendukung registrasi dengan verifikasi OTP email, login JWT, profil pengguna, katalog tag, serta pembuatan, pencarian, perubahan, dan penghapusan lunak request. Penugasan helper dan pembayaran belum tersedia sebagai endpoint.

Dibangun dengan **Node.js, TypeScript, Express, PostgreSQL, Drizzle ORM**, dan **Resend** untuk email OTP.

## Menjalankan secara lokal

1. Siapkan PostgreSQL dan buat file `.env` di root proyek. Isi paling tidak `DATABASE_URL`, `JWT_SECRET`, dan `RESEND_API_KEY`. `PORT` bersifat opsional (bawaan `3000`); `RESEND_FROM_EMAIL` opsional bila pengirim bawaan Resend sesuai untuk akun Anda.
2. Untuk top up QRIS, isi `MIDTRANS_KEY` dengan *Server Key* dari dashboard Midtrans. `MIDTRANS_ENVIRONMENT` bernilai `sandbox` (bawaan) atau `production`. Tanpa `MIDTRANS_KEY`, endpoint top up membalas `503` dan sisa fitur dompet tetap berjalan.
3. Daftarkan URL notifikasi (`POST /api/v1/webhooks/payments/midtrans`) pada pengaturan Midtrans agar saldo bertambah otomatis setelah pembayaran. Endpoint `POST /me/topups/:id/sync` bisa dipakai sebagai cadangan untuk memeriksa status.
4. Jalankan `npm install`, `npm run db:migrate`, `npm run db:seed`, lalu `npm run dev`.
5. Cek `http://localhost:3000/health`. Endpoint API berada di `/api/v1`.

Untuk membuat akun admin pertama, isi `ADMIN_EMAIL` dan `ADMIN_PASSWORD` (opsional `ADMIN_NAME`) lalu jalankan `npm run db:seed`. Seed bersifat idempoten: bila email sudah ada, role-nya dinaikkan menjadi `ADMIN`. Tanpa variabel tersebut, seed admin dilewati sehingga tidak ada kredensial bawaan. Semua endpoint `/api/v1/admin` memverifikasi role dari database pada setiap permintaan.

PostgreSQL, migrasi, dan API juga dapat dijalankan dengan `docker compose up -d --build` setelah `.env` disiapkan. Untuk mengisi katalog tag, jalankan `npm run db:seed` dengan koneksi database yang sesuai.

Daftar endpoint, body, autentikasi, dan contoh respons tersedia di [API_DOCS.md](API_DOCS.md).
