import type { IncomingMessage, Server } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { verifyAccessToken } from '../utils/jwt';
import { realtimeBus, RealtimeEvent } from '../services/realtime.service';
import { getConversationParticipants } from '../services/chat.service';

// Klien di-key per user agar event bisa dikirim ke semua tab/perangkat.
const clients = new Map<number, Set<WebSocket>>();

type ClientMeta = { userId: number };

const clientMeta = new WeakMap<WebSocket, ClientMeta>();

function send(ws: WebSocket, payload: unknown) {
    if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(payload));
    }
}

function sendToUser(userId: number, payload: unknown) {
    const sockets = clients.get(userId);
    if (!sockets) return;
    for (const ws of sockets) send(ws, payload);
}

function broadcastToParticipants(event: RealtimeEvent) {
    for (const userId of event.participantIds) {
        sendToUser(userId, { type: event.type, data: event.payload });
    }
}

realtimeBus.on('event', broadcastToParticipants);

/**
 * Pasang WebSocket server di path /ws. Autentikasi memakai query
 * `?token=<accessToken>` karena browser tidak bisa mengirim header.
 */
export function attachWebSocketServer(server: Server) {
    const wss = new WebSocketServer({ server, path: '/ws' });

    wss.on('connection', (ws: WebSocket, req: IncomingMessage) => {
        const url = new URL(req.url ?? '', 'http://localhost');
        const token = url.searchParams.get('token');
        const payload = token ? verifyAccessToken(token) : null;

        if (!payload) {
            send(ws, { type: 'error', message: 'Token tidak valid atau sudah kedaluwarsa.' });
            ws.close(4401, 'Unauthorized');
            return;
        }

        const userId = payload.id;
        clientMeta.set(ws, { userId });

        const sockets = clients.get(userId) ?? new Set<WebSocket>();
        sockets.add(ws);
        clients.set(userId, sockets);

        send(ws, { type: 'connected', data: { user_id: userId } });

        ws.on('message', async (raw) => {
            let parsed: unknown;
            try {
                parsed = JSON.parse(raw.toString());
            } catch {
                return send(ws, { type: 'error', message: 'Payload harus berupa JSON.' });
            }

            const message = parsed as { type?: string; conversationId?: number };
            if (message?.type !== 'typing') return;
            if (typeof message.conversationId !== 'number') {
                return send(ws, { type: 'error', message: 'conversationId wajib berupa angka.' });
            }

            // Typing hanya diteruskan ke lawan bicara pada percakapan yang sama.
            try {
                const participants = await getConversationParticipants(message.conversationId, userId);
                if (!participants) return;

                const counterpartId = participants.requester_id === userId
                    ? participants.helper_id
                    : participants.requester_id;

                sendToUser(counterpartId, {
                    type: 'typing',
                    data: { conversation_id: message.conversationId, user_id: userId },
                });
            } catch {
                send(ws, { type: 'error', message: 'Gagal memproses event typing.' });
            }
        });

        ws.on('close', () => {
            const set = clients.get(userId);
            if (!set) return;
            set.delete(ws);
            if (set.size === 0) clients.delete(userId);
        });

        ws.on('error', () => {
            ws.close();
        });
    });

    return wss;
}

