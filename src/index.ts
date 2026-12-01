import { Router } from "express";
import authRouter from "./routes/auth.routes";
import meRouter from "./routes/me.routes";
import metaRouter from "./routes/meta.routes";
import replyRouter from "./routes/reply.routes";
import requestRouter from "./routes/request.routes";
import usersRouter from "./routes/users.routes";

const mainRouter = Router();

mainRouter.use('/auth', authRouter);
mainRouter.use('/me', meRouter);
mainRouter.use('/meta', metaRouter);
mainRouter.use('/requests', requestRouter);
mainRouter.use('/replies', replyRouter);
mainRouter.use('/users', usersRouter);

export default mainRouter;
