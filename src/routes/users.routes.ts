import { Router } from 'express';
import { authenticateToken, requireVerified } from '../middlewares/auth.middleware';
import { publicUser, userReviews } from '../controllers/user.controller';

const router = Router();

// Profil publik helper: tanpa email/NIM.
router.get('/:id', authenticateToken, requireVerified, publicUser);

// Review helper.
router.get('/:id/reviews', authenticateToken, requireVerified, userReviews);

export default router;
