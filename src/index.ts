import { Router } from "express";
import adminRouter from "./routes/admin.routes";
import assignmentRouter from "./routes/assignment.routes";
import authRouter from "./routes/auth.routes";
import conversationRouter from "./routes/conversation.routes";
import meRouter from "./routes/me.routes";
import metaRouter from "./routes/meta.routes";
import replyRouter from "./routes/reply.routes";
import requestRouter from "./routes/request.routes";
import usersRouter from "./routes/users.routes";
import webhookRouter from "./routes/webhook.routes";

const mainRouter = Router();

mainRouter.use('/admin', adminRouter);
mainRouter.use('/assignments', assignmentRouter);
mainRouter.use('/auth', authRouter);
mainRouter.use('/conversations', conversationRouter);
mainRouter.use('/me', meRouter);
mainRouter.use('/meta', metaRouter);
mainRouter.use('/requests', requestRouter);
mainRouter.use('/replies', replyRouter);
mainRouter.use('/users', usersRouter);
mainRouter.use('/webhooks/payments', webhookRouter);

export default mainRouter;
