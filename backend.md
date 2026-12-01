# Backend API — Panduan Integrasi Frontend

Dokumen ini menjelaskan **setiap endpoint yang benar-benar aktif** di backend, termasuk method, input, dan bentuk outputnya. Tujuannya agar tim frontend bisa langsung menyambungkan layar tanpa membaca kode.

- **Base URL:** `http://localhost:3000/api/v1` (ubah host sesuai server)
- **Format:** semua request dan response berformat JSON, kecuali `DELETE` yang membalas `204` tanpa body.
- **Health check:** `GET /health` (di luar `/api/v1`)

---

## 1. Aturan umum

### 1.1 Format response

Sukses:

```json
{
  "success": true,
  "message": "Pesan untuk ditampilkan",
  "data": { }
}
```

Gagal:

```json
{
  "success": false,
  "message": "Penjelasan kesalahan"
}
```

Daftar dengan paginasi menambahkan objek `meta` **di level atas**, bukan di dalam `data`:

```json
{
  "success": true,
  "message": "Daftar request berhasil diambil",
  "data": [ ],
  "meta": { "page": 1, "limit": 20, "total": 57, "total_pages": 3 }
}
```

> Catatan: riwayat chat memakai `meta.limit` dan `meta.next_before` (cursor), bukan `page`.

### 1.2 Autentikasi

Endpoint yang butuh login memakai header:

```
Authorization: Bearer <access_token>
```

Jenis proteksi yang dipakai:

| Simbol | Arti |
|---|---|
| Publik | Tanpa token |
| Login | Butuh token valid |
| Terverifikasi | Butuh token **dan** email sudah diverifikasi (OTP) |
| Admin | Butuh token dengan role `ADMIN` (dicek ulang dari database) |

Bila token hilang/kedaluwarsa → `401`. Bila email belum diverifikasi → `403` dengan pesan `Email belum terverifikasi...`. Bila akun ditangguhkan → `403`.

### 1.3 Kode status yang mungkin muncul

| Kode | Arti |
|---|---|
| `200` | Berhasil |
| `201` | Berhasil membuat data |
| `202` | Diterima, masih diproses (pembayaran belum selesai) |
| `204` | Berhasil, tanpa body |
| `400` | Validasi input gagal |
| `401` | Token tidak ada / tidak valid |
| `403` | Tidak punya hak akses |
| `404` | Data tidak ditemukan |
| `409` | Konflik status (mis. request sudah bukan `OPEN`) |
| `429` | Terlalu banyak percobaan / cooldown |
| `500` | Kesalahan server |
| `502`/`503` | Layanan eksternal (Midtrans/Resend) bermasalah |

### 1.4 CORS

Backend mengirim header CORS. Secara bawaan semua origin diizinkan (`*`). Untuk membatasi, set `CORS_ORIGIN` di `.env` berisi daftar origin dipisah koma, contoh `http://localhost:5173,https://app.example.com`. Preflight `OPTIONS` dijawab `204` otomatis.

### 1.5 Cara menyimpan token

Response login memberi dua token:

- `access_token` — masa berlaku **1 jam**, dipakai di header `Authorization`.
- `refresh_token` — masa berlaku **30 hari**, hanya dipakai pada `POST /auth/refresh` dan `POST /auth/logout`.

Saat menerima `401`, panggil `/auth/refresh`. Token lama otomatis dicabut dan Anda menerima pasangan token baru.

---

## 2. Auth & akun

### `POST /auth/register` — publik

| Field | Tipe | Wajib | Aturan |
|---|---|---|---|
| `full_name` | string | ya | maks 255 karakter |
| `email` | string | ya | format email, maks 254, otomatis di-lowercase |
| `password` | string | ya | maks 72 byte |
| `university` | string | tidak | maks 255, default `""` |
| `major` | string | tidak | maks 255 |
| `linkedin_url` | string | tidak | maks 255 |
| `website` | string | tidak | maks 255 |

```json
{ "full_name": "John Doe", "email": "john@example.com", "password": "rahasia123" }
```

Respons `201`:

```json
{
  "success": true,
  "message": "Registrasi berhasil. Periksa email Anda untuk verifikasi OTP.",
  "data": {
    "id": 1, "full_name": "John Doe", "email": "john@example.com",
    "university": "", "major": "", "linkedin_url": "", "website": "",
    "role": "USER", "status": "ACTIVE",
    "email_verified_at": null,
    "requires_verification": true,
    "otp_expires_in": 600
  }
}
```

Error: `409` email sudah terdaftar, `503` email OTP gagal dikirim.

### `POST /auth/verify-email` — publik

Body: `{ "email": "john@example.com", "otp": "1234" }` — **OTP 4 digit**.

Respons `200` mengembalikan data user dengan `email_verified_at` terisi. Error: `400` OTP salah/kedaluwarsa, `409` sudah terverifikasi, `429` percobaan habis.

### `POST /auth/resend-otp` — publik

Body: `{ "email": "john@example.com" }`.

Respons `200`: `data.otp_expires_in`. Jika masih cooldown → `429` dengan header `Retry-After` dan `retry_after_seconds` pada body:

```json
{ "success": false, "message": "Tunggu sebelum mengirim ulang OTP.", "retry_after_seconds": 47 }
```

### `POST /auth/login` — publik

Body: `{ "email": "john@example.com", "password": "rahasia123" }`.

Respons `200`:

```json
{
  "success": true,
  "message": "Login berhasil",
  "data": {
    "user": {
      "id": 1, "full_name": "John Doe", "email": "john@example.com",
      "university": "", "major": "", "linkedin_url": null, "website": null,
      "role": "USER", "status": "ACTIVE",
      "email_verified_at": "2026-12-01T10:00:00.000Z",
      "created_at": "2026-12-01T09:00:00.000Z",
      "updated_at": "2026-12-01T10:00:00.000Z"
    },
    "access_token": "eyJ...",
    "refresh_token": "8f3c...",
    "token_type": "Bearer",
    "expires_in": 3600,
    "refresh_expires_in": 2592000
  }
}
```

Error: `401` kredensial salah, `403` email belum diverifikasi atau akun ditangguhkan, `429` terlalu sering.

### `POST /auth/refresh` — publik

Body: `{ "refresh_token": "..." }`. Respons `200` sama bentuknya dengan login (token baru). Refresh token lama otomatis tidak berlaku lagi. Error `401` bila token tidak valid/kedaluwarsa.

### `POST /auth/logout` — login

Body: `{ "refresh_token": "..." }`. Respons `200` dengan `data: null`. Client sebaiknya menghapus kedua token dari penyimpanan.

### `POST /auth/forgot-password` — publik

Body: `{ "email": "..." }`. Selalu membalas sukses agar tidak membocorkan email mana yang terdaftar:

```json
{ "success": true, "message": "Jika email terdaftar, kode reset password telah dikirim.", "data": { "otp_expires_in": 600 } }
```

Cooldown 60 detik → `429` + `Retry-After`.

### `POST /auth/reset-password` — publik

Body:

```json
{ "email": "john@example.com", "otp": "1234", "password": "passwordBaru123" }
```

Respons `200`, semua sesi lama dicabut sehingga user harus login ulang. Error `400` kode salah/kedaluwarsa, `429` percobaan habis.

---

## 3. Profil & minat (`/me`)

### `GET /me` — login (boleh sebelum verifikasi)

```json
{
  "success": true,
  "message": "Profil berhasil diambil",
  "data": {
    "id": 1, "full_name": "John Doe", "email": "john@example.com",
    "university": "Universitas Indonesia", "major": "Teknik Informatika",
    "linkedin_url": null, "website": null,
    "role": "USER", "status": "ACTIVE",
    "email_verified_at": "2026-12-01T10:00:00.000Z",
    "created_at": "...", "updated_at": "...",
    "interests": [ { "id": 1, "name": "Design", "slug": "design" } ],
    "skills": ["Figma", "UI Design"]
  }
}
```

### `PATCH /me` — terverifikasi

Field yang boleh dikirim: `full_name` (2–255), `university`, `major` (1–255), `linkedin_url`, `website` (URL HTTP/HTTPS, `""` atau `null` untuk mengosongkan). Minimal satu field. Field lain ditolak `400`.

```json
{ "full_name": "John Doe", "website": null }
```

Respons `200` berisi profil terbaru dengan bentuk seperti `GET /me`.

### `PUT /me/interests` — terverifikasi

```json
{ "subject_ids": [1, 2] }
```

Mengganti seluruh minat. `200` mengembalikan daftar subject: `data: [{ id, name, slug }]`.

### `PUT /me/skills` — terverifikasi

```json
{ "skills": ["Figma", "React"] }
```

Maksimal 20 item, tiap item 1–80 karakter, duplikat otomatis dihapus. `200` mengembalikan `data: ["Figma", "React"]`.

### `GET /users/:id` — terverifikasi

Profil publik helper. **Tidak** berisi email/role/status. `404` bila tidak ada atau akun tidak aktif.

```json
{ "id": 2, "full_name": "Helper", "university": "...", "major": "...", "linkedin_url": null, "website": null, "created_at": "..." }
```

### `GET /users/:id/reviews` — terverifikasi

Query: `page`, `limit`. Respons berpaginasi:

```json
{
  "success": true, "message": "Daftar review helper berhasil diambil",
  "data": [
    { "id": 1, "rating": 5, "comment": "Cepat!", "created_at": "...",
      "requester": { "id": 1, "full_name": "John", "university": "...", "major": "..." } }
  ],
  "meta": { "page": 1, "limit": 20, "total": 1, "total_pages": 1 }
}
```

### `GET /meta/subjects` — publik

Katalog bidang untuk layar Interest, Create Request, dan Filter. Query opsional `q`:

```json
{ "success": true, "message": "Daftar subject berhasil diambil",
  "data": [ { "id": 1, "name": "Design", "slug": "design" } ] }
```

---

## 4. Request

Model request yang dikembalikan:

```json
{
  "id": 1,
  "title": "Bantu Desain Wireframe",
  "description": "Deskripsi...",
  "estimated_time": "moderate",
  "deadline_at": "2026-12-31T23:59:59.000Z",
  "budget_amount": 150000,
  "status": "OPEN",
  "created_at": "...", "updated_at": "...",
  "is_expired": false,
  "requester": { "id": 1, "full_name": "John", "university": "...", "major": "..." },
  "tags": [ { "id": 1, "name": "Design", "slug": "design" } ]
}
```

`status` bernilai `OPEN`, `ON_PROGRESS`, `COMPLETED`, atau `CANCELLED`.

### `POST /requests` — terverifikasi

| Field | Tipe | Aturan |
|---|---|---|
| `title` | string | 5–150 karakter setelah trim |
| `description` | string | 10–10.000 karakter setelah trim |
| `estimated_time` | string | `fast` \| `moderate` \| `extended` |
| `deadline_at` | string | ISO 8601, harus di masa depan |
| `budget_amount` | integer | 0 – 2.147.483.647 (0 = gratis) |
| `tag_ids` | number[] | 1–5 ID tag valid, tanpa duplikat |

Field seperti `requester_id`, `status`, `helper_id`, `id`, dan timestamp ditolak `400`.

Respons `201` berisi objek request lengkap.

### `GET /requests` — terverifikasi

Hanya menampilkan request berstatus `OPEN` dan tidak disembunyikan admin.

Query opsional:

| Param | Arti |
|---|---|
| `q` | cari pada judul & deskripsi |
| `subject` | slug subject, mis. `design` |
| `sort` | `newest` (default) \| `deadline` \| `budget` |
| `page`, `limit` | default `1` dan `20`, maks `50` |

Respons berpaginasi berisi array request.

### `GET /requests/:id` — terverifikasi

`200` objek request. `404` bila tidak ada/dihapus, `400` bila ID bukan angka.

### `PATCH /requests/:id` — terverifikasi

Hanya pemilik. Body boleh sebagian dari field create, ditambah `tag_ids` untuk mengganti seluruh tag. Minimal satu field.

Ditolak `409` bila status bukan `OPEN` (mis. sudah ada assignment) — ini yang mengunci budget setelah agreement.

Respons `200` berisi request terbaru.

### `POST /requests/:id/cancel` — terverifikasi

Tanpa body. Mengubah status menjadi `CANCELLED`. `409` bila sudah ada assignment aktif, `403` bila bukan pemilik.

```json
{ "success": true, "message": "Request berhasil dibatalkan", "data": null }
```

### `GET /me/requests` — terverifikasi

Request milik sendiri. Query sama dengan `GET /requests` plus:

| `status` | Hasil |
|---|---|
| `floating` | request `OPEN` |
| `on_progress` | request `ON_PROGRESS` |
| `completed` | request `COMPLETED` |

Nilai lain → `400`.

### `GET /me/home` — terverifikasi

Ringkasan layar Home: request milik sendiri yang sedang berjalan (`ON_PROGRESS`), diurutkan berdasarkan deadline terdekat, maksimal 10.

```json
{ "success": true, "message": "Ringkasan Home berhasil diambil",
  "data": { "ongoing": [ /* objek request */ ] } }
```

---

## 5. Reply

Objek reply:

```json
{
  "id": 10,
  "message": "Saya bisa bantu, berpengalaman 3 tahun.",
  "created_at": "...", "updated_at": "...",
  "helper": { "id": 2, "full_name": "Helper", "university": "...", "major": "..." }
}
```

### `GET /requests/:id/replies` — terverifikasi

Query `page`, `limit`. Respons berpaginasi berisi array reply, terbaru lebih dulu.

### `POST /requests/:id/replies` — terverifikasi

Body: `{ "message": "..." }` (1–1.000 karakter).

Aturan: bukan pemilik request, request harus `OPEN`, satu reply per helper per request.

Respons `201`:

```json
{ "success": true, "message": "Reply berhasil dikirim",
  "data": { "id": 10, "request_id": 1, "message": "...", "created_at": "...", "updated_at": "..." } }
```

Error: `403` pemilik request, `409` sudah pernah reply / request bukan `OPEN`.

### `DELETE /replies/:id` — terverifikasi

Hanya pemilik reply. Respons `200` dengan `data: null` (bukan `204`).

---

## 6. Chat

### `GET /conversations` — terverifikasi

Query opsional `q` (cari judul request atau isi pesan). Tanpa paginasi.

```json
{
  "success": true, "message": "Daftar percakapan berhasil diambil",
  "data": [
    {
      "id": 5,
      "request": { "id": 1, "title": "Bantu Desain Wireframe" },
      "counterpart": { "id": 2, "full_name": "Helper" },
      "role": "requester",
      "last_message": { "id": 99, "sender_id": 2, "body": "Siap", "file_key": null, "created_at": "..." },
      "unread_count": 2,
      "declined_at": null,
      "last_message_at": "..."
    }
  ]
}
```

`role` bernilai `requester` atau `helper` — posisi Anda di percakapan itu.

### `POST /conversations` — terverifikasi

Body: `{ "requestId": 1, "helperId": 2 }`.

- Jika Anda **pemilik request**, `helperId` wajib.
- Jika Anda **helper**, `helperId` diabaikan (memakai ID Anda).

Respons `201` bila baru dibuat, `200` bila sudah ada:

```json
{ "success": true, "message": "Percakapan berhasil dibuat",
  "data": { "id": 5, "request_id": 1, "requester_id": 1, "helper_id": 2,
            "counterpart": { "id": 2, "full_name": "Helper" }, "created_at": "..." } }
```

Error: `409` bila percakapan sudah pernah ditolak (decline bersifat final).

### `GET /conversations/:id` — terverifikasi

```json
{ "success": true, "message": "Detail percakapan berhasil diambil",
  "data": {
    "id": 5,
    "request": { "id": 1, "title": "...", "status": "ON_PROGRESS", "deadline_at": "...", "budget_amount": 150000 },
    "counterpart": { "id": 2, "full_name": "Helper" },
    "role": "requester",
    "declined_at": null,
    "created_at": "..."
  } }
```

### `GET /conversations/:id/messages` — terverifikasi

Cursor pagination. Query `before` = ID pesan; kosongkan untuk halaman pertama.

```json
{
  "success": true, "message": "Riwayat pesan berhasil diambil",
  "data": [
    { "id": 97, "conversation_id": 5, "sender_id": 1, "body": "Halo", "file_key": null, "created_at": "..." }
  ],
  "meta": { "limit": 30, "next_before": 68 }
}
```

Pesan diurutkan **dari terlama ke terbaru**. `meta.next_before` bernilai `null` bila sudah tidak ada halaman lebih lama; jika tidak null, kirim sebagai `?before=<next_before>` untuk memuat pesan sebelumnya.

### `POST /conversations/:id/messages` — terverifikasi

Body: kirim **salah satu atau keduanya**:

```json
{ "body": "Halo, saya siap bantu" }
```
```json
{ "fileKey": "chat/abc123.pdf" }
```

`body` maks 4.000 karakter; `fileKey` 1–512 karakter (hasil unggah ke storage Anda).

Respons `201` berisi objek pesan. Error `409` bila percakapan sudah ditolak.

### `POST /conversations/:id/read` — terverifikasi

Tanpa body. Menandai pesan sudah dibaca sampai sekarang.

```json
{ "success": true, "message": "Percakapan ditandai sudah dibaca", "data": { "read_at": "..." } }
```

### `POST /conversations/:id/decline` — terverifikasi

Hanya **pemilik request**. Body opsional: `{ "reason": "Sudah dapat helper lain" }` (maks 500).

```json
{ "success": true, "message": "Helper berhasil ditolak",
  "data": { "id": 5, "declined_at": "...", "reason": "..." } }
```

Setelah ditolak, percakapan tidak bisa dipakai lagi (`409`).

### WebSocket `/ws`

Koneksi: `ws://localhost:3000/ws?token=<access_token>`

Pesan masuk (dari server):

```json
{ "type": "connected", "data": { "user_id": 1 } }
{ "type": "message:new", "data": { /* objek pesan */ } }
{ "type": "message:read", "data": { "user_id": 2, "read_at": "..." } }
{ "type": "assignment:updated", "data": { "assignment_id": 3, "status": "ON_PROGRESS" } }
{ "type": "typing", "data": { "conversation_id": 5, "user_id": 2 } }
{ "type": "error", "message": "..." }
```

Pesan keluar (dikirim client) untuk indikator mengetik:

```json
{ "type": "typing", "conversationId": 5 }
```

Token salah → server mengirim `{"type":"error"}` lalu menutup dengan kode `4401`.

---

## 7. Assignment, agreement, penyelesaian, pembatalan

Status assignment: `PENDING_AGREEMENT` → `ON_PROGRESS` → `COMPLETION_REQUESTED` → `COMPLETED`, dengan jalur samping `CANCELLATION_REQUESTED` → `CANCELLED` dan `DISPUTED`.

### `POST /requests/:id/assignments` — terverifikasi

Hanya pemilik request. Body: `{ "helperId": 2 }`.

Membuat assignment + draft agreement, lalu request menjadi `ON_PROGRESS`.

Respons `201` berisi detail assignment (bentuk sama dengan `GET /assignments/:id`).

Error: `409` request bukan `OPEN` / assignment helper itu sudah ada / helper ditangguhkan, `400` helper = diri sendiri.

### `GET /assignments/:id` — terverifikasi

```json
{
  "success": true, "message": "Detail assignment berhasil diambil",
  "data": {
    "id": 3, "status": "PENDING_AGREEMENT", "amount": 150000,
    "request_id": 1, "requester_id": 1, "helper_id": 2,
    "funded_at": null, "completed_at": null, "cancelled_at": null,
    "created_at": "...", "updated_at": "...",
    "request": { "id": 1, "title": "...", "description": "...", "deadline_at": "...",
                 "estimated_time": "moderate", "budget_amount": 150000, "status": "ON_PROGRESS" },
    "requester": { "id": 1, "full_name": "...", "university": "...", "major": "..." },
    "helper": { "id": 2, "full_name": "...", "university": "...", "major": "..." },
    "agreement": {
      "terms": { "request_id": 1, "title": "...", "description": "...", "deadline_at": "...",
                 "estimated_time": "moderate", "amount": 150000 },
      "requester_approved_at": null,
      "helper_approved_at": null,
      "fully_approved": false
    },
    "review": null
  }
}
```

### `GET /assignments/:id/agreement` — terverifikasi

```json
{ "success": true, "message": "Isi agreement berhasil diambil",
  "data": { "assignment_id": 3, "status": "PENDING_AGREEMENT",
            "terms": { }, "requester_approved_at": null, "helper_approved_at": null, "fully_approved": false } }
```

### `POST /assignments/:id/agreement/approve` — terverifikasi

Tanpa body. Masing-masing pihak menekan tombol setuju sekali.

```json
{ "success": true, "message": "Agreement berhasil disetujui",
  "data": { "assignment_id": 3, "requester_approved_at": "...", "helper_approved_at": null, "fully_approved": false } }
```

Error `409` bila status bukan `PENDING_AGREEMENT` atau Anda sudah menyetujui.

### `POST /assignments/:id/fund` — terverifikasi

Hanya requester, tanpa body. **Kedua pihak wajib sudah approve.** Dana ditahan dari saldo dompet (`held`), status jadi `ON_PROGRESS`.

Respons `200` berisi detail assignment. Error `409` bila agreement belum lengkap atau saldo tidak mencukupi (`Saldo dompet tidak mencukupi...`).

### `POST /assignments/:id/completion` — terverifikasi

Tanpa body. Mengajukan pekerjaan selesai; status menjadi `COMPLETION_REQUESTED`.

### `POST /assignments/:id/completion/confirm` — terverifikasi

Tanpa body. **Pengaju tidak boleh mengonfirmasi sendiri.** Dana escrow dilepas ke helper, request menjadi `COMPLETED`.

### `POST /assignments/:id/completion/reject` — terverifikasi

Tanpa body. Kembali ke `ON_PROGRESS`.

### `POST /assignments/:id/cancellation` — terverifikasi

Body: `{ "reason": "Alasan pembatalan" }` (1–1.000 karakter). Status menjadi `CANCELLATION_REQUESTED`.

### `POST /assignments/:id/cancellation/confirm` — terverifikasi

Tanpa body. Pengaju tidak boleh konfirmasi sendiri. Dana escrow dikembalikan ke requester (`REFUND`), request kembali `OPEN`.

### `POST /assignments/:id/cancellation/reject` — terverifikasi

Tanpa body. Kembali ke `ON_PROGRESS` (atau `PENDING_AGREEMENT` bila belum didanai).

### `POST /assignments/:id/review` — terverifikasi

Hanya requester, setelah `COMPLETED`, sekali saja.

```json
{ "rating": 5, "comment": "Hasil rapi dan cepat" }
```

`rating` integer 1–5, `comment` opsional maks 2.000 karakter. Respons `201` berisi objek review. Error `409` bila sudah pernah review atau status belum `COMPLETED`.

### `POST /assignments/:id/disputes` — terverifikasi

```json
{ "reason": "Hasil tidak sesuai kesepakatan", "evidenceKeys": ["dispute/bukti1.png"] }
```

`reason` wajib maks 2.000, `evidenceKeys` opsional maksimal 10 item (1–512 karakter tiap item). Status assignment menjadi `DISPUTED`, menunggu admin.

### `GET /me/assignments` — terverifikasi

Query: `role=requester|helper`, `status=` (boleh dipisah koma, mis. `ON_PROGRESS,COMPLETED`), `page`, `limit`.

```json
{
  "success": true, "message": "Daftar assignment berhasil diambil",
  "data": [
    { "id": 3, "status": "ON_PROGRESS", "amount": 150000,
      "request_id": 1, "requester_id": 1, "helper_id": 2,
      "funded_at": "...", "completed_at": null, "created_at": "...",
      "request": { "id": 1, "title": "...", "deadline_at": "...", "status": "ON_PROGRESS" } }
  ],
  "meta": { "page": 1, "limit": 20, "total": 1, "total_pages": 1 }
}
```

---

## 8. Dompet & pembayaran

### `GET /me/wallet` — terverifikasi

```json
{ "success": true, "message": "Saldo dompet berhasil diambil",
  "data": { "balance": 200000, "held": 150000, "available": 200000, "updated_at": "..." } }
```

- `balance` = saldo yang bisa dipakai/tarik
- `held` = dana yang sedang ditahan untuk escrow
- `available` = sama dengan `balance` (dana held sudah tidak termasuk)

### `GET /me/transactions` — terverifikasi

Query `page`, `limit`. Setiap baris:

```json
{ "id": 12, "user_id": 1, "type": "TOPUP", "amount": 100000, "balance_after": 200000,
  "reference_type": "PAYMENT", "reference_id": 4, "note": "Top up saldo via QRIS", "created_at": "..." }
```

`type`: `TOPUP`, `WITHDRAWAL`, `HOLD`, `RELEASE`, `REFUND`, `PAYOUT`.

### `POST /me/topups` — terverifikasi

```json
{ "amount": 100000, "method": "qris" }
```

`amount` integer 1.000 – 20.000.000. `method` hanya `qris`.

Respons `201` (QR siap) atau `202` (masih diproses provider):

```json
{
  "success": true, "message": "QRIS berhasil dibuat",
  "data": {
    "id": 4, "order_id": "TOPUP-1-1733000000000", "provider": "midtrans",
    "payment_method": "qris", "payment_status": "PENDING", "amount": 100000,
    "qr_string": "00020101021226...", "qr_url": "https://api.sandbox.midtrans.com/v2/qris/.../qr-code",
    "expires_at": "2026-12-01T12:15:00.000Z", "paid_at": null, "created_at": "..."
  }
}
```

Tampilkan `qr_string` sebagai QR (atau render `qr_url`). QR yang masih aktif untuk nominal sama akan dikembalikan ulang (tidak menagih ganda). Error `503` bila `MIDTRANS_KEY` belum diisi.

### `POST /me/topups/:id/sync` — terverifikasi

Tanpa body. Memeriksa status ke Midtrans — pakai sebagai cadangan bila webhook telat, misal saat pengguna kembali dari aplikasi e-wallet.

```json
{ "success": true, "message": "Pembayaran berhasil disinkronkan",
  "data": { "id": 4, "payment_status": "PAID", "amount": 100000, "paid_at": "..." } }
```

`payment_status` bisa `PENDING`, `PAID`, `EXPIRED`, `FAILED`.

### `GET /me/bank-accounts` — terverifikasi

```json
{ "success": true, "message": "Daftar rekening berhasil diambil",
  "data": [ { "id": 1, "bank_code": "BCA", "account_holder_name": "John Doe",
              "account_number_masked": "********1234", "created_at": "..." } ] }
```

### `POST /me/bank-accounts` — terverifikasi

```json
{ "bankCode": "BCA", "accountHolderName": "John Doe", "accountNumber": "1234567890" }
```

`bankCode` 3–30 huruf, `accountHolderName` 1–255, `accountNumber` 6–20 digit. Nomor lengkap **tidak disimpan**; hanya versi tersamar. Respons `201` berisi objek rekening tersamar.

### `POST /me/withdrawals` — terverifikasi

```json
{ "amount": 50000, "bankAccountId": 1 }
```

`amount` minimal 10.000 dan tidak boleh melebihi saldo. Respons `201`:

```json
{ "success": true, "message": "Penarikan berhasil diajukan",
  "data": { "id": 2, "user_id": 1, "bank_account_id": 1, "amount": 50000,
            "status": "PENDING", "processed_at": null, "failure_reason": null, "created_at": "..." } }
```

Error `409` bila saldo tidak cukup, `404` bila rekening bukan milik Anda.

### `GET /me/withdrawals` — terverifikasi

Query `page`, `limit`. Setiap baris menyertakan `bank_account` ringkas (`id`, `bank_code`, `account_number_masked`).

### `POST /webhooks/payments/:provider` — publik

Dipakai **Midtrans**, bukan frontend. URL yang didaftarkan: `POST /api/v1/webhooks/payments/midtrans`. Signature diverifikasi; notifikasi berulang tidak menambah saldo dua kali.

---

## 9. Admin

Semua endpoint di bawah butuh token dengan role `ADMIN`. Non-admin → `403`.

### `GET /admin/dashboard/summary`

```json
{ "success": true, "message": "Ringkasan dashboard berhasil diambil",
  "data": { "total_users": 25, "verified_users": 18, "active_helpers": 3,
            "running_requests": 4, "pending_verifications": 2,
            "open_reports": 1, "open_disputes": 0 } }
```

Tambahkan `?format=csv` untuk ekspor: `data: { csv: "...", filename: "ringkasan-admin.csv" }`.

### `GET /admin/pending-counts`

```json
{ "success": true, "message": "Jumlah antrean berhasil diambil",
  "data": { "verifications": 2, "reports": 1, "disputes": 0 } }
```

### `GET /admin/verifications`

Query `status=PENDING|APPROVED|REJECTED`, `q`, `page`, `limit`. Baris berisi data verifikasi + `user` (`id`, `full_name`, `email`, `university`, `major`).

### `GET /admin/verifications/:id`

Sama seperti di atas, ditambah `document_url` (saat ini `null`; gunakan `document_key` dengan storage Anda).

### `POST /admin/verifications/:id/claim`

Tanpa body. Menandai sedang ditinjau. `409` bila sudah diputuskan atau diklaim admin lain.

### `POST /admin/verifications/:id/approve`

Body opsional `{ "note": "..." }`.

### `POST /admin/verifications/:id/reject`

Body wajib `{ "note": "Alasan penolakan" }`.

### `GET /admin/users`

Query `status=ACTIVE|SUSPENDED`, `q`, `page`, `limit`.

### `GET /admin/users/:id`

Profil + `wallet` (`balance`, `held`) + `stats` (`total_requests`, `completed_as_helper`, `reports_received`).

### `POST /admin/users/:id/suspend`

```json
{ "days": 7, "reason": "Spam request" }
```

`days` boleh `null` untuk penangguhan tanpa batas. Semua sesi pengguna langsung dicabut. `409` bila target adalah admin.

### `POST /admin/users/:id/reactivate`

Body wajib `{ "reason": "Banding diterima" }`.

### `POST /admin/users/:id/warn`

Body wajib `{ "note": "Peringatan..." }`.

### `GET /admin/reports`

Query `targetType=REQUEST|USER`, `status=OPEN|RESOLVED|DISMISSED`, `page`, `limit`.

### `GET /admin/reports/:id`

Detail + `reporter` (termasuk email).

### `POST /admin/reports/:id/claim`

Tanpa body.

### `POST /admin/reports/:id/resolve`

```json
{ "action": "HIDE_REQUEST", "reason": "Melanggar aturan" }
```

`action` maks 40 karakter (mis. `HIDE_REQUEST`, `WARN_USER`). Status menjadi `RESOLVED`.

### `POST /admin/reports/:id/dismiss`

Body opsional `{ "reason": "Tidak terbukti" }`. Status menjadi `DISMISSED`.

### `POST /admin/requests/:id/moderate`

```json
{ "action": "HIDE", "reason": "Konten tidak pantas" }
```

`action`: `HIDE` (sembunyikan dari Explore), `REMOVE` (hapus lunak), `KEEP` (hanya dicatat). `reason` wajib.

### `POST /admin/requests/:id/restore`

Body opsional `{ "reason": "..." }`. Memulihkan request yang disembunyikan/dihapus.

### `GET /admin/disputes`

Query `status=OPEN|RESOLVED`, `page`, `limit`.

### `GET /admin/disputes/:id`

```json
{
  "success": true, "message": "Detail dispute berhasil diambil",
  "data": {
    "id": 1, "assignment_id": 3, "raised_by": 1,
    "reason": "...", "evidence_keys": ["dispute/bukti1.png"],
    "status": "OPEN", "decision": null, "refund_amount": null,
    "assignment": { "id": 3, "request_id": 1, "requester_id": 1, "helper_id": 2,
                    "amount": 150000, "status": "DISPUTED", "funded_at": "..." },
    "chat_snippet": [ { "id": 97, "sender_id": 1, "body": "...", "file_key": null, "created_at": "..." } ],
    "created_at": "...", "resolved_at": null
  }
}
```

### `POST /admin/disputes/:id/request-evidence`

Body wajib `{ "note": "Mohon unggah bukti transfer" }`. Kedua pihak menerima notifikasi.

### `POST /admin/disputes/:id/resolve`

```json
{ "decision": "PARTIAL_REFUND", "refundAmount": 50000, "basis": "Pekerjaan separuh selesai" }
```

`decision`: `FULL_REFUND` | `PARTIAL_REFUND` | `RELEASE`. `refundAmount` **wajib** untuk `PARTIAL_REFUND` (0..amount) dan tidak boleh diisi untuk `RELEASE`. `basis` wajib.

Respons `200`:

```json
{ "success": true, "message": "Dispute berhasil diputuskan",
  "data": { "id": 1, "decision": "PARTIAL_REFUND", "refund_amount": 50000, "released_amount": 100000 } }
```

Efek: refund dikembalikan ke requester, sisanya dibayarkan ke helper, assignment menjadi `COMPLETED` (atau `CANCELLED` untuk `FULL_REFUND`), request mengikuti.

### `GET /admin/transactions`

Query `type=TOPUP|WITHDRAWAL|HOLD|RELEASE|REFUND|PAYOUT`, `date=YYYY-MM-DD`, `q`, `page`, `limit`. Baris menyertakan `user` (`id`, `full_name`).

### `GET /admin/transactions/summary`

```json
{ "success": true, "message": "Ringkasan transaksi berhasil diambil",
  "data": { "date": "2026-12-01", "held_funds": 150000, "paid_today": 200000,
            "pending_disputes": 1, "failed_payouts": 0 } }
```

### `GET /admin/transactions/:id`

Detail transaksi + `user_history` (10 mutasi terakhir pengguna tersebut).

### `POST /admin/transactions/:id/request-fix`

Body wajib `{ "note": "Mohon perbaiki nomor rekening" }`. Pengguna menerima notifikasi.

### `POST /admin/transactions/:id/retry`

Tanpa body. Memproses ulang pencairan terkait (`PENDING` → `PROCESSED`).

### `GET /admin/transactions/:id/export`

```json
{ "success": true, "message": "Detail transaksi diekspor",
  "data": { "csv": "id,user_id,...", "filename": "transaction-1.csv" } }
```

### `GET /admin/audit-logs`

Query `entityType` (mis. `ASSIGNMENT`, `REQUEST`, `USER`, `DISPUTE`), `entityId`, `page`, `limit`.

```json
{ "success": true, "message": "Jejak audit berhasil diambil",
  "data": [ { "id": 1, "actor_id": 9, "action": "ASSIGNMENT_FUNDED",
              "entity_type": "ASSIGNMENT", "entity_id": 3,
              "metadata": { "amount": 150000 }, "created_at": "..." } ],
  "meta": { "page": 1, "limit": 20, "total": 1, "total_pages": 1 } }
```

---

## 10. Alur end-to-end untuk frontend

**Registrasi → login**
1. `POST /auth/register`
2. `POST /auth/verify-email` (kode 4 digit dari email)
3. `POST /auth/login` → simpan `access_token` + `refresh_token`

**Requester membuat request sampai pekerjaan selesai**
1. `POST /requests` → dapat `request.id`
2. Helper `POST /requests/:id/replies`
3. Requester melihat reply: `GET /requests/:id/replies`
4. Requester memilih helper: `POST /requests/:id/assignments` `{ helperId }`
5. Kedua pihak `POST /assignments/:id/agreement/approve`
6. Requester top up bila saldo kurang: `POST /me/topups` → scan QR → `POST /me/topups/:id/sync`
7. Requester `POST /assignments/:id/fund`
8. Chat: `POST /conversations` `{ requestId, helperId }` lalu kirim pesan
9. Pekerjaan selesai: `POST /assignments/:id/completion`
10. Pihak lain `POST /assignments/:id/completion/confirm` → dana masuk ke helper
11. Requester `POST /assignments/:id/review` `{ rating, comment }`

**Helper mencairkan saldo**
1. `POST /me/bank-accounts`
2. `POST /me/withdrawals` (minimal 10.000)

**Bila terjadi masalah**
Helper/requester `POST /assignments/:id/disputes`, lalu admin menyelesaikan lewat `POST /admin/disputes/:id/resolve`.

---

## 11. Endpoint yang belum tersedia

Bagian ini sengaja dicatat agar frontend tidak memanggil endpoint yang belum ada:

| Fitur | Status |
|---|---|
| `POST /me/avatar` | belum |
| `POST/DELETE /me/portfolio` | belum |
| `POST/GET /me/student-verification` | belum (tabel & endpoint admin sudah siap) |
| `POST /uploads/presign` | belum — kirim `fileKey` manual untuk chat |
| `GET /helpers` | belum |
| `POST /helpers/:id/direct-requests` | belum |
| `GET /me/notifications`, `POST /me/notifications/:id/read`, `POST /me/devices` | belum (notifikasi tersimpan di DB, belum ada endpoint baca) |
| `POST /reports`, `POST/DELETE /blocks` | belum (penanganan admin sudah siap) |

Untuk unggah file sementara ini, frontend dapat memakai storage sendiri lalu mengirim string `fileKey` / `documentKey` ke endpoint terkait.

---

## 12. Ringkasan endpoint

| Method | Path | Akses |
|---|---|---|
| POST | `/auth/register` | publik |
| POST | `/auth/verify-email` | publik |
| POST | `/auth/resend-otp` | publik |
| POST | `/auth/login` | publik |
| POST | `/auth/refresh` | publik |
| POST | `/auth/logout` | login |
| POST | `/auth/forgot-password` | publik |
| POST | `/auth/reset-password` | publik |
| GET | `/health` | publik |
| GET | `/me` | login |
| PATCH | `/me` | terverifikasi |
| PUT | `/me/interests` | terverifikasi |
| PUT | `/me/skills` | terverifikasi |
| GET | `/me/requests` | terverifikasi |
| GET | `/me/assignments` | terverifikasi |
| GET | `/me/home` | terverifikasi |
| GET | `/me/wallet` | terverifikasi |
| GET | `/me/transactions` | terverifikasi |
| POST | `/me/topups` | terverifikasi |
| POST | `/me/topups/:id/sync` | terverifikasi |
| GET/POST | `/me/bank-accounts` | terverifikasi |
| GET/POST | `/me/withdrawals` | terverifikasi |
| GET | `/users/:id` | terverifikasi |
| GET | `/users/:id/reviews` | terverifikasi |
| GET | `/meta/subjects` | publik |
| GET/POST | `/requests` | terverifikasi |
| GET/PATCH | `/requests/:id` | terverifikasi |
| POST | `/requests/:id/cancel` | terverifikasi |
| GET/POST | `/requests/:id/replies` | terverifikasi |
| DELETE | `/replies/:id` | terverifikasi |
| POST | `/requests/:id/assignments` | terverifikasi |
| GET | `/assignments/:id` | terverifikasi |
| GET | `/assignments/:id/agreement` | terverifikasi |
| POST | `/assignments/:id/agreement/approve` | terverifikasi |
| POST | `/assignments/:id/fund` | terverifikasi |
| POST | `/assignments/:id/completion` | terverifikasi |
| POST | `/assignments/:id/completion/confirm` | terverifikasi |
| POST | `/assignments/:id/completion/reject` | terverifikasi |
| POST | `/assignments/:id/cancellation` | terverifikasi |
| POST | `/assignments/:id/cancellation/confirm` | terverifikasi |
| POST | `/assignments/:id/cancellation/reject` | terverifikasi |
| POST | `/assignments/:id/review` | terverifikasi |
| POST | `/assignments/:id/disputes` | terverifikasi |
| GET/POST | `/conversations` | terverifikasi |
| GET | `/conversations/:id` | terverifikasi |
| GET/POST | `/conversations/:id/messages` | terverifikasi |
| POST | `/conversations/:id/read` | terverifikasi |
| POST | `/conversations/:id/decline` | terverifikasi |
| WS | `/ws` | token via query |
| POST | `/webhooks/payments/:provider` | publik + signature |
| GET | `/admin/dashboard/summary` | admin |
| GET | `/admin/pending-counts` | admin |
| GET | `/admin/verifications`, `/admin/verifications/:id` | admin |
| POST | `/admin/verifications/:id/claim`, `/approve`, `/reject` | admin |
| GET | `/admin/users`, `/admin/users/:id` | admin |
| POST | `/admin/users/:id/suspend`, `/reactivate`, `/warn` | admin |
| GET | `/admin/reports`, `/admin/reports/:id` | admin |
| POST | `/admin/reports/:id/claim`, `/resolve`, `/dismiss` | admin |
| POST | `/admin/requests/:id/moderate`, `/restore` | admin |
| GET | `/admin/disputes`, `/admin/disputes/:id` | admin |
| POST | `/admin/disputes/:id/request-evidence`, `/resolve` | admin |
| GET | `/admin/transactions`, `/summary`, `/:id`, `/:id/export` | admin |
| POST | `/admin/transactions/:id/request-fix`, `/retry` | admin |
| GET | `/admin/audit-logs` | admin |
