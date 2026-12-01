import { randomInt } from "node:crypto";
import bcrypt from "bcrypt";

// api-endpoints.md: verifikasi OTP 4 digit.
export const OTP_LENGTH = 4;
export const OTP_TTL_SECONDS = 10 * 60;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_RESEND_SECONDS = 60;

export async function createOtp() {
    const otp = randomInt(0, 10 ** OTP_LENGTH).toString().padStart(OTP_LENGTH, "0");
    const otpHash = await bcrypt.hash(otp, 10);
    const sentAt = new Date();

    return {
        otp,
        otpHash,
        sentAt,
        expiresAt: new Date(sentAt.getTime() + OTP_TTL_SECONDS * 1000),
    };
}

export function isOtpFormat(value: unknown): value is string {
    return typeof value === "string" && new RegExp(`^\\d{${OTP_LENGTH}}$`).test(value);
}
