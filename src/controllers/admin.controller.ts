import { Request, Response } from 'express';
import {
    approveVerification, claimVerification, getDashboardSummary, getPendingCounts,
    getUserDetail, getVerification, listUsers, listVerifications, reactivateUser,
    rejectVerification, suspendUser, warnUser,
} from '../services/admin.service';
import {
    claimReport, dismissReport, exportTransaction, getDispute, getReport,
    getTransaction, getTransactionSummary, listAuditLogs, listDisputes,
    listReports, listTransactions, moderateRequest, requestDisputeEvidence,
    requestTransactionFix, resolveDispute, resolveReport, restoreRequest, retryPayout,
} from '../services/admin-transaction.service';
import { failure, sendResult } from '../utils/response';

function parseId(value: string | string[] | undefined): number | null {
    const raw = Array.isArray(value) ? value[0] : value;
    const id = parseInt(raw ?? '', 10);
    return isNaN(id) || id < 1 ? null : id;
}

function readNote(value: unknown, field: string, required: boolean): { value: string | null; error?: string } {
    if (value == null) {
        return required ? { value: null, error: `${field} wajib diisi.` } : { value: null };
    }
    if (typeof value !== 'string') return { value: null, error: `${field} harus berupa teks.` };
    const trimmed = value.trim();
    if (trimmed.length > 2000) return { value: null, error: `${field} maksimal 2000 karakter.` };
    if (required && trimmed.length === 0) return { value: null, error: `${field} wajib diisi.` };
    return { value: trimmed.length > 0 ? trimmed : null };
}

function requireId(res: Response, value: string | string[] | undefined, label: string) {
    const id = parseId(value);
    if (!id) {
        sendResult(res, failure(400, `ID ${label} tidak valid.`));
        return null;
    }
    return id;
}

// ─── Dashboard ──────────────────────────────────────────────────────────────

export const dashboardSummary = async (req: Request, res: Response) => {
    return sendResult(res, await getDashboardSummary(req.query as Record<string, unknown>));
};

export const pendingCounts = async (_req: Request, res: Response) => {
    return sendResult(res, await getPendingCounts());
};

// ─── Verifikasi KTM ─────────────────────────────────────────────────────────

export const verifications = async (req: Request, res: Response) => {
    return sendResult(res, await listVerifications(req.query as Record<string, unknown>));
};

export const verificationDetail = async (req: Request, res: Response) => {
    const id = requireId(res, req.params.id, 'verifikasi');
    if (!id) return;

    return sendResult(res, await getVerification(id));
};

export const verificationClaim = async (req: Request, res: Response) => {
    const id = requireId(res, req.params.id, 'verifikasi');
    if (!id) return;

    return sendResult(res, await claimVerification(id, req.user!.id));
};

export const verificationApprove = async (req: Request, res: Response) => {
    const id = requireId(res, req.params.id, 'verifikasi');
    if (!id) return;

    const note = readNote(req.body?.note, 'note', false);
    if (note.error) return sendResult(res, failure(400, note.error));

    return sendResult(res, await approveVerification(id, req.user!.id, note.value));
};

export const verificationReject = async (req: Request, res: Response) => {
    const id = requireId(res, req.params.id, 'verifikasi');
    if (!id) return;

    const note = readNote(req.body?.note, 'note', true);
    if (note.error) return sendResult(res, failure(400, note.error));

    return sendResult(res, await rejectVerification(id, req.user!.id, note.value!));
};

// ─── Pengguna ───────────────────────────────────────────────────────────────

export const users = async (req: Request, res: Response) => {
    return sendResult(res, await listUsers(req.query as Record<string, unknown>));
};

export const userDetail = async (req: Request, res: Response) => {
    const id = requireId(res, req.params.id, 'pengguna');
    if (!id) return;

    return sendResult(res, await getUserDetail(id));
};

export const userSuspend = async (req: Request, res: Response) => {
    const id = requireId(res, req.params.id, 'pengguna');
    if (!id) return;

    const rawDays = req.body?.days;
    let days: number | null = null;
    if (rawDays != null) {
        if (typeof rawDays !== 'number' || !Number.isInteger(rawDays) || rawDays < 1 || rawDays > 3650) {
            return sendResult(res, failure(400, 'days harus null atau integer antara 1 dan 3650.'));
        }
        days = rawDays;
    }

    const reason = readNote(req.body?.reason, 'reason', true);
    if (reason.error) return sendResult(res, failure(400, reason.error));

    return sendResult(res, await suspendUser(id, req.user!.id, days, reason.value!));
};

export const userReactivate = async (req: Request, res: Response) => {
    const id = requireId(res, req.params.id, 'pengguna');
    if (!id) return;

    const reason = readNote(req.body?.reason, 'reason', true);
    if (reason.error) return sendResult(res, failure(400, reason.error));

    return sendResult(res, await reactivateUser(id, req.user!.id, reason.value!));
};

export const userWarn = async (req: Request, res: Response) => {
    const id = requireId(res, req.params.id, 'pengguna');
    if (!id) return;

    const note = readNote(req.body?.note, 'note', true);
    if (note.error) return sendResult(res, failure(400, note.error));

    return sendResult(res, await warnUser(id, req.user!.id, note.value!));
};

// ─── Laporan ────────────────────────────────────────────────────────────────

export const reports = async (req: Request, res: Response) => {
    return sendResult(res, await listReports(req.query as Record<string, unknown>));
};

export const reportDetail = async (req: Request, res: Response) => {
    const id = requireId(res, req.params.id, 'laporan');
    if (!id) return;

    return sendResult(res, await getReport(id));
};

export const reportClaim = async (req: Request, res: Response) => {
    const id = requireId(res, req.params.id, 'laporan');
    if (!id) return;

    return sendResult(res, await claimReport(id, req.user!.id));
};

export const reportResolve = async (req: Request, res: Response) => {
    const id = requireId(res, req.params.id, 'laporan');
    if (!id) return;

    const action = typeof req.body?.action === 'string' ? req.body.action.trim() : '';
    if (!action || action.length > 40) {
        return sendResult(res, failure(400, 'action wajib diisi, maksimal 40 karakter.'));
    }

    const reason = readNote(req.body?.reason, 'reason', false);
    if (reason.error) return sendResult(res, failure(400, reason.error));

    return sendResult(res, await resolveReport(id, req.user!.id, action, reason.value ?? ''));
};

export const reportDismiss = async (req: Request, res: Response) => {
    const id = requireId(res, req.params.id, 'laporan');
    if (!id) return;

    const reason = readNote(req.body?.reason, 'reason', false);
    if (reason.error) return sendResult(res, failure(400, reason.error));

    return sendResult(res, await dismissReport(id, req.user!.id, reason.value));
};

// ─── Moderasi request ───────────────────────────────────────────────────────

export const requestModerate = async (req: Request, res: Response) => {
    const id = requireId(res, req.params.id, 'request');
    if (!id) return;

    const action = typeof req.body?.action === 'string' ? req.body.action.trim().toUpperCase() : '';
    if (!['HIDE', 'REMOVE', 'KEEP'].includes(action)) {
        return sendResult(res, failure(400, "action harus 'HIDE', 'REMOVE', atau 'KEEP'."));
    }

    const reason = readNote(req.body?.reason, 'reason', true);
    if (reason.error) return sendResult(res, failure(400, reason.error));

    return sendResult(res, await moderateRequest(
        id,
        req.user!.id,
        action as 'HIDE' | 'REMOVE' | 'KEEP',
        reason.value!,
    ));
};

export const requestRestore = async (req: Request, res: Response) => {
    const id = requireId(res, req.params.id, 'request');
    if (!id) return;

    const reason = readNote(req.body?.reason, 'reason', false);
    if (reason.error) return sendResult(res, failure(400, reason.error));

    return sendResult(res, await restoreRequest(id, req.user!.id, reason.value));
};

// ─── Dispute ────────────────────────────────────────────────────────────────

export const disputes = async (req: Request, res: Response) => {
    return sendResult(res, await listDisputes(req.query as Record<string, unknown>));
};

export const disputeDetail = async (req: Request, res: Response) => {
    const id = requireId(res, req.params.id, 'dispute');
    if (!id) return;

    return sendResult(res, await getDispute(id));
};

export const disputeRequestEvidence = async (req: Request, res: Response) => {
    const id = requireId(res, req.params.id, 'dispute');
    if (!id) return;

    const note = readNote(req.body?.note, 'note', true);
    if (note.error) return sendResult(res, failure(400, note.error));

    return sendResult(res, await requestDisputeEvidence(id, req.user!.id, note.value!));
};

export const disputeResolve = async (req: Request, res: Response) => {
    const id = requireId(res, req.params.id, 'dispute');
    if (!id) return;

    const decision = typeof req.body?.decision === 'string' ? req.body.decision.trim().toUpperCase() : '';
    if (!['FULL_REFUND', 'PARTIAL_REFUND', 'RELEASE'].includes(decision)) {
        return sendResult(res, failure(400, "decision harus 'FULL_REFUND', 'PARTIAL_REFUND', atau 'RELEASE'."));
    }

    const rawRefund = req.body?.refundAmount ?? req.body?.refund_amount;
    let refundAmount: number | null = null;
    if (rawRefund != null) {
        if (typeof rawRefund !== 'number' || !Number.isInteger(rawRefund) || rawRefund < 0) {
            return sendResult(res, failure(400, 'refundAmount harus berupa integer tidak negatif.'));
        }
        refundAmount = rawRefund;
    }

    if (decision === 'PARTIAL_REFUND' && refundAmount == null) {
        return sendResult(res, failure(400, 'refundAmount wajib diisi untuk PARTIAL_REFUND.'));
    }

    const basis = readNote(req.body?.basis, 'basis', true);
    if (basis.error) return sendResult(res, failure(400, basis.error));

    return sendResult(res, await resolveDispute(
        id,
        req.user!.id,
        decision as 'FULL_REFUND' | 'PARTIAL_REFUND' | 'RELEASE',
        refundAmount,
        basis.value!,
    ));
};

// ─── Transaksi & audit ──────────────────────────────────────────────────────

export const transactions = async (req: Request, res: Response) => {
    return sendResult(res, await listTransactions(req.query as Record<string, unknown>));
};

export const transactionSummary = async (req: Request, res: Response) => {
    return sendResult(res, await getTransactionSummary(req.query as Record<string, unknown>));
};

export const transactionDetail = async (req: Request, res: Response) => {
    const id = requireId(res, req.params.id, 'transaksi');
    if (!id) return;

    return sendResult(res, await getTransaction(id));
};

export const transactionRequestFix = async (req: Request, res: Response) => {
    const id = requireId(res, req.params.id, 'transaksi');
    if (!id) return;

    const note = readNote(req.body?.note, 'note', true);
    if (note.error) return sendResult(res, failure(400, note.error));

    return sendResult(res, await requestTransactionFix(id, req.user!.id, note.value!));
};

export const transactionRetry = async (req: Request, res: Response) => {
    const id = requireId(res, req.params.id, 'transaksi');
    if (!id) return;

    return sendResult(res, await retryPayout(id, req.user!.id));
};

export const transactionExport = async (req: Request, res: Response) => {
    const id = requireId(res, req.params.id, 'transaksi');
    if (!id) return;

    return sendResult(res, await exportTransaction(id));
};

export const auditLogs = async (req: Request, res: Response) => {
    return sendResult(res, await listAuditLogs(req.query as Record<string, unknown>));
};
