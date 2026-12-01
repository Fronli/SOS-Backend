import { NextFunction, Request, Response } from 'express';
import { eq } from 'drizzle-orm';
import { db } from '../db/db';
import { user_table } from '../db/schema';
import { UserRole, verifyAccessToken } from '../utils/jwt';

export type AuthenticatedUser = {
    id: number;
    email: string;
    role: UserRole;
    email_verified_at: Date | null;
};

declare global {
    namespace Express {
        interface Request {
            user?: AuthenticatedUser;
        }
    }
}

/**
 * Middleware: verifies the Bearer token, then re-reads the account so a
 * suspended or deleted user loses access immediately. Role comes from the
 * database, not from the token, so it cannot be stale.
 */
export const authenticateToken = async (req: Request, res: Response, next: NextFunction) => {
    const authHeader = req.headers['authorization'];
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null;

    if (!token) {
        return res.status(401).json({
            success: false,
            message: 'Token tidak ditemukan. Silakan login terlebih dahulu.',
        });
    }

    const payload = verifyAccessToken(token);
    if (!payload) {
        return res.status(401).json({
            success: false,
            message: 'Token tidak valid atau sudah kedaluwarsa.',
        });
    }

    try {
        const [user] = await db
            .select({
                id: user_table.id,
                email: user_table.email,
                role: user_table.role,
                status: user_table.status,
                email_verified_at: user_table.email_verified_at,
            })
            .from(user_table)
            .where(eq(user_table.id, payload.id))
            .limit(1);

        if (!user) {
            return res.status(401).json({ success: false, message: 'Akun tidak ditemukan.' });
        }
        if (user.status === 'SUSPENDED') {
            return res.status(403).json({
                success: false,
                message: 'Akun Anda sedang ditangguhkan. Hubungi admin.',
            });
        }

        req.user = {
            id: user.id,
            email: user.email,
            role: user.role,
            email_verified_at: user.email_verified_at,
        };
        next();
    } catch {
        return res.status(500).json({
            success: false,
            message: 'Terjadi kesalahan pada server',
        });
    }
};

/**
 * Middleware: requires the authenticated user to have a verified email.
 * Must be placed AFTER authenticateToken.
 */
export const requireVerified = (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
        return res.status(401).json({ success: false, message: 'Token tidak valid.' });
    }
    if (!req.user.email_verified_at) {
        return res.status(403).json({
            success: false,
            message: 'Email belum terverifikasi. Silakan verifikasi OTP terlebih dahulu.',
        });
    }
    next();
};
