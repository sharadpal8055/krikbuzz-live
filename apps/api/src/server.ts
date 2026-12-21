import http from "http";
import { env } from "./config/env";
import { connectDB } from "./config/db";
import { createApp } from "./app";

async function bootstrap() {
  await connectDB();

  const app = createApp();
  const server = http.createServer(app);

  server.listen(env.PORT, () => {
    console.log(`[api] Listening on http://localhost:${env.PORT}`);
  });
}

bootstrap().catch((err) => {
  console.error("[bootstrap] Fatal startup error:", err);
  process.exit(1);
});