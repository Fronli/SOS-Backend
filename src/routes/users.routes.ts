import { Router } from 'express';
import { authenticateToken, requireVerified } from '../middlewares/auth.middleware';
import { publicUser } from '../controllers/user.controller';

const router = Router();

// Profil publik helper: tanpa email/NIM.
router.get('/:id', authenticateToken, requireVerified, publicUser);

export default router;
