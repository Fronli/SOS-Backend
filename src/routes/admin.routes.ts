import { Router } from 'express';
import { authenticateToken } from '../middlewares/auth.middleware';
import { requireAdmin } from '../middlewares/admin.middleware';
import {
    auditLogs, dashboardSummary, disputeDetail, disputeRequestEvidence, disputeResolve,
    disputes, pendingCounts, reportClaim, reportDetail, reportDismiss, reportResolve,
    reports, requestModerate, requestRestore, transactionDetail, transactionExport,
    transactionRequestFix, transactionRetry, transactionSummary, transactions,
    userDetail, userReactivate, userSuspend, userWarn, users, verificationApprove,
    verificationClaim, verificationDetail, verificationReject, verifications,
} from '../controllers/admin.controller';

const router = Router();

// Setiap endpoint admin memverifikasi JWT lalu role dari database.
router.use(authenticateToken, requireAdmin);

// Dashboard.
router.get('/dashboard/summary', dashboardSummary);
router.get('/pending-counts', pendingCounts);

// Antrean verifikasi KTM.
router.get('/verifications', verifications);
router.get('/verifications/:id', verificationDetail);
router.post('/verifications/:id/claim', verificationClaim);
router.post('/verifications/:id/approve', verificationApprove);
router.post('/verifications/:id/reject', verificationReject);

// Kelola pengguna.
router.get('/users', users);
router.get('/users/:id', userDetail);
router.post('/users/:id/suspend', userSuspend);
router.post('/users/:id/reactivate', userReactivate);
router.post('/users/:id/warn', userWarn);

// Laporan.
router.get('/reports', reports);
router.get('/reports/:id', reportDetail);
router.post('/reports/:id/claim', reportClaim);
router.post('/reports/:id/resolve', reportResolve);
router.post('/reports/:id/dismiss', reportDismiss);

// Moderasi request.
router.post('/requests/:id/moderate', requestModerate);
router.post('/requests/:id/restore', requestRestore);

// Dispute.
router.get('/disputes', disputes);
router.get('/disputes/:id', disputeDetail);
router.post('/disputes/:id/request-evidence', disputeRequestEvidence);
router.post('/disputes/:id/resolve', disputeResolve);

// Transaksi.
router.get('/transactions', transactions);
router.get('/transactions/summary', transactionSummary);
router.get('/transactions/:id', transactionDetail);
router.post('/transactions/:id/request-fix', transactionRequestFix);
router.post('/transactions/:id/retry', transactionRetry);
router.get('/transactions/:id/export', transactionExport);

// Jejak audit.
router.get('/audit-logs', auditLogs);

export default router;
