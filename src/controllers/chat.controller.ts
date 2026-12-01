import { Request, Response } from 'express';
import {
    declineConversation,
    getConversation,
    listConversations,
    listMessages,
    markConversationRead,
    openConversation,
    sendMessage,
} from '../services/chat.service';
import { failure, sendResult } from '../utils/response';

function parseId(value: string | string[] | undefined): number | null {
    const raw = Array.isArray(value) ? value[0] : value;
    const id = parseInt(raw ?? '', 10);
    return isNaN(id) || id < 1 ? null : id;
}

export const list = async (req: Request, res: Response) => {
    return sendResult(res, await listConversations(req.user!.id, req.query as Record<string, unknown>));
};

export const open = async (req: Request, res: Response) => {
    return sendResult(res, await openConversation(req.user!.id, (req.body || {}) as Record<string, unknown>));
};

export const detail = async (req: Request, res: Response) => {
    const id = parseId(req.params.id);
    if (!id) return sendResult(res, failure(400, 'ID percakapan tidak valid.'));

    return sendResult(res, await getConversation(id, req.user!.id));
};

export const messages = async (req: Request, res: Response) => {
    const id = parseId(req.params.id);
    if (!id) return sendResult(res, failure(400, 'ID percakapan tidak valid.'));

    return sendResult(res, await listMessages(id, req.user!.id, req.query as Record<string, unknown>));
};

export const send = async (req: Request, res: Response) => {
    const id = parseId(req.params.id);
    if (!id) return sendResult(res, failure(400, 'ID percakapan tidak valid.'));

    return sendResult(res, await sendMessage(id, req.user!.id, (req.body || {}) as Record<string, unknown>));
};

export const read = async (req: Request, res: Response) => {
    const id = parseId(req.params.id);
    if (!id) return sendResult(res, failure(400, 'ID percakapan tidak valid.'));

    return sendResult(res, await markConversationRead(id, req.user!.id));
};

export const decline = async (req: Request, res: Response) => {
    const id = parseId(req.params.id);
    if (!id) return sendResult(res, failure(400, 'ID percakapan tidak valid.'));

    return sendResult(res, await declineConversation(id, req.user!.id, req.body?.reason));
};
