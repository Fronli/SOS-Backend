import { and, count, desc, eq } from 'drizzle-orm';
import { db } from '../db/db';
import { request_reply_table, request_table, user_table } from '../db/schema';
import { failure, PaginationMeta, ServiceResult, success } from '../utils/response';
import { parsePagination } from './request.service';

// Profil publik helper yang ikut di response; email tidak pernah dikirim.
const helperFields = {
    id: user_table.id,
    full_name: user_table.full_name,
    university: user_table.university,
    major: user_table.major,
};

export async function listReplies(
    requestId: number,
    query: Record<string, unknown>,
): Promise<ServiceResult<unknown>> {
    try {
        const [request] = await db
            .select({
                id: request_table.id,
                requester_id: request_table.requester_id,
                deleted_at: request_table.deleted_at,
            })
            .from(request_table)
            .where(eq(request_table.id, requestId))
            .limit(1);

        if (!request || request.deleted_at) return failure(404, 'Request tidak ditemukan.');

        const { page, limit, offset } = parsePagination(query);

        const [countResult] = await db
            .select({ total: count() })
            .from(request_reply_table)
            .where(eq(request_reply_table.request_id, requestId));
        const total = countResult?.total ?? 0;

        const rows = await db
            .select({
                id: request_reply_table.id,
                message: request_reply_table.message,
                created_at: request_reply_table.created_at,
                updated_at: request_reply_table.updated_at,
                helper: helperFields,
            })
            .from(request_reply_table)
            .innerJoin(user_table, eq(request_reply_table.helper_id, user_table.id))
            .where(eq(request_reply_table.request_id, requestId))
            .orderBy(desc(request_reply_table.created_at), desc(request_reply_table.id))
            .limit(limit)
            .offset(offset);

        const meta: PaginationMeta = {
            page,
            limit,
            total,
            total_pages: Math.ceil(total / limit) || 1,
        };

        return success(rows, 'Daftar reply berhasil diambil', { meta });
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

export async function createReply(
    requestId: number,
    helperId: number,
    message: string,
): Promise<ServiceResult<unknown>> {
    try {
        const result = await db.transaction(async (tx) => {
            // Lock request agar status tidak berubah di tengah pengecekan.
            const [request] = await tx
                .select({
                    id: request_table.id,
                    requester_id: request_table.requester_id,
                    status: request_table.status,
                    deleted_at: request_table.deleted_at,
                })
                .from(request_table)
                .where(eq(request_table.id, requestId))
                .for('update');

            if (!request || request.deleted_at) return failure(404, 'Request tidak ditemukan.');
            if (request.requester_id === helperId) {
                return failure(403, 'Anda tidak dapat mengirim reply pada request milik sendiri.');
            }
            if (request.status !== 'OPEN') {
                return failure(409, 'Reply hanya dapat dikirim pada request berstatus OPEN.');
            }

            const [existing] = await tx
                .select({ id: request_reply_table.id })
                .from(request_reply_table)
                .where(and(
                    eq(request_reply_table.request_id, requestId),
                    eq(request_reply_table.helper_id, helperId),
                ))
                .limit(1);

            if (existing) {
                return failure(409, 'Anda sudah mengirim reply pada request ini.');
            }

            const [reply] = await tx.insert(request_reply_table).values({
                request_id: requestId,
                helper_id: helperId,
                message,
            }).returning();

            return success(reply, '');
        });

        if (!result.ok) return result;

        return success(
            {
                id: result.data.id,
                request_id: result.data.request_id,
                message: result.data.message,
                created_at: result.data.created_at,
                updated_at: result.data.updated_at,
            },
            'Reply berhasil dikirim',
            { status: 201 },
        );
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

export async function deleteReply(replyId: number, helperId: number): Promise<ServiceResult<unknown>> {
    try {
        const [reply] = await db
            .select({
                id: request_reply_table.id,
                helper_id: request_reply_table.helper_id,
                request_id: request_reply_table.request_id,
            })
            .from(request_reply_table)
            .where(eq(request_reply_table.id, replyId))
            .limit(1);

        if (!reply) return failure(404, 'Reply tidak ditemukan.');
        if (reply.helper_id !== helperId) {
            return failure(403, 'Anda hanya dapat menarik reply milik sendiri.');
        }

        // Reply adalah lamaran, bukan riwayat; tarik berarti hapus permanen.
        await db.delete(request_reply_table).where(eq(request_reply_table.id, replyId));

        return success(null, 'Reply berhasil ditarik');
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}
