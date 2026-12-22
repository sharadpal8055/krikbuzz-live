import mongoose from "mongoose";
import { env } from "./env";

export async function connectDB(): Promise<void> {
  mongoose.set("strictQuery", true);
  await mongoose.connect(env.MONGO_URI, {
    family: 4,
    serverSelectionTimeoutMS: 20000,
    connectTimeoutMS: 20000,
    maxPoolSize: 20,
  });
  console.log(`[db] Connected to MongoDB: ${mongoose.connection.name}`);
}

export async function disconnectDB(): Promise<void> {
  await mongoose.disconnect();
}