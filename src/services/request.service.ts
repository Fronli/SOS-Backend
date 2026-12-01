import { and, asc, count, desc, eq, ilike, inArray, isNull, or, SQL } from 'drizzle-orm';
import { db } from '../db/db';
import { request_helper_table, request_table, request_tag_table, tag_table, user_table } from '../db/schema';
import { failure, PaginationMeta, ServiceResult, success } from '../utils/response';

export const ESTIMATED_TIME_VALUES = ['fast', 'moderate', 'extended'] as const;
export type EstimatedTime = typeof ESTIMATED_TIME_VALUES[number];

export const REQUEST_SORTS = ['newest', 'deadline', 'budget'] as const;
export type RequestSort = typeof REQUEST_SORTS[number];

type RequestInput = {
    title: string;
    description: string;
    estimatedTime: EstimatedTime;
    deadline: Date;
    budgetAmount: number;
    tagIds: number[];
};

const requesterFields = {
    id: user_table.id,
    full_name: user_table.full_name,
    university: user_table.university,
    major: user_table.major,
};

function isValidEstimatedTime(value: unknown): value is EstimatedTime {
    return typeof value === 'string' && (ESTIMATED_TIME_VALUES as readonly string[]).includes(value);
}

export function parsePagination(query: Record<string, unknown>): { page: number; limit: number; offset: number } {
    let page = parseInt(String(query.page), 10);
    let limit = parseInt(String(query.limit), 10);
    if (isNaN(page) || page < 1) page = 1;
    if (isNaN(limit) || limit < 1) limit = 20;
    if (limit > 50) limit = 50;
    return { page, limit, offset: (page - 1) * limit };
}

export function parseDeadline(value: unknown): Date | null {
    if (typeof value !== 'string') return null;
    const date = new Date(value);
    return isNaN(date.getTime()) ? null : date;
}

// Escape wildcard LIKE agar input pengguna diperlakukan literal.
function escapeLike(value: string) {
    return value.replace(/[%_\\]/g, '\\$&');
}

async function getTagsForRequest(requestId: number) {
    return db
        .select({ id: tag_table.id, name: tag_table.name, slug: tag_table.slug })
        .from(request_tag_table)
        .innerJoin(tag_table, eq(request_tag_table.tag_id, tag_table.id))
        .where(eq(request_tag_table.request_id, requestId));
}

function toDetail(row: {
    id: number;
    title: string;
    description: string;
    estimated_time: EstimatedTime;
    deadline_at: Date;
    budget_amount: number;
    status: string;
    created_at: Date;
    updated_at: Date;
    requester: { id: number; full_name: string; university: string; major: string };
}, tags: { id: number; name: string; slug: string }[]) {
    return {
        ...row,
        is_expired: row.deadline_at.getTime() < Date.now(),
        requester: row.requester,
        tags,
    };
}

const requestListFields = {
    id: request_table.id,
    title: request_table.title,
    description: request_table.description,
    estimated_time: request_table.estimated_time,
    deadline_at: request_table.deadline_at,
    budget_amount: request_table.budget_amount,
    status: request_table.status,
    created_at: request_table.created_at,
    updated_at: request_table.updated_at,
    requester: requesterFields,
};

export async function buildRequestDetail(requestId: number) {
    const [row] = await db
        .select(requestListFields)
        .from(request_table)
        .innerJoin(user_table, eq(request_table.requester_id, user_table.id))
        .where(and(eq(request_table.id, requestId), isNull(request_table.deleted_at)))
        .limit(1);

    if (!row) return null;
    return toDetail(row, await getTagsForRequest(requestId));
}

async function listRequests(query: Record<string, unknown>, options?: { ownerId?: number; status?: string }) {
    const { page, limit, offset } = parsePagination(query);
    const q = typeof query.q === 'string' ? query.q.trim() : '';
    const subject = typeof query.subject === 'string' ? query.subject.trim() : '';
    const sort = typeof query.sort === 'string' && (REQUEST_SORTS as readonly string[]).includes(query.sort)
        ? query.sort as RequestSort
        : 'newest';

    const conditions: SQL[] = [isNull(request_table.deleted_at), isNull(request_table.hidden_at)];

    if (options?.ownerId !== undefined) {
        conditions.push(eq(request_table.requester_id, options.ownerId));
    }
    if (options?.status) {
        conditions.push(eq(request_table.status, options.status as typeof request_table.$inferSelect.status));
    }

    if (q) {
        const escaped = escapeLike(q);
        conditions.push(or(
            ilike(request_table.title, `%${escaped}%`),
            ilike(request_table.description, `%${escaped}%`),
        )!);
    }

    if (subject) {
        const subjectRequestIds = db
            .select({ request_id: request_tag_table.request_id })
            .from(request_tag_table)
            .innerJoin(tag_table, eq(request_tag_table.tag_id, tag_table.id))
            .where(eq(tag_table.slug, subject));
        conditions.push(inArray(request_table.id, subjectRequestIds));
    }

    const whereClause = and(...conditions)!;

    const orderBy = sort === 'deadline'
        ? [asc(request_table.deadline_at), desc(request_table.id)]
        : sort === 'budget'
            ? [desc(request_table.budget_amount), desc(request_table.id)]
            : [desc(request_table.created_at), desc(request_table.id)];

    const [countResult] = await db
        .select({ total: count() })
        .from(request_table)
        .where(whereClause);
    const total = countResult?.total ?? 0;

    const rows = await db
        .select(requestListFields)
        .from(request_table)
        .innerJoin(user_table, eq(request_table.requester_id, user_table.id))
        .where(whereClause)
        .orderBy(...orderBy)
        .limit(limit)
        .offset(offset);

    const tagRows = rows.length
        ? await db
            .select({
                request_id: request_tag_table.request_id,
                id: tag_table.id,
                name: tag_table.name,
                slug: tag_table.slug,
            })
            .from(request_tag_table)
            .innerJoin(tag_table, eq(request_tag_table.tag_id, tag_table.id))
            .where(inArray(request_tag_table.request_id, rows.map((row) => row.id)))
        : [];

    const tagsByRequest = new Map<number, { id: number; name: string; slug: string }[]>();
    for (const tag of tagRows) {
        const tags = tagsByRequest.get(tag.request_id) ?? [];
        tags.push({ id: tag.id, name: tag.name, slug: tag.slug });
        tagsByRequest.set(tag.request_id, tags);
    }

    const data = rows.map((row) => toDetail(row, tagsByRequest.get(row.id) ?? []));

    const meta: PaginationMeta = {
        page,
        limit,
        total,
        total_pages: Math.ceil(total / limit) || 1,
    };

    return { data, meta };
}

export async function listOpenRequests(query: Record<string, unknown>): Promise<ServiceResult<unknown>> {
    try {
        const result = await listRequests(query, { status: 'OPEN' });
        return success(result.data, 'Daftar request berhasil diambil', { meta: result.meta });
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

export async function listMyRequests(
    query: Record<string, unknown>,
    ownerId: number,
): Promise<ServiceResult<unknown>> {
    // Status per assignment mengikuti layar Home/History.
    const statusMap: Record<string, string> = {
        floating: 'OPEN',
        on_progress: 'ON_PROGRESS',
        completed: 'COMPLETED',
    };
    const requestedStatus = typeof query.status === 'string' ? statusMap[query.status] : undefined;
    if (query.status != null && !requestedStatus) {
        return failure(400, "status harus 'floating', 'on_progress', atau 'completed'.");
    }

    try {
        const result = await listRequests(query, { ownerId, status: requestedStatus });
        return success(result.data, 'Daftar request Anda berhasil diambil', { meta: result.meta });
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

export async function getRequestDetail(requestId: number): Promise<ServiceResult<unknown>> {
    try {
        const detail = await buildRequestDetail(requestId);
        if (!detail) return failure(404, 'Request tidak ditemukan.');
        return success(detail, 'Detail request berhasil diambil');
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

export async function createRequest(
    requesterId: number,
    input: RequestInput,
): Promise<ServiceResult<unknown>> {
    try {
        const result = await db.transaction(async (tx) => {
            const existingTags = await tx
                .select({ id: tag_table.id })
                .from(tag_table)
                .where(inArray(tag_table.id, input.tagIds));

            if (existingTags.length !== input.tagIds.length) {
                const existingIds = new Set(existingTags.map((tag) => tag.id));
                const missing = input.tagIds.filter((id) => !existingIds.has(id));
                return failure(400, `Tag dengan ID ${missing.join(', ')} tidak ditemukan.`);
            }

            const [newRequest] = await tx.insert(request_table).values({
                requester_id: requesterId,
                title: input.title,
                description: input.description,
                estimated_time: input.estimatedTime,
                deadline_at: input.deadline,
                budget_amount: input.budgetAmount,
            }).returning({ id: request_table.id });

            await tx.insert(request_tag_table).values(
                input.tagIds.map((tagId) => ({ request_id: newRequest.id, tag_id: tagId })),
            );

            return success(newRequest.id, '');
        });

        if (!result.ok) return result;

        const detail = await buildRequestDetail(result.data);
        return success(detail, 'Request pekerjaan berhasil dibuat', { status: 201 });
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

export async function updateRequest(
    requestId: number,
    userId: number,
    input: Partial<RequestInput>,
): Promise<ServiceResult<unknown>> {
    try {
        const result = await db.transaction(async (tx) => {
            const [existing] = await tx
                .select({
                    id: request_table.id,
                    requester_id: request_table.requester_id,
                    status: request_table.status,
                    deleted_at: request_table.deleted_at,
                })
                .from(request_table)
                .where(eq(request_table.id, requestId))
                .for('update');

            if (!existing || existing.deleted_at) return failure(404, 'Request tidak ditemukan.');
            if (existing.requester_id !== userId) {
                return failure(403, 'Anda tidak memiliki akses untuk mengubah request ini.');
            }
            // Budget terkunci setelah request mulai dikerjakan.
            if (existing.status !== 'OPEN') {
                return failure(409, 'Request tidak dapat diubah karena sudah tidak berstatus OPEN.');
            }

            if (input.tagIds) {
                const existingTags = await tx
                    .select({ id: tag_table.id })
                    .from(tag_table)
                    .where(inArray(tag_table.id, input.tagIds));

                if (existingTags.length !== input.tagIds.length) {
                    const existingIds = new Set(existingTags.map((tag) => tag.id));
                    const missing = input.tagIds.filter((id) => !existingIds.has(id));
                    return failure(400, `Tag dengan ID ${missing.join(', ')} tidak ditemukan.`);
                }

                await tx.delete(request_tag_table).where(eq(request_tag_table.request_id, requestId));
                await tx.insert(request_tag_table).values(
                    input.tagIds.map((tagId) => ({ request_id: requestId, tag_id: tagId })),
                );
            }

            const updates: Partial<typeof request_table.$inferInsert> = { updated_at: new Date() };
            if (input.title !== undefined) updates.title = input.title;
            if (input.description !== undefined) updates.description = input.description;
            if (input.estimatedTime !== undefined) updates.estimated_time = input.estimatedTime;
            if (input.deadline !== undefined) updates.deadline_at = input.deadline;
            if (input.budgetAmount !== undefined) updates.budget_amount = input.budgetAmount;

            await tx.update(request_table).set(updates).where(eq(request_table.id, requestId));
            return success(null, '');
        });

        if (!result.ok) return result;

        const detail = await buildRequestDetail(requestId);
        return success(detail, 'Request berhasil diperbarui');
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

export async function cancelRequest(requestId: number, userId: number): Promise<ServiceResult<unknown>> {
    try {
        const result = await db.transaction(async (tx) => {
            const [existing] = await tx
                .select({
                    id: request_table.id,
                    requester_id: request_table.requester_id,
                    status: request_table.status,
                    deleted_at: request_table.deleted_at,
                })
                .from(request_table)
                .where(eq(request_table.id, requestId))
                .for('update');

            if (!existing || existing.deleted_at) return failure(404, 'Request tidak ditemukan.');
            if (existing.requester_id !== userId) {
                return failure(403, 'Anda tidak memiliki akses untuk membatalkan request ini.');
            }
            if (existing.status !== 'OPEN') {
                return failure(409, 'Request tidak dapat dibatalkan karena sudah memiliki assignment aktif.');
            }

            const [assignment] = await tx
                .select({ request_id: request_helper_table.request_id })
                .from(request_helper_table)
                .where(eq(request_helper_table.request_id, requestId))
                .limit(1);

            if (assignment) {
                return failure(409, 'Request tidak dapat dibatalkan karena sudah memiliki assignment aktif.');
            }

            const now = new Date();
            await tx.update(request_table)
                .set({ status: 'CANCELLED', updated_at: now })
                .where(eq(request_table.id, requestId));

            return success(null, '');
        });

        if (!result.ok) return result;
        return success(null, 'Request berhasil dibatalkan');
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

export async function listSubjects(query: Record<string, unknown>): Promise<ServiceResult<unknown>> {
    try {
        const q = typeof query.q === 'string' ? query.q.trim() : '';

        let statement = db
            .select({ id: tag_table.id, name: tag_table.name, slug: tag_table.slug })
            .from(tag_table)
            .$dynamic();

        if (q) {
            statement = statement.where(ilike(tag_table.name, `%${escapeLike(q)}%`));
        }

        const subjects = await statement.orderBy(asc(tag_table.name));
        return success(subjects, 'Daftar subject berhasil diambil');
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

/** Ringkasan Home: request saya yang masih berjalan, sebagai requester. */
export async function getMyHome(userId: number): Promise<ServiceResult<unknown>> {
    try {
        const rows = await db
            .select(requestListFields)
            .from(request_table)
            .innerJoin(user_table, eq(request_table.requester_id, user_table.id))
            .where(and(
                eq(request_table.requester_id, userId),
                eq(request_table.status, 'ON_PROGRESS'),
                isNull(request_table.deleted_at),
                isNull(request_table.hidden_at),
            ))
            .orderBy(asc(request_table.deadline_at))
            .limit(10);

        const tagRows = rows.length
            ? await db
                .select({
                    request_id: request_tag_table.request_id,
                    id: tag_table.id,
                    name: tag_table.name,
                    slug: tag_table.slug,
                })
                .from(request_tag_table)
                .innerJoin(tag_table, eq(request_tag_table.tag_id, tag_table.id))
                .where(inArray(request_tag_table.request_id, rows.map((row) => row.id)))
            : [];

        const tagsByRequest = new Map<number, { id: number; name: string; slug: string }[]>();
        for (const tag of tagRows) {
            const tags = tagsByRequest.get(tag.request_id) ?? [];
            tags.push({ id: tag.id, name: tag.name, slug: tag.slug });
            tagsByRequest.set(tag.request_id, tags);
        }

        return success(
            { ongoing: rows.map((row) => toDetail(row, tagsByRequest.get(row.id) ?? [])) },
            'Ringkasan Home berhasil diambil',
        );
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

