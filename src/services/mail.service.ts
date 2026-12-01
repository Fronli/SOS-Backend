import "dotenv/config";
import { Resend } from "resend";
import { OTP_TTL_SECONDS } from "./otp.service";

export class EmailDeliveryError extends Error {
    constructor() {
        super("Email OTP tidak dapat dikirim");
        this.name = "EmailDeliveryError";
    }
}

export type OtpPurpose = "registration" | "password_reset";

const SUBJECTS: Record<OtpPurpose, string> = {
    registration: "Kode OTP verifikasi registrasi",
    password_reset: "Kode OTP reset password",
};

const INTROS: Record<OtpPurpose, string> = {
    registration: "Kode OTP registrasi Anda:",
    password_reset: "Kode OTP reset password Anda:",
};

const FOOTERS: Record<OtpPurpose, string> = {
    registration: "Jika Anda tidak melakukan registrasi, abaikan email ini.",
    password_reset: "Jika Anda tidak meminta reset password, abaikan email ini.",
};

export async function sendOtpEmail(email: string, otp: string, purpose: OtpPurpose) {
    const apiKey = process.env.RESEND_API_KEY;
    if (!apiKey) {
        throw new EmailDeliveryError();
    }

    const minutes = OTP_TTL_SECONDS / 60;
    const intro = INTROS[purpose];
    const footer = FOOTERS[purpose];

    try {
        const resend = new Resend(apiKey);
        const { data, error } = await resend.emails.send({
            from: process.env.RESEND_FROM_EMAIL || "Mobile API <onboarding@resend.dev>",
            to: [email],
            subject: SUBJECTS[purpose],
            text: `${intro} ${otp}\n\nKode ini berlaku selama ${minutes} menit dan hanya dapat digunakan sekali. Jangan bagikan kode ini kepada siapa pun.\n\n${footer}`,
            html: `<p>${intro}</p><p style="font-size: 32px; font-weight: bold; letter-spacing: 6px;">${otp}</p><p>Kode ini berlaku selama ${minutes} menit dan hanya dapat digunakan sekali. Jangan bagikan kode ini kepada siapa pun.</p><p>${footer}</p>`,
        }, { signal: AbortSignal.timeout(15_000) });

        // Resend can return an API error without rejecting the promise.
        if (error || !data?.id) {
            throw new EmailDeliveryError();
        }
    } catch {
        // Never expose the API key or a message containing the OTP.
        throw new EmailDeliveryError();
    }
}
