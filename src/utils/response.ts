import { Response } from 'express';

export type PaginationMeta = {
    page?: number;
    limit?: number;
    total?: number;
    total_pages?: number;
    // Riwayat chat memakai cursor, bukan nomor halaman.
    next_before?: number | null;
};

export type ServiceResult<T> = {
    ok: boolean;
    data?: T;
    message: string;
    status?: number;
    meta?: PaginationMeta;
    retry_after_seconds?: number;
};

export function success<T>(data: T, message: string, options?: { status?: number; meta?: PaginationMeta }): ServiceResult<T> {
    return { ok: true, data, message, ...options };
}

export function failure(status: number, message: string, retryAfterSeconds?: number): ServiceResult<never> {
    return retryAfterSeconds
        ? { ok: false, status, message, retry_after_seconds: retryAfterSeconds }
        : { ok: false, status, message };
}

export function sendResult<T>(res: Response, result: ServiceResult<T>) {
    if (!result.ok) {
        if (result.retry_after_seconds) {
            res.setHeader('Retry-After', result.retry_after_seconds);
        }
        return res.status(result.status ?? 400).json({ success: false, message: result.message });
    }

    const body: Record<string, unknown> = {
        success: true,
        message: result.message,
        data: result.data,
    };
    if (result.meta) body.meta = result.meta;

    return res.status(result.status ?? 200).json(body);
}
