import { and, count, desc, eq } from 'drizzle-orm';
import { db } from '../db/db';
import {
    bank_account_table, payment_attempt_table,
    wallet_table, wallet_transaction_table, withdrawal_table,
} from '../db/schema';
import { failure, PaginationMeta, ServiceResult, success } from '../utils/response';
import { createNotification, writeAuditLog } from './audit.service';
import { applyLedgerEntry, InsufficientBalanceError } from './wallet.service';
import {
    createQrisCharge, getTransactionStatus, isMidtransConfigured,
    isPaidStatus, verifyNotificationSignature,
} from './midtrans.service';
import { parsePagination } from './request.service';

export const MIN_WITHDRAWAL = 10_000;
export const MAX_TOPUP = 20_000_000;
export const MIN_TOPUP = 1_000;

type Executor = Parameters<Parameters<typeof db.transaction>[0]>[0];

function serializeAttempt(attempt: typeof payment_attempt_table.$inferSelect) {
    return {
        id: attempt.id,
        order_id: attempt.provider_order_id,
        provider: attempt.provider,
        payment_method: attempt.payment_method,
        payment_status: attempt.status,
        amount: attempt.amount,
        qr_string: attempt.qr_string,
        qr_url: attempt.qr_url,
        expires_at: attempt.expires_at,
        paid_at: attempt.paid_at,
        created_at: attempt.created_at,
    };
}

// ─── Saldo & mutasi ─────────────────────────────────────────────────────────

export async function getMyWallet(userId: number): Promise<ServiceResult<unknown>> {
    try {
        const [wallet] = await db
            .select()
            .from(wallet_table)
            .where(eq(wallet_table.user_id, userId))
            .limit(1);

        return success({
            balance: wallet?.balance ?? 0,
            held: wallet?.held ?? 0,
            available: wallet?.balance ?? 0,
            updated_at: wallet?.updated_at ?? null,
        }, 'Saldo dompet berhasil diambil');
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

export async function listMyTransactions(
    userId: number,
    query: Record<string, unknown>,
): Promise<ServiceResult<unknown>> {
    try {
        const { page, limit, offset } = parsePagination(query);

        const [countResult] = await db
            .select({ total: count() })
            .from(wallet_transaction_table)
            .where(eq(wallet_transaction_table.user_id, userId));
        const total = countResult?.total ?? 0;

        const rows = await db
            .select()
            .from(wallet_transaction_table)
            .where(eq(wallet_transaction_table.user_id, userId))
            .orderBy(desc(wallet_transaction_table.created_at), desc(wallet_transaction_table.id))
            .limit(limit)
            .offset(offset);

        const meta: PaginationMeta = {
            page,
            limit,
            total,
            total_pages: Math.ceil(total / limit) || 1,
        };

        return success(rows, 'Mutasi saldo berhasil diambil', { meta });
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

// ─── Top up QRIS ────────────────────────────────────────────────────────────

/**
 * Buat (atau pakai ulang) QRIS dinamis untuk top up. QR yang masih aktif
 * dikembalikan apa adanya agar pengguna tidak ditagih dua kali.
 */
export async function createTopup(
    userId: number,
    amount: number,
    method: string,
): Promise<ServiceResult<unknown>> {
    if (method !== 'qris') {
        return failure(400, "method harus 'qris' untuk saat ini.");
    }
    if (!isMidtransConfigured()) {
        return failure(503, 'Pembayaran belum dikonfigurasi. Hubungi admin.');
    }

    try {
        // Nominal tertunda dipakai ulang bila masih ada QR aktif.
        const [existing] = await db
            .select()
            .from(payment_attempt_table)
            .where(and(
                eq(payment_attempt_table.user_id, userId),
                eq(payment_attempt_table.status, 'PENDING'),
                eq(payment_attempt_table.amount, amount),
            ))
            .orderBy(desc(payment_attempt_table.created_at))
            .limit(1);

        if (existing?.qr_string && existing.expires_at && existing.expires_at > new Date()) {
            return success(serializeAttempt(existing), 'QRIS aktif untuk tagihan ini');
        }

        // QR kedaluwarsa ditutup sebelum membuat yang baru.
        if (existing) {
            await db.update(payment_attempt_table)
                .set({ status: 'EXPIRED', updated_at: new Date() })
                .where(eq(payment_attempt_table.id, existing.id));
        }

        const providerOrderId = `TOPUP-${userId}-${Date.now()}`;
        const [attempt] = await db.insert(payment_attempt_table).values({
            user_id: userId,
            provider_order_id: providerOrderId,
            amount,
            payment_method: 'qris',
        }).returning();

        const charge = await createQrisCharge({ orderId: providerOrderId, amount });

        if (!charge) {
            // Outcome tidak diketahui: biarkan PENDING agar bisa disinkronkan.
            await db.update(payment_attempt_table)
                .set({ provider_status: 'unknown', updated_at: new Date() })
                .where(eq(payment_attempt_table.id, attempt.id));

            return success(
                serializeAttempt({ ...attempt, provider_status: 'unknown' }),
                'Pembayaran sedang dibuat. Periksa status beberapa saat lagi.',
                { status: 202 },
            );
        }

        const [updated] = await db.update(payment_attempt_table)
            .set({
                qr_string: charge.qrString,
                qr_url: charge.qrUrl,
                provider_transaction_id: charge.transactionId,
                provider_status: charge.transactionStatus,
                expires_at: charge.expiryTime ?? new Date(Date.now() + 15 * 60 * 1000),
                updated_at: new Date(),
            })
            .where(eq(payment_attempt_table.id, attempt.id))
            .returning();

        return success(serializeAttempt(updated), 'QRIS berhasil dibuat', { status: 201 });
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

/** Tandai lunas dan kreditkan saldo — idempoten pada level percobaan. */
async function settlePayment(
    executor: Executor,
    attempt: typeof payment_attempt_table.$inferSelect,
    providerStatus: string,
    transactionId: string | null,
) {
    const [locked] = await executor
        .select()
        .from(payment_attempt_table)
        .where(eq(payment_attempt_table.id, attempt.id))
        .limit(1)
        .for('update');

    if (!locked || locked.status === 'PAID') return false;

    const now = new Date();
    await executor.update(payment_attempt_table)
        .set({
            status: 'PAID',
            provider_status: providerStatus,
            provider_transaction_id: transactionId ?? locked.provider_transaction_id,
            paid_at: now,
            updated_at: now,
        })
        .where(eq(payment_attempt_table.id, locked.id));

    await applyLedgerEntry(executor, {
        userId: locked.user_id,
        type: 'TOPUP',
        amount: locked.amount,
        referenceType: 'PAYMENT',
        referenceId: locked.id,
        note: 'Top up saldo via QRIS',
    });

    await writeAuditLog(executor, {
        actorId: locked.user_id,
        action: 'PAYMENT_PAID',
        entityType: 'PAYMENT',
        entityId: locked.id,
        metadata: { amount: locked.amount, provider_status: providerStatus },
    });

    await createNotification(executor, {
        userId: locked.user_id,
        type: 'TOPUP_SUCCEEDED',
        title: 'Top up berhasil',
        body: `Saldo ${locked.amount} telah ditambahkan ke dompet Anda.`,
        data: { payment_id: locked.id },
    });

    return true;
}

export async function syncTopup(userId: number, paymentId: number): Promise<ServiceResult<unknown>> {
    try {
        const [attempt] = await db
            .select()
            .from(payment_attempt_table)
            .where(and(
                eq(payment_attempt_table.id, paymentId),
                eq(payment_attempt_table.user_id, userId),
            ))
            .limit(1);

        if (!attempt) return failure(404, 'Pembayaran tidak ditemukan.');
        if (attempt.status === 'PAID') {
            return success(serializeAttempt(attempt), 'Pembayaran sudah lunas');
        }

        const status = await getTransactionStatus(attempt.provider_order_id);
        if (!status) {
            return failure(502, 'Status pembayaran belum dapat diperiksa. Coba beberapa saat lagi.');
        }

        if (isPaidStatus(status.transactionStatus, status.fraudStatus)) {
            await db.transaction(async (tx) => {
                await settlePayment(tx, attempt, status.transactionStatus, status.transactionId);
            });

            const [updated] = await db
                .select()
                .from(payment_attempt_table)
                .where(eq(payment_attempt_table.id, attempt.id))
                .limit(1);

            return success(serializeAttempt(updated), 'Pembayaran berhasil disinkronkan');
        }

        const expired = status.transactionStatus === 'expire';
        const [updated] = await db.update(payment_attempt_table)
            .set({
                provider_status: status.transactionStatus,
                ...(expired ? { status: 'EXPIRED' as const } : {}),
                updated_at: new Date(),
            })
            .where(eq(payment_attempt_table.id, attempt.id))
            .returning();

        return success(serializeAttempt(updated), 'Status pembayaran diperbarui');
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

/**
 * Webhook Midtrans. Signature diverifikasi lebih dulu, lalu status disinkronkan
 * secara idempoten: notifikasi berulang tidak menambah saldo dua kali.
 */
export async function handlePaymentNotification(
    provider: string,
    body: Record<string, unknown>,
): Promise<ServiceResult<unknown>> {
    if (provider !== 'midtrans') return failure(404, 'Provider pembayaran tidak dikenal.');

    const orderId = typeof body.order_id === 'string' ? body.order_id : null;
    const statusCode = typeof body.status_code === 'string' ? body.status_code : null;
    const grossAmount = body.gross_amount != null ? String(body.gross_amount) : null;
    const signatureKey = typeof body.signature_key === 'string' ? body.signature_key : null;

    if (!orderId || !statusCode || !grossAmount || !signatureKey) {
        return failure(400, 'Payload notifikasi tidak lengkap.');
    }
    if (!verifyNotificationSignature({ orderId, statusCode, grossAmount, signatureKey })) {
        return failure(401, 'Signature notifikasi tidak valid.');
    }

    try {
        const [attempt] = await db
            .select()
            .from(payment_attempt_table)
            .where(eq(payment_attempt_table.provider_order_id, orderId))
            .limit(1);

        // Notifikasi untuk order yang tidak dikenal tetap dibalas 200 agar
        // provider berhenti mengirim ulang.
        if (!attempt) return success({ ignored: true }, 'Notifikasi diabaikan');

        const transactionStatus = typeof body.transaction_status === 'string' ? body.transaction_status : 'unknown';
        const fraudStatus = typeof body.fraud_status === 'string' ? body.fraud_status : null;
        const transactionId = typeof body.transaction_id === 'string' ? body.transaction_id : null;

        if (isPaidStatus(transactionStatus, fraudStatus)) {
            await db.transaction(async (tx) => {
                await settlePayment(tx, attempt, transactionStatus, transactionId);
            });
            return success({ payment_id: attempt.id, payment_status: 'PAID' }, 'Notifikasi pembayaran diproses');
        }

        const expired = transactionStatus === 'expire' || transactionStatus === 'deny' || transactionStatus === 'cancel';
        await db.update(payment_attempt_table)
            .set({
                provider_status: transactionStatus,
                ...(expired ? { status: 'EXPIRED' as const } : {}),
                updated_at: new Date(),
            })
            .where(eq(payment_attempt_table.id, attempt.id));

        return success({ payment_id: attempt.id, payment_status: expired ? 'EXPIRED' : attempt.status }, 'Notifikasi pembayaran diproses');
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

// ─── Rekening bank ──────────────────────────────────────────────────────────

/** Hanya 4 digit terakhir yang disimpan; nomor lengkap tidak pernah masuk DB. */
export function maskAccountNumber(accountNumber: string) {
    const digits = accountNumber.replace(/\s+/g, '');
    if (digits.length <= 4) return `****${digits}`;
    return `${'*'.repeat(Math.max(digits.length - 4, 4))}${digits.slice(-4)}`;
}

export async function listBankAccounts(userId: number): Promise<ServiceResult<unknown>> {
    try {
        const rows = await db
            .select({
                id: bank_account_table.id,
                bank_code: bank_account_table.bank_code,
                account_holder_name: bank_account_table.account_holder_name,
                account_number_masked: bank_account_table.account_number_masked,
                created_at: bank_account_table.created_at,
            })
            .from(bank_account_table)
            .where(eq(bank_account_table.user_id, userId))
            .orderBy(desc(bank_account_table.created_at));

        return success(rows, 'Daftar rekening berhasil diambil');
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

export async function createBankAccount(
    userId: number,
    input: { bankCode: string; accountHolderName: string; accountNumber: string },
): Promise<ServiceResult<unknown>> {
    try {
        const [created] = await db.insert(bank_account_table).values({
            user_id: userId,
            bank_code: input.bankCode,
            account_holder_name: input.accountHolderName,
            account_number_masked: maskAccountNumber(input.accountNumber),
        }).returning();

        await db.transaction(async (tx) => {
            await writeAuditLog(tx, {
                actorId: userId,
                action: 'BANK_ACCOUNT_CREATED',
                entityType: 'BANK_ACCOUNT',
                entityId: created.id,
            });
        });

        return success({
            id: created.id,
            bank_code: created.bank_code,
            account_holder_name: created.account_holder_name,
            account_number_masked: created.account_number_masked,
            created_at: created.created_at,
        }, 'Rekening berhasil ditambahkan', { status: 201 });
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

// ─── Penarikan dana ─────────────────────────────────────────────────────────

export async function createWithdrawal(
    userId: number,
    amount: number,
    bankAccountId: number,
): Promise<ServiceResult<unknown>> {
    if (amount < MIN_WITHDRAWAL) {
        return failure(400, `Minimal penarikan adalah ${MIN_WITHDRAWAL}.`);
    }

    try {
        const result = await db.transaction(async (tx) => {
            const [account] = await tx
                .select()
                .from(bank_account_table)
                .where(and(
                    eq(bank_account_table.id, bankAccountId),
                    eq(bank_account_table.user_id, userId),
                ))
                .limit(1);

            if (!account) return failure(404, 'Rekening tidak ditemukan.');

            // Baris penarikan dibuat lebih dulu agar mutasi saldo bisa
            // mereferensikan ID-nya secara pasti.
            const [withdrawal] = await tx.insert(withdrawal_table).values({
                user_id: userId,
                bank_account_id: account.id,
                amount,
            }).returning();

            await applyLedgerEntry(tx, {
                userId,
                type: 'WITHDRAWAL',
                amount,
                referenceType: 'WITHDRAWAL',
                referenceId: withdrawal.id,
                note: `Penarikan ke ${account.bank_code} ${account.account_number_masked}`,
            });

            await writeAuditLog(tx, {
                actorId: userId,
                action: 'WITHDRAWAL_REQUESTED',
                entityType: 'WITHDRAWAL',
                entityId: withdrawal.id,
                metadata: { amount },
            });

            return success(withdrawal, '');
        });

        if (!result.ok) return result;

        return success(result.data, 'Penarikan berhasil diajukan', { status: 201 });
    } catch (error) {
        if (error instanceof InsufficientBalanceError) {
            return failure(409, 'Saldo tidak mencukupi untuk penarikan ini.');
        }
        return failure(500, 'Terjadi kesalahan pada server');
    }
}

export async function listMyWithdrawals(
    userId: number,
    query: Record<string, unknown>,
): Promise<ServiceResult<unknown>> {
    try {
        const { page, limit, offset } = parsePagination(query);

        const [countResult] = await db
            .select({ total: count() })
            .from(withdrawal_table)
            .where(eq(withdrawal_table.user_id, userId));
        const total = countResult?.total ?? 0;

        const rows = await db
            .select({
                id: withdrawal_table.id,
                amount: withdrawal_table.amount,
                status: withdrawal_table.status,
                failure_reason: withdrawal_table.failure_reason,
                processed_at: withdrawal_table.processed_at,
                created_at: withdrawal_table.created_at,
                bank_account: {
                    id: bank_account_table.id,
                    bank_code: bank_account_table.bank_code,
                    account_number_masked: bank_account_table.account_number_masked,
                },
            })
            .from(withdrawal_table)
            .innerJoin(bank_account_table, eq(withdrawal_table.bank_account_id, bank_account_table.id))
            .where(eq(withdrawal_table.user_id, userId))
            .orderBy(desc(withdrawal_table.created_at), desc(withdrawal_table.id))
            .limit(limit)
            .offset(offset);

        const meta: PaginationMeta = {
            page,
            limit,
            total,
            total_pages: Math.ceil(total / limit) || 1,
        };

        return success(rows, 'Daftar penarikan berhasil diambil', { meta });
    } catch {
        return failure(500, 'Terjadi kesalahan pada server');
    }
}
