import { sql } from 'drizzle-orm';
import {
  check, index, integer, pgEnum, pgTable, primaryKey, serial,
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
