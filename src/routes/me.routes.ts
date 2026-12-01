import { Router } from 'express';
import { authenticateToken, requireVerified } from '../middlewares/auth.middleware';
import { me, putInterests, putSkills, updateMe } from '../controllers/user.controller';
import { home, myRequests } from '../controllers/request.controller';

const router = Router();

// Profil saya — boleh diakses walau email belum terverifikasi.
router.get('/', authenticateToken, me);
router.patch('/', authenticateToken, requireVerified, updateMe);

// Minat & skills (dikembalikan lewat GET /me).
router.put('/interests', authenticateToken, requireVerified, putInterests);
router.put('/skills', authenticateToken, requireVerified, putSkills);

// Request milik saya per status assignment.
router.get('/requests', authenticateToken, requireVerified, myRequests);

// Ringkasan Home.
router.get('/home', authenticateToken, requireVerified, home);

export default router;
