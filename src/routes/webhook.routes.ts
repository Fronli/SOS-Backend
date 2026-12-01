import { Router } from 'express';
import { paymentNotification } from '../controllers/webhook.controller';

const router = Router();

// Publik: verifikasi signature dilakukan di service, bukan lewat JWT.
router.post('/:provider', paymentNotification);

export default router;
