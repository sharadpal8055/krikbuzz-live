import express from "express";
import cors from "cors";
import helmet from "helmet";
import { env } from "./config/env";
import { healthRouter } from "./routes/health";
import { authRouter } from "./routes/auth";
import { matchesRouter } from "./routes/matches";
import { predictionsRouter } from "./routes/predictions";
import { chatRouter } from "./routes/chat";
import { askRouter, askAliasRouter } from "./routes/ask";
import { errorHandler } from "./middleware/errorHandler";

export function createApp() {
  const app = express();

  app.use(helmet());
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || env.corsOrigins.includes(origin)) {
          callback(null, true);
          return;
        }
        callback(new Error(`Origin ${origin} not allowed by CORS`));
      },
      credentials: true,
    })
  );
  app.use(express.json({ limit: "64kb" }));
  app.get("/", (_req, res) => {
  res.json({
    service: "krikbuzz-api",
    status: "ok",
    health: "/api/health",
    matches: "/api/matches",
    ws: "/ws",
  });
});

  app.use("/api/health", healthRouter);
  app.use("/api/auth", authRouter);
  app.use("/api/ask", askAliasRouter);
  app.use("/api/matches", matchesRouter);
  app.use("/api/matches", predictionsRouter);
  app.use("/api/matches", chatRouter);
  app.use("/api/matches", askRouter);

  app.use((_req, res) => {
    res.status(404).json({ error: "Route not found" });
  });

  app.use(errorHandler);
  return app;
}