import { NextFunction, Request, Response } from 'express';

type Bucket = { count: number; resetAt: number };

// In-memory limiter: cukup untuk satu proses. Bila API di-scale horizontal,
// batas ini perlu dipindah ke penyimpanan bersama.
const buckets = new Map<string, Bucket>();

export function rateLimit(options: { windowMs: number; max: number; key?: (req: Request) => string }) {
    return (req: Request, res: Response, next: NextFunction) => {
        const now = Date.now();
        const identity = options.key ? options.key(req) : req.ip ?? 'unknown';
        const key = `${req.path}:${identity}`;
        const bucket = buckets.get(key);

        if (!bucket || bucket.resetAt <= now) {
            buckets.set(key, { count: 1, resetAt: now + options.windowMs });
            return next();
        }

        bucket.count += 1;
        if (bucket.count > options.max) {
            const retryAfter = Math.ceil((bucket.resetAt - now) / 1000);
            res.setHeader('Retry-After', retryAfter);
            return res.status(429).json({
                success: false,
                message: 'Terlalu banyak percobaan. Silakan coba lagi nanti.',
                retry_after_seconds: retryAfter,
            });
        }

        next();
    };
}

// Kunci berdasarkan email agar satu alamat tidak bisa di-spam lintas IP.
export function emailKey(req: Request) {
    const email = req.body?.email;
    return typeof email === 'string' ? email.trim().toLowerCase() : req.ip ?? 'unknown';
}
