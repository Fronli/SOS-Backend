import { Router } from 'express';
import { authenticateToken, requireVerified } from '../middlewares/auth.middleware';
import { remove } from '../controllers/reply.controller';

const router = Router();

// Tarik reply milik sendiri.
router.delete('/:id', authenticateToken, requireVerified, remove);

export default router;
