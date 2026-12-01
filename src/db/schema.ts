import { sql } from 'drizzle-orm';
import {
  check, index, integer, jsonb, pgEnum, pgTable, primaryKey, serial,
  text, timestamp, unique, varchar,
} from 'drizzle-orm/pg-core';

// Nama tabel/kolom auth mengikuti schema asli. password harus berisi hash.
// Timestamp auth lama dipertahankan; tabel baru menggunakan timestamptz.
export const user_role_enum = pgEnum('user_role_enum', ['USER', 'ADMIN']);
export const account_status_enum = pgEnum('account_status_enum', ['ACTIVE', 'SUSPENDED']);

export const user_table = pgTable('user_table', {
  id: serial('id').primaryKey(),
  full_name: varchar('full_name', { length: 255 }).notNull(),
  email: text('email').unique().notNull(),
  password: varchar('password', { length: 255 }).notNull(),
  university: varchar('university', { length: 255 }).notNull(),
  major: varchar('major', { length: 255 }).notNull(),
  // Opsional sesuai desain; migration hanya melepas NOT NULL pada dua kolom ini.
  linkedin_url: varchar('linkedin_url', { length: 255 }),
  website: varchar('website', { length: 255 }),
  role: user_role_enum('role').default('USER').notNull(),
  status: account_status_enum('status').default('ACTIVE').notNull(),
  // Diisi saat suspend: sampai kapan akun ditangguhkan dan alasannya.
  suspended_until: timestamp('suspended_until', { withTimezone: true }),
  suspension_reason: text('suspension_reason'),
  email_verified_at: timestamp('email_verified_at', { withTimezone: true }),
  created_at: timestamp('created_at').defaultNow().notNull(),
  updated_at: timestamp('updated_at').defaultNow().notNull(),
});

export const registration_otp_table = pgTable('registration_otp_table', {
  user_id: integer('user_id').primaryKey()
    .references(() => user_table.id, { onDelete: 'cascade' }),
  otp_hash: varchar('otp_hash', { length: 255 }).notNull(),
  expires_at: timestamp('expires_at', { withTimezone: true }).notNull(),
  attempts: integer('attempts').default(0).notNull(),
  last_sent_at: timestamp('last_sent_at', { withTimezone: true }).defaultNow().notNull(),
});

export const password_reset_otp_table = pgTable('password_reset_otp_table', {
  user_id: integer('user_id').primaryKey()
    .references(() => user_table.id, { onDelete: 'cascade' }),
  otp_hash: varchar('otp_hash', { length: 255 }).notNull(),
  expires_at: timestamp('expires_at', { withTimezone: true }).notNull(),
  attempts: integer('attempts').default(0).notNull(),
  last_sent_at: timestamp('last_sent_at', { withTimezone: true }).defaultNow().notNull(),
});

// Hanya hash SHA-256 yang disimpan; token asli tidak pernah masuk database.
export const refresh_token_table = pgTable('refresh_token_table', {
  id: serial('id').primaryKey(),
  user_id: integer('user_id').notNull()
    .references(() => user_table.id, { onDelete: 'cascade' }),
  token_hash: varchar('token_hash', { length: 64 }).notNull().unique(),
  expires_at: timestamp('expires_at', { withTimezone: true }).notNull(),
  revoked_at: timestamp('revoked_at', { withTimezone: true }),
  created_at: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  index('refresh_token_user_idx').on(t.user_id),
]);

export const user_interest_table = pgTable('user_interest_table', {
  user_id: integer('user_id').notNull()
    .references(() => user_table.id, { onDelete: 'cascade' }),
  subject_id: integer('subject_id').notNull()
    .references(() => tag_table.id, { onDelete: 'cascade' }),
}, (t) => [
  primaryKey({ columns: [t.user_id, t.subject_id] }),
  index('user_interest_subject_idx').on(t.subject_id),
]);

export const user_skill_table = pgTable('user_skill_table', {
  user_id: integer('user_id').notNull()
    .references(() => user_table.id, { onDelete: 'cascade' }),
  name: varchar('name', { length: 80 }).notNull(),
}, (t) => [
  primaryKey({ columns: [t.user_id, t.name] }),
]);

export const estimated_time_enum = pgEnum('estimated_time_enum', [
  'fast', 'moderate', 'extended',
]);

export const request_status_enum = pgEnum('request_status_enum', [
  'OPEN', 'ON_PROGRESS', 'COMPLETED', 'CANCELLED',
]);

export const tag_table = pgTable('tag_table', {
  id: serial('id').primaryKey(),
  name: varchar('name', { length: 80 }).notNull(),
  slug: varchar('slug', { length: 80 }).unique().notNull(),
});

export const request_table = pgTable('request_table', {
  id: serial('id').primaryKey(),
  requester_id: integer('requester_id').notNull()
    .references(() => user_table.id, { onDelete: 'restrict' }),
  title: varchar('title', { length: 150 }).notNull(),
  description: text('description').notNull(),
  estimated_time: estimated_time_enum('estimated_time').notNull(),
  deadline_at: timestamp('deadline_at', { withTimezone: true }).notNull(),
  // Rupiah bulat, total penawaran untuk request, belum menjadi transaksi.
  // 0 = bantuan gratis; maksimum PostgreSQL integer = 2_147_483_647.
  budget_amount: integer('budget_amount').notNull(),
  status: request_status_enum('status').default('OPEN').notNull(),
  // Diisi Admin saat moderasi HIDE; request tersembunyi tidak tampil di Explore.
  hidden_at: timestamp('hidden_at', { withTimezone: true }),
  created_at: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  deleted_at: timestamp('deleted_at', { withTimezone: true }),
}, (t) => [
  check('request_budget_nonnegative', sql`${t.budget_amount} >= 0`),
  check('request_title_length', sql`char_length(btrim(${t.title})) BETWEEN 5 AND 150`),
  check('request_description_length', sql`char_length(btrim(${t.description})) BETWEEN 10 AND 10000`),
  index('request_feed_idx').on(t.created_at.desc(), t.id.desc())
    .where(sql`${t.deleted_at} IS NULL AND ${t.hidden_at} IS NULL`),
  index('request_owner_idx').on(t.requester_id, t.created_at.desc(), t.id.desc())
    .where(sql`${t.deleted_at} IS NULL`),
]);

export const request_tag_table = pgTable('request_tag_table', {
  request_id: integer('request_id').notNull()
    .references(() => request_table.id, { onDelete: 'cascade' }),
  tag_id: integer('tag_id').notNull()
    .references(() => tag_table.id, { onDelete: 'restrict' }),
}, (t) => [
  primaryKey({ columns: [t.request_id, t.tag_id] }),
  index('request_tag_reverse_idx').on(t.tag_id, t.request_id),
]);

// Lamaran helper pada sebuah request. Satu helper hanya boleh punya satu reply
// per request; reply bisa ditarik lalu dikirim ulang.
export const request_reply_table = pgTable('request_reply_table', {
  id: serial('id').primaryKey(),
  request_id: integer('request_id').notNull()
    .references(() => request_table.id, { onDelete: 'cascade' }),
  helper_id: integer('helper_id').notNull()
    .references(() => user_table.id, { onDelete: 'restrict' }),
  message: text('message').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  unique('request_reply_unique').on(t.request_id, t.helper_id),
  index('request_reply_request_idx').on(t.request_id, t.created_at.desc()),
  check('request_reply_message_length', sql`char_length(btrim(${t.message})) BETWEEN 1 AND 1000`),
]);

// Satu percakapan per pasangan request + helper. Watermark baca disimpan per
// pihak agar unread bisa dihitung tanpa tabel tambahan.
export const conversation_table = pgTable('conversation_table', {
  id: serial('id').primaryKey(),
  request_id: integer('request_id').notNull()
    .references(() => request_table.id, { onDelete: 'cascade' }),
  requester_id: integer('requester_id').notNull()
    .references(() => user_table.id, { onDelete: 'restrict' }),
  helper_id: integer('helper_id').notNull()
    .references(() => user_table.id, { onDelete: 'restrict' }),
  requester_last_read_at: timestamp('requester_last_read_at', { withTimezone: true }),
  helper_last_read_at: timestamp('helper_last_read_at', { withTimezone: true }),
  // Diisi requester saat menolak helper; percakapan tidak bisa dipakai lagi.
  declined_at: timestamp('declined_at', { withTimezone: true }),
  last_message_at: timestamp('last_message_at', { withTimezone: true }),
  created_at: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  unique('conversation_unique_pair').on(t.request_id, t.helper_id),
  index('conversation_requester_idx').on(t.requester_id, t.last_message_at.desc()),
  index('conversation_helper_idx').on(t.helper_id, t.last_message_at.desc()),
]);

// Pesan chat: teks (body) atau lampiran (file_key) — minimal salah satu ada.
export const message_table = pgTable('message_table', {
  id: serial('id').primaryKey(),
  conversation_id: integer('conversation_id').notNull()
    .references(() => conversation_table.id, { onDelete: 'cascade' }),
  sender_id: integer('sender_id').notNull()
    .references(() => user_table.id, { onDelete: 'restrict' }),
  body: text('body'),
  file_key: varchar('file_key', { length: 512 }),
  created_at: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  index('message_conversation_idx').on(t.conversation_id, t.id.desc()),
  check('message_content_present', sql`${t.body} IS NOT NULL OR ${t.file_key} IS NOT NULL`),
]);

// ─── Assignment & agreement (modul 4.6, 4.8, 4.9) ───────────────────────────

export const assignment_status_enum = pgEnum('assignment_status_enum', [
  'PENDING_AGREEMENT',
  'ON_PROGRESS',
  'COMPLETION_REQUESTED',
  'COMPLETED',
  'CANCELLATION_REQUESTED',
  'CANCELLED',
  'DISPUTED',
]);

export const assignment_table = pgTable('assignment_table', {
  id: serial('id').primaryKey(),
  request_id: integer('request_id').notNull()
    .references(() => request_table.id, { onDelete: 'cascade' }),
  requester_id: integer('requester_id').notNull()
    .references(() => user_table.id, { onDelete: 'restrict' }),
  helper_id: integer('helper_id').notNull()
    .references(() => user_table.id, { onDelete: 'restrict' }),
  // Nominal yang disepakati, disalin dari request saat accept help.
  amount: integer('amount').notNull(),
  status: assignment_status_enum('status').default('PENDING_AGREEMENT').notNull(),
  funded_at: timestamp('funded_at', { withTimezone: true }),
  completion_requested_at: timestamp('completion_requested_at', { withTimezone: true }),
  // Pihak yang mengajukan selesai / batal, untuk menentukan siapa yang mengonfirmasi.
  completion_requested_by: integer('completion_requested_by')
    .references(() => user_table.id, { onDelete: 'restrict' }),
  completed_at: timestamp('completed_at', { withTimezone: true }),
  cancellation_requested_at: timestamp('cancellation_requested_at', { withTimezone: true }),
  cancellation_requested_by: integer('cancellation_requested_by')
    .references(() => user_table.id, { onDelete: 'restrict' }),
  cancellation_reason: text('cancellation_reason'),
  cancelled_at: timestamp('cancelled_at', { withTimezone: true }),
  created_at: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  unique('assignment_request_helper_unique').on(t.request_id, t.helper_id),
  index('assignment_requester_idx').on(t.requester_id, t.status),
  index('assignment_helper_idx').on(t.helper_id, t.status),
  check('assignment_amount_nonnegative', sql`${t.amount} >= 0`),
]);

// Snapshot isi kontrak saat assignment dibuat agar riwayat tidak berubah
// walau request diedit kemudian.
export const agreement_table = pgTable('agreement_table', {
  id: serial('id').primaryKey(),
  assignment_id: integer('assignment_id').notNull().unique()
    .references(() => assignment_table.id, { onDelete: 'cascade' }),
  terms: jsonb('terms').notNull(),
  requester_approved_at: timestamp('requester_approved_at', { withTimezone: true }),
  helper_approved_at: timestamp('helper_approved_at', { withTimezone: true }),
  created_at: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

// Review dari requester ke helper: sekali per assignment, setelah COMPLETED.
export const review_table = pgTable('review_table', {
  id: serial('id').primaryKey(),
  assignment_id: integer('assignment_id').notNull().unique()
    .references(() => assignment_table.id, { onDelete: 'cascade' }),
  requester_id: integer('requester_id').notNull()
    .references(() => user_table.id, { onDelete: 'restrict' }),
  helper_id: integer('helper_id').notNull()
    .references(() => user_table.id, { onDelete: 'restrict' }),
  rating: integer('rating').notNull(),
  comment: text('comment'),
  created_at: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  index('review_helper_idx').on(t.helper_id, t.created_at.desc()),
  check('review_rating_range', sql`${t.rating} BETWEEN 1 AND 5`),
]);

export const dispute_status_enum = pgEnum('dispute_status_enum', ['OPEN', 'RESOLVED']);

export const dispute_decision_enum = pgEnum('dispute_decision_enum', [
  'FULL_REFUND', 'PARTIAL_REFUND', 'RELEASE',
]);

export const dispute_table = pgTable('dispute_table', {
  id: serial('id').primaryKey(),
  assignment_id: integer('assignment_id').notNull()
    .references(() => assignment_table.id, { onDelete: 'cascade' }),
  raised_by: integer('raised_by').notNull()
    .references(() => user_table.id, { onDelete: 'restrict' }),
  reason: text('reason').notNull(),
  evidence_keys: jsonb('evidence_keys').notNull(),
  status: dispute_status_enum('status').default('OPEN').notNull(),
  claimed_by: integer('claimed_by')
    .references(() => user_table.id, { onDelete: 'set null' }),
  claimed_at: timestamp('claimed_at', { withTimezone: true }),
  evidence_requested_at: timestamp('evidence_requested_at', { withTimezone: true }),
  evidence_request_note: text('evidence_request_note'),
  decision: dispute_decision_enum('decision'),
  refund_amount: integer('refund_amount'),
  decision_basis: text('decision_basis'),
  resolved_by: integer('resolved_by')
    .references(() => user_table.id, { onDelete: 'set null' }),
  resolved_at: timestamp('resolved_at', { withTimezone: true }),
  created_at: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  index('dispute_assignment_idx').on(t.assignment_id),
  index('dispute_status_idx').on(t.status, t.created_at.desc()),
  check('dispute_refund_nonnegative', sql`${t.refund_amount} IS NULL OR ${t.refund_amount} >= 0`),
]);

// ─── Verifikasi mahasiswa (KTM) ─────────────────────────────────────────────

export const verification_status_enum = pgEnum('verification_status_enum', [
  'PENDING', 'APPROVED', 'REJECTED',
]);

// Dokumen KTM disimpan di private storage; yang masuk DB hanya object key.
export const student_verification_table = pgTable('student_verification_table', {
  id: serial('id').primaryKey(),
  user_id: integer('user_id').notNull()
    .references(() => user_table.id, { onDelete: 'cascade' }),
  student_number: varchar('student_number', { length: 40 }).notNull(),
  document_key: varchar('document_key', { length: 512 }).notNull(),
  status: verification_status_enum('status').default('PENDING').notNull(),
  claimed_by: integer('claimed_by')
    .references(() => user_table.id, { onDelete: 'set null' }),
  claimed_at: timestamp('claimed_at', { withTimezone: true }),
  note: text('note'),
  reviewed_by: integer('reviewed_by')
    .references(() => user_table.id, { onDelete: 'set null' }),
  reviewed_at: timestamp('reviewed_at', { withTimezone: true }),
  created_at: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  index('student_verification_status_idx').on(t.status, t.created_at.desc()),
  index('student_verification_user_idx').on(t.user_id, t.created_at.desc()),
]);

// ─── Laporan pengguna (request / user) ──────────────────────────────────────

export const report_target_enum = pgEnum('report_target_enum', ['REQUEST', 'USER']);
export const report_status_enum = pgEnum('report_status_enum', [
  'OPEN', 'RESOLVED', 'DISMISSED',
]);

export const report_table = pgTable('report_table', {
  id: serial('id').primaryKey(),
  reporter_id: integer('reporter_id').notNull()
    .references(() => user_table.id, { onDelete: 'cascade' }),
  target_type: report_target_enum('target_type').notNull(),
  target_id: integer('target_id').notNull(),
  reason: text('reason').notNull(),
  status: report_status_enum('status').default('OPEN').notNull(),
  claimed_by: integer('claimed_by')
    .references(() => user_table.id, { onDelete: 'set null' }),
  claimed_at: timestamp('claimed_at', { withTimezone: true }),
  // Tindakan yang diambil saat resolve, mis. HIDE_REQUEST / WARN_USER.
  resolution_action: varchar('resolution_action', { length: 40 }),
  resolution_reason: text('resolution_reason'),
  resolved_by: integer('resolved_by')
    .references(() => user_table.id, { onDelete: 'set null' }),
  resolved_at: timestamp('resolved_at', { withTimezone: true }),
  created_at: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  index('report_status_idx').on(t.status, t.created_at.desc()),
  index('report_target_idx').on(t.target_type, t.target_id),
]);

// ─── Dompet & escrow (dipakai fund / release / refund modul 4.6) ────────────

export const wallet_table = pgTable('wallet_table', {
  user_id: integer('user_id').primaryKey()
    .references(() => user_table.id, { onDelete: 'cascade' }),
  // Saldo tersedia (bisa dipakai/tarik) dan saldo ditahan untuk escrow.
  balance: integer('balance').default(0).notNull(),
  held: integer('held').default(0).notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  check('wallet_balance_nonnegative', sql`${t.balance} >= 0`),
  check('wallet_held_nonnegative', sql`${t.held} >= 0`),
]);

export const wallet_transaction_type_enum = pgEnum('wallet_transaction_type_enum', [
  'TOPUP', 'WITHDRAWAL', 'HOLD', 'RELEASE', 'REFUND', 'PAYOUT',
]);

export const wallet_transaction_table = pgTable('wallet_transaction_table', {
  id: serial('id').primaryKey(),
  user_id: integer('user_id').notNull()
    .references(() => user_table.id, { onDelete: 'cascade' }),
  type: wallet_transaction_type_enum('type').notNull(),
  amount: integer('amount').notNull(),
  balance_after: integer('balance_after').notNull(),
  reference_type: varchar('reference_type', { length: 40 }),
  reference_id: integer('reference_id'),
  note: text('note'),
  created_at: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  index('wallet_transaction_user_idx').on(t.user_id, t.created_at.desc()),
  check('wallet_transaction_amount_positive', sql`${t.amount} > 0`),
]);

// ─── AuditLog & Notification (wajib pada setiap transisi status) ─────────────

export const audit_log_table = pgTable('audit_log_table', {
  id: serial('id').primaryKey(),
  actor_id: integer('actor_id')
    .references(() => user_table.id, { onDelete: 'set null' }),
  action: varchar('action', { length: 80 }).notNull(),
  entity_type: varchar('entity_type', { length: 40 }).notNull(),
  entity_id: integer('entity_id').notNull(),
  metadata: jsonb('metadata'),
  created_at: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  index('audit_log_entity_idx').on(t.entity_type, t.entity_id, t.created_at.desc()),
  index('audit_log_actor_idx').on(t.actor_id, t.created_at.desc()),
]);

export const notification_table = pgTable('notification_table', {
  id: serial('id').primaryKey(),
  user_id: integer('user_id').notNull()
    .references(() => user_table.id, { onDelete: 'cascade' }),
  type: varchar('type', { length: 60 }).notNull(),
  title: varchar('title', { length: 150 }).notNull(),
  body: text('body').notNull(),
  data: jsonb('data'),
  read_at: timestamp('read_at', { withTimezone: true }),
  created_at: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  index('notification_user_idx').on(t.user_id, t.created_at.desc()),
]);

// ─── Pembayaran (Midtrans QRIS) & rekening tujuan ───────────────────────────

export const payment_status_enum = pgEnum('payment_status_enum', [
  'PENDING', 'PAID', 'EXPIRED', 'FAILED',
]);

// Satu percobaan pembayaran QRIS per top up. QR aktif dipakai ulang agar
// pengguna tidak ditagih dua kali untuk tagihan yang sama.
export const payment_attempt_table = pgTable('payment_attempt_table', {
  id: serial('id').primaryKey(),
  user_id: integer('user_id').notNull()
    .references(() => user_table.id, { onDelete: 'cascade' }),
  provider: varchar('provider', { length: 30 }).default('midtrans').notNull(),
  // ID yang dikirim ke provider; unik agar webhook idempoten.
  provider_order_id: varchar('provider_order_id', { length: 64 }).notNull().unique(),
  amount: integer('amount').notNull(),
  payment_method: varchar('payment_method', { length: 20 }).default('qris').notNull(),
  status: payment_status_enum('status').default('PENDING').notNull(),
  qr_string: text('qr_string'),
  qr_url: text('qr_url'),
  provider_transaction_id: varchar('provider_transaction_id', { length: 100 }),
  provider_status: varchar('provider_status', { length: 40 }),
  expires_at: timestamp('expires_at', { withTimezone: true }),
  paid_at: timestamp('paid_at', { withTimezone: true }),
  created_at: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  index('payment_attempt_user_idx').on(t.user_id, t.created_at.desc()),
  index('payment_attempt_status_idx').on(t.status),
  check('payment_attempt_amount_positive', sql`${t.amount} > 0`),
]);

// Nomor rekening lengkap tidak disimpan: hanya versi tersamar + token provider.
export const bank_account_table = pgTable('bank_account_table', {
  id: serial('id').primaryKey(),
  user_id: integer('user_id').notNull()
    .references(() => user_table.id, { onDelete: 'cascade' }),
  bank_code: varchar('bank_code', { length: 30 }).notNull(),
  account_holder_name: varchar('account_holder_name', { length: 255 }).notNull(),
  account_number_masked: varchar('account_number_masked', { length: 40 }).notNull(),
  provider_token: varchar('provider_token', { length: 255 }),
  created_at: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  index('bank_account_user_idx').on(t.user_id, t.created_at.desc()),
]);

export const withdrawal_status_enum = pgEnum('withdrawal_status_enum', [
  'PENDING', 'PROCESSED', 'FAILED',
]);

// Pencairan dana ke rekening pengguna. Saldo sudah didebit saat pengajuan.
export const withdrawal_table = pgTable('withdrawal_table', {
  id: serial('id').primaryKey(),
  user_id: integer('user_id').notNull()
    .references(() => user_table.id, { onDelete: 'cascade' }),
  bank_account_id: integer('bank_account_id').notNull()
    .references(() => bank_account_table.id, { onDelete: 'restrict' }),
  amount: integer('amount').notNull(),
  status: withdrawal_status_enum('status').default('PENDING').notNull(),
  processed_at: timestamp('processed_at', { withTimezone: true }),
  failure_reason: text('failure_reason'),
  created_at: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  index('withdrawal_user_idx').on(t.user_id, t.created_at.desc()),
  index('withdrawal_status_idx').on(t.status),
  check('withdrawal_min_amount', sql`${t.amount} >= ${sql.raw('10000')}`),
]);

// Struktur untuk beberapa helper per task. Endpoint penugasan belum diaktifkan.
// Ini hanya daftar helper yang sudah ditetapkan, bukan reply/aplikasi lamaran.
// Saat fitur diaktifkan: cek helper != requester dan lock request FOR UPDATE
// dalam transaksi yang sama; tolak request yang dihapus. Lihat README.
export const request_helper_table = pgTable('request_helper_table', {
  request_id: integer('request_id').notNull()
    .references(() => request_table.id, { onDelete: 'cascade' }),
  helper_id: integer('helper_id').notNull()
    .references(() => user_table.id, { onDelete: 'restrict' }),
  assigned_at: timestamp('assigned_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  primaryKey({ columns: [t.request_id, t.helper_id] }),
  index('request_helper_reverse_idx').on(t.helper_id, t.request_id),
]);

export type RequestRow = typeof request_table.$inferSelect;
