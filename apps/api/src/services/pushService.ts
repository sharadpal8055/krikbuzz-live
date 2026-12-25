import mongoose, { Schema, type Model } from "mongoose";
import webpush = require("web-push");
import type { IBall } from "../models";
import { registerBallCreatedHook } from "./simulator";

export interface IPushSubscriptionDoc {
  endpoint: string;
  matchId: string;
  keys: {
    p256dh: string;
    auth: string;
  };
  createdAt: Date;
}

const pushSubscriptionSchema = new Schema<IPushSubscriptionDoc>({
  endpoint: { type: String, required: true, unique: true },
  matchId: { type: String, required: true, default: "demo", index: true },
  keys: {
    p256dh: { type: String, required: true },
    auth: { type: String, required: true },
  },
  createdAt: { type: Date, default: Date.now },
});

const PushSubscription: Model<IPushSubscriptionDoc> =
  (mongoose.models.PushSubscription as Model<IPushSubscriptionDoc>) ||
  mongoose.model<IPushSubscriptionDoc>(
    "PushSubscription",
    pushSubscriptionSchema
  );

let configured = false;
let hookRegistered = false;

function initVapid(): boolean {
  const publicKey = (process.env.VAPID_PUBLIC_KEY ?? "").trim();
  const privateKey = (process.env.VAPID_PRIVATE_KEY ?? "").trim();
  const rawSubject = (
    process.env.VAPID_SUBJECT ?? "mailto:admin@krikbuzz.demo"
  ).trim();

  if (!publicKey || !privateKey || publicKey === "value" || privateKey === "value") {
    configured = false;
    return false;
  }

  const subject =
    rawSubject.startsWith("mailto:") || rawSubject.startsWith("https://")
      ? rawSubject
      : `mailto:${rawSubject}`;

  try {
    webpush.setVapidDetails(subject, publicKey, privateKey);
    configured = true;
    return true;
  } catch (err) {
    console.warn("[push] Invalid VAPID config; web push disabled:", err);
    configured = false;
    return false;
  }
}

export function getPublicVapidKey(): string | null {
  if (!configured) return null;
  const key = (process.env.VAPID_PUBLIC_KEY ?? "").trim();
  return key || null;
}

export async function savePushSubscription(input: {
  matchId: string;
  endpoint: string;
  keys: { p256dh: string; auth: string };
}): Promise<void> {
  await PushSubscription.findOneAndUpdate(
    { endpoint: input.endpoint },
    {
      $set: {
        matchId: input.matchId,
        keys: input.keys,
      },
      $setOnInsert: { createdAt: new Date() },
    },
    { upsert: true, new: true }
  );
}

export async function removePushSubscription(endpoint: string): Promise<void> {
  await PushSubscription.deleteOne({ endpoint });
}

export async function sendWicketPush(
  matchId: string,
  ball: IBall
): Promise<void> {
  if (!configured || !ball.isWicket) return;

  const subs = await PushSubscription.find({ matchId }).lean<
    IPushSubscriptionDoc[]
  >();
  if (subs.length === 0) return;

  const how = (ball.wicketType ?? "OUT").toLowerCase().replace("_", " ");
  const score = `${ball.scoreboardSnapshot.runs}/${ball.scoreboardSnapshot.wickets}`;
  const payload = JSON.stringify({
    title: `WICKET! ${score} (${ball.scoreboardSnapshot.overs})`,
    body: `${ball.bowler} removes ${ball.batter} (${how}).`,
    url: "/",
    tag: `wicket-${matchId}-${ball.seq}`,
    seq: ball.seq,
  });

  const results = await Promise.allSettled(
    subs.map((sub) =>
      webpush.sendNotification(
        {
          endpoint: sub.endpoint,
          keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth },
        },
        payload,
        { TTL: 120 }
      )
    )
  );

  const staleEndpoints: string[] = [];
  results.forEach((res, idx) => {
    if (res.status === "rejected") {
      const code = (res.reason as { statusCode?: number } | null)?.statusCode;
      if (code === 404 || code === 410) {
        staleEndpoints.push(subs[idx].endpoint);
      }
    }
  });

  if (staleEndpoints.length > 0) {
    await PushSubscription.deleteMany({
      endpoint: { $in: staleEndpoints },
    }).catch(() => {});
  }
}

export function initWicketPushHook(): void {
  const active = initVapid();
  if (!active) {
    console.log("[push] Wicket Web Push disabled (VAPID keys not configured)");
    return;
  }
  if (hookRegistered) return;
  hookRegistered = true;

  registerBallCreatedHook((matchId, ball) => {
    if (!ball.isWicket) return;
    void sendWicketPush(matchId, ball).catch((err) =>
      console.error("[push] Failed to send wicket notifications:", err)
    );
  });
  console.log("[push] Wicket Web Push hook registered");
}