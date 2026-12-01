import { Request, Response } from 'express';
import {
    getMyProfile,
    getPublicProfile,
    replaceMyInterests,
    replaceMySkills,
    updateMyProfile,
} from '../services/user.service';
import { listHelperReviews } from '../services/assignment.service';
import { failure, sendResult } from '../utils/response';

function parseId(value: string | string[] | undefined): number | null {
    const raw = Array.isArray(value) ? value[0] : value;
    const id = parseInt(raw ?? '', 10);
    return isNaN(id) || id < 1 ? null : id;
}

function validateUrl(value: unknown): { value?: string | null; error?: string } {
    if (value === null) return { value: null };
    if (typeof value !== 'string') return { error: 'harus berupa URL teks, string kosong, atau null.' };
    const trimmed = value.trim();
    if (trimmed === '') return { value: null };
    if (trimmed.length > 255) return { error: 'maksimal 255 karakter.' };
    try {
        const url = new URL(trimmed);
        if (url.protocol !== 'http:' && url.protocol !== 'https:') {
            return { error: 'harus menggunakan protokol HTTP/HTTPS.' };
        }
        return { value: trimmed };
    } catch {
        return { error: 'harus berupa URL HTTP/HTTPS yang valid.' };
    }
}

function validateText(value: unknown, field: string, min: number, max: number): { value?: string; error?: string } {
    if (typeof value !== 'string') return { error: `${field} harus berupa teks.` };
    const trimmed = value.trim();
    if (trimmed.length < min || trimmed.length > max) {
        return { error: `${field} harus antara ${min} dan ${max} karakter.` };
    }
    return { value: trimmed };
}

export const me = async (req: Request, res: Response) => {
    return sendResult(res, await getMyProfile(req.user!.id));
};

export const updateMe = async (req: Request, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const allowedFields = ['full_name', 'university', 'major', 'linkedin_url', 'website'];

    for (const key of Object.keys(body)) {
        if (!allowedFields.includes(key)) {
            return sendResult(res, failure(400, `Field '${key}' tidak diizinkan.`));
        }
    }

    const updates: Record<string, string | null> = {};

    if ('full_name' in body) {
        const result = validateText(body.full_name, 'full_name', 2, 255);
        if (result.error) return sendResult(res, failure(400, result.error));
        updates.full_name = result.value!;
    }
    if ('university' in body) {
        const result = validateText(body.university, 'university', 1, 255);
        if (result.error) return sendResult(res, failure(400, result.error));
        updates.university = result.value!;
    }
    if ('major' in body) {
        const result = validateText(body.major, 'major', 1, 255);
        if (result.error) return sendResult(res, failure(400, result.error));
        updates.major = result.value!;
    }
    if ('linkedin_url' in body) {
        const result = validateUrl(body.linkedin_url);
        if (result.error) return sendResult(res, failure(400, `linkedin_url ${result.error}`));
        updates.linkedin_url = result.value!;
    }
    if ('website' in body) {
        const result = validateUrl(body.website);
        if (result.error) return sendResult(res, failure(400, `website ${result.error}`));
        updates.website = result.value!;
    }

    if (Object.keys(updates).length === 0) {
        return sendResult(res, failure(400, 'Tidak ada field yang dikirim untuk diperbarui.'));
    }

    return sendResult(res, await updateMyProfile(req.user!.id, updates));
};

export const publicUser = async (req: Request, res: Response) => {
    const id = parseId(req.params.id);
    if (!id) return sendResult(res, failure(400, 'ID pengguna tidak valid.'));

    return sendResult(res, await getPublicProfile(id));
};

export const userReviews = async (req: Request, res: Response) => {
    const id = parseId(req.params.id);
    if (!id) return sendResult(res, failure(400, 'ID pengguna tidak valid.'));

    return sendResult(res, await listHelperReviews(id, req.query as Record<string, unknown>));
};

export const putInterests = async (req: Request, res: Response) => {
    const subjectIds = req.body?.subject_ids ?? req.body?.subjectIds;

    if (!Array.isArray(subjectIds) || subjectIds.length === 0) {
        return sendResult(res, failure(400, 'subject_ids wajib berupa array berisi minimal satu ID.'));
    }
    const uniqueIds = [...new Set(subjectIds)];
    if (uniqueIds.length !== subjectIds.length) {
        return sendResult(res, failure(400, 'subject_ids tidak boleh mengandung duplikat.'));
    }
    for (const id of uniqueIds) {
        if (typeof id !== 'number' || !Number.isInteger(id) || id < 1) {
            return sendResult(res, failure(400, 'Setiap subject_ids harus berupa integer positif.'));
        }
    }

    return sendResult(res, await replaceMyInterests(req.user!.id, uniqueIds as number[]));
};

export const putSkills = async (req: Request, res: Response) => {
    const skills = req.body?.skills;

    if (!Array.isArray(skills) || skills.length > 20) {
        return sendResult(res, failure(400, 'skills wajib berupa array maksimal 20 item.'));
    }

    const cleaned: string[] = [];
    for (const skill of skills) {
        if (typeof skill !== 'string') {
            return sendResult(res, failure(400, 'Setiap skill harus berupa teks.'));
        }
        const trimmed = skill.trim();
        if (trimmed.length < 1 || trimmed.length > 80) {
            return sendResult(res, failure(400, 'Setiap skill harus antara 1 dan 80 karakter.'));
        }
        if (!cleaned.includes(trimmed)) cleaned.push(trimmed);
    }

    return sendResult(res, await replaceMySkills(req.user!.id, cleaned));
};
