import { Request, Response } from 'express';
import {
    cancelRequest,
    createRequest,
    ESTIMATED_TIME_VALUES,
    EstimatedTime,
    getMyHome,
    getRequestDetail,
    listMyRequests,
    listOpenRequests,
    updateRequest,
} from '../services/request.service';
import { failure, sendResult } from '../utils/response';

const DISALLOWED_FIELDS = [
    'requester_id', 'helper_id', 'status', 'response', 'max_helpers',
    'id', 'created_at', 'updated_at', 'deleted_at', 'hidden_at',
];

function findDisallowedField(body: Record<string, unknown>): string | null {
    return DISALLOWED_FIELDS.find((field) => field in body) ?? null;
}

function parseId(value: string | string[] | undefined): number | null {
    const raw = Array.isArray(value) ? value[0] : value;
    const id = parseInt(raw ?? '', 10);
    return isNaN(id) || id < 1 ? null : id;
}

function validateTitle(value: unknown): { value?: string; error?: string } {
    if (typeof value !== 'string') return { error: 'title wajib diisi.' };
    const title = value.trim();
    if (title.length < 5 || title.length > 150) {
        return { error: 'title harus antara 5 dan 150 karakter setelah trim.' };
    }
    return { value: title };
}

function validateDescription(value: unknown): { value?: string; error?: string } {
    if (typeof value !== 'string') return { error: 'description wajib diisi.' };
    const description = value.trim();
    if (description.length < 10 || description.length > 10000) {
        return { error: 'description harus antara 10 dan 10000 karakter setelah trim.' };
    }
    return { value: description };
}

function validateEstimatedTime(value: unknown): { value?: EstimatedTime; error?: string } {
    if (typeof value !== 'string' || !(ESTIMATED_TIME_VALUES as readonly string[]).includes(value)) {
        return { error: "estimated_time harus salah satu dari: 'fast', 'moderate', 'extended'." };
    }
    return { value: value as EstimatedTime };
}

function validateDeadline(value: unknown): { value?: Date; error?: string } {
    if (typeof value !== 'string') {
        return { error: 'deadline_at wajib diisi dengan format ISO 8601.' };
    }
    const deadline = new Date(value);
    if (isNaN(deadline.getTime())) {
        return { error: 'deadline_at harus berupa tanggal ISO 8601 yang valid dengan timezone.' };
    }
    if (deadline.getTime() <= Date.now()) {
        return { error: 'deadline_at harus di masa depan.' };
    }
    return { value: deadline };
}

function validateBudget(value: unknown): { value?: number; error?: string } {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 2147483647) {
        return { error: 'budget_amount harus berupa integer antara 0 dan 2147483647.' };
    }
    return { value };
}

function validateTagIds(value: unknown): { value?: number[]; error?: string } {
    if (!Array.isArray(value) || value.length < 1 || value.length > 5) {
        return { error: 'tag_ids harus berupa array dengan 1 sampai 5 ID.' };
    }
    const uniqueIds = [...new Set(value)];
    if (uniqueIds.length !== value.length) {
        return { error: 'tag_ids tidak boleh mengandung duplikat.' };
    }
    for (const id of uniqueIds) {
        if (typeof id !== 'number' || !Number.isInteger(id) || id < 1) {
            return { error: 'Setiap tag_ids harus berupa integer positif.' };
        }
    }
    return { value: uniqueIds as number[] };
}

export const create = async (req: Request, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;

    const disallowed = findDisallowedField(body);
    if (disallowed) {
        return sendResult(res, failure(400, `Field '${disallowed}' tidak diizinkan.`));
    }

    const title = validateTitle(body.title);
    if (title.error) return sendResult(res, failure(400, title.error));

    const description = validateDescription(body.description);
    if (description.error) return sendResult(res, failure(400, description.error));

    const estimatedTime = validateEstimatedTime(body.estimated_time);
    if (estimatedTime.error) return sendResult(res, failure(400, estimatedTime.error));

    const deadline = validateDeadline(body.deadline_at);
    if (deadline.error) return sendResult(res, failure(400, deadline.error));

    const budget = validateBudget(body.budget_amount);
    if (budget.error) return sendResult(res, failure(400, budget.error));

    const tagIds = validateTagIds(body.tag_ids);
    if (tagIds.error) return sendResult(res, failure(400, tagIds.error));

    return sendResult(res, await createRequest(req.user!.id, {
        title: title.value!,
        description: description.value!,
        estimatedTime: estimatedTime.value!,
        deadline: deadline.value!,
        budgetAmount: budget.value!,
        tagIds: tagIds.value!,
    }));
};

export const list = async (req: Request, res: Response) => {
    return sendResult(res, await listOpenRequests(req.query as Record<string, unknown>));
};

export const detail = async (req: Request, res: Response) => {
    const id = parseId(req.params.id);
    if (!id) return sendResult(res, failure(400, 'ID request tidak valid.'));

    return sendResult(res, await getRequestDetail(id));
};

export const update = async (req: Request, res: Response) => {
    const id = parseId(req.params.id);
    if (!id) return sendResult(res, failure(400, 'ID request tidak valid.'));

    const body = (req.body || {}) as Record<string, unknown>;

    const disallowed = findDisallowedField(body);
    if (disallowed) {
        return sendResult(res, failure(400, `Field '${disallowed}' tidak diizinkan.`));
    }

    const allowedFields = ['title', 'description', 'estimated_time', 'deadline_at', 'budget_amount', 'tag_ids'];
    for (const key of Object.keys(body)) {
        if (!allowedFields.includes(key)) {
            return sendResult(res, failure(400, `Field '${key}' tidak diizinkan.`));
        }
    }

    const sentFields = Object.keys(body).filter((key) => allowedFields.includes(key));
    if (sentFields.length === 0) {
        return sendResult(res, failure(400, 'Tidak ada field yang dikirim untuk diperbarui.'));
    }

    const input: Record<string, unknown> = {};

    if ('title' in body) {
        const result = validateTitle(body.title);
        if (result.error) return sendResult(res, failure(400, result.error));
        input.title = result.value;
    }
    if ('description' in body) {
        const result = validateDescription(body.description);
        if (result.error) return sendResult(res, failure(400, result.error));
        input.description = result.value;
    }
    if ('estimated_time' in body) {
        const result = validateEstimatedTime(body.estimated_time);
        if (result.error) return sendResult(res, failure(400, result.error));
        input.estimatedTime = result.value;
    }
    if ('deadline_at' in body) {
        const result = validateDeadline(body.deadline_at);
        if (result.error) return sendResult(res, failure(400, result.error));
        input.deadline = result.value;
    }
    if ('budget_amount' in body) {
        const result = validateBudget(body.budget_amount);
        if (result.error) return sendResult(res, failure(400, result.error));
        input.budgetAmount = result.value;
    }
    if ('tag_ids' in body) {
        const result = validateTagIds(body.tag_ids);
        if (result.error) return sendResult(res, failure(400, result.error));
        input.tagIds = result.value;
    }

    return sendResult(res, await updateRequest(id, req.user!.id, input));
};

export const cancel = async (req: Request, res: Response) => {
    const id = parseId(req.params.id);
    if (!id) return sendResult(res, failure(400, 'ID request tidak valid.'));

    return sendResult(res, await cancelRequest(id, req.user!.id));
};

export const myRequests = async (req: Request, res: Response) => {
    return sendResult(res, await listMyRequests(req.query as Record<string, unknown>, req.user!.id));
};

export const home = async (req: Request, res: Response) => {
    return sendResult(res, await getMyHome(req.user!.id));
};
