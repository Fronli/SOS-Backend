import { Router } from 'express';
import { authenticateToken, requireVerified } from '../middlewares/auth.middleware';
import { me, putInterests, putSkills, updateMe } from '../controllers/user.controller';
import { home, myRequests } from '../controllers/request.controller';
import { myAssignments } from '../controllers/assignment.controller';
import {
    addBankAccount, bankAccounts, topup, topupSync, transactions,
    wallet, withdrawal, withdrawals,
} from '../controllers/payment.controller';

const router = Router();

// Profil saya — boleh diakses walau email belum terverifikasi.
router.get('/', authenticateToken, me);
router.patch('/', authenticateToken, requireVerified, updateMe);

// Minat & skills (dikembalikan lewat GET /me).
router.put('/interests', authenticateToken, requireVerified, putInterests);
router.put('/skills', authenticateToken, requireVerified, putSkills);

// Request milik saya per status assignment.
router.get('/requests', authenticateToken, requireVerified, myRequests);

// Assignment milik saya: ?role=requester|helper&status=
router.get('/assignments', authenticateToken, requireVerified, myAssignments);

// Ringkasan Home.
router.get('/home', authenticateToken, requireVerified, home);

// Dompet, mutasi, top up QRIS, penarikan, dan rekening tujuan.
router.get('/wallet', authenticateToken, requireVerified, wallet);
router.get('/transactions', authenticateToken, requireVerified, transactions);
router.post('/topups', authenticateToken, requireVerified, topup);
router.post('/topups/:id/sync', authenticateToken, requireVerified, topupSync);
router.get('/withdrawals', authenticateToken, requireVerified, withdrawals);
router.post('/withdrawals', authenticateToken, requireVerified, withdrawal);
router.get('/bank-accounts', authenticateToken, requireVerified, bankAccounts);
router.post('/bank-accounts', authenticateToken, requireVerified, addBankAccount);

export default router;
