import { db } from '../db/db';
import { audit_log_table, notification_table } from '../db/schema';

type Executor = Pick<typeof db, 'insert'>;

export type AuditInput = {
    actorId: number | null;
    action: string;
    entityType: string;
    entityId: number;
    metadata?: Record<string, unknown> | null;
};

/**
 * Setiap transisi status dan aksi Admin wajib tercatat. Dipanggil di dalam
 * transaksi yang sama agar audit tidak pernah hilang saat operasi dibatalkan.
 */
export async function writeAuditLog(executor: Executor, input: AuditInput) {
    await executor.insert(audit_log_table).values({
        actor_id: input.actorId,
        action: input.action,
        entity_type: input.entityType,
        entity_id: input.entityId,
        metadata: input.metadata ?? null,
    });
}

export type NotificationInput = {
    userId: number;
    type: string;
    title: string;
    body: string;
    data?: Record<string, unknown> | null;
};

export async function createNotification(executor: Executor, input: NotificationInput) {
    await executor.insert(notification_table).values({
        user_id: input.userId,
        type: input.type,
        title: input.title,
        body: input.body,
        data: input.data ?? null,
    });
}
