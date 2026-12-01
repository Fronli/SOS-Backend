import { Router } from 'express';
import { authenticateToken, requireVerified } from '../middlewares/auth.middleware';
import {
    agreement,
    approve,
    cancellation,
    cancellationConfirm,
    cancellationReject,
    completion,
    completionConfirm,
    completionReject,
    detail,
    dispute,
    fund,
    review,
} from '../controllers/assignment.controller';

const router = Router();

router.use(authenticateToken, requireVerified);

// Detail assignment.
router.get('/:id', detail);

// Isi contract agreement.
router.get('/:id/agreement', agreement);

// Setujui agreement (per pihak).
router.post('/:id/agreement/approve', approve);

// Danai dari balance → ON_PROGRESS setelah sukses.
router.post('/:id/fund', fund);

// Ajukan selesai / selesaikan.
router.post('/:id/completion', completion);
router.post('/:id/completion/confirm', completionConfirm);
router.post('/:id/completion/reject', completionReject);

// Pembatalan dua tahap.
router.post('/:id/cancellation', cancellation);
router.post('/:id/cancellation/confirm', cancellationConfirm);
router.post('/:id/cancellation/reject', cancellationReject);

// Rating 1–5 dari requester setelah COMPLETED.
router.post('/:id/review', review);

// Dispute ke Admin.
router.post('/:id/disputes', dispute);

export default router;
