import bcrypt from "bcrypt";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "../db/db";
import { password_reset_otp_table, refresh_token_table, registration_otp_table, user_table } from "../db/schema";
import { EmailDeliveryError, sendOtpEmail } from "./mail.service";
import {
    createOtp,
    OTP_MAX_ATTEMPTS,
    OTP_RESEND_SECONDS,
    OTP_TTL_SECONDS,
} from "./otp.service";
import {
    ACCESS_TOKEN_TTL_SECONDS,
    createRefreshToken,
    hashRefreshToken,
    refreshTokenExpiry,
    REFRESH_TOKEN_TTL_SECONDS,
    signAccessToken,
} from "../utils/jwt";
import { failure, ServiceResult, success } from "../utils/response";

type UserRow = typeof user_table.$inferSelect;

const sessionUserFields = {
    id: user_table.id,
    full_name: user_table.full_name,
    email: user_table.email,
    university: user_table.university,
    major: user_table.major,
    linkedin_url: user_table.linkedin_url,
    website: user_table.website,
    role: user_table.role,
    status: user_table.status,
    email_verified_at: user_table.email_verified_at,
    created_at: user_table.created_at,
    updated_at: user_table.updated_at,
};

export type SessionUser = Omit<UserRow, "password">;

function toSessionUser(user: UserRow): SessionUser {
    const { password: _password, ...safeFields } = user;
    return safeFields;
}

function mapAuthError(error: unknown): ServiceResult<never> {
    if (error instanceof EmailDeliveryError) {
        console.error("Email OTP gagal dikirim");
        return failure(503, "Email OTP gagal dikirim. Silakan coba lagi nanti.");
    }
    // Detail error tidak dicatat karena bisa memuat parameter SQL sensitif.
    console.error("Operasi auth gagal");
    return failure(500, "Terjadi kesalahan pada server");
}

// Rotasi refresh token: token lama dicabut, token baru diterbitkan.
// Menerima executor agar pemanggil di dalam transaksi memakai koneksi yang sama.
type DbExecutor = Pick<typeof db, "insert">;

async function issueSession(executor: DbExecutor, user: UserRow) {
    const refreshToken = createRefreshToken();
    await executor.insert(refresh_token_table).values({
        user_id: user.id,
        token_hash: hashRefreshToken(refreshToken),
        expires_at: refreshTokenExpiry(),
    });

    return {
        user: toSessionUser(user),
        access_token: signAccessToken(user),
        refresh_token: refreshToken,
        token_type: "Bearer",
        expires_in: ACCESS_TOKEN_TTL_SECONDS,
        refresh_expires_in: REFRESH_TOKEN_TTL_SECONDS,
    };
}

export async function registerUser(input: {
    fullName: string;
    email: string;
    password: string;
    university: string;
    major: string;
    linkedinUrl: string;
    website: string;
}): Promise<ServiceResult<unknown>> {
    const hashedPassword = await bcrypt.hash(input.password, 10);

    try {
        return await db.transaction(async (tx) => {
            const [existingUser] = await tx
                .select({ id: user_table.id })
                .from(user_table)
                .where(eq(user_table.email, input.email))
                .limit(1);

            if (existingUser) {
                return failure(409, "Email sudah terdaftar. Gunakan kirim ulang OTP jika belum terverifikasi.");
            }

            const [newUser] = await tx.insert(user_table).values({
                full_name: input.fullName,
                email: input.email,
                password: hashedPassword,
                university: input.university,
                major: input.major,
                linkedin_url: input.linkedinUrl,
                website: input.website,
                email_verified_at: null,
            }).onConflictDoNothing({ target: user_table.email }).returning(sessionUserFields);

            if (!newUser) {
                return failure(409, "Email sudah terdaftar");
            }

            const code = await createOtp();
            await tx.insert(registration_otp_table).values({
                user_id: newUser.id,
                otp_hash: code.otpHash,
                expires_at: code.expiresAt,
                last_sent_at: code.sentAt,
            });
            // Kegagalan pengiriman membatalkan akun dan OTP sekaligus.
            await sendOtpEmail(input.email, code.otp, "registration");

            return success(
                { ...newUser, requires_verification: true, otp_expires_in: OTP_TTL_SECONDS },
                "Registrasi berhasil. Periksa email Anda untuk verifikasi OTP.",
                { status: 201 },
            );
        });
    } catch (error) {
        return mapAuthError(error);
    }
}

export async function verifyEmailOtp(email: string, otp: string): Promise<ServiceResult<unknown>> {
    try {
        return await db.transaction(async (tx) => {
            // Verifikasi dan kirim ulang mengunci akun yang sama agar
            // perubahan OTP terserialisasi.
            const [user] = await tx
                .select()
                .from(user_table)
                .where(eq(user_table.email, email))
                .limit(1)
                .for("update");

            if (!user) return failure(400, "Email atau OTP tidak valid");
            if (user.email_verified_at) return failure(409, "Email sudah terverifikasi. Silakan login.");

            const [record] = await tx
                .select()
                .from(registration_otp_table)
                .where(eq(registration_otp_table.user_id, user.id))
                .limit(1);

            if (!record) return failure(400, "OTP tidak ditemukan. Silakan kirim ulang OTP.");
            if (record.attempts >= OTP_MAX_ATTEMPTS) {
                return failure(429, "Batas percobaan OTP tercapai. Silakan kirim ulang OTP.");
            }
            if (record.expires_at.getTime() <= Date.now()) {
                return failure(400, "OTP sudah kedaluwarsa. Silakan kirim ulang OTP.");
            }

            const valid = await bcrypt.compare(otp, record.otp_hash);
            // Periksa ulang setelah hashing agar OTP tidak diterima lewat tenggat.
            if (record.expires_at.getTime() <= Date.now()) {
                return failure(400, "OTP sudah kedaluwarsa. Silakan kirim ulang OTP.");
            }
            if (!valid) {
                const attempts = record.attempts + 1;
                await tx.update(registration_otp_table).set({ attempts })
                    .where(eq(registration_otp_table.user_id, user.id));
                // Return (bukan throw) agar percobaan gagal tetap tersimpan.
                return failure(
                    attempts >= OTP_MAX_ATTEMPTS ? 429 : 400,
                    attempts >= OTP_MAX_ATTEMPTS
                        ? "Batas percobaan OTP tercapai. Silakan kirim ulang OTP."
                        : "OTP tidak valid",
                );
            }

            const now = new Date();
            const [verifiedUser] = await tx.update(user_table)
                .set({ email_verified_at: now, updated_at: now })
                .where(eq(user_table.id, user.id))
                .returning(sessionUserFields);
            await tx.delete(registration_otp_table).where(eq(registration_otp_table.user_id, user.id));

            return success(verifiedUser, "Email berhasil diverifikasi. Silakan login.");
        });
    } catch (error) {
        return mapAuthError(error);
    }
}

export async function resendRegistrationOtp(email: string): Promise<ServiceResult<unknown>> {
    try {
        return await db.transaction(async (tx) => {
            const [user] = await tx
                .select()
                .from(user_table)
                .where(eq(user_table.email, email))
                .limit(1)
                .for("update");

            if (!user) return failure(400, "Email belum terdaftar");
            if (user.email_verified_at) return failure(409, "Email sudah terverifikasi. Silakan login.");

            const [record] = await tx
                .select()
                .from(registration_otp_table)
                .where(eq(registration_otp_table.user_id, user.id))
                .limit(1);

            const retryAfter = record
                ? Math.ceil((record.last_sent_at.getTime() + OTP_RESEND_SECONDS * 1000 - Date.now()) / 1000)
                : 0;
            if (retryAfter > 0) {
                return failure(429, "Tunggu sebelum mengirim ulang OTP.", retryAfter);
            }

            const code = await createOtp();
            await tx.insert(registration_otp_table).values({
                user_id: user.id,
                otp_hash: code.otpHash,
                expires_at: code.expiresAt,
                last_sent_at: code.sentAt,
                attempts: 0,
            }).onConflictDoUpdate({
                target: registration_otp_table.user_id,
                set: {
                    otp_hash: code.otpHash,
                    expires_at: code.expiresAt,
                    last_sent_at: code.sentAt,
                    attempts: 0,
                },
            });
            // Kode lama dan cooldown dipertahankan bila pengiriman gagal.
            await sendOtpEmail(user.email, code.otp, "registration");

            return success(
                { otp_expires_in: OTP_TTL_SECONDS },
                "OTP baru telah dikirim ke email Anda.",
            );
        });
    } catch (error) {
        return mapAuthError(error);
    }
}

export async function loginUser(email: string, password: string): Promise<ServiceResult<unknown>> {
    try {
        const [user] = await db.select().from(user_table).where(eq(user_table.email, email)).limit(1);
        if (!user || !await bcrypt.compare(password, user.password)) {
            return failure(401, "Email atau password salah");
        }
        if (!user.email_verified_at) {
            return failure(403, "Email belum terverifikasi. Silakan verifikasi OTP terlebih dahulu.");
        }
        if (user.status === "SUSPENDED") {
            return failure(403, "Akun Anda sedang ditangguhkan. Hubungi admin.");
        }

        return success(await issueSession(db, user), "Login berhasil");
    } catch (error) {
        return mapAuthError(error);
    }
}

export async function refreshSession(refreshToken: string): Promise<ServiceResult<unknown>> {
    try {
        const tokenHash = hashRefreshToken(refreshToken);

        return await db.transaction(async (tx) => {
            const [stored] = await tx
                .select()
                .from(refresh_token_table)
                .where(and(
                    eq(refresh_token_table.token_hash, tokenHash),
                    isNull(refresh_token_table.revoked_at),
                ))
                .limit(1)
                .for("update");

            if (!stored || stored.expires_at.getTime() <= Date.now()) {
                return failure(401, "Refresh token tidak valid atau sudah kedaluwarsa.");
            }

            await tx.update(refresh_token_table)
                .set({ revoked_at: new Date() })
                .where(eq(refresh_token_table.id, stored.id));

            const [user] = await tx
                .select()
                .from(user_table)
                .where(eq(user_table.id, stored.user_id))
                .limit(1);

            if (!user) return failure(401, "Akun tidak ditemukan.");
            if (user.status === "SUSPENDED") {
                return failure(403, "Akun Anda sedang ditangguhkan. Hubungi admin.");
            }

            return success(await issueSession(tx, user), "Token berhasil diperbarui");
        });
    } catch (error) {
        return mapAuthError(error);
    }
}

export async function logoutUser(refreshToken: string): Promise<ServiceResult<unknown>> {
    try {
        await db.update(refresh_token_table)
            .set({ revoked_at: new Date() })
            .where(and(
                eq(refresh_token_table.token_hash, hashRefreshToken(refreshToken)),
                isNull(refresh_token_table.revoked_at),
            ));

        return success(null, "Logout berhasil");
    } catch (error) {
        return mapAuthError(error);
    }
}

export async function requestPasswordReset(email: string): Promise<ServiceResult<unknown>> {
    try {
        return await db.transaction(async (tx) => {
            const [user] = await tx
                .select()
                .from(user_table)
                .where(eq(user_table.email, email))
                .limit(1)
                .for("update");

            // Jangan bocorkan email mana yang terdaftar.
            if (!user) {
                return success({ otp_expires_in: OTP_TTL_SECONDS }, "Jika email terdaftar, kode reset password telah dikirim.");
            }

            const [record] = await tx
                .select()
                .from(password_reset_otp_table)
                .where(eq(password_reset_otp_table.user_id, user.id))
                .limit(1);

            const retryAfter = record
                ? Math.ceil((record.last_sent_at.getTime() + OTP_RESEND_SECONDS * 1000 - Date.now()) / 1000)
                : 0;
            if (retryAfter > 0) {
                return failure(429, "Tunggu sebelum meminta kode reset baru.", retryAfter);
            }

            const code = await createOtp();
            await tx.insert(password_reset_otp_table).values({
                user_id: user.id,
                otp_hash: code.otpHash,
                expires_at: code.expiresAt,
                last_sent_at: code.sentAt,
                attempts: 0,
            }).onConflictDoUpdate({
                target: password_reset_otp_table.user_id,
                set: {
                    otp_hash: code.otpHash,
                    expires_at: code.expiresAt,
                    last_sent_at: code.sentAt,
                    attempts: 0,
                },
            });
            await sendOtpEmail(user.email, code.otp, "password_reset");

            return success({ otp_expires_in: OTP_TTL_SECONDS }, "Kode reset password telah dikirim ke email Anda.");
        });
    } catch (error) {
        return mapAuthError(error);
    }
}

export async function resetPassword(email: string, otp: string, newPassword: string): Promise<ServiceResult<unknown>> {
    try {
        const hashedPassword = await bcrypt.hash(newPassword, 10);

        return await db.transaction(async (tx) => {
            const [user] = await tx
                .select()
                .from(user_table)
                .where(eq(user_table.email, email))
                .limit(1)
                .for("update");

            if (!user) return failure(400, "Email atau OTP tidak valid");

            const [record] = await tx
                .select()
                .from(password_reset_otp_table)
                .where(eq(password_reset_otp_table.user_id, user.id))
                .limit(1);

            if (!record || record.expires_at.getTime() <= Date.now()) {
                return failure(400, "Kode reset tidak valid atau sudah kedaluwarsa.");
            }
            if (record.attempts >= OTP_MAX_ATTEMPTS) {
                return failure(429, "Batas percobaan tercapai. Silakan minta kode reset baru.");
            }

            const valid = await bcrypt.compare(otp, record.otp_hash);
            if (!valid) {
                const attempts = record.attempts + 1;
                await tx.update(password_reset_otp_table).set({ attempts })
                    .where(eq(password_reset_otp_table.user_id, user.id));
                return failure(
                    attempts >= OTP_MAX_ATTEMPTS ? 429 : 400,
                    attempts >= OTP_MAX_ATTEMPTS
                        ? "Batas percobaan tercapai. Silakan minta kode reset baru."
                        : "Kode reset tidak valid",
                );
            }

            const now = new Date();
            await tx.update(user_table)
                .set({ password: hashedPassword, updated_at: now })
                .where(eq(user_table.id, user.id));
            await tx.delete(password_reset_otp_table)
                .where(eq(password_reset_otp_table.user_id, user.id));
            // Semua sesi lama dicabut setelah password diganti.
            await tx.update(refresh_token_table)
                .set({ revoked_at: now })
                .where(and(
                    eq(refresh_token_table.user_id, user.id),
                    isNull(refresh_token_table.revoked_at),
                ));

            return success(null, "Password berhasil diubah. Silakan login dengan password baru.");
        });
    } catch (error) {
        return mapAuthError(error);
    }
}
