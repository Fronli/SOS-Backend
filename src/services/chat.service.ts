import { and, desc, eq, ilike, inArray, lt, or, sql } from 'drizzle-orm';
import { db } from '../db/db';
import {
    conversation_table, message_table, request_table, user_table,
} from '../db/schema';
import { failure, PaginationMeta, ServiceResult, success } from '../utils/response';
import { publishRealtime } from './realtime.service';

const MESSAGE_PAGE_SIZE = 30;
const MESSAGE_MAX_LENGTH = 4000;
const FILE_KEY_MAX_LENGTH = 512;

type ConversationRow = typeof conversation_table.$inferSelect;

const participantFields = {
    id: user_table.id,
    full_name: user_table.full_name,
    university: user_table.university,
    major: user_table.major,
};

function participantIds(conversation: ConversationRow) {
    return [conversation.requester_id, conversation.helper_id];
}

function isParticipant(conversation: ConversationRow, userId: number) {
    return conversation.requester_id === userId || conversation.helper_id === userId;
}

function parseId(value: unknown): number | null {
    const id = parseInt(String(value ?? ''), 10);
    return isNaN(id) || id < 1 ? null : id;
}

// Ringkasan helper/requester dalam daftar chat: id + nama saja.
async function getParticipantBrief(userId: number) {
    const [user] = await db
        .select({ id: user_table.id, full_name: user_table.full_name })
        .from(user_table)
        .where(eq(user_table.id, userId))
        .limit(1);
    return user ?? null;
}

export async function listConversations(
    userId: number,
    query: Record<string, unknown>,
): Promise<ServiceResult<unknown>> {
    try {
        const q = typeof query.q === 'string' ? query.q.trim() : '';
        const escaped = q.replace(/[%_\\]/g, '\\$&');

        const conditions = [
            or(
                eq(conversation_table.requester_id, userId),
                eq(conversation_table.helper_id, userId),
            )!,
        ];

        if (q) {
            const matchingConversationIds = db
                .select({ conversation_id: message_table.conversation_id })
                .from(message_table)
                .where(ilike(message_table.body, `%${escaped}%`));
            conditions.push(or(
                ilike(request_table.title, `%${escaped}%`),
                inArray(conversation_table.id, matchingConversationIds),
            )!);
        }

        const rows = await db
            .select({
                id: conversation_table.id,
                request_id: conversation_table.request_id,
                request_title: request_table.title,
                requester_id: conversation_table.requester_id,
                helper_id: conversation_table.helper_id,
                requester_last_read_at: conversation_table.requester_last_read_at,
                helper_last_read_at: conversation_table.helper_last_read_at,
                declined_at: conversation_table.declined_at,
                last_message_at: conversation_table.last_message_at,
            })
            .from(conversation_table)
            .innerJoin(request_table, eq(conversation_table.request_id, request_table.id))
            .where(and(...conditions))
            .orderBy(desc(sql`COALESCE(${conversation_table.last_message_at}, ${conversation_table.created_at})`));

        const data = await Promise.all(rows.map(async (row) => {
            const [lastMessage] = await db
                .select({
                    id: message_table.id,
                    sender_id: message_table.sender_id,
                    body: message_table.body,
                    file_key: message_table.file_key,
                    created_at: message_table.created_at,
                })
                .from(message_table)
                .where(eq(message_table.conversation_id, row.id))
                .orderBy(desc(message_table.id))
                .limit(1);

            const counterpartId = row.requester_id === userId ? row.helper_id : row.requester_id;
            const counterpart = await getParticipantBrief(counterpartId);
            const lastReadAt = row.requester_id === userId
                ? row.requester_last_read_at
                : row.helper_last_read_at;

            const [unread] = await db
                .select({ total: sql<number>`count(*)::int` })
                .from(message_table)
                .where(and(
                    eq(message_table.conversation_id, row.id),
                    sql`${message_table.sender_id} <> ${userId}`,
                    lastReadAt ? sql`${message_table.created_at} > ${lastReadAt}` : sql`true`,
                ));

            return {
                id: row.id,
                request: { id: row.request_id, title: row.request_title },
                counterpart,
                role: row.requester_id === userId ? 'requester' : 'helper',
                last_message: lastMessage ?? null,
                unread_count: unread?.total ?? 0,
                declined_at: row.declined_at,
                last_message_at: row.last_message_at,
            };
        }));

        return success(data, 'Daftar percakapan berhasil diambil');
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

/**
 * Ambil/buat percakapan. Requester memakai helperId; helper tidak perlu
 * mengirim helperId karena diambil dari token.
 */
export async function openConversation(
    userId: number,
    body: Record<string, unknown>,
): Promise<ServiceResult<unknown>> {
    const requestId = parseId(body.requestId ?? body.request_id);
    if (!requestId) return failure(400, 'requestId wajib berupa ID yang valid.');

    try {
        const result = await db.transaction(async (tx) => {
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

            // Requester wajib menentukan helper; helper selalu memakai dirinya.
            const requestedHelperId = parseId(body.helperId ?? body.helper_id);
            const helperId = request.requester_id === userId ? requestedHelperId : userId;

            if (!helperId) {
                return failure(400, 'helperId wajib diisi oleh pemilik request.');
            }
            if (helperId === request.requester_id) {
                return failure(400, 'Percakapan harus melibatkan requester dan helper yang berbeda.');
            }

            const [existing] = await tx
                .select()
                .from(conversation_table)
                .where(and(
                    eq(conversation_table.request_id, requestId),
                    eq(conversation_table.helper_id, helperId),
                ))
                .limit(1);

            if (existing) {
                if (!isParticipant(existing, userId)) {
                    return failure(403, 'Anda tidak memiliki akses ke percakapan ini.');
                }
                // Decline bersifat final: percakapan tidak dibuka kembali.
                if (existing.declined_at) {
                    return failure(409, 'Percakapan ini sudah ditolak dan tidak dapat dibuka kembali.');
                }
                return success({ conversation: existing, created: false }, '');
            }

            const [helpers] = await tx
                .select({ id: user_table.id })
                .from(user_table)
                .where(eq(user_table.id, helperId))
                .limit(1);

            if (!helpers) return failure(404, 'Helper tidak ditemukan.');

            const [created] = await tx.insert(conversation_table).values({
                request_id: requestId,
                requester_id: request.requester_id,
                helper_id: helperId,
            }).returning();

            return success({ conversation: created, created: true }, '');
        });

        if (!result.ok) return result;

        const { conversation, created } = result.data as { conversation: ConversationRow; created: boolean };
        const counterpartId = conversation.requester_id === userId
            ? conversation.helper_id
            : conversation.requester_id;

        return success(
            {
                id: conversation.id,
                request_id: conversation.request_id,
                requester_id: conversation.requester_id,
                helper_id: conversation.helper_id,
                counterpart: await getParticipantBrief(counterpartId),
                created_at: conversation.created_at,
            },
            created ? 'Percakapan berhasil dibuat' : 'Percakapan berhasil diambil',
            { status: created ? 201 : 200 },
        );
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

/** Peserta percakapan, dipakai WebSocket untuk meneruskan event `typing`. */
export async function getConversationParticipants(
    conversationId: number,
    userId: number,
): Promise<{ requester_id: number; helper_id: number } | null> {
    const [conversation] = await db
        .select({
            requester_id: conversation_table.requester_id,
            helper_id: conversation_table.helper_id,
        })
        .from(conversation_table)
        .where(eq(conversation_table.id, conversationId))
        .limit(1);

    if (!conversation) return null;
    if (conversation.requester_id !== userId && conversation.helper_id !== userId) return null;
    return conversation;
}

async function getConversationForUser(conversationId: number, userId: number) {    const [conversation] = await db
        .select()
        .from(conversation_table)
        .where(eq(conversation_table.id, conversationId))
        .limit(1);

    if (!conversation) return { error: failure(404, 'Percakapan tidak ditemukan.') as ServiceResult<never> };
    if (!isParticipant(conversation, userId)) {
        return { error: failure(403, 'Anda tidak memiliki akses ke percakapan ini.') as ServiceResult<never> };
    }
    return { conversation };
}

export async function getConversation(
    conversationId: number,
    userId: number,
): Promise<ServiceResult<unknown>> {
    try {
        const access = await getConversationForUser(conversationId, userId);
        if ('error' in access) return access.error;

        const conversation = access.conversation;

        // Status assignment dibaca dari daftar helper yang sudah ditetapkan.
        const [request] = await db
            .select({
                id: request_table.id,
                title: request_table.title,
                status: request_table.status,
                deadline_at: request_table.deadline_at,
                budget_amount: request_table.budget_amount,
            })
            .from(request_table)
            .where(eq(request_table.id, conversation.request_id))
            .limit(1);

        const counterpartId = conversation.requester_id === userId
            ? conversation.helper_id
            : conversation.requester_id;

        return success({
            id: conversation.id,
            request,
            counterpart: await getParticipantBrief(counterpartId),
            role: conversation.requester_id === userId ? 'requester' : 'helper',
            declined_at: conversation.declined_at,
            created_at: conversation.created_at,
        }, 'Detail percakapan berhasil diambil');
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

export async function listMessages(
    conversationId: number,
    userId: number,
    query: Record<string, unknown>,
): Promise<ServiceResult<unknown>> {
    try {
        const access = await getConversationForUser(conversationId, userId);
        if ('error' in access) return access.error;

        const before = query.before !== undefined ? parseId(query.before) : null;
        if (query.before !== undefined && !before) {
            return failure(400, 'before harus berupa ID pesan yang valid.');
        }

        const conditions = [eq(message_table.conversation_id, conversationId)];
        if (before) conditions.push(lt(message_table.id, before));

        // Ambil satu lebih banyak untuk mengetahui apakah masih ada halaman lain.
        const rows = await db
            .select({
                id: message_table.id,
                conversation_id: message_table.conversation_id,
                sender_id: message_table.sender_id,
                body: message_table.body,
                file_key: message_table.file_key,
                created_at: message_table.created_at,
            })
            .from(message_table)
            .where(and(...conditions))
            .orderBy(desc(message_table.id))
            .limit(MESSAGE_PAGE_SIZE + 1);

        const hasMore = rows.length > MESSAGE_PAGE_SIZE;
        const page = hasMore ? rows.slice(0, MESSAGE_PAGE_SIZE) : rows;

        const meta: PaginationMeta = {
            limit: MESSAGE_PAGE_SIZE,
            next_before: hasMore ? page[page.length - 1].id : null,
        };

        // Dikirim dari terlama ke terbaru agar mudah dirender di chat room.
        return success(page.reverse(), 'Riwayat pesan berhasil diambil', { meta });
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

export async function sendMessage(
    conversationId: number,
    userId: number,
    body: Record<string, unknown>,
): Promise<ServiceResult<unknown>> {
    const rawBody = body.body ?? body.message ?? body.text;
    const rawFileKey = body.fileKey ?? body.file_key;

    let text: string | null = null;
    if (rawBody != null) {
        if (typeof rawBody !== 'string') return failure(400, 'body harus berupa teks.');
        const trimmed = rawBody.trim();
        if (trimmed.length > MESSAGE_MAX_LENGTH) {
            return failure(400, `body maksimal ${MESSAGE_MAX_LENGTH} karakter.`);
        }
        text = trimmed.length > 0 ? trimmed : null;
    }

    let fileKey: string | null = null;
    if (rawFileKey != null) {
        if (typeof rawFileKey !== 'string') return failure(400, 'fileKey harus berupa teks.');
        const trimmed = rawFileKey.trim();
        if (trimmed.length < 1 || trimmed.length > FILE_KEY_MAX_LENGTH) {
            return failure(400, 'fileKey harus antara 1 dan 512 karakter.');
        }
        fileKey = trimmed;
    }

    if (!text && !fileKey) {
        return failure(400, 'Isi salah satu: body (teks) atau fileKey (lampiran).');
    }

    try {
        const result = await db.transaction(async (tx) => {
            const [conversation] = await tx
                .select()
                .from(conversation_table)
                .where(eq(conversation_table.id, conversationId))
                .for('update');

            if (!conversation) return failure(404, 'Percakapan tidak ditemukan.');
            if (!isParticipant(conversation, userId)) {
                return failure(403, 'Anda tidak memiliki akses ke percakapan ini.');
            }
            if (conversation.declined_at) {
                return failure(409, 'Percakapan sudah ditolak dan tidak dapat diisi pesan baru.');
            }

            const now = new Date();
            const [message] = await tx.insert(message_table).values({
                conversation_id: conversationId,
                sender_id: userId,
                body: text,
                file_key: fileKey,
            }).returning();

            await tx.update(conversation_table)
                .set({ last_message_at: now, updated_at: now })
                .where(eq(conversation_table.id, conversationId));

            return success({ message, conversation }, '');
        });

        if (!result.ok) return result;

        const { message, conversation } = result.data as {
            message: typeof message_table.$inferSelect;
            conversation: ConversationRow;
        };

        publishRealtime({
            type: 'message:new',
            conversationId,
            participantIds: participantIds(conversation),
            payload: message,
        });

        return success(message, 'Pesan berhasil dikirim', { status: 201 });
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

export async function markConversationRead(
    conversationId: number,
    userId: number,
): Promise<ServiceResult<unknown>> {
    try {
        const result = await db.transaction(async (tx) => {
            const [conversation] = await tx
                .select()
                .from(conversation_table)
                .where(eq(conversation_table.id, conversationId))
                .for('update');

            if (!conversation) return failure(404, 'Percakapan tidak ditemukan.');
            if (!isParticipant(conversation, userId)) {
                return failure(403, 'Anda tidak memiliki akses ke percakapan ini.');
            }

            const now = new Date();
            const isRequester = conversation.requester_id === userId;

            await tx.update(conversation_table)
                .set(isRequester
                    ? { requester_last_read_at: now }
                    : { helper_last_read_at: now })
                .where(eq(conversation_table.id, conversationId));

            return success({ conversation, read_at: now }, '');
        });

        if (!result.ok) return result;

        const { conversation, read_at } = result.data as { conversation: ConversationRow; read_at: Date };

        publishRealtime({
            type: 'message:read',
            conversationId,
            participantIds: participantIds(conversation),
            payload: { user_id: userId, read_at },
        });

        return success({ read_at }, 'Percakapan ditandai sudah dibaca');
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

/** Requester menolak helper; percakapan ditutup permanen. */
export async function declineConversation(
    conversationId: number,
    userId: number,
    reason: unknown,
): Promise<ServiceResult<unknown>> {
    let note: string | null = null;
    if (reason != null) {
        if (typeof reason !== 'string') return failure(400, 'reason harus berupa teks.');
        const trimmed = reason.trim();
        if (trimmed.length > 500) return failure(400, 'reason maksimal 500 karakter.');
        note = trimmed.length > 0 ? trimmed : null;
    }

    try {
        const result = await db.transaction(async (tx) => {
            const [conversation] = await tx
                .select()
                .from(conversation_table)
                .where(eq(conversation_table.id, conversationId))
                .for('update');

            if (!conversation) return failure(404, 'Percakapan tidak ditemukan.');
            if (conversation.requester_id !== userId) {
                return failure(403, 'Hanya pemilik request yang dapat menolak helper.');
            }
            if (conversation.declined_at) {
                return failure(409, 'Helper pada percakapan ini sudah ditolak.');
            }

            const now = new Date();
            const [declined] = await tx.update(conversation_table)
                .set({ declined_at: now, updated_at: now })
                .where(eq(conversation_table.id, conversationId))
                .returning();

            return success({ conversation: declined, note }, '');
        });

        if (!result.ok) return result;

        const { conversation, note } = result.data as {
            conversation: ConversationRow;
            note: string | null;
        };

        publishRealtime({
            type: 'assignment:updated',
            conversationId,
            participantIds: participantIds(conversation),
            payload: { conversation_id: conversationId, declined_at: conversation.declined_at, reason: note },
        });

        return success(
            { id: conversation.id, declined_at: conversation.declined_at, reason: note },
            'Helper berhasil ditolak',
        );
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}
