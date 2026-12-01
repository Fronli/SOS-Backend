import { and, count, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { db } from '../db/db';
import {
    agreement_table, assignment_table, conversation_table, dispute_table,
    request_helper_table, request_table, review_table, user_table,
} from '../db/schema';
import { failure, PaginationMeta, ServiceResult, success } from '../utils/response';
import { createNotification, writeAuditLog } from './audit.service';
import { publishRealtime } from './realtime.service';
import { applyLedgerEntry, InsufficientBalanceError } from './wallet.service';
import { parsePagination } from './request.service';

type AssignmentStatus = typeof assignment_table.$inferSelect.status;
type Executor = Parameters<Parameters<typeof db.transaction>[0]>[0];

const participantFields = {
    id: user_table.id,
    full_name: user_table.full_name,
    university: user_table.university,
    major: user_table.major,
};

function parseId(value: unknown): number | null {
    const id = parseInt(String(value ?? ''), 10);
    return isNaN(id) || id < 1 ? null : id;
}

async function notifyConversationUpdate(
    conversationId: number | null,
    participantIds: number[],
    payload: Record<string, unknown>,
) {
    publishRealtime({
        type: 'assignment:updated',
        conversationId,
        participantIds,
        payload,
    });
}

async function findConversationId(requestId: number, helperId: number) {
    const [conversation] = await db
        .select({ id: conversation_table.id })
        .from(conversation_table)
        .where(and(
            eq(conversation_table.request_id, requestId),
            eq(conversation_table.helper_id, helperId),
        ))
        .limit(1);
    return conversation?.id ?? null;
}

async function loadAssignmentForUser(executor: Executor, assignmentId: number, userId: number) {
    const [assignment] = await executor
        .select()
        .from(assignment_table)
        .where(eq(assignment_table.id, assignmentId))
        .limit(1)
        .for('update');

    if (!assignment) return { error: failure(404, 'Assignment tidak ditemukan.') as ServiceResult<never> };
    if (assignment.requester_id !== userId && assignment.helper_id !== userId) {
        return { error: failure(403, 'Anda tidak memiliki akses ke assignment ini.') as ServiceResult<never> };
    }
    return { assignment };
}

function counterpartOf(assignment: typeof assignment_table.$inferSelect, userId: number) {
    return assignment.requester_id === userId ? assignment.helper_id : assignment.requester_id;
}

async function buildAssignmentDetail(assignmentId: number) {
    const [row] = await db
        .select({
            id: assignment_table.id,
            status: assignment_table.status,
            amount: assignment_table.amount,
            request_id: assignment_table.request_id,
            requester_id: assignment_table.requester_id,
            helper_id: assignment_table.helper_id,
            funded_at: assignment_table.funded_at,
            completed_at: assignment_table.completed_at,
            cancelled_at: assignment_table.cancelled_at,
            created_at: assignment_table.created_at,
            updated_at: assignment_table.updated_at,
            request: {
                id: request_table.id,
                title: request_table.title,
                description: request_table.description,
                deadline_at: request_table.deadline_at,
                estimated_time: request_table.estimated_time,
                budget_amount: request_table.budget_amount,
                status: request_table.status,
            },
        })
        .from(assignment_table)
        .innerJoin(request_table, eq(assignment_table.request_id, request_table.id))
        .where(eq(assignment_table.id, assignmentId))
        .limit(1);

    if (!row) return null;

    const [agreement] = await db
        .select()
        .from(agreement_table)
        .where(eq(agreement_table.assignment_id, assignmentId))
        .limit(1);

    const [review] = await db
        .select({
            id: review_table.id,
            rating: review_table.rating,
            comment: review_table.comment,
            created_at: review_table.created_at,
        })
        .from(review_table)
        .where(eq(review_table.assignment_id, assignmentId))
        .limit(1);

    const [requester] = await db
        .select(participantFields)
        .from(user_table)
        .where(eq(user_table.id, row.requester_id))
        .limit(1);

    const [helper] = await db
        .select(participantFields)
        .from(user_table)
        .where(eq(user_table.id, row.helper_id))
        .limit(1);

    return {
        ...row,
        requester,
        helper,
        agreement: agreement
            ? {
                terms: agreement.terms,
                requester_approved_at: agreement.requester_approved_at,
                helper_approved_at: agreement.helper_approved_at,
                fully_approved: Boolean(agreement.requester_approved_at && agreement.helper_approved_at),
            }
            : null,
        review: review ?? null,
    };
}

/** Accept help: buat assignment + draft agreement, request jadi ON_PROGRESS. */
export async function createAssignment(
    requestId: number,
    requesterId: number,
    helperId: number,
): Promise<ServiceResult<unknown>> {
    try {
        const result = await db.transaction(async (tx) => {
            const [request] = await tx
                .select()
                .from(request_table)
                .where(eq(request_table.id, requestId))
                .for('update');

            if (!request || request.deleted_at) return failure(404, 'Request tidak ditemukan.');
            if (request.requester_id !== requesterId) {
                return failure(403, 'Hanya pemilik request yang dapat menerima helper.');
            }
            if (request.status !== 'OPEN') {
                return failure(409, 'Request tidak berstatus OPEN sehingga tidak dapat menerima helper.');
            }
            if (helperId === requesterId) {
                return failure(400, 'Requester tidak dapat menjadi helper pada request sendiri.');
            }

            const [helper] = await tx
                .select({ id: user_table.id, status: user_table.status })
                .from(user_table)
                .where(eq(user_table.id, helperId))
                .limit(1);

            if (!helper) return failure(404, 'Helper tidak ditemukan.');
            if (helper.status === 'SUSPENDED') {
                return failure(409, 'Helper sedang ditangguhkan dan tidak dapat menerima assignment.');
            }

            const [existing] = await tx
                .select({ id: assignment_table.id })
                .from(assignment_table)
                .where(and(
                    eq(assignment_table.request_id, requestId),
                    eq(assignment_table.helper_id, helperId),
                ))
                .limit(1);

            if (existing) return failure(409, 'Assignment untuk helper ini sudah ada.');

            const [assignment] = await tx.insert(assignment_table).values({
                request_id: requestId,
                requester_id: requesterId,
                helper_id: helperId,
                amount: request.budget_amount,
                status: 'PENDING_AGREEMENT',
            }).returning();

            await tx.insert(agreement_table).values({
                assignment_id: assignment.id,
                terms: {
                    request_id: request.id,
                    title: request.title,
                    description: request.description,
                    deadline_at: request.deadline_at,
                    estimated_time: request.estimated_time,
                    amount: request.budget_amount,
                },
            });

            // Kunci request agar tidak ada helper lain yang bisa diterima.
            await tx.update(request_table)
                .set({ status: 'ON_PROGRESS', updated_at: new Date() })
                .where(eq(request_table.id, requestId));

            // Catat helper yang ditetapkan pada tabel ringkasan assignment.
            await tx.insert(request_helper_table).values({
                request_id: requestId,
                helper_id: helperId,
            }).onConflictDoNothing();

            await writeAuditLog(tx, {
                actorId: requesterId,
                action: 'ASSIGNMENT_CREATED',
                entityType: 'ASSIGNMENT',
                entityId: assignment.id,
                metadata: { request_id: requestId, helper_id: helperId, amount: assignment.amount },
            });

            await createNotification(tx, {
                userId: helperId,
                type: 'ASSIGNMENT_CREATED',
                title: 'Permintaan Anda diterima',
                body: `Anda diterima sebagai helper untuk "${request.title}". Setujui agreement untuk melanjutkan.`,
                data: { assignment_id: assignment.id, request_id: requestId },
            });

            return success({ assignment, request_title: request.title }, '');
        });

        if (!result.ok) return result;

        const { assignment } = result.data as { assignment: typeof assignment_table.$inferSelect };

        await notifyConversationUpdate(
            await findConversationId(requestId, helperId),
            [requesterId, helperId],
            { assignment_id: assignment.id, status: assignment.status },
        );

        return success(
            await buildAssignmentDetail(assignment.id),
            'Helper berhasil diterima. Menunggu persetujuan agreement.',
            { status: 201 },
        );
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

export async function getAssignment(assignmentId: number, userId: number): Promise<ServiceResult<unknown>> {
    try {
        const detail = await buildAssignmentDetail(assignmentId);
        if (!detail) return failure(404, 'Assignment tidak ditemukan.');
        if (detail.requester_id !== userId && detail.helper_id !== userId) {
            return failure(403, 'Anda tidak memiliki akses ke assignment ini.');
        }
        return success(detail, 'Detail assignment berhasil diambil');
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

export async function getAgreement(assignmentId: number, userId: number): Promise<ServiceResult<unknown>> {
    try {
        const detail = await buildAssignmentDetail(assignmentId);
        if (!detail) return failure(404, 'Assignment tidak ditemukan.');
        if (detail.requester_id !== userId && detail.helper_id !== userId) {
            return failure(403, 'Anda tidak memiliki akses ke assignment ini.');
        }
        if (!detail.agreement) return failure(404, 'Agreement tidak ditemukan.');

        return success(
            { assignment_id: assignmentId, status: detail.status, ...detail.agreement },
            'Isi agreement berhasil diambil',
        );
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

/** Setujui agreement per pihak; kedua pihak wajib setuju sebelum fund. */
export async function approveAgreement(assignmentId: number, userId: number): Promise<ServiceResult<unknown>> {
    try {
        const result = await db.transaction(async (tx) => {
            const loaded = await loadAssignmentForUser(tx, assignmentId, userId);
            if ('error' in loaded) return loaded.error;
            const assignment = loaded.assignment;

            if (assignment.status !== 'PENDING_AGREEMENT') {
                return failure(409, 'Agreement hanya dapat disetujui pada status PENDING_AGREEMENT.');
            }

            const [agreement] = await tx
                .select()
                .from(agreement_table)
                .where(eq(agreement_table.assignment_id, assignmentId))
                .limit(1)
                .for('update');

            if (!agreement) return failure(404, 'Agreement tidak ditemukan.');

            const isRequester = assignment.requester_id === userId;
            const alreadyApproved = isRequester
                ? agreement.requester_approved_at
                : agreement.helper_approved_at;
            if (alreadyApproved) return failure(409, 'Anda sudah menyetujui agreement ini.');

            const now = new Date();
            const [updated] = await tx.update(agreement_table)
                .set(isRequester
                    ? { requester_approved_at: now, updated_at: now }
                    : { helper_approved_at: now, updated_at: now })
                .where(eq(agreement_table.id, agreement.id))
                .returning();

            await writeAuditLog(tx, {
                actorId: userId,
                action: 'AGREEMENT_APPROVED',
                entityType: 'ASSIGNMENT',
                entityId: assignmentId,
                metadata: { role: isRequester ? 'requester' : 'helper' },
            });

            await createNotification(tx, {
                userId: counterpartOf(assignment, userId),
                type: 'AGREEMENT_APPROVED',
                title: 'Agreement disetujui',
                body: 'Pihak lain telah menyetujui agreement. Lanjutkan ke pendanaan bila semua sudah setuju.',
                data: { assignment_id: assignmentId },
            });

            return success({
                assignment_id: assignmentId,
                requester_approved_at: updated.requester_approved_at,
                helper_approved_at: updated.helper_approved_at,
                fully_approved: Boolean(updated.requester_approved_at && updated.helper_approved_at),
            }, '');
        });

        if (!result.ok) return result;

        await notifyConversationUpdate(
            await findConversationIdByAssignment(assignmentId),
            await assignmentParticipants(assignmentId),
            { assignment_id: assignmentId, event: 'agreement_approved' },
        );

        return success(result.data, 'Agreement berhasil disetujui');
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

async function assignmentParticipants(assignmentId: number) {
    const [assignment] = await db
        .select({ requester_id: assignment_table.requester_id, helper_id: assignment_table.helper_id })
        .from(assignment_table)
        .where(eq(assignment_table.id, assignmentId))
        .limit(1);
    return assignment ? [assignment.requester_id, assignment.helper_id] : [];
}

async function findConversationIdByAssignment(assignmentId: number) {
    const [row] = await db
        .select({
            request_id: assignment_table.request_id,
            helper_id: assignment_table.helper_id,
        })
        .from(assignment_table)
        .where(eq(assignment_table.id, assignmentId))
        .limit(1);

    if (!row) return null;
    return findConversationId(row.request_id, row.helper_id);
}

/**
 * Danai assignment dari saldo dompet requester (escrow). Dana ditahan sampai
 * kompletion dikonfirmasi atau pembatalan disetujui.
 */
export async function fundAssignment(assignmentId: number, userId: number): Promise<ServiceResult<unknown>> {
    try {
        const result = await db.transaction(async (tx) => {
            const loaded = await loadAssignmentForUser(tx, assignmentId, userId);
            if ('error' in loaded) return loaded.error;
            const assignment = loaded.assignment;

            if (assignment.requester_id !== userId) {
                return failure(403, 'Hanya requester yang dapat mendanai assignment.');
            }
            if (assignment.status !== 'PENDING_AGREEMENT') {
                return failure(409, 'Assignment hanya dapat didanai pada status PENDING_AGREEMENT.');
            }

            const [agreement] = await tx
                .select()
                .from(agreement_table)
                .where(eq(agreement_table.assignment_id, assignmentId))
                .limit(1);

            if (!agreement?.requester_approved_at || !agreement.helper_approved_at) {
                return failure(409, 'Kedua pihak harus menyetujui agreement sebelum pendanaan.');
            }

            const now = new Date();

            // Bantuan gratis tidak memerlukan escrow.
            if (assignment.amount > 0) {
                await applyLedgerEntry(tx, {
                    userId,
                    type: 'HOLD',
                    amount: assignment.amount,
                    referenceType: 'ASSIGNMENT',
                    referenceId: assignmentId,
                    note: 'Dana ditahan untuk escrow assignment',
                });
            }

            const [updated] = await tx.update(assignment_table)
                .set({ status: 'ON_PROGRESS', funded_at: now, updated_at: now })
                .where(eq(assignment_table.id, assignmentId))
                .returning();

            await writeAuditLog(tx, {
                actorId: userId,
                action: 'ASSIGNMENT_FUNDED',
                entityType: 'ASSIGNMENT',
                entityId: assignmentId,
                metadata: { amount: assignment.amount },
            });

            await createNotification(tx, {
                userId: assignment.helper_id,
                type: 'ASSIGNMENT_FUNDED',
                title: 'Pekerjaan sudah didanai',
                body: 'Requester telah mendanai assignment. Anda dapat mulai mengerjakan.',
                data: { assignment_id: assignmentId },
            });

            return success(updated, '');
        });

        if (!result.ok) return result;

        await notifyConversationUpdate(
            await findConversationIdByAssignment(assignmentId),
            await assignmentParticipants(assignmentId),
            { assignment_id: assignmentId, status: 'ON_PROGRESS' },
        );

        return success(await buildAssignmentDetail(assignmentId), 'Assignment berhasil didanai dan berstatus ON_PROGRESS');
    } catch (error) {
        if (error instanceof InsufficientBalanceError) {
            return failure(409, 'Saldo dompet tidak mencukupi untuk mendanai assignment ini.');
        }
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

/** Ajukan selesai. Pihak yang mengajukan tidak boleh mengonfirmasi sendiri. */
export async function requestCompletion(assignmentId: number, userId: number): Promise<ServiceResult<unknown>> {
    try {
        const result = await db.transaction(async (tx) => {
            const loaded = await loadAssignmentForUser(tx, assignmentId, userId);
            if ('error' in loaded) return loaded.error;
            const assignment = loaded.assignment;

            if (assignment.status !== 'ON_PROGRESS') {
                return failure(409, 'Pengajuan selesai hanya dapat dilakukan pada status ON_PROGRESS.');
            }

            const now = new Date();
            const [updated] = await tx.update(assignment_table)
                .set({
                    status: 'COMPLETION_REQUESTED',
                    completion_requested_at: now,
                    completion_requested_by: userId,
                    updated_at: now,
                })
                .where(eq(assignment_table.id, assignmentId))
                .returning();

            await writeAuditLog(tx, {
                actorId: userId,
                action: 'COMPLETION_REQUESTED',
                entityType: 'ASSIGNMENT',
                entityId: assignmentId,
                metadata: { role: assignment.requester_id === userId ? 'requester' : 'helper' },
            });

            await createNotification(tx, {
                userId: counterpartOf(assignment, userId),
                type: 'COMPLETION_REQUESTED',
                title: 'Konfirmasi penyelesaian',
                body: 'Pihak lain mengajukan pekerjaan selesai. Tinjau lalu konfirmasi atau tolak.',
                data: { assignment_id: assignmentId },
            });

            return success(updated, '');
        });

        if (!result.ok) return result;

        await notifyConversationUpdate(
            await findConversationIdByAssignment(assignmentId),
            await assignmentParticipants(assignmentId),
            { assignment_id: assignmentId, status: 'COMPLETION_REQUESTED' },
        );

        return success(await buildAssignmentDetail(assignmentId), 'Pengajuan selesai berhasil dikirim');
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

/** Konfirmasi selesai → dana escrow dilepas ke helper. */
export async function confirmCompletion(assignmentId: number, userId: number): Promise<ServiceResult<unknown>> {
    try {
        const result = await db.transaction(async (tx) => {
            const loaded = await loadAssignmentForUser(tx, assignmentId, userId);
            if ('error' in loaded) return loaded.error;
            const assignment = loaded.assignment;

            if (assignment.status !== 'COMPLETION_REQUESTED') {
                return failure(409, 'Tidak ada pengajuan selesai yang menunggu konfirmasi.');
            }
            if (assignment.completion_requested_by === userId) {
                return failure(409, 'Pihak yang mengajukan selesai tidak dapat mengonfirmasi sendiri.');
            }

            const now = new Date();

            if (assignment.amount > 0) {
                // Lepas escrow requester lalu kreditkan ke helper.
                await applyLedgerEntry(tx, {
                    userId: assignment.requester_id,
                    type: 'RELEASE',
                    amount: assignment.amount,
                    referenceType: 'ASSIGNMENT',
                    referenceId: assignmentId,
                    note: 'Escrow dilepas setelah kompletion dikonfirmasi',
                });
                await applyLedgerEntry(tx, {
                    userId: assignment.helper_id,
                    type: 'TOPUP',
                    amount: assignment.amount,
                    referenceType: 'ASSIGNMENT',
                    referenceId: assignmentId,
                    note: 'Pembayaran atas pekerjaan selesai',
                });
            }

            const [updated] = await tx.update(assignment_table)
                .set({ status: 'COMPLETED', completed_at: now, updated_at: now })
                .where(eq(assignment_table.id, assignmentId))
                .returning();

            await tx.update(request_table)
                .set({ status: 'COMPLETED', updated_at: now })
                .where(eq(request_table.id, assignment.request_id));

            await writeAuditLog(tx, {
                actorId: userId,
                action: 'COMPLETION_CONFIRMED',
                entityType: 'ASSIGNMENT',
                entityId: assignmentId,
                metadata: { amount: assignment.amount },
            });

            await createNotification(tx, {
                userId: counterpartOf(assignment, userId),
                type: 'ASSIGNMENT_COMPLETED',
                title: 'Pekerjaan selesai',
                body: 'Kompletion dikonfirmasi dan dana telah diteruskan sesuai agreement.',
                data: { assignment_id: assignmentId },
            });

            return success(updated, '');
        });

        if (!result.ok) return result;

        await notifyConversationUpdate(
            await findConversationIdByAssignment(assignmentId),
            await assignmentParticipants(assignmentId),
            { assignment_id: assignmentId, status: 'COMPLETED' },
        );

        return success(await buildAssignmentDetail(assignmentId), 'Pekerjaan dikonfirmasi selesai dan dana dilepas');
    } catch (error) {
        if (error instanceof InsufficientBalanceError) {
            return failure(409, 'Saldo escrow tidak konsisten. Hubungi admin.');
        }
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

/** Tolak pengajuan selesai → kembali ON_PROGRESS. */
export async function rejectCompletion(assignmentId: number, userId: number): Promise<ServiceResult<unknown>> {
    try {
        const result = await db.transaction(async (tx) => {
            const loaded = await loadAssignmentForUser(tx, assignmentId, userId);
            if ('error' in loaded) return loaded.error;
            const assignment = loaded.assignment;

            if (assignment.status !== 'COMPLETION_REQUESTED') {
                return failure(409, 'Tidak ada pengajuan selesai yang dapat ditolak.');
            }
            if (assignment.completion_requested_by === userId) {
                return failure(409, 'Pihak yang mengajukan selesai tidak dapat menolak pengajuannya sendiri.');
            }

            const now = new Date();
            const [updated] = await tx.update(assignment_table)
                .set({
                    status: 'ON_PROGRESS',
                    completion_requested_at: null,
                    completion_requested_by: null,
                    updated_at: now,
                })
                .where(eq(assignment_table.id, assignmentId))
                .returning();

            await writeAuditLog(tx, {
                actorId: userId,
                action: 'COMPLETION_REJECTED',
                entityType: 'ASSIGNMENT',
                entityId: assignmentId,
            });

            await createNotification(tx, {
                userId: counterpartOf(assignment, userId),
                type: 'COMPLETION_REJECTED',
                title: 'Pengajuan selesai ditolak',
                body: 'Pekerjaan dikembalikan ke status ON_PROGRESS.',
                data: { assignment_id: assignmentId },
            });

            return success(updated, '');
        });

        if (!result.ok) return result;

        await notifyConversationUpdate(
            await findConversationIdByAssignment(assignmentId),
            await assignmentParticipants(assignmentId),
            { assignment_id: assignmentId, status: 'ON_PROGRESS' },
        );

        return success(await buildAssignmentDetail(assignmentId), 'Pengajuan selesai ditolak');
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

/** Ajukan pembatalan; pembatalan efektif setelah dikonfirmasi pihak lain. */
export async function requestCancellation(
    assignmentId: number,
    userId: number,
    reason: string,
): Promise<ServiceResult<unknown>> {
    try {
        const result = await db.transaction(async (tx) => {
            const loaded = await loadAssignmentForUser(tx, assignmentId, userId);
            if ('error' in loaded) return loaded.error;
            const assignment = loaded.assignment;

            if (!['PENDING_AGREEMENT', 'ON_PROGRESS'].includes(assignment.status)) {
                return failure(409, 'Pembatalan hanya dapat diajukan pada status PENDING_AGREEMENT atau ON_PROGRESS.');
            }

            const now = new Date();
            const [updated] = await tx.update(assignment_table)
                .set({
                    status: 'CANCELLATION_REQUESTED',
                    cancellation_requested_at: now,
                    cancellation_requested_by: userId,
                    cancellation_reason: reason,
                    updated_at: now,
                })
                .where(eq(assignment_table.id, assignmentId))
                .returning();

            await writeAuditLog(tx, {
                actorId: userId,
                action: 'CANCELLATION_REQUESTED',
                entityType: 'ASSIGNMENT',
                entityId: assignmentId,
                metadata: { reason },
            });

            await createNotification(tx, {
                userId: counterpartOf(assignment, userId),
                type: 'CANCELLATION_REQUESTED',
                title: 'Permintaan pembatalan',
                body: 'Pihak lain mengajukan pembatalan assignment. Tinjau alasannya.',
                data: { assignment_id: assignmentId, reason },
            });

            return success(updated, '');
        });

        if (!result.ok) return result;

        await notifyConversationUpdate(
            await findConversationIdByAssignment(assignmentId),
            await assignmentParticipants(assignmentId),
            { assignment_id: assignmentId, status: 'CANCELLATION_REQUESTED' },
        );

        return success(await buildAssignmentDetail(assignmentId), 'Pengajuan pembatalan berhasil dikirim');
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

/** Konfirmasi pembatalan → REFUND escrow ke requester. */
export async function confirmCancellation(assignmentId: number, userId: number): Promise<ServiceResult<unknown>> {
    try {
        const result = await db.transaction(async (tx) => {
            const loaded = await loadAssignmentForUser(tx, assignmentId, userId);
            if ('error' in loaded) return loaded.error;
            const assignment = loaded.assignment;

            if (assignment.status !== 'CANCELLATION_REQUESTED') {
                return failure(409, 'Tidak ada pengajuan pembatalan yang menunggu konfirmasi.');
            }
            if (assignment.cancellation_requested_by === userId) {
                return failure(409, 'Pihak yang mengajukan pembatalan tidak dapat mengonfirmasi sendiri.');
            }

            const now = new Date();

            // Hanya dana yang benar-benar sudah di-hold yang dikembalikan.
            if (assignment.funded_at && assignment.amount > 0) {
                await applyLedgerEntry(tx, {
                    userId: assignment.requester_id,
                    type: 'REFUND',
                    amount: assignment.amount,
                    referenceType: 'ASSIGNMENT',
                    referenceId: assignmentId,
                    note: 'Refund escrow setelah pembatalan disetujui',
                });
            }

            const [updated] = await tx.update(assignment_table)
                .set({ status: 'CANCELLED', cancelled_at: now, updated_at: now })
                .where(eq(assignment_table.id, assignmentId))
                .returning();

            // Request kembali terbuka agar bisa mencari helper lain.
            await tx.update(request_table)
                .set({ status: 'OPEN', updated_at: now })
                .where(and(
                    eq(request_table.id, assignment.request_id),
                    eq(request_table.status, 'ON_PROGRESS'),
                ));

            await writeAuditLog(tx, {
                actorId: userId,
                action: 'CANCELLATION_CONFIRMED',
                entityType: 'ASSIGNMENT',
                entityId: assignmentId,
                metadata: { refunded: Boolean(assignment.funded_at), amount: assignment.amount },
            });

            await createNotification(tx, {
                userId: counterpartOf(assignment, userId),
                type: 'ASSIGNMENT_CANCELLED',
                title: 'Pembatalan dikonfirmasi',
                body: 'Assignment dibatalkan. Dana escrow dikembalikan ke requester bila sudah didanai.',
                data: { assignment_id: assignmentId },
            });

            return success(updated, '');
        });

        if (!result.ok) return result;

        await notifyConversationUpdate(
            await findConversationIdByAssignment(assignmentId),
            await assignmentParticipants(assignmentId),
            { assignment_id: assignmentId, status: 'CANCELLED' },
        );

        return success(await buildAssignmentDetail(assignmentId), 'Pembatalan dikonfirmasi dan dana dikembalikan');
    } catch (error) {
        if (error instanceof InsufficientBalanceError) {
            return failure(409, 'Saldo escrow tidak konsisten. Hubungi admin.');
        }
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

/** Tolak pembatalan → kembali ke status sebelum pengajuan. */
export async function rejectCancellation(assignmentId: number, userId: number): Promise<ServiceResult<unknown>> {
    try {
        const result = await db.transaction(async (tx) => {
            const loaded = await loadAssignmentForUser(tx, assignmentId, userId);
            if ('error' in loaded) return loaded.error;
            const assignment = loaded.assignment;

            if (assignment.status !== 'CANCELLATION_REQUESTED') {
                return failure(409, 'Tidak ada pengajuan pembatalan yang dapat ditolak.');
            }
            if (assignment.cancellation_requested_by === userId) {
                return failure(409, 'Pihak yang mengajukan pembatalan tidak dapat menolak pengajuannya sendiri.');
            }

            const now = new Date();
            // Kembali ke ON_PROGRESS bila sudah didanai, jika belum ke PENDING_AGREEMENT.
            const restoredStatus: AssignmentStatus = assignment.funded_at ? 'ON_PROGRESS' : 'PENDING_AGREEMENT';

            const [updated] = await tx.update(assignment_table)
                .set({
                    status: restoredStatus,
                    cancellation_requested_at: null,
                    cancellation_requested_by: null,
                    cancellation_reason: null,
                    updated_at: now,
                })
                .where(eq(assignment_table.id, assignmentId))
                .returning();

            await writeAuditLog(tx, {
                actorId: userId,
                action: 'CANCELLATION_REJECTED',
                entityType: 'ASSIGNMENT',
                entityId: assignmentId,
                metadata: { restored_status: restoredStatus },
            });

            await createNotification(tx, {
                userId: counterpartOf(assignment, userId),
                type: 'CANCELLATION_REJECTED',
                title: 'Pembatalan ditolak',
                body: 'Pengajuan pembatalan ditolak dan assignment dilanjutkan.',
                data: { assignment_id: assignmentId },
            });

            return success(updated, '');
        });

        if (!result.ok) return result;

        await notifyConversationUpdate(
            await findConversationIdByAssignment(assignmentId),
            await assignmentParticipants(assignmentId),
            { assignment_id: assignmentId, status: 'ON_PROGRESS' },
        );

        return success(await buildAssignmentDetail(assignmentId), 'Pengajuan pembatalan ditolak');
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

/** Review helper: hanya requester, sekali, setelah COMPLETED. */
export async function reviewAssignment(
    assignmentId: number,
    userId: number,
    rating: number,
    comment: string | null,
): Promise<ServiceResult<unknown>> {
    try {
        const result = await db.transaction(async (tx) => {
            const loaded = await loadAssignmentForUser(tx, assignmentId, userId);
            if ('error' in loaded) return loaded.error;
            const assignment = loaded.assignment;

            if (assignment.requester_id !== userId) {
                return failure(403, 'Hanya requester yang dapat memberi review.');
            }
            if (assignment.status !== 'COMPLETED') {
                return failure(409, 'Review hanya dapat diberikan setelah assignment COMPLETED.');
            }

            const [existing] = await tx
                .select({ id: review_table.id })
                .from(review_table)
                .where(eq(review_table.assignment_id, assignmentId))
                .limit(1);

            if (existing) return failure(409, 'Review untuk assignment ini sudah pernah dikirim.');

            const [review] = await tx.insert(review_table).values({
                assignment_id: assignmentId,
                requester_id: assignment.requester_id,
                helper_id: assignment.helper_id,
                rating,
                comment,
            }).returning();

            await writeAuditLog(tx, {
                actorId: userId,
                action: 'REVIEW_CREATED',
                entityType: 'ASSIGNMENT',
                entityId: assignmentId,
                metadata: { rating },
            });

            await createNotification(tx, {
                userId: assignment.helper_id,
                type: 'REVIEW_RECEIVED',
                title: 'Review baru',
                body: `Anda menerima rating ${rating} untuk pekerjaan terakhir.`,
                data: { assignment_id: assignmentId, rating },
            });

            return success(review, '');
        });

        if (!result.ok) return result;

        return success(result.data, 'Review berhasil dikirim', { status: 201 });
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

/** Ajukan dispute ke Admin; assignment dibekukan pada status DISPUTED. */
export async function raiseDispute(
    assignmentId: number,
    userId: number,
    reason: string,
    evidenceKeys: string[],
): Promise<ServiceResult<unknown>> {
    try {
        const result = await db.transaction(async (tx) => {
            const loaded = await loadAssignmentForUser(tx, assignmentId, userId);
            if ('error' in loaded) return loaded.error;
            const assignment = loaded.assignment;

            if (!['ON_PROGRESS', 'COMPLETION_REQUESTED', 'CANCELLATION_REQUESTED'].includes(assignment.status)) {
                return failure(409, 'Dispute hanya dapat diajukan pada assignment yang sedang berjalan.');
            }

            const [existing] = await tx
                .select({ id: dispute_table.id })
                .from(dispute_table)
                .where(and(
                    eq(dispute_table.assignment_id, assignmentId),
                    eq(dispute_table.status, 'OPEN'),
                ))
                .limit(1);

            if (existing) return failure(409, 'Sudah ada dispute terbuka untuk assignment ini.');

            const [dispute] = await tx.insert(dispute_table).values({
                assignment_id: assignmentId,
                raised_by: userId,
                reason,
                evidence_keys: evidenceKeys,
            }).returning();

            const now = new Date();
            await tx.update(assignment_table)
                .set({ status: 'DISPUTED', updated_at: now })
                .where(eq(assignment_table.id, assignmentId));

            await writeAuditLog(tx, {
                actorId: userId,
                action: 'DISPUTE_RAISED',
                entityType: 'DISPUTE',
                entityId: dispute.id,
                metadata: { assignment_id: assignmentId, evidence_count: evidenceKeys.length },
            });

            await createNotification(tx, {
                userId: counterpartOf(assignment, userId),
                type: 'DISPUTE_RAISED',
                title: 'Dispute diajukan',
                body: 'Pihak lain mengajukan dispute. Admin akan meninjau kasus ini.',
                data: { assignment_id: assignmentId, dispute_id: dispute.id },
            });

            return success(dispute, '');
        });

        if (!result.ok) return result;

        await notifyConversationUpdate(
            await findConversationIdByAssignment(assignmentId),
            await assignmentParticipants(assignmentId),
            { assignment_id: assignmentId, status: 'DISPUTED' },
        );

        return success(result.data, 'Dispute berhasil diajukan ke admin', { status: 201 });
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

/** Daftar assignment milik pengguna, difilter role dan status. */
export async function listMyAssignments(
    userId: number,
    query: Record<string, unknown>,
): Promise<ServiceResult<unknown>> {
    const role = typeof query.role === 'string' ? query.role : undefined;
    if (role && !['requester', 'helper'].includes(role)) {
        return failure(400, "role harus 'requester' atau 'helper'.");
    }

    const statuses = typeof query.status === 'string'
        ? query.status.split(',').map((value) => value.trim()).filter(Boolean)
        : [];

    try {
        const { page, limit, offset } = parsePagination(query);

        const conditions = [
            role === 'requester'
                ? eq(assignment_table.requester_id, userId)
                : role === 'helper'
                    ? eq(assignment_table.helper_id, userId)
                    : or(
                        eq(assignment_table.requester_id, userId),
                        eq(assignment_table.helper_id, userId),
                    )!,
        ];

        if (statuses.length > 0) {
            conditions.push(inArray(assignment_table.status, statuses as AssignmentStatus[]));
        }

        const whereClause = and(...conditions)!;

        const [countResult] = await db
            .select({ total: count() })
            .from(assignment_table)
            .where(whereClause);
        const total = countResult?.total ?? 0;

        const rows = await db
            .select({
                id: assignment_table.id,
                status: assignment_table.status,
                amount: assignment_table.amount,
                request_id: assignment_table.request_id,
                requester_id: assignment_table.requester_id,
                helper_id: assignment_table.helper_id,
                funded_at: assignment_table.funded_at,
                completed_at: assignment_table.completed_at,
                created_at: assignment_table.created_at,
                request: {
                    id: request_table.id,
                    title: request_table.title,
                    deadline_at: request_table.deadline_at,
                    status: request_table.status,
                },
            })
            .from(assignment_table)
            .innerJoin(request_table, eq(assignment_table.request_id, request_table.id))
            .where(whereClause)
            .orderBy(desc(assignment_table.created_at), desc(assignment_table.id))
            .limit(limit)
            .offset(offset);

        const meta: PaginationMeta = {
            page,
            limit,
            total,
            total_pages: Math.ceil(total / limit) || 1,
        };

        return success(rows, 'Daftar assignment berhasil diambil', { meta });
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

/** Ringkasan helper untuk profil publik (rating rata-rata + jumlah helps). */
export async function getHelperStats(helperId: number) {
    const [stats] = await db
        .select({
            rating: sql<number | null>`round(avg(${review_table.rating})::numeric, 2)`,
            review_count: count(review_table.id),
        })
        .from(review_table)
        .where(eq(review_table.helper_id, helperId));

    const [helps] = await db
        .select({ total: count(assignment_table.id) })
        .from(assignment_table)
        .where(and(
            eq(assignment_table.helper_id, helperId),
            eq(assignment_table.status, 'COMPLETED'),
            isNull(assignment_table.cancelled_at),
        ));

    return {
        rating: stats?.rating ?? null,
        review_count: stats?.review_count ?? 0,
        completed_help_count: helps?.total ?? 0,
    };
}

export async function listHelperReviews(
    helperId: number,
    query: Record<string, unknown>,
): Promise<ServiceResult<unknown>> {
    try {
        const { page, limit, offset } = parsePagination(query);

        const [countResult] = await db
            .select({ total: count() })
            .from(review_table)
            .where(eq(review_table.helper_id, helperId));
        const total = countResult?.total ?? 0;

        const rows = await db
            .select({
                id: review_table.id,
                rating: review_table.rating,
                comment: review_table.comment,
                created_at: review_table.created_at,
                requester: participantFields,
            })
            .from(review_table)
            .innerJoin(user_table, eq(review_table.requester_id, user_table.id))
            .where(eq(review_table.helper_id, helperId))
            .orderBy(desc(review_table.created_at), desc(review_table.id))
            .limit(limit)
            .offset(offset);

        const meta: PaginationMeta = {
            page,
            limit,
            total,
            total_pages: Math.ceil(total / limit) || 1,
        };

        return success(rows, 'Daftar review helper berhasil diambil', { meta });
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

export { parseId };
