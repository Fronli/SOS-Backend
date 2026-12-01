import { Router } from 'express';
import { authenticateToken, requireVerified } from '../middlewares/auth.middleware';
import { cancel, create, detail, list, update } from '../controllers/request.controller';
import { create as createReply, list as listReplies } from '../controllers/reply.controller';
import { create as createAssignment } from '../controllers/assignment.controller';

const router = Router();

// Explore request: hanya OPEN dan tidak hidden.
router.get('/', authenticateToken, requireVerified, list);

// Buat request.
router.post('/', authenticateToken, requireVerified, create);

// Detail request.
router.get('/:id', authenticateToken, requireVerified, detail);

// Edit request milik sendiri; budget terkunci bila sudah ada agreement.
router.patch('/:id', authenticateToken, requireVerified, update);

// Batalkan request tanpa assignment aktif.
router.post('/:id/cancel', authenticateToken, requireVerified, cancel);

// Reply pada request: daftar dan kirim (bukan pemilik).
router.get('/:id/replies', authenticateToken, requireVerified, listReplies);
router.post('/:id/replies', authenticateToken, requireVerified, createReply);

// Accept help {helperId} → PENDING_AGREEMENT + draft agreement.
router.post('/:id/assignments', authenticateToken, requireVerified, createAssignment);

export default router;
