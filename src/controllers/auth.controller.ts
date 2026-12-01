import { Request, Response } from "express";
import {
    loginUser,
    logoutUser,
    refreshSession,
    registerUser,
    requestPasswordReset,
    resendRegistrationOtp,
    resetPassword,
    verifyEmailOtp,
} from "../services/auth.service";
import { isOtpFormat } from "../services/otp.service";
import { failure, sendResult } from "../utils/response";

// Password bcrypt dibatasi 72 byte; validasi awal menghindari hash terpotong.
const MAX_PASSWORD_BYTES = 72;

function normalizeEmail(value: unknown): string | null {
    if (typeof value !== "string") return null;
    const email = value.trim().toLowerCase();
    return email.length <= 254 && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email) ? email : null;
}

function readPassword(value: unknown): string | null {
    if (typeof value !== "string" || !value) return null;
    return Buffer.byteLength(value, "utf8") <= MAX_PASSWORD_BYTES ? value : null;
}

function readString(value: unknown, max: number): string | null {
    if (value == null) return "";
    if (typeof value !== "string" || value.length > max) return null;
    return value.trim();
}

export const register = async (req: Request, res: Response) => {
    const body = req.body || {};
    const email = normalizeEmail(body.email);
    const password = readPassword(body.password);
    const fullName = typeof body.full_name === "string" ? body.full_name.trim() : "";

    if (!fullName || !email || !password) {
        return sendResult(res, failure(400, "full_name, email valid, dan password maksimal 72 byte wajib diisi"));
    }
    if (fullName.length > 255) {
        return sendResult(res, failure(400, "full_name maksimal 255 karakter"));
    }

    const university = readString(body.university, 255);
    const major = readString(body.major, 255);
    const linkedinUrl = readString(body.linkedin_url, 255);
    const website = readString(body.website, 255);

    for (const [field, value] of Object.entries({ university, major, linkedin_url: linkedinUrl, website })) {
        if (value === null) {
            return sendResult(res, failure(400, `${field} harus berupa teks maksimal 255 karakter`));
        }
    }

    const result = await registerUser({
        fullName,
        email,
        password,
        university: university!,
        major: major!,
        linkedinUrl: linkedinUrl!,
        website: website!,
    });

    return sendResult(res, result);
};

export const verifyOtp = async (req: Request, res: Response) => {
    const email = normalizeEmail(req.body?.email);
    const otp = req.body?.otp;

    if (!email || !isOtpFormat(otp)) {
        return sendResult(res, failure(400, "Email valid dan OTP 4 digit wajib diisi"));
    }

    return sendResult(res, await verifyEmailOtp(email, otp));
};

export const resendOtp = async (req: Request, res: Response) => {
    const email = normalizeEmail(req.body?.email);
    if (!email) return sendResult(res, failure(400, "Email valid wajib diisi"));

    return sendResult(res, await resendRegistrationOtp(email));
};

export const login = async (req: Request, res: Response) => {
    const email = normalizeEmail(req.body?.email);
    const password = readPassword(req.body?.password);

    if (!email || !password) {
        return sendResult(res, failure(400, "Email valid dan password wajib diisi"));
    }

    return sendResult(res, await loginUser(email, password));
};

export const refresh = async (req: Request, res: Response) => {
    const refreshToken = req.body?.refresh_token;
    if (typeof refreshToken !== "string" || !refreshToken) {
        return sendResult(res, failure(400, "refresh_token wajib diisi"));
    }

    return sendResult(res, await refreshSession(refreshToken));
};

export const logout = async (req: Request, res: Response) => {
    const refreshToken = req.body?.refresh_token;
    if (typeof refreshToken !== "string" || !refreshToken) {
        return sendResult(res, failure(400, "refresh_token wajib diisi"));
    }

    return sendResult(res, await logoutUser(refreshToken));
};

export const forgotPassword = async (req: Request, res: Response) => {
    const email = normalizeEmail(req.body?.email);
    if (!email) return sendResult(res, failure(400, "Email valid wajib diisi"));

    return sendResult(res, await requestPasswordReset(email));
};

export const resetPasswordController = async (req: Request, res: Response) => {
    const email = normalizeEmail(req.body?.email);
    const otp = req.body?.otp;
    const newPassword = readPassword(req.body?.password);

    if (!email || !isOtpFormat(otp) || !newPassword) {
        return sendResult(res, failure(400, "Email valid, OTP 4 digit, dan password baru maksimal 72 byte wajib diisi"));
    }

    return sendResult(res, await resetPassword(email, otp, newPassword));
};
