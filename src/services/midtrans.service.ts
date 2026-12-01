import { createHash } from 'node:crypto';

const SANDBOX_BASE = 'https://api.sandbox.midtrans.com';
const PRODUCTION_BASE = 'https://api.midtrans.com';
const REQUEST_TIMEOUT_MS = 15_000;

function isProduction() {
    return process.env.MIDTRANS_ENVIRONMENT === 'production';
}

function serverKey() {
    return process.env.MIDTRANS_KEY || '';
}

export function isMidtransConfigured() {
    return serverKey().length > 0;
}

function authHeader() {
    // Server key dipakai sebagai Basic auth username tanpa password.
    return `Basic ${Buffer.from(`${serverKey()}:`).toString('base64')}`;
}

function baseUrl() {
    return isProduction() ? PRODUCTION_BASE : SANDBOX_BASE;
}

export type QrisChargeInput = {
    orderId: string;
    amount: number;
    /** Override default 15 menit. */
    expiryMinutes?: number;
};

export type QrisCharge = {
    qrString: string | null;
    qrUrl: string | null;
    transactionId: string | null;
    transactionStatus: string;
    fraudStatus: string | null;
    expiryTime: Date | null;
};

export type TransactionStatus = {
    transactionStatus: string;
    fraudStatus: string | null;
    transactionId: string | null;
};

type CoreApiAction = {
    name?: string;
    url?: string;
};

/**
 * Buat QRIS dinamis dengan nominal sesuai tagihan (`gross_amount`).
 * Mengembalikan null bila provider tidak dapat dihubungi sehingga pemanggil
 * bisa menyimpan percobaan pembayaran dan menandainya belum selesai.
 */
export async function createQrisCharge(input: QrisChargeInput): Promise<QrisCharge | null> {
    if (!isMidtransConfigured()) return null;

    const expiryMinutes = input.expiryMinutes ?? 15;

    try {
        const response = await fetch(`${baseUrl()}/v2/charge`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Accept: 'application/json',
                Authorization: authHeader(),
            },
            body: JSON.stringify({
                payment_type: 'qris',
                transaction_details: {
                    order_id: input.orderId,
                    gross_amount: input.amount,
                },
                qris: { acquirer: 'gopay' },
                custom_expiry: {
                    expiry_duration: expiryMinutes,
                    unit: 'minute',
                },
            }),
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });

        if (!response.ok) return null;

        const body = await response.json() as {
            status_code?: string;
            transaction_id?: string;
            transaction_status?: string;
            fraud_status?: string;
            expiry_time?: string;
            actions?: CoreApiAction[];
        };

        if (body.status_code !== '201' && body.status_code !== '200') return null;

        const actions = body.actions ?? [];
        const qrAction = actions.find((action) => action.name === 'generate-qr-code-v2')
            ?? actions.find((action) => action.name === 'generate-qr-code');

        return {
            qrString: extractQrString(qrAction?.url ?? null) ?? qrAction?.url ?? null,
            qrUrl: qrAction?.url ?? null,
            transactionId: body.transaction_id ?? null,
            transactionStatus: body.transaction_status ?? 'pending',
            fraudStatus: body.fraud_status ?? null,
            // Format: "2026-01-01 10:15:00" pada zona waktu WIB.
            expiryTime: body.expiry_time ? new Date(`${body.expiry_time}+07:00`) : null,
        };
    } catch {
        // Timeout / jaringan: outcome tidak diketahui, pemanggil menandai unknown.
        return null;
    }
}

/**
 * Midtrans mengirim QR sebagai URL `.../v2/qris/<id>/qr-code`; string QR mentah
 * biasanya perlu diambil terpisah. Bila URL berisi payload, pakai langsung.
 */
function extractQrString(url: string | null): string | null {
    if (!url) return null;
    try {
        const parsed = new URL(url);
        const data = parsed.searchParams.get('data');
        return data ?? null;
    } catch {
        return null;
    }
}

export async function getTransactionStatus(orderId: string): Promise<TransactionStatus | null> {
    if (!isMidtransConfigured()) return null;

    try {
        const response = await fetch(`${baseUrl()}/v2/${encodeURIComponent(orderId)}/status`, {
            method: 'GET',
            headers: {
                Accept: 'application/json',
                Authorization: authHeader(),
            },
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });

        if (!response.ok) return null;

        const body = await response.json() as {
            transaction_status?: string;
            fraud_status?: string;
            transaction_id?: string;
        };

        return {
            transactionStatus: body.transaction_status ?? 'unknown',
            fraudStatus: body.fraud_status ?? null,
            transactionId: body.transaction_id ?? null,
        };
    } catch {
        return null;
    }
}

/**
 * Verifikasi signature notifikasi Midtrans:
 * sha512(order_id + status_code + gross_amount + server_key).
 */
export function verifyNotificationSignature(input: {
    orderId: string;
    statusCode: string;
    grossAmount: string;
    signatureKey: string;
}) {
    const raw = `${input.orderId}${input.statusCode}${input.grossAmount}${serverKey()}`;
    const expected = createHash('sha512').update(raw).digest('hex');
    return expected === input.signatureKey;
}

export function isPaidStatus(transactionStatus: string, fraudStatus: string | null) {
    return transactionStatus === 'settlement'
        || (transactionStatus === 'capture' && fraudStatus === 'accept');
}
