import { createHash, randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';

export const ACCESS_TOKEN_TTL_SECONDS = 60 * 60;
export const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60;

export type UserRole = 'USER' | 'ADMIN';

export type AccessTokenPayload = {
    id: number;
    email: string;
    role: UserRole;
    iat: number;
    exp: number;
};

function jwtSecret() {
    return process.env.JWT_SECRET || 'your_jwt_secret_key';
}

export function signAccessToken(user: { id: number; email: string; role: UserRole }) {
    return jwt.sign(
        { id: user.id, email: user.email, role: user.role },
        jwtSecret(),
        { expiresIn: ACCESS_TOKEN_TTL_SECONDS },
    );
}

export function verifyAccessToken(token: string): AccessTokenPayload | null {
    try {
        return jwt.verify(token, jwtSecret()) as AccessTokenPayload;
    } catch {
        return null;
    }
}

export function createRefreshToken() {
    return randomBytes(32).toString('hex');
}

// Token asli tidak disimpan; hanya hash SHA-256 agar bocoran database tidak
// langsung memberi akses.
export function hashRefreshToken(token: string) {
    return createHash('sha256').update(token).digest('hex');
}

export function refreshTokenExpiry() {
    return new Date(Date.now() + REFRESH_TOKEN_TTL_SECONDS * 1000);
}
