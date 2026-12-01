import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../db/db';
import { tag_table, user_interest_table, user_skill_table, user_table } from '../db/schema';
import { failure, ServiceResult, success } from '../utils/response';

const publicProfileFields = {
    id: user_table.id,
    full_name: user_table.full_name,
    university: user_table.university,
    major: user_table.major,
    linkedin_url: user_table.linkedin_url,
    website: user_table.website,
    created_at: user_table.created_at,
};

const selfProfileFields = {
    ...publicProfileFields,
    email: user_table.email,
    role: user_table.role,
    status: user_table.status,
    email_verified_at: user_table.email_verified_at,
    updated_at: user_table.updated_at,
};

export async function getMyProfile(userId: number): Promise<ServiceResult<unknown>> {
    try {
        const [user] = await db
            .select(selfProfileFields)
            .from(user_table)
            .where(eq(user_table.id, userId))
            .limit(1);

        if (!user) return failure(401, 'Akun tidak ditemukan.');

        const [interests, skills] = await Promise.all([
            db
                .select({ id: tag_table.id, name: tag_table.name, slug: tag_table.slug })
                .from(user_interest_table)
                .innerJoin(tag_table, eq(user_interest_table.subject_id, tag_table.id))
                .where(eq(user_interest_table.user_id, userId)),
            db
                .select({ name: user_skill_table.name })
                .from(user_skill_table)
                .where(eq(user_skill_table.user_id, userId)),
        ]);

        return success(
            { ...user, interests, skills: skills.map((skill) => skill.name) },
            'Profil berhasil diambil',
        );
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

export async function getPublicProfile(userId: number): Promise<ServiceResult<unknown>> {
    try {
        const [user] = await db
            .select(publicProfileFields)
            .from(user_table)
            .where(and(eq(user_table.id, userId), eq(user_table.status, 'ACTIVE')))
            .limit(1);

        if (!user) return failure(404, 'Pengguna tidak ditemukan.');

        return success(user, 'Profil pengguna berhasil diambil');
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

type ProfileUpdate = {
    full_name?: string;
    university?: string;
    major?: string;
    linkedin_url?: string | null;
    website?: string | null;
};

export async function updateMyProfile(userId: number, updates: ProfileUpdate): Promise<ServiceResult<unknown>> {
    if (Object.keys(updates).length === 0) {
        return failure(400, 'Tidak ada field yang dikirim untuk diperbarui.');
    }

    try {
        const [updated] = await db
            .update(user_table)
            .set({ ...updates, updated_at: new Date() })
            .where(eq(user_table.id, userId))
            .returning(selfProfileFields);

        if (!updated) return failure(401, 'Akun tidak ditemukan.');

        return success(updated, 'Profil berhasil diperbarui');
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

export async function getMyInterests(userId: number): Promise<ServiceResult<unknown>> {
    try {
        const subjects = await db
            .select({ id: tag_table.id, name: tag_table.name, slug: tag_table.slug })
            .from(user_interest_table)
            .innerJoin(tag_table, eq(user_interest_table.subject_id, tag_table.id))
            .where(eq(user_interest_table.user_id, userId));

        return success(subjects, 'Daftar minat berhasil diambil');
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

export async function replaceMyInterests(userId: number, subjectIds: number[]): Promise<ServiceResult<unknown>> {
    try {
        const result = await db.transaction(async (tx) => {
            if (subjectIds.length > 0) {
                const existing = await tx
                    .select({ id: tag_table.id })
                    .from(tag_table)
                    .where(inArray(tag_table.id, subjectIds));

                if (existing.length !== subjectIds.length) {
                    const found = new Set(existing.map((tag) => tag.id));
                    const missing = subjectIds.filter((id) => !found.has(id));
                    return failure(400, `Subject dengan ID ${missing.join(', ')} tidak ditemukan.`);
                }
            }

            await tx.delete(user_interest_table).where(eq(user_interest_table.user_id, userId));
            if (subjectIds.length > 0) {
                await tx.insert(user_interest_table).values(
                    subjectIds.map((subjectId) => ({ user_id: userId, subject_id: subjectId })),
                );
            }

            return success(null, '');
        });

        if (!result.ok) return result;

        return getMyInterests(userId);
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

export async function getMySkills(userId: number): Promise<ServiceResult<unknown>> {
    try {
        const rows = await db
            .select({ name: user_skill_table.name })
            .from(user_skill_table)
            .where(eq(user_skill_table.user_id, userId));

        return success(rows.map((row) => row.name), 'Daftar skill berhasil diambil');
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

export async function replaceMySkills(userId: number, skills: string[]): Promise<ServiceResult<unknown>> {
    try {
        await db.transaction(async (tx) => {
            await tx.delete(user_skill_table).where(eq(user_skill_table.user_id, userId));
            if (skills.length > 0) {
                await tx.insert(user_skill_table).values(
                    skills.map((name) => ({ user_id: userId, name })),
                );
            }
        });

        return getMySkills(userId);
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}
