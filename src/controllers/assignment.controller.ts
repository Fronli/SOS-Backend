import { Request, Response } from 'express';
import {
    approveAgreement,
    confirmCancellation,
    confirmCompletion,
    createAssignment,
    fundAssignment,
    getAgreement,
    getAssignment,
    listMyAssignments,
    raiseDispute,
    rejectCancellation,
    rejectCompletion,
    requestCancellation,
    requestCompletion,
    reviewAssignment,
} from '../services/assignment.service';
import { failure, sendResult } from '../utils/response';

function parseId(value: string | string[] | undefined): number | null {
    const raw = Array.isArray(value) ? value[0] : value;
    const id = parseInt(raw ?? '', 10);
    return isNaN(id) || id < 1 ? null : id;
}

function requireId(res: Response, value: string | string[] | undefined, label: string) {
    const id = parseId(value);
    if (!id) {
        sendResult(res, failure(400, `ID ${label} tidak valid.`));
        return null;
    }
    return id;
}

// POST /requests/:id/assignments
export const create = async (req: Request, res: Response) => {
    const requestId = requireId(res, req.params.id, 'request');
    if (!requestId) return;

    const rawHelperId = req.body?.helperId ?? req.body?.helper_id;
    const helperId = parseId(rawHelperId);
    if (!helperId) return sendResult(res, failure(400, 'helperId wajib berupa ID yang valid.'));

    return sendResult(res, await createAssignment(requestId, req.user!.id, helperId));
};

// GET /assignments/:id
export const detail = async (req: Request, res: Response) => {
    const id = requireId(res, req.params.id, 'assignment');
    if (!id) return;

    return sendResult(res, await getAssignment(id, req.user!.id));
};

// GET /assignments/:id/agreement
export const agreement = async (req: Request, res: Response) => {
    const id = requireId(res, req.params.id, 'assignment');
    if (!id) return;

    return sendResult(res, await getAgreement(id, req.user!.id));
};

// POST /assignments/:id/agreement/approve
export const approve = async (req: Request, res: Response) => {
    const id = requireId(res, req.params.id, 'assignment');
    if (!id) return;

    return sendResult(res, await approveAgreement(id, req.user!.id));
};

// POST /assignments/:id/fund
export const fund = async (req: Request, res: Response) => {
    const id = requireId(res, req.params.id, 'assignment');
    if (!id) return;

    return sendResult(res, await fundAssignment(id, req.user!.id));
};

// POST /assignments/:id/completion
export const completion = async (req: Request, res: Response) => {
    const id = requireId(res, req.params.id, 'assignment');
    if (!id) return;

    return sendResult(res, await requestCompletion(id, req.user!.id));
};

// POST /assignments/:id/completion/confirm
export const completionConfirm = async (req: Request, res: Response) => {
    const id = requireId(res, req.params.id, 'assignment');
    if (!id) return;

    return sendResult(res, await confirmCompletion(id, req.user!.id));
};

// POST /assignments/:id/completion/reject
export const completionReject = async (req: Request, res: Response) => {
    const id = requireId(res, req.params.id, 'assignment');
    if (!id) return;

    return sendResult(res, await rejectCompletion(id, req.user!.id));
};

// POST /assignments/:id/cancellation
export const cancellation = async (req: Request, res: Response) => {
    const id = requireId(res, req.params.id, 'assignment');
    if (!id) return;

    const reason = req.body?.reason;
    if (typeof reason !== 'string') {
        return sendResult(res, failure(400, 'reason wajib diisi.'));
    }
    const trimmed = reason.trim();
    if (trimmed.length < 1 || trimmed.length > 1000) {
        return sendResult(res, failure(400, 'reason harus antara 1 dan 1000 karakter.'));
    }

    return sendResult(res, await requestCancellation(id, req.user!.id, trimmed));
};

// POST /assignments/:id/cancellation/confirm
export const cancellationConfirm = async (req: Request, res: Response) => {
    const id = requireId(res, req.params.id, 'assignment');
    if (!id) return;

    return sendResult(res, await confirmCancellation(id, req.user!.id));
};

// POST /assignments/:id/cancellation/reject
export const cancellationReject = async (req: Request, res: Response) => {
    const id = requireId(res, req.params.id, 'assignment');
    if (!id) return;

    return sendResult(res, await rejectCancellation(id, req.user!.id));
};

// POST /assignments/:id/review
export const review = async (req: Request, res: Response) => {
    const id = requireId(res, req.params.id, 'assignment');
    if (!id) return;

    const rating = req.body?.rating;
    if (typeof rating !== 'number' || !Number.isInteger(rating) || rating < 1 || rating > 5) {
        return sendResult(res, failure(400, 'rating harus berupa integer antara 1 dan 5.'));
    }

    let comment: string | null = null;
    if (req.body?.comment != null) {
        if (typeof req.body.comment !== 'string') {
            return sendResult(res, failure(400, 'comment harus berupa teks.'));
        }
        const trimmed = req.body.comment.trim();
        if (trimmed.length > 2000) {
            return sendResult(res, failure(400, 'comment maksimal 2000 karakter.'));
        }
        comment = trimmed.length > 0 ? trimmed : null;
    }

    return sendResult(res, await reviewAssignment(id, req.user!.id, rating, comment));
};

// POST /assignments/:id/disputes
export const dispute = async (req: Request, res: Response) => {
    const id = requireId(res, req.params.id, 'assignment');
    if (!id) return;

    const reason = req.body?.reason;
    if (typeof reason !== 'string' || reason.trim().length < 1 || reason.trim().length > 2000) {
        return sendResult(res, failure(400, 'reason wajib diisi, maksimal 2000 karakter.'));
    }

    const rawKeys = req.body?.evidenceKeys ?? req.body?.evidence_keys;
    const evidenceKeys: string[] = [];
    if (rawKeys != null) {
        if (!Array.isArray(rawKeys) || rawKeys.length > 10) {
            return sendResult(res, failure(400, 'evidenceKeys harus berupa array maksimal 10 item.'));
        }
        for (const key of rawKeys) {
            if (typeof key !== 'string' || key.trim().length < 1 || key.trim().length > 512) {
                return sendResult(res, failure(400, 'Setiap evidenceKeys harus berupa teks 1-512 karakter.'));
            }
            evidenceKeys.push(key.trim());
        }
    }

    return sendResult(res, await raiseDispute(id, req.user!.id, reason.trim(), evidenceKeys));
};

// GET /me/assignments
export const myAssignments = async (req: Request, res: Response) => {
    return sendResult(res, await listMyAssignments(req.user!.id, req.query as Record<string, unknown>));
};
