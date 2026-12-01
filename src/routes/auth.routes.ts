import { Router } from "express";
import {
    forgotPassword,
    login,
    logout,
    refresh,
    register,
    resendOtp,
    resetPasswordController,
    verifyOtp,
} from "../controllers/auth.controller";
import { authenticateToken } from "../middlewares/auth.middleware";
import { emailKey, rateLimit } from "../middlewares/rateLimit.middleware";

const router = Router();

const authLimit = rateLimit({ windowMs: 15 * 60 * 1000, max: 10, key: emailKey });
const resendLimit = rateLimit({ windowMs: 15 * 60 * 1000, max: 5, key: emailKey });

router.post('/register', authLimit, register);
router.post('/verify-email', authLimit, verifyOtp);
router.post('/resend-otp', resendLimit, resendOtp);
router.post('/login', authLimit, login);
router.post('/refresh', refresh);
router.post('/logout', authenticateToken, logout);
router.post('/forgot-password', resendLimit, forgotPassword);
router.post('/reset-password', authLimit, resetPasswordController);

export default router;
