import { Request, Response } from 'express';
import { listSubjects } from '../services/request.service';
import { sendResult } from '../utils/response';

/** GET /api/v1/meta/subjects — katalog bidang, publik. */
export const getSubjects = async (req: Request, res: Response) => {
    return sendResult(res, await listSubjects(req.query as Record<string, unknown>));
};
