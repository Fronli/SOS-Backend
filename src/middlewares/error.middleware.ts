import { NextFunction, Request, Response } from 'express';

/** 404 untuk rute yang tidak dikenal, tetap dalam format JSON standar. */
export function notFound(req: Request, res: Response) {
    return res.status(404).json({
        success: false,
        message: `Endpoint ${req.method} ${req.originalUrl} tidak ditemukan.`,
    });
}

/** Handler error terakhir. Body JSON rusak ditangani sebagai 400, sisanya 500. */
export function errorHandler(error: unknown, _req: Request, res: Response, next: NextFunction) {
    if (res.headersSent) return next(error);

    if (error instanceof SyntaxError && 'body' in error) {
        return res.status(400).json({ success: false, message: 'Body JSON tidak valid.' });
    }

    console.error('Unhandled error');
    return res.status(500).json({ success: false, message: 'Terjadi kesalahan pada server' });
}
