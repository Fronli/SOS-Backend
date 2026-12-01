import { NextFunction, Request, Response } from 'express';

/**
 * Middleware: requires ADMIN role. Role is re-read from the database by
 * authenticateToken, so this never trusts the JWT payload alone.
 * Must be placed AFTER authenticateToken.
 */
export const requireAdmin = (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
        return res.status(401).json({ success: false, message: 'Token tidak valid.' });
    }
    if (req.user.role !== 'ADMIN') {
        return res.status(403).json({ success: false, message: 'Endpoint ini hanya untuk admin.' });
    }
    next();
};
