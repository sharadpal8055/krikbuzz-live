import bcrypt from "bcryptjs";
import { env } from "./env";
import { User, Match } from "../models";
import { createInningsState } from "../services/cricketEngine";

function isBcryptHash(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length === 60 &&
    /^\$2[aby]\$\d\d\$/.test(value)
  );
}

async function ensureUser(
  email: string,
  name: string,
  password: string,
  role: "fan" | "admin"
) {
  if (!email || !password) {
    console.warn(`[seed] Skipping ${role} user seed (env credentials not set)`);
    return;
  }

  const normalized = email.trim().toLowerCase();
  const existing = await User.findOne({ email: normalized }).select("+passwordHash");

  if (existing) {
    const updates: { role?: "fan" | "admin"; passwordHash?: string; name?: string } = {};
    if (existing.role !== role) updates.role = role;
    if (existing.name !== name) updates.name = name;

    const matches = isBcryptHash(existing.passwordHash)
      ? await bcrypt.compare(password, existing.passwordHash)
      : false;

    if (!matches) {
      updates.passwordHash = await bcrypt.hash(password, 10);
    }

    if (Object.keys(updates).length > 0) {
      await User.updateOne(
        { _id: existing._id },
        { $set: updates, $unset: { password: "" } },
        { strict: false }
      );
      console.log(`[seed] Synced ${role} user: ${normalized}`);
    }
    return;
  }

  const passwordHash = await bcrypt.hash(password, 10);
  await User.create({ email: normalized, name, passwordHash, role });
  console.log(`[seed] Created ${role} user: ${normalized}`);
}

export async function seedDatabase(): Promise<void> {
  await ensureUser(env.ADMIN_EMAIL, env.ADMIN_NAME, env.ADMIN_PASSWORD, "admin");
  await ensureUser(env.DEMO_FAN_EMAIL, env.DEMO_FAN_NAME, env.DEMO_FAN_PASSWORD, "fan");

  const demoExists = await Match.findById("demo").lean();
  if (!demoExists) {
    const initialState = createInningsState(1, 5);
    await Match.create({
      _id: "demo",
      title: `${initialState.teamA} vs ${initialState.teamB} · Live T5`,
      status: "live",
      cycleId: 1,
      nextSeq: 1,
      resultText: null,
      summaryHistory: [],
      ...initialState,
    });
    console.log("[seed] Created always-live demo match (_id: 'demo')");
  }
}