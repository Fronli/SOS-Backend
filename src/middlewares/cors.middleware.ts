import { NextFunction, Request, Response } from 'express';

/**
 * CORS minimal untuk frontend di origin berbeda. Daftar origin diambil dari
 * CORS_ORIGIN (dipisah koma) atau "*" bila tidak diset.
 */
const configured = (process.env.CORS_ORIGIN ?? '*')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);

export function cors(req: Request, res: Response, next: NextFunction) {
    const origin = req.headers.origin;

    if (configured.includes('*')) {
        res.setHeader('Access-Control-Allow-Origin', '*');
    } else if (origin && configured.includes(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
    }

    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,PUT,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
    res.setHeader('Access-Control-Max-Age', '600');

    // Preflight tidak perlu diteruskan ke router.
    if (req.method === 'OPTIONS') {
        return res.status(204).end();
    }

    next();
}
