import { Router } from 'express';
import { getSubjects } from '../controllers/meta.controller';

const router = Router();

// Publik: dipakai layar Interest, Create Request, dan Filter.
router.get('/subjects', getSubjects);

export default router;
