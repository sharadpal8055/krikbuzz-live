import http from "http";
import { env } from "./config/env";
import { connectDB, disconnectDB } from "./config/db";
import { seedDatabase } from "./config/seed";
import { createApp } from "./app";
import {
  initWebSocketHub,
  closeWebSocketHub,
  broadcastLocalEvent,
} from "./ws/hub";
import { initPredictionScorer } from "./services/predictionScorer";
import {
  initAiCommentaryHook,
  initInningsSummaryHook,
} from "./services/aiService";
import { initWicketPushHook } from "./services/pushService";
import { startDemoSimulator, stopDemoSimulator } from "./services/simulator";
import { initRedis } from "./config/redis";

async function bootstrap() {
  await connectDB();
  await seedDatabase();
  initPredictionScorer();
  initAiCommentaryHook();
  initInningsSummaryHook();
  initWicketPushHook();

  const app = createApp();
  const server = http.createServer(app);
await initRedis((matchId, type, payload) => {
    broadcastLocalEvent(matchId, type, payload);
  });
  initWebSocketHub(server);

  server.listen(env.PORT, () => {
    console.log(`[api] Listening on http://localhost:${env.PORT}`);
    console.log(`[ws]  Listening on ws://localhost:${env.PORT}/ws`);
    startDemoSimulator();
  });

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[shutdown] Received ${signal}, closing gracefully...`);
    stopDemoSimulator();
    await closeWebSocketHub();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await disconnectDB();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

bootstrap().catch((err) => {
  console.error("[bootstrap] Fatal startup error:", err);
  process.exit(1);
});