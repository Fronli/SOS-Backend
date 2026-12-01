import { eq } from 'drizzle-orm';
import { db } from '../db/db';
import { wallet_table, wallet_transaction_table } from '../db/schema';

type Executor = Parameters<Parameters<typeof db.transaction>[0]>[0];

export type WalletTransactionType = typeof wallet_transaction_table.$inferSelect.type;

export type LedgerEntry = {
    userId: number;
    type: WalletTransactionType;
    amount: number;
    referenceType?: string;
    referenceId?: number;
    note?: string;
};

async function ensureWallet(executor: Executor, userId: number) {
    const [wallet] = await executor
        .select()
        .from(wallet_table)
        .where(eq(wallet_table.user_id, userId))
        .limit(1)
        .for('update');

    if (wallet) return wallet;

    const [created] = await executor
        .insert(wallet_table)
        .values({ user_id: userId })
        .onConflictDoNothing({ target: wallet_table.user_id })
        .returning();

    if (created) return created;

    const [existing] = await executor
        .select()
        .from(wallet_table)
        .where(eq(wallet_table.user_id, userId))
        .limit(1)
        .for('update');
    return existing;
}

/**
 * Tulis satu mutasi saldo di dalam transaksi pemanggil. Saldo dihitung ulang
 * dari baris yang sudah dikunci sehingga dua permintaan bersamaan tidak bisa
 * membuat saldo minus.
 */
export async function applyLedgerEntry(executor: Executor, entry: LedgerEntry) {
    const wallet = await ensureWallet(executor, entry.userId);
    if (!wallet) throw new Error('Wallet tidak dapat dibuat');

    let balance = wallet.balance;
    let held = wallet.held;

    switch (entry.type) {
        case 'TOPUP':
            balance += entry.amount;
            break;
        case 'WITHDRAWAL':
        case 'PAYOUT':
            if (balance < entry.amount) throw new InsufficientBalanceError();
            balance -= entry.amount;
            break;
        case 'HOLD':
            if (balance < entry.amount) throw new InsufficientBalanceError();
            balance -= entry.amount;
            held += entry.amount;
            break;
        case 'RELEASE':
            if (held < entry.amount) throw new InsufficientBalanceError();
            held -= entry.amount;
            break;
        case 'REFUND':
            if (held < entry.amount) throw new InsufficientBalanceError();
            held -= entry.amount;
            balance += entry.amount;
            break;
    }

    await executor
        .update(wallet_table)
        .set({ balance, held, updated_at: new Date() })
        .where(eq(wallet_table.user_id, entry.userId));

    await executor.insert(wallet_transaction_table).values({
        user_id: entry.userId,
        type: entry.type,
        amount: entry.amount,
        balance_after: balance,
        reference_type: entry.referenceType ?? null,
        reference_id: entry.referenceId ?? null,
        note: entry.note ?? null,
    });

    return { balance, held };
}

export class InsufficientBalanceError extends Error {
    constructor() {
        super('Saldo tidak mencukupi');
        this.name = 'InsufficientBalanceError';
    }
}

export async function getWallet(userId: number) {
    const [wallet] = await db
        .select()
        .from(wallet_table)
        .where(eq(wallet_table.user_id, userId))
        .limit(1);

    return wallet ?? { user_id: userId, balance: 0, held: 0, updated_at: new Date() };
}
