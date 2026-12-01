import { and, count, desc, eq, ilike, inArray, isNull, or, sql, SQL } from 'drizzle-orm';
import { db } from '../db/db';
import {
    assignment_table, audit_log_table, dispute_table, payment_attempt_table,
    refresh_token_table, report_table, request_table, student_verification_table,
    user_table, wallet_table, wallet_transaction_table, withdrawal_table,
} from '../db/schema';
import { failure, PaginationMeta, ServiceResult, success } from '../utils/response';
import { createNotification, writeAuditLog } from './audit.service';
import { parsePagination } from './request.service';

function escapeLike(value: string) {
    return value.replace(/[%_\\]/g, '\\$&');
}

function parseId(value: unknown): number | null {
    const id = parseInt(String(value ?? ''), 10);
    return isNaN(id) || id < 1 ? null : id;
}

function meta(page: number, limit: number, total: number): PaginationMeta {
    return { page, limit, total, total_pages: Math.ceil(total / limit) || 1 };
}

function csvEscape(value: unknown) {
    const text = value == null ? '' : String(value);
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function toCsv(rows: Record<string, unknown>[]) {
    if (rows.length === 0) return '';
    const headers = Object.keys(rows[0]);
    const lines = [headers.join(',')];
    for (const row of rows) {
        lines.push(headers.map((header) => csvEscape(row[header])).join(','));
    }
    return lines.join('\n');
}

// ─── Dashboard ──────────────────────────────────────────────────────────────

async function loadSummary() {
    const [users] = await db.select({ total: count() }).from(user_table);
    const [verified] = await db
        .select({ total: count() })
        .from(user_table)
        .where(sql`${user_table.email_verified_at} IS NOT NULL`);
    const [activeHelpers] = await db
        .select({ total: count() })
        .from(assignment_table)
        .where(eq(assignment_table.status, 'ON_PROGRESS'));
    const [runningRequests] = await db
        .select({ total: count() })
        .from(request_table)
        .where(and(
            eq(request_table.status, 'ON_PROGRESS'),
            isNull(request_table.deleted_at),
        ));
    const [pendingVerifications] = await db
        .select({ total: count() })
        .from(student_verification_table)
        .where(eq(student_verification_table.status, 'PENDING'));
    const [openReports] = await db
        .select({ total: count() })
        .from(report_table)
        .where(eq(report_table.status, 'OPEN'));
    const [openDisputes] = await db
        .select({ total: count() })
        .from(dispute_table)
        .where(eq(dispute_table.status, 'OPEN'));

    return {
        total_users: users?.total ?? 0,
        verified_users: verified?.total ?? 0,
        active_helpers: activeHelpers?.total ?? 0,
        running_requests: runningRequests?.total ?? 0,
        pending_verifications: pendingVerifications?.total ?? 0,
        open_reports: openReports?.total ?? 0,
        open_disputes: openDisputes?.total ?? 0,
    };
}

export async function getDashboardSummary(
    query: Record<string, unknown>,
): Promise<ServiceResult<unknown>> {
    try {
        const summary = await loadSummary();

        if (query.format === 'csv') {
            return success(
                { csv: toCsv([summary]), filename: 'ringkasan-admin.csv' },
                'Ringkasan berhasil diekspor',
            );
        }

        return success(summary, 'Ringkasan dashboard berhasil diambil');
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

export async function getPendingCounts(): Promise<ServiceResult<unknown>> {
    try {
        const summary = await loadSummary();
        return success({
            verifications: summary.pending_verifications,
            reports: summary.open_reports,
            disputes: summary.open_disputes,
        }, 'Jumlah antrean berhasil diambil');
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

// ─── Verifikasi KTM ─────────────────────────────────────────────────────────

const verificationFields = {
    id: student_verification_table.id,
    user_id: student_verification_table.user_id,
    student_number: student_verification_table.student_number,
    document_key: student_verification_table.document_key,
    status: student_verification_table.status,
    claimed_by: student_verification_table.claimed_by,
    claimed_at: student_verification_table.claimed_at,
    note: student_verification_table.note,
    reviewed_by: student_verification_table.reviewed_by,
    reviewed_at: student_verification_table.reviewed_at,
    created_at: student_verification_table.created_at,
};

export async function listVerifications(
    query: Record<string, unknown>,
): Promise<ServiceResult<unknown>> {
    try {
        const { page, limit, offset } = parsePagination(query);
        const conditions: SQL[] = [];

        const status = typeof query.status === 'string' ? query.status.toUpperCase() : '';
        if (status && ['PENDING', 'APPROVED', 'REJECTED'].includes(status)) {
            conditions.push(eq(
                student_verification_table.status,
                status as typeof student_verification_table.$inferSelect.status,
            ));
        }

        const q = typeof query.q === 'string' ? query.q.trim() : '';
        if (q) {
            const escaped = escapeLike(q);
            conditions.push(or(
                ilike(user_table.full_name, `%${escaped}%`),
                ilike(user_table.email, `%${escaped}%`),
                ilike(student_verification_table.student_number, `%${escaped}%`),
            )!);
        }

        const whereClause = conditions.length ? and(...conditions) : undefined;

        const [countResult] = await db
            .select({ total: count() })
            .from(student_verification_table)
            .innerJoin(user_table, eq(student_verification_table.user_id, user_table.id))
            .where(whereClause);
        const total = countResult?.total ?? 0;

        const rows = await db
            .select({
                ...verificationFields,
                user: {
                    id: user_table.id,
                    full_name: user_table.full_name,
                    email: user_table.email,
                    university: user_table.university,
                    major: user_table.major,
                },
            })
            .from(student_verification_table)
            .innerJoin(user_table, eq(student_verification_table.user_id, user_table.id))
            .where(whereClause)
            .orderBy(desc(student_verification_table.created_at))
            .limit(limit)
            .offset(offset);

        return success(rows, 'Antrean verifikasi berhasil diambil', { meta: meta(page, limit, total) });
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

export async function getVerification(verificationId: number): Promise<ServiceResult<unknown>> {
    try {
        const [row] = await db
            .select({
                ...verificationFields,
                user: {
                    id: user_table.id,
                    full_name: user_table.full_name,
                    email: user_table.email,
                    university: user_table.university,
                    major: user_table.major,
                },
            })
            .from(student_verification_table)
            .innerJoin(user_table, eq(student_verification_table.user_id, user_table.id))
            .where(eq(student_verification_table.id, verificationId))
            .limit(1);

        if (!row) return failure(404, 'Pengajuan verifikasi tidak ditemukan.');

        return success({
            ...row,
            // Signed URL sebenarnya dibuat storage service; untuk sekarang
            // endpoint mengembalikan key agar bisa ditandatangani terpisah.
            document_url: null,
        }, 'Detail verifikasi berhasil diambil');
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

export async function claimVerification(
    verificationId: number,
    adminId: number,
): Promise<ServiceResult<unknown>> {
    try {
        const result = await db.transaction(async (tx) => {
            const [row] = await tx
                .select()
                .from(student_verification_table)
                .where(eq(student_verification_table.id, verificationId))
                .limit(1)
                .for('update');

            if (!row) return failure(404, 'Pengajuan verifikasi tidak ditemukan.');
            if (row.status !== 'PENDING') {
                return failure(409, 'Hanya pengajuan PENDING yang dapat diambil.');
            }
            if (row.claimed_by && row.claimed_by !== adminId) {
                return failure(409, 'Pengajuan ini sedang ditinjau admin lain.');
            }

            const now = new Date();
            const [updated] = await tx.update(student_verification_table)
                .set({ claimed_by: adminId, claimed_at: now, updated_at: now })
                .where(eq(student_verification_table.id, verificationId))
                .returning();

            await writeAuditLog(tx, {
                actorId: adminId,
                action: 'VERIFICATION_CLAIMED',
                entityType: 'VERIFICATION',
                entityId: verificationId,
            });

            return success(updated, '');
        });

        if (!result.ok) return result;
        return success(result.data, 'Pengajuan verifikasi berhasil diambil');
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

async function decideVerification(
    verificationId: number,
    adminId: number,
    decision: 'APPROVED' | 'REJECTED',
    note: string | null,
): Promise<ServiceResult<unknown>> {
    const result = await db.transaction(async (tx) => {
        const [row] = await tx
            .select()
            .from(student_verification_table)
            .where(eq(student_verification_table.id, verificationId))
            .limit(1)
            .for('update');

        if (!row) return failure(404, 'Pengajuan verifikasi tidak ditemukan.');
        if (row.status !== 'PENDING') {
            return failure(409, 'Pengajuan ini sudah diputuskan.');
        }

        const now = new Date();
        await tx.update(student_verification_table)
            .set({
                status: decision,
                note,
                reviewed_by: adminId,
                reviewed_at: now,
                updated_at: now,
            })
            .where(eq(student_verification_table.id, verificationId));

        await writeAuditLog(tx, {
            actorId: adminId,
            action: decision === 'APPROVED' ? 'VERIFICATION_APPROVED' : 'VERIFICATION_REJECTED',
            entityType: 'VERIFICATION',
            entityId: verificationId,
            metadata: { note },
        });

        await createNotification(tx, {
            userId: row.user_id,
            type: decision === 'APPROVED' ? 'VERIFICATION_APPROVED' : 'VERIFICATION_REJECTED',
            title: decision === 'APPROVED' ? 'Verifikasi mahasiswa disetujui' : 'Verifikasi mahasiswa ditolak',
            body: note ?? (decision === 'APPROVED'
                ? 'Data mahasiswa Anda telah diverifikasi.'
                : 'Pengajuan verifikasi Anda ditolak. Silakan periksa catatan admin.'),
            data: { verification_id: verificationId },
        });

        return success({ id: verificationId, status: decision, note }, '');
    });

    return result;
}

export async function approveVerification(
    verificationId: number,
    adminId: number,
    note: string | null,
): Promise<ServiceResult<unknown>> {
    try {
        const result = await decideVerification(verificationId, adminId, 'APPROVED', note);
        if (!result.ok) return result;
        return success(result.data, 'Verifikasi disetujui');
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

export async function rejectVerification(
    verificationId: number,
    adminId: number,
    note: string,
): Promise<ServiceResult<unknown>> {
    try {
        const result = await decideVerification(verificationId, adminId, 'REJECTED', note);
        if (!result.ok) return result;
        return success(result.data, 'Verifikasi ditolak');
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

// ─── Manajemen pengguna ─────────────────────────────────────────────────────

export async function listUsers(query: Record<string, unknown>): Promise<ServiceResult<unknown>> {
    try {
        const { page, limit, offset } = parsePagination(query);
        const conditions: SQL[] = [];

        const status = typeof query.status === 'string' ? query.status.toUpperCase() : '';
        if (status && ['ACTIVE', 'SUSPENDED'].includes(status)) {
            conditions.push(eq(user_table.status, status as typeof user_table.$inferSelect.status));
        }

        const q = typeof query.q === 'string' ? query.q.trim() : '';
        if (q) {
            const escaped = escapeLike(q);
            conditions.push(or(
                ilike(user_table.full_name, `%${escaped}%`),
                ilike(user_table.email, `%${escaped}%`),
            )!);
        }

        const whereClause = conditions.length ? and(...conditions) : undefined;

        const [countResult] = await db
            .select({ total: count() })
            .from(user_table)
            .where(whereClause);
        const total = countResult?.total ?? 0;

        const rows = await db
            .select({
                id: user_table.id,
                full_name: user_table.full_name,
                email: user_table.email,
                university: user_table.university,
                major: user_table.major,
                role: user_table.role,
                status: user_table.status,
                suspended_until: user_table.suspended_until,
                email_verified_at: user_table.email_verified_at,
                created_at: user_table.created_at,
            })
            .from(user_table)
            .where(whereClause)
            .orderBy(desc(user_table.created_at), desc(user_table.id))
            .limit(limit)
            .offset(offset);

        return success(rows, 'Daftar pengguna berhasil diambil', { meta: meta(page, limit, total) });
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

export async function getUserDetail(userId: number): Promise<ServiceResult<unknown>> {
    try {
        const [user] = await db
            .select({
                id: user_table.id,
                full_name: user_table.full_name,
                email: user_table.email,
                university: user_table.university,
                major: user_table.major,
                linkedin_url: user_table.linkedin_url,
                website: user_table.website,
                role: user_table.role,
                status: user_table.status,
                suspended_until: user_table.suspended_until,
                suspension_reason: user_table.suspension_reason,
                email_verified_at: user_table.email_verified_at,
                created_at: user_table.created_at,
                updated_at: user_table.updated_at,
            })
            .from(user_table)
            .where(eq(user_table.id, userId))
            .limit(1);

        if (!user) return failure(404, 'Pengguna tidak ditemukan.');

        const [wallet] = await db
            .select()
            .from(wallet_table)
            .where(eq(wallet_table.user_id, userId))
            .limit(1);

        const [requests] = await db
            .select({ total: count() })
            .from(request_table)
            .where(and(eq(request_table.requester_id, userId), isNull(request_table.deleted_at)));

        const [asHelper] = await db
            .select({ total: count() })
            .from(assignment_table)
            .where(and(
                eq(assignment_table.helper_id, userId),
                eq(assignment_table.status, 'COMPLETED'),
            ));

        const [reports] = await db
            .select({ total: count() })
            .from(report_table)
            .where(and(
                eq(report_table.target_type, 'USER'),
                eq(report_table.target_id, userId),
            ));

        return success({
            ...user,
            wallet: { balance: wallet?.balance ?? 0, held: wallet?.held ?? 0 },
            stats: {
                total_requests: requests?.total ?? 0,
                completed_as_helper: asHelper?.total ?? 0,
                reports_received: reports?.total ?? 0,
            },
        }, 'Detail pengguna berhasil diambil');
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

/**
 * Suspend akun. `days` null berarti tanpa batas waktu. Semua refresh token
 * dicabut agar sesi yang sedang aktif tidak bertahan.
 */
export async function suspendUser(
    userId: number,
    adminId: number,
    days: number | null,
    reason: string,
): Promise<ServiceResult<unknown>> {
    try {
        const result = await db.transaction(async (tx) => {
            const [user] = await tx
                .select({ id: user_table.id, role: user_table.role, full_name: user_table.full_name })
                .from(user_table)
                .where(eq(user_table.id, userId))
                .limit(1)
                .for('update');

            if (!user) return failure(404, 'Pengguna tidak ditemukan.');
            if (user.role === 'ADMIN') return failure(409, 'Akun admin tidak dapat ditangguhkan.');

            const now = new Date();
            const suspendedUntil = days ? new Date(now.getTime() + days * 24 * 60 * 60 * 1000) : null;

            await tx.update(user_table)
                .set({
                    status: 'SUSPENDED',
                    suspended_until: suspendedUntil,
                    suspension_reason: reason,
                    updated_at: now,
                })
                .where(eq(user_table.id, userId));

            await tx.update(refresh_token_table)
                .set({ revoked_at: now })
                .where(and(
                    eq(refresh_token_table.user_id, userId),
                    isNull(refresh_token_table.revoked_at),
                ));

            await writeAuditLog(tx, {
                actorId: adminId,
                action: 'USER_SUSPENDED',
                entityType: 'USER',
                entityId: userId,
                metadata: { days, reason },
            });

            await createNotification(tx, {
                userId,
                type: 'ACCOUNT_SUSPENDED',
                title: 'Akun ditangguhkan',
                body: reason,
                data: { suspended_until: suspendedUntil },
            });

            return success({ id: userId, status: 'SUSPENDED', suspended_until: suspendedUntil }, '');
        });

        if (!result.ok) return result;
        return success(result.data, 'Akun berhasil ditangguhkan');
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

export async function reactivateUser(
    userId: number,
    adminId: number,
    reason: string,
): Promise<ServiceResult<unknown>> {
    try {
        const result = await db.transaction(async (tx) => {
            const [user] = await tx
                .select({ id: user_table.id, status: user_table.status })
                .from(user_table)
                .where(eq(user_table.id, userId))
                .limit(1)
                .for('update');

            if (!user) return failure(404, 'Pengguna tidak ditemukan.');
            if (user.status !== 'SUSPENDED') {
                return failure(409, 'Akun tidak dalam status ditangguhkan.');
            }

            await tx.update(user_table)
                .set({
                    status: 'ACTIVE',
                    suspended_until: null,
                    suspension_reason: null,
                    updated_at: new Date(),
                })
                .where(eq(user_table.id, userId));

            await writeAuditLog(tx, {
                actorId: adminId,
                action: 'USER_REACTIVATED',
                entityType: 'USER',
                entityId: userId,
                metadata: { reason },
            });

            await createNotification(tx, {
                userId,
                type: 'ACCOUNT_REACTIVATED',
                title: 'Akun diaktifkan kembali',
                body: reason,
                data: null,
            });

            return success({ id: userId, status: 'ACTIVE' }, '');
        });

        if (!result.ok) return result;
        return success(result.data, 'Akun berhasil diaktifkan kembali');
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

export async function warnUser(
    userId: number,
    adminId: number,
    note: string,
): Promise<ServiceResult<unknown>> {
    try {
        const result = await db.transaction(async (tx) => {
            const [user] = await tx
                .select({ id: user_table.id })
                .from(user_table)
                .where(eq(user_table.id, userId))
                .limit(1);

            if (!user) return failure(404, 'Pengguna tidak ditemukan.');

            await writeAuditLog(tx, {
                actorId: adminId,
                action: 'USER_WARNED',
                entityType: 'USER',
                entityId: userId,
                metadata: { note },
            });

            await createNotification(tx, {
                userId,
                type: 'ACCOUNT_WARNING',
                title: 'Peringatan dari admin',
                body: note,
                data: null,
            });

            return success({ id: userId }, '');
        });

        if (!result.ok) return result;
        return success(result.data, 'Peringatan berhasil dikirim');
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}
