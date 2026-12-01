import { Request, Response } from 'express';
import { handlePaymentNotification } from '../services/payment.service';
import { failure, sendResult } from '../utils/response';

/**
 * POST /webhooks/payments/:provider (publik).
 * Signature diverifikasi di service; notifikasi berulang bersifat idempoten.
 */
export const paymentNotification = async (req: Request, res: Response) => {
    const provider = String(req.params.provider ?? '').toLowerCase();
    const body = (req.body || {}) as Record<string, unknown>;

    return sendResult(res, await handlePaymentNotification(provider, body));
};
