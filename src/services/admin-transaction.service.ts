import { and, count, desc, eq, gte, ilike, inArray, isNull, lte, or, sql, SQL } from 'drizzle-orm';
import { db } from '../db/db';
import {
    assignment_table, audit_log_table, conversation_table, dispute_table, message_table,
    payment_attempt_table, report_table, request_table, user_table, wallet_table,
    wallet_transaction_table, withdrawal_table,
} from '../db/schema';
import { failure, PaginationMeta, ServiceResult, success } from '../utils/response';
import { createNotification, writeAuditLog } from './audit.service';
import { applyLedgerEntry, InsufficientBalanceError } from './wallet.service';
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

// ─── Laporan ────────────────────────────────────────────────────────────────

export async function listReports(query: Record<string, unknown>): Promise<ServiceResult<unknown>> {
    try {
        const { page, limit, offset } = parsePagination(query);
        const conditions: SQL[] = [];

        const targetType = typeof query.targetType === 'string' ? query.targetType.toUpperCase() : '';
        if (targetType && ['REQUEST', 'USER'].includes(targetType)) {
            conditions.push(eq(report_table.target_type, targetType as 'REQUEST' | 'USER'));
        }

        const status = typeof query.status === 'string' ? query.status.toUpperCase() : '';
        if (status && ['OPEN', 'RESOLVED', 'DISMISSED'].includes(status)) {
            conditions.push(eq(report_table.status, status as typeof report_table.$inferSelect.status));
        }

        const whereClause = conditions.length ? and(...conditions) : undefined;

        const [countResult] = await db
            .select({ total: count() })
            .from(report_table)
            .where(whereClause);
        const total = countResult?.total ?? 0;

        const reporter = { id: user_table.id, full_name: user_table.full_name };

        const rows = await db
            .select({
                id: report_table.id,
                target_type: report_table.target_type,
                target_id: report_table.target_id,
                reason: report_table.reason,
                status: report_table.status,
                claimed_by: report_table.claimed_by,
                resolution_action: report_table.resolution_action,
                resolved_at: report_table.resolved_at,
                created_at: report_table.created_at,
                reporter,
            })
            .from(report_table)
            .innerJoin(user_table, eq(report_table.reporter_id, user_table.id))
            .where(whereClause)
            .orderBy(desc(report_table.created_at), desc(report_table.id))
            .limit(limit)
            .offset(offset);

        return success(rows, 'Daftar laporan berhasil diambil', { meta: meta(page, limit, total) });
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

export async function getReport(reportId: number): Promise<ServiceResult<unknown>> {
    try {
        const [row] = await db
            .select({
                id: report_table.id,
                target_type: report_table.target_type,
                target_id: report_table.target_id,
                reason: report_table.reason,
                status: report_table.status,
                claimed_by: report_table.claimed_by,
                claimed_at: report_table.claimed_at,
                resolution_action: report_table.resolution_action,
                resolution_reason: report_table.resolution_reason,
                resolved_at: report_table.resolved_at,
                created_at: report_table.created_at,
                reporter: { id: user_table.id, full_name: user_table.full_name, email: user_table.email },
            })
            .from(report_table)
            .innerJoin(user_table, eq(report_table.reporter_id, user_table.id))
            .where(eq(report_table.id, reportId))
            .limit(1);

        if (!row) return failure(404, 'Laporan tidak ditemukan.');
        return success(row, 'Detail laporan berhasil diambil');
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

export async function claimReport(reportId: number, adminId: number): Promise<ServiceResult<unknown>> {
    try {
        const result = await db.transaction(async (tx) => {
            const [row] = await tx
                .select()
                .from(report_table)
                .where(eq(report_table.id, reportId))
                .limit(1)
                .for('update');

            if (!row) return failure(404, 'Laporan tidak ditemukan.');
            if (row.status !== 'OPEN') return failure(409, 'Laporan ini sudah ditutup.');
            if (row.claimed_by && row.claimed_by !== adminId) {
                return failure(409, 'Laporan ini sedang ditangani admin lain.');
            }

            await tx.update(report_table)
                .set({ claimed_by: adminId, claimed_at: new Date() })
                .where(eq(report_table.id, reportId));

            await writeAuditLog(tx, {
                actorId: adminId,
                action: 'REPORT_CLAIMED',
                entityType: 'REPORT',
                entityId: reportId,
            });

            return success({ id: reportId, claimed_by: adminId }, '');
        });

        if (!result.ok) return result;
        return success(result.data, 'Laporan berhasil diambil');
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

export async function resolveReport(
    reportId: number,
    adminId: number,
    action: string,
    reason: string,
): Promise<ServiceResult<unknown>> {
    try {
        const result = await db.transaction(async (tx) => {
            const [row] = await tx
                .select()
                .from(report_table)
                .where(eq(report_table.id, reportId))
                .limit(1)
                .for('update');

            if (!row) return failure(404, 'Laporan tidak ditemukan.');
            if (row.status !== 'OPEN') return failure(409, 'Laporan ini sudah ditutup.');

            await tx.update(report_table)
                .set({
                    status: 'RESOLVED',
                    resolution_action: action,
                    resolution_reason: reason,
                    resolved_by: adminId,
                    resolved_at: new Date(),
                })
                .where(eq(report_table.id, reportId));

            await writeAuditLog(tx, {
                actorId: adminId,
                action: 'REPORT_RESOLVED',
                entityType: 'REPORT',
                entityId: reportId,
                metadata: { action, reason, target_type: row.target_type, target_id: row.target_id },
            });

            await createNotification(tx, {
                userId: row.reporter_id,
                type: 'REPORT_RESOLVED',
                title: 'Laporan Anda ditindaklanjuti',
                body: `Laporan Anda telah ditutup dengan tindakan: ${action}.`,
                data: { report_id: reportId },
            });

            return success({ id: reportId, status: 'RESOLVED', action }, '');
        });

        if (!result.ok) return result;
        return success(result.data, 'Laporan berhasil diselesaikan');
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

export async function dismissReport(
    reportId: number,
    adminId: number,
    reason: string | null,
): Promise<ServiceResult<unknown>> {
    try {
        const result = await db.transaction(async (tx) => {
            const [row] = await tx
                .select()
                .from(report_table)
                .where(eq(report_table.id, reportId))
                .limit(1)
                .for('update');

            if (!row) return failure(404, 'Laporan tidak ditemukan.');
            if (row.status !== 'OPEN') return failure(409, 'Laporan ini sudah ditutup.');

            await tx.update(report_table)
                .set({
                    status: 'DISMISSED',
                    resolution_reason: reason,
                    resolved_by: adminId,
                    resolved_at: new Date(),
                })
                .where(eq(report_table.id, reportId));

            await writeAuditLog(tx, {
                actorId: adminId,
                action: 'REPORT_DISMISSED',
                entityType: 'REPORT',
                entityId: reportId,
                metadata: { reason },
            });

            return success({ id: reportId, status: 'DISMISSED' }, '');
        });

        if (!result.ok) return result;
        return success(result.data, 'Laporan ditutup tanpa tindakan');
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

// ─── Moderasi request ───────────────────────────────────────────────────────

const MODERATE_ACTIONS = ['HIDE', 'REMOVE', 'KEEP'] as const;
export type ModerateAction = typeof MODERATE_ACTIONS[number];

export async function moderateRequest(
    requestId: number,
    adminId: number,
    action: ModerateAction,
    reason: string,
): Promise<ServiceResult<unknown>> {
    try {
        const result = await db.transaction(async (tx) => {
            const [request] = await tx
                .select()
                .from(request_table)
                .where(eq(request_table.id, requestId))
                .limit(1)
                .for('update');

            if (!request) return failure(404, 'Request tidak ditemukan.');

            const now = new Date();
            if (action === 'HIDE') {
                await tx.update(request_table)
                    .set({ hidden_at: now, updated_at: now })
                    .where(eq(request_table.id, requestId));
            } else if (action === 'REMOVE') {
                await tx.update(request_table)
                    .set({ deleted_at: now, hidden_at: now, updated_at: now })
                    .where(eq(request_table.id, requestId));
            }
            // KEEP tidak mengubah visibilitas, hanya dicatat pada audit.

            await writeAuditLog(tx, {
                actorId: adminId,
                action: `REQUEST_${action}`,
                entityType: 'REQUEST',
                entityId: requestId,
                metadata: { reason },
            });

            if (action !== 'KEEP') {
                await createNotification(tx, {
                    userId: request.requester_id,
                    type: 'REQUEST_MODERATED',
                    title: action === 'HIDE' ? 'Request disembunyikan' : 'Request dihapus',
                    body: reason,
                    data: { request_id: requestId },
                });
            }

            return success({ id: requestId, action }, '');
        });

        if (!result.ok) return result;
        return success(result.data, 'Tindakan moderasi tersimpan');
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

export async function restoreRequest(
    requestId: number,
    adminId: number,
    reason: string | null,
): Promise<ServiceResult<unknown>> {
    try {
        const result = await db.transaction(async (tx) => {
            const [request] = await tx
                .select()
                .from(request_table)
                .where(eq(request_table.id, requestId))
                .limit(1)
                .for('update');

            if (!request) return failure(404, 'Request tidak ditemukan.');

            await tx.update(request_table)
                .set({ hidden_at: null, deleted_at: null, updated_at: new Date() })
                .where(eq(request_table.id, requestId));

            await writeAuditLog(tx, {
                actorId: adminId,
                action: 'REQUEST_RESTORED',
                entityType: 'REQUEST',
                entityId: requestId,
                metadata: { reason },
            });

            await createNotification(tx, {
                userId: request.requester_id,
                type: 'REQUEST_RESTORED',
                title: 'Request dipulihkan',
                body: reason ?? 'Request Anda telah dipulihkan oleh admin.',
                data: { request_id: requestId },
            });

            return success({ id: requestId, restored: true }, '');
        });

        if (!result.ok) return result;
        return success(result.data, 'Request berhasil dipulihkan');
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

// ─── Dispute ────────────────────────────────────────────────────────────────

export async function listDisputes(query: Record<string, unknown>): Promise<ServiceResult<unknown>> {
    try {
        const { page, limit, offset } = parsePagination(query);
        const conditions: SQL[] = [];

        const status = typeof query.status === 'string' ? query.status.toUpperCase() : '';
        if (status && ['OPEN', 'RESOLVED'].includes(status)) {
            conditions.push(eq(dispute_table.status, status as 'OPEN' | 'RESOLVED'));
        }

        const whereClause = conditions.length ? and(...conditions) : undefined;

        const [countResult] = await db
            .select({ total: count() })
            .from(dispute_table)
            .where(whereClause);
        const total = countResult?.total ?? 0;

        const rows = await db
            .select({
                id: dispute_table.id,
                assignment_id: dispute_table.assignment_id,
                raised_by: dispute_table.raised_by,
                reason: dispute_table.reason,
                status: dispute_table.status,
                decision: dispute_table.decision,
                refund_amount: dispute_table.refund_amount,
                claimed_by: dispute_table.claimed_by,
                created_at: dispute_table.created_at,
                resolved_at: dispute_table.resolved_at,
            })
            .from(dispute_table)
            .where(whereClause)
            .orderBy(desc(dispute_table.created_at), desc(dispute_table.id))
            .limit(limit)
            .offset(offset);

        return success(rows, 'Daftar dispute berhasil diambil', { meta: meta(page, limit, total) });
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

export async function getDispute(disputeId: number): Promise<ServiceResult<unknown>> {
    try {
        const [dispute] = await db
            .select()
            .from(dispute_table)
            .where(eq(dispute_table.id, disputeId))
            .limit(1);

        if (!dispute) return failure(404, 'Dispute tidak ditemukan.');

        const [assignment] = await db
            .select({
                id: assignment_table.id,
                request_id: assignment_table.request_id,
                requester_id: assignment_table.requester_id,
                helper_id: assignment_table.helper_id,
                amount: assignment_table.amount,
                status: assignment_table.status,
                funded_at: assignment_table.funded_at,
            })
            .from(assignment_table)
            .where(eq(assignment_table.id, dispute.assignment_id))
            .limit(1);

        // Cuplikan chat terakhir pada percakapan request + helper terkait.
        const [conversation] = assignment
            ? await db
                .select({ id: conversation_table.id })
                .from(conversation_table)
                .where(and(
                    eq(conversation_table.request_id, assignment.request_id),
                    eq(conversation_table.helper_id, assignment.helper_id),
                ))
                .limit(1)
            : [];

        const chatSnippet = conversation
            ? await db
                .select({
                    id: message_table.id,
                    sender_id: message_table.sender_id,
                    body: message_table.body,
                    file_key: message_table.file_key,
                    created_at: message_table.created_at,
                })
                .from(message_table)
                .where(eq(message_table.conversation_id, conversation.id))
                .orderBy(desc(message_table.id))
                .limit(20)
            : [];

        return success({
            ...dispute,
            assignment: assignment ?? null,
            chat_snippet: chatSnippet.reverse(),
        }, 'Detail dispute berhasil diambil');
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

export async function requestDisputeEvidence(
    disputeId: number,
    adminId: number,
    note: string,
): Promise<ServiceResult<unknown>> {
    try {
        const result = await db.transaction(async (tx) => {
            const [dispute] = await tx
                .select()
                .from(dispute_table)
                .where(eq(dispute_table.id, disputeId))
                .limit(1)
                .for('update');

            if (!dispute) return failure(404, 'Dispute tidak ditemukan.');
            if (dispute.status !== 'OPEN') return failure(409, 'Dispute ini sudah diputuskan.');

            const now = new Date();
            await tx.update(dispute_table)
                .set({
                    claimed_by: adminId,
                    claimed_at: dispute.claimed_at ?? now,
                    evidence_requested_at: now,
                    evidence_request_note: note,
                })
                .where(eq(dispute_table.id, disputeId));

            const [assignment] = await tx
                .select({
                    requester_id: assignment_table.requester_id,
                    helper_id: assignment_table.helper_id,
                })
                .from(assignment_table)
                .where(eq(assignment_table.id, dispute.assignment_id))
                .limit(1);

            if (assignment) {
                for (const userId of [assignment.requester_id, assignment.helper_id]) {
                    await createNotification(tx, {
                        userId,
                        type: 'DISPUTE_EVIDENCE_REQUESTED',
                        title: 'Bukti tambahan diminta',
                        body: note,
                        data: { dispute_id: disputeId },
                    });
                }
            }

            await writeAuditLog(tx, {
                actorId: adminId,
                action: 'DISPUTE_EVIDENCE_REQUESTED',
                entityType: 'DISPUTE',
                entityId: disputeId,
                metadata: { note },
            });

            return success({ id: disputeId, evidence_requested_at: now }, '');
        });

        if (!result.ok) return result;
        return success(result.data, 'Permintaan bukti tambahan dikirim');
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

/**
 * Putuskan dispute: FULL_REFUND / PARTIAL_REFUND / RELEASE.
 * Refund diambil dari escrow requester; RELEASE meneruskan escrow ke helper.
 * Semua mutasi terjadi dalam satu transaksi database.
 */
export async function resolveDispute(
    disputeId: number,
    adminId: number,
    decision: 'FULL_REFUND' | 'PARTIAL_REFUND' | 'RELEASE',
    refundAmount: number | null,
    basis: string,
): Promise<ServiceResult<unknown>> {
    try {
        const result = await db.transaction(async (tx) => {
            const [dispute] = await tx
                .select()
                .from(dispute_table)
                .where(eq(dispute_table.id, disputeId))
                .limit(1)
                .for('update');

            if (!dispute) return failure(404, 'Dispute tidak ditemukan.');
            if (dispute.status !== 'OPEN') return failure(409, 'Dispute ini sudah diputuskan.');

            const [assignment] = await tx
                .select()
                .from(assignment_table)
                .where(eq(assignment_table.id, dispute.assignment_id))
                .limit(1)
                .for('update');

            if (!assignment) return failure(404, 'Assignment terkait tidak ditemukan.');

            const escrow = assignment.funded_at ? assignment.amount : 0;
            if (escrow === 0) {
                return failure(409, 'Assignment ini tidak memiliki dana escrow untuk diselesaikan.');
            }

            let refund = 0;
            if (decision === 'FULL_REFUND') {
                refund = escrow;
            } else if (decision === 'PARTIAL_REFUND') {
                if (refundAmount == null || refundAmount < 0 || refundAmount > escrow) {
                    return failure(400, `refundAmount harus antara 0 dan ${escrow}.`);
                }
                refund = refundAmount;
            } else if (refundAmount != null && refundAmount !== 0) {
                return failure(400, 'refundAmount hanya berlaku untuk keputusan refund.');
            }

            const released = escrow - refund;

            // Urutan penting: REFUND lebih dulu menarik bagian dari `held`,
            // lalu RELEASE menarik sisanya. Bila dibalik, RELEASE menghabiskan
            // seluruh `held` sehingga REFUND akan gagal.
            if (refund > 0) {
                await applyLedgerEntry(tx, {
                    userId: assignment.requester_id,
                    type: 'REFUND',
                    amount: refund,
                    referenceType: 'DISPUTE',
                    referenceId: disputeId,
                    note: 'Refund dari keputusan dispute',
                });
            }

            if (released > 0) {
                await applyLedgerEntry(tx, {
                    userId: assignment.requester_id,
                    type: 'RELEASE',
                    amount: released,
                    referenceType: 'DISPUTE',
                    referenceId: disputeId,
                    note: `Escrow dilepas untuk keputusan ${decision}`,
                });

                await applyLedgerEntry(tx, {
                    userId: assignment.helper_id,
                    type: 'TOPUP',
                    amount: released,
                    referenceType: 'DISPUTE',
                    referenceId: disputeId,
                    note: 'Pembayaran hasil keputusan dispute',
                });
            }

            const now = new Date();
            await tx.update(dispute_table)
                .set({
                    status: 'RESOLVED',
                    decision,
                    refund_amount: refund,
                    decision_basis: basis,
                    claimed_by: dispute.claimed_by ?? adminId,
                    resolved_by: adminId,
                    resolved_at: now,
                })
                .where(eq(dispute_table.id, disputeId));

            // Refund penuh mengembalikan request ke OPEN; selain itu selesai.
            await tx.update(assignment_table)
                .set({
                    status: decision === 'RELEASE' || decision === 'PARTIAL_REFUND' ? 'COMPLETED' : 'CANCELLED',
                    completed_at: decision === 'FULL_REFUND' ? null : now,
                    cancelled_at: decision === 'FULL_REFUND' ? now : null,
                    updated_at: now,
                })
                .where(eq(assignment_table.id, assignment.id));

            await tx.update(request_table)
                .set({
                    status: decision === 'FULL_REFUND' ? 'OPEN' : 'COMPLETED',
                    updated_at: now,
                })
                .where(eq(request_table.id, assignment.request_id));

            await writeAuditLog(tx, {
                actorId: adminId,
                action: 'DISPUTE_RESOLVED',
                entityType: 'DISPUTE',
                entityId: disputeId,
                metadata: { decision, refund, released, basis },
            });

            for (const userId of [assignment.requester_id, assignment.helper_id]) {
                await createNotification(tx, {
                    userId,
                    type: 'DISPUTE_RESOLVED',
                    title: 'Dispute diputuskan',
                    body: `Keputusan admin: ${decision}. ${basis}`,
                    data: { dispute_id: disputeId, decision, refund_amount: refund },
                });
            }

            return success({ id: disputeId, decision, refund_amount: refund, released_amount: released }, '');
        });

        if (!result.ok) return result;
        return success(result.data, 'Dispute berhasil diputuskan');
    } catch (error) {
        if (error instanceof InsufficientBalanceError) {
            return failure(409, 'Saldo escrow tidak konsisten. Periksa mutasi dompet.');
        }
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

// ─── Transaksi & audit ──────────────────────────────────────────────────────

export async function listTransactions(query: Record<string, unknown>): Promise<ServiceResult<unknown>> {
    try {
        const { page, limit, offset } = parsePagination(query);
        const conditions: SQL[] = [];

        const type = typeof query.type === 'string' ? query.type.toUpperCase() : '';
        const types = ['TOPUP', 'WITHDRAWAL', 'HOLD', 'RELEASE', 'REFUND', 'PAYOUT'];
        if (type && types.includes(type)) {
            conditions.push(eq(
                wallet_transaction_table.type,
                type as typeof wallet_transaction_table.$inferSelect.type,
            ));
        }

        const date = typeof query.date === 'string' ? new Date(query.date) : null;
        if (date && !isNaN(date.getTime())) {
            const start = new Date(date);
            start.setHours(0, 0, 0, 0);
            const end = new Date(start);
            end.setDate(end.getDate() + 1);
            conditions.push(gte(wallet_transaction_table.created_at, start));
            conditions.push(lte(wallet_transaction_table.created_at, end));
        }

        const whereClause = conditions.length ? and(...conditions) : undefined;

        const [countResult] = await db
            .select({ total: count() })
            .from(wallet_transaction_table)
            .where(whereClause);
        const total = countResult?.total ?? 0;

        const rows = await db
            .select({
                id: wallet_transaction_table.id,
                user_id: wallet_transaction_table.user_id,
                type: wallet_transaction_table.type,
                amount: wallet_transaction_table.amount,
                balance_after: wallet_transaction_table.balance_after,
                reference_type: wallet_transaction_table.reference_type,
                reference_id: wallet_transaction_table.reference_id,
                note: wallet_transaction_table.note,
                created_at: wallet_transaction_table.created_at,
                user: { id: user_table.id, full_name: user_table.full_name },
            })
            .from(wallet_transaction_table)
            .innerJoin(user_table, eq(wallet_transaction_table.user_id, user_table.id))
            .where(whereClause)
            .orderBy(desc(wallet_transaction_table.created_at), desc(wallet_transaction_table.id))
            .limit(limit)
            .offset(offset);

        const filtered = typeof query.q === 'string' && query.q.trim()
            ? rows.filter((row) => escapeLike(query.q as string) && (
                row.user.full_name.toLowerCase().includes((query.q as string).trim().toLowerCase())
                || String(row.user_id).includes((query.q as string).trim())
            ))
            : rows;

        return success(filtered, 'Aktivitas transaksi berhasil diambil', { meta: meta(page, limit, total) });
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

export async function getTransactionSummary(
    query: Record<string, unknown>,
): Promise<ServiceResult<unknown>> {
    try {
        const date = typeof query.date === 'string' ? new Date(query.date) : new Date();
        const start = isNaN(date.getTime()) ? new Date() : new Date(date);
        start.setHours(0, 0, 0, 0);
        const end = new Date(start);
        end.setDate(end.getDate() + 1);

        const [held] = await db
            .select({ total: sql<number>`coalesce(sum(${wallet_table.held}), 0)::int` })
            .from(wallet_table);

        const [paidToday] = await db
            .select({ total: sql<number>`coalesce(sum(${payment_attempt_table.amount}), 0)::int` })
            .from(payment_attempt_table)
            .where(and(
                eq(payment_attempt_table.status, 'PAID'),
                gte(payment_attempt_table.paid_at, start),
                lte(payment_attempt_table.paid_at, end),
            ));

        const [refundsPending] = await db
            .select({ total: count() })
            .from(dispute_table)
            .where(and(
                eq(dispute_table.status, 'OPEN'),
            ));

        const [failedPayouts] = await db
            .select({ total: count() })
            .from(withdrawal_table)
            .where(eq(withdrawal_table.status, 'FAILED'));

        return success({
            date: start.toISOString().slice(0, 10),
            held_funds: held?.total ?? 0,
            paid_today: paidToday?.total ?? 0,
            pending_disputes: refundsPending?.total ?? 0,
            failed_payouts: failedPayouts?.total ?? 0,
        }, 'Ringkasan transaksi berhasil diambil');
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

export async function getTransaction(transactionId: number): Promise<ServiceResult<unknown>> {
    try {
        const [row] = await db
            .select({
                id: wallet_transaction_table.id,
                user_id: wallet_transaction_table.user_id,
                type: wallet_transaction_table.type,
                amount: wallet_transaction_table.amount,
                balance_after: wallet_transaction_table.balance_after,
                reference_type: wallet_transaction_table.reference_type,
                reference_id: wallet_transaction_table.reference_id,
                note: wallet_transaction_table.note,
                created_at: wallet_transaction_table.created_at,
                user: { id: user_table.id, full_name: user_table.full_name, email: user_table.email },
            })
            .from(wallet_transaction_table)
            .innerJoin(user_table, eq(wallet_transaction_table.user_id, user_table.id))
            .where(eq(wallet_transaction_table.id, transactionId))
            .limit(1);

        if (!row) return failure(404, 'Transaksi tidak ditemukan.');

        const history = await db
            .select({
                id: wallet_transaction_table.id,
                type: wallet_transaction_table.type,
                amount: wallet_transaction_table.amount,
                balance_after: wallet_transaction_table.balance_after,
                created_at: wallet_transaction_table.created_at,
                note: wallet_transaction_table.note,
            })
            .from(wallet_transaction_table)
            .where(eq(wallet_transaction_table.user_id, row.user_id))
            .orderBy(desc(wallet_transaction_table.created_at))
            .limit(10);

        return success({ ...row, user_history: history }, 'Detail transaksi berhasil diambil');
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

export async function requestTransactionFix(
    transactionId: number,
    adminId: number,
    note: string,
): Promise<ServiceResult<unknown>> {
    try {
        const result = await db.transaction(async (tx) => {
            const [row] = await tx
                .select()
                .from(wallet_transaction_table)
                .where(eq(wallet_transaction_table.id, transactionId))
                .limit(1);

            if (!row) return failure(404, 'Transaksi tidak ditemukan.');

            await writeAuditLog(tx, {
                actorId: adminId,
                action: 'TRANSACTION_FIX_REQUESTED',
                entityType: 'TRANSACTION',
                entityId: transactionId,
                metadata: { note },
            });

            await createNotification(tx, {
                userId: row.user_id,
                type: 'TRANSACTION_FIX_REQUESTED',
                title: 'Perbaikan data rekening diminta',
                body: note,
                data: { transaction_id: transactionId },
            });

            return success({ id: transactionId }, '');
        });

        if (!result.ok) return result;
        return success(result.data, 'Permintaan perbaikan dikirim ke pengguna');
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

export async function retryPayout(
    transactionId: number,
    adminId: number,
): Promise<ServiceResult<unknown>> {
    try {
        const result = await db.transaction(async (tx) => {
            const [row] = await tx
                .select()
                .from(wallet_transaction_table)
                .where(eq(wallet_transaction_table.id, transactionId))
                .limit(1);

            if (!row) return failure(404, 'Transaksi tidak ditemukan.');
            if (row.type !== 'WITHDRAWAL' && row.type !== 'PAYOUT') {
                return failure(409, 'Hanya transaksi pencairan yang dapat diproses ulang.');
            }
            if (!row.reference_id) {
                return failure(409, 'Transaksi ini tidak memiliki referensi pencairan.');
            }

            const [withdrawal] = await tx
                .select()
                .from(withdrawal_table)
                .where(eq(withdrawal_table.id, row.reference_id))
                .limit(1)
                .for('update');

            if (!withdrawal) return failure(404, 'Data pencairan tidak ditemukan.');
            if (withdrawal.status === 'PROCESSED') {
                return failure(409, 'Pencairan ini sudah diproses.');
            }

            await tx.update(withdrawal_table)
                .set({ status: 'PROCESSED', processed_at: new Date(), failure_reason: null })
                .where(eq(withdrawal_table.id, withdrawal.id));

            await writeAuditLog(tx, {
                actorId: adminId,
                action: 'PAYOUT_RETRIED',
                entityType: 'WITHDRAWAL',
                entityId: withdrawal.id,
                metadata: { transaction_id: transactionId },
            });

            return success({ withdrawal_id: withdrawal.id, status: 'PROCESSED' }, '');
        });

        if (!result.ok) return result;
        return success(result.data, 'Pencairan berhasil diproses ulang');
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

export async function exportTransaction(transactionId: number): Promise<ServiceResult<unknown>> {
    const detail = await getTransaction(transactionId);
    if (!detail.ok) return detail;

    const row = detail.data as Record<string, unknown> & { user?: { full_name: string; email: string } };
    const csv = [
        'id,user_id,user_name,type,amount,balance_after,reference_type,reference_id,note,created_at',
        [
            row.id,
            row.user_id,
            (row.user as { full_name: string }).full_name,
            row.type,
            row.amount,
            row.balance_after,
            row.reference_type ?? '',
            row.reference_id ?? '',
            String(row.note ?? '').replace(/,/g, ';'),
            row.created_at,
        ].join(','),
    ].join('\n');

    return success({ csv, filename: `transaction-${transactionId}.csv` }, 'Detail transaksi diekspor');
}

export async function listAuditLogs(query: Record<string, unknown>): Promise<ServiceResult<unknown>> {
    try {
        const { page, limit, offset } = parsePagination(query);
        const conditions: SQL[] = [];

        const entityType = typeof query.entityType === 'string' ? query.entityType.trim() : '';
        if (entityType) {
            conditions.push(eq(audit_log_table.entity_type, entityType.toUpperCase()));
        }

        const entityId = parseId(query.entityId);
        if (entityId) conditions.push(eq(audit_log_table.entity_id, entityId));

        const whereClause = conditions.length ? and(...conditions) : undefined;

        const [countResult] = await db
            .select({ total: count() })
            .from(audit_log_table)
            .where(whereClause);
        const total = countResult?.total ?? 0;

        const rows = await db
            .select({
                id: audit_log_table.id,
                actor_id: audit_log_table.actor_id,
                action: audit_log_table.action,
                entity_type: audit_log_table.entity_type,
                entity_id: audit_log_table.entity_id,
                metadata: audit_log_table.metadata,
                created_at: audit_log_table.created_at,
            })
            .from(audit_log_table)
            .where(whereClause)
            .orderBy(desc(audit_log_table.created_at), desc(audit_log_table.id))
            .limit(limit)
            .offset(offset);

        return success(rows, 'Jejak audit berhasil diambil', { meta: meta(page, limit, total) });
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}
