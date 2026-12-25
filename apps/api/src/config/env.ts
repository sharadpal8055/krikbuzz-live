import path from "path";
import dotenv from "dotenv";
import { z } from "zod";

// Load root .env first, then apps/api/.env if present
dotenv.config({ path: path.resolve(process.cwd(), "../../.env") });
dotenv.config();

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(5000),
  CORS_ORIGINS: z.string().default("http://localhost:3000,http://localhost:3001"),
  MONGO_URI: z.string().min(1, "MONGO_URI is required"),
  JWT_SECRET: z.string().min(16, "JWT_SECRET must be at least 16 characters"),
  JWT_EXPIRES_IN: z.string().default("7d"),
  ADMIN_NAME: z.string().default("Match Admin"),
  ADMIN_EMAIL: z.string().optional().default(""),
  ADMIN_PASSWORD: z.string().optional().default(""),
  DEMO_FAN_NAME: z.string().default("Demo Fan"),
  DEMO_FAN_EMAIL: z.string().optional().default(""),
  DEMO_FAN_PASSWORD: z.string().optional().default(""),
  SIMULATOR_ENABLED: z
    .string()
    .optional()
    .transform((v) => v !== "false"),
  SIMULATOR_INTERVAL_MS: z.coerce.number().int().min(500).default(2500),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  console.error("Invalid environment configuration:", parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = {
  ...parsed.data,
  corsOrigins: parsed.data.CORS_ORIGINS.split(",")
    .map((origin) => origin.trim())
    .filter(Boolean),
};