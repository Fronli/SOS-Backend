import { Request, Response } from 'express';
import {
    createBankAccount, createTopup, createWithdrawal, getMyWallet,
    listBankAccounts, listMyTransactions, listMyWithdrawals,
    MAX_TOPUP, MIN_TOPUP, MIN_WITHDRAWAL, syncTopup,
} from '../services/payment.service';
import { failure, sendResult } from '../utils/response';

function parseId(value: string | string[] | undefined): number | null {
    const raw = Array.isArray(value) ? value[0] : value;
    const id = parseInt(raw ?? '', 10);
    return isNaN(id) || id < 1 ? null : id;
}

function parseAmount(value: unknown): number | null {
    if (typeof value !== 'number' || !Number.isInteger(value)) return null;
    return value;
}

// GET /me/wallet
export const wallet = async (req: Request, res: Response) => {
    return sendResult(res, await getMyWallet(req.user!.id));
};

// GET /me/transactions
export const transactions = async (req: Request, res: Response) => {
    return sendResult(res, await listMyTransactions(req.user!.id, req.query as Record<string, unknown>));
};

// POST /me/topups  { amount, method }
export const topup = async (req: Request, res: Response) => {
    const amount = parseAmount(req.body?.amount);
    if (!amount || amount < MIN_TOPUP || amount > MAX_TOPUP) {
        return sendResult(res, failure(400, `amount harus integer antara ${MIN_TOPUP} dan ${MAX_TOPUP}.`));
    }

    const method = typeof req.body?.method === 'string' ? req.body.method.trim().toLowerCase() : 'qris';
    return sendResult(res, await createTopup(req.user!.id, amount, method));
};

// POST /me/topups/:id/sync — cek status ke provider (cadangan bila webhook telat)
export const topupSync = async (req: Request, res: Response) => {
    const id = parseId(req.params.id);
    if (!id) return sendResult(res, failure(400, 'ID pembayaran tidak valid.'));

    return sendResult(res, await syncTopup(req.user!.id, id));
};

// POST /me/withdrawals  { amount, bankAccountId }
export const withdrawal = async (req: Request, res: Response) => {
    const amount = parseAmount(req.body?.amount);
    if (!amount || amount < MIN_WITHDRAWAL) {
        return sendResult(res, failure(400, `amount harus integer minimal ${MIN_WITHDRAWAL}.`));
    }

    const bankAccountId = parseId(req.body?.bankAccountId ?? req.body?.bank_account_id);
    if (!bankAccountId) {
        return sendResult(res, failure(400, 'bankAccountId wajib berupa ID yang valid.'));
    }

    return sendResult(res, await createWithdrawal(req.user!.id, amount, bankAccountId));
};

// GET /me/withdrawals
export const withdrawals = async (req: Request, res: Response) => {
    return sendResult(res, await listMyWithdrawals(req.user!.id, req.query as Record<string, unknown>));
};

// GET /me/bank-accounts
export const bankAccounts = async (req: Request, res: Response) => {
    return sendResult(res, await listBankAccounts(req.user!.id));
};

// POST /me/bank-accounts  { bankCode, accountHolderName, accountNumber }
export const addBankAccount = async (req: Request, res: Response) => {
    const bankCode = typeof req.body?.bankCode === 'string' ? req.body.bankCode.trim().toUpperCase() : '';
    const holderName = typeof req.body?.accountHolderName === 'string' ? req.body.accountHolderName.trim() : '';
    const rawNumber = req.body?.accountNumber;

    if (!/^[A-Z]{3,30}$/.test(bankCode)) {
        return sendResult(res, failure(400, 'bankCode harus berupa kode bank 3-30 huruf.'));
    }
    if (holderName.length < 1 || holderName.length > 255) {
        return sendResult(res, failure(400, 'accountHolderName harus 1-255 karakter.'));
    }
    // Nomor rekening hanya divalidasi di sini lalu disimpan dalam bentuk tersamar.
    if (typeof rawNumber !== 'string' || !/^\d{6,20}$/.test(rawNumber.replace(/\s+/g, ''))) {
        return sendResult(res, failure(400, 'accountNumber harus 6-20 digit angka.'));
    }

    return sendResult(res, await createBankAccount(req.user!.id, {
        bankCode,
        accountHolderName: holderName,
        accountNumber: rawNumber.replace(/\s+/g, ''),
    }));
};
