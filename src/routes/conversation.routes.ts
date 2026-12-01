import { Router } from 'express';
import { authenticateToken, requireVerified } from '../middlewares/auth.middleware';
import { decline, detail, list, messages, open, read, send } from '../controllers/chat.controller';

const router = Router();

// Daftar chat + pesan terakhir, mendukung ?q=
router.get('/', authenticateToken, requireVerified, list);

// Ambil/buat chat {requestId, helperId}
router.post('/', authenticateToken, requireVerified, open);

// Detail chat + status assignment
router.get('/:id', authenticateToken, requireVerified, detail);

// Riwayat pesan (cursor: ?before=)
router.get('/:id/messages', authenticateToken, requireVerified, messages);

// Kirim teks / file (fileKey)
router.post('/:id/messages', authenticateToken, requireVerified, send);

// Tandai sudah dibaca
router.post('/:id/read', authenticateToken, requireVerified, read);

// Requester menolak helper
router.post('/:id/decline', authenticateToken, requireVerified, decline);

export default router;
