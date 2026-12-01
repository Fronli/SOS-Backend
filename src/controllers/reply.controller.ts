import { Request, Response } from 'express';
import { createReply, deleteReply, listReplies } from '../services/reply.service';
import { failure, sendResult } from '../utils/response';

function parseId(value: string | string[] | undefined): number | null {
    const raw = Array.isArray(value) ? value[0] : value;
    const id = parseInt(raw ?? '', 10);
    return isNaN(id) || id < 1 ? null : id;
}

export const list = async (req: Request, res: Response) => {
    const requestId = parseId(req.params.id);
    if (!requestId) return sendResult(res, failure(400, 'ID request tidak valid.'));

    return sendResult(res, await listReplies(requestId, req.query as Record<string, unknown>));
};

export const create = async (req: Request, res: Response) => {
    const requestId = parseId(req.params.id);
    if (!requestId) return sendResult(res, failure(400, 'ID request tidak valid.'));

    const message = req.body?.message;
    if (typeof message !== 'string') {
        return sendResult(res, failure(400, 'message wajib diisi.'));
    }
    const trimmed = message.trim();
    if (trimmed.length < 1 || trimmed.length > 1000) {
        return sendResult(res, failure(400, 'message harus antara 1 dan 1000 karakter setelah trim.'));
    }

    return sendResult(res, await createReply(requestId, req.user!.id, trimmed));
};

export const remove = async (req: Request, res: Response) => {
    const replyId = parseId(req.params.id);
    if (!replyId) return sendResult(res, failure(400, 'ID reply tidak valid.'));

    return sendResult(res, await deleteReply(replyId, req.user!.id));
};
