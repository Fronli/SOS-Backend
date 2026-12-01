import express, { Request, Response } from "express";
import 'dotenv/config';
import mainRouter from './index';
import { errorHandler, notFound } from './middlewares/error.middleware';

// Init App
const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Mount API di /api/v1 agar sama dengan api-endpoints.md
app.use('/api/v1', mainRouter);

// Basic API Test
app.get("/health", (req: Request, res: Response)=>{
    res.status(200).json({
        status: "OK",
        message: "AMAN BOS!"
    })
});

app.get("/", (req: Request, res: Response) => {
    res.send("Masuk bro!");
});

app.use(notFound);
app.use(errorHandler);

app.listen(PORT, () => {
    console.log(`Server running at http://localhost:${PORT}`);
});
