import { EventEmitter } from 'node:events';

type BaseEvent = {
    participantIds: number[];
    payload: unknown;
};

export type RealtimeEvent =
    | (BaseEvent & { type: 'message:new'; conversationId: number })
    | (BaseEvent & { type: 'message:read'; conversationId: number })
    | (BaseEvent & { type: 'assignment:updated'; conversationId: number | null });

// Bus in-process antara service dan WebSocket handler. Pada deployment
// multi-instance ini perlu diganti dengan pub/sub eksternal (mis. Redis).
export const realtimeBus = new EventEmitter();
realtimeBus.setMaxListeners(0);

export function publishRealtime(event: RealtimeEvent) {
    realtimeBus.emit('event', event);
}
