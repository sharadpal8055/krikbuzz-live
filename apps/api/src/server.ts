import http from "http";
import { env } from "./config/env";
import { connectDB } from "./config/db";
import { createApp } from "./app";
import { seedDatabase } from "./config/seed";
async function bootstrap() {
  await connectDB();
  await seedDatabase();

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