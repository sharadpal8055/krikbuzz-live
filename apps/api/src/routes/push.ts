import { Router } from "express";
import { z } from "zod";
import { asyncHandler, HttpError } from "../middleware/errorHandler";
import {
  getPublicVapidKey,
  removePushSubscription,
  savePushSubscription,
} from "../services/pushService";

export const pushRouter = Router();

const subscribeSchema = z.object({
  matchId: z.string().trim().min(1).max(64).default("demo"),
  subscription: z.object({
    endpoint: z
      .string()
      .url()
      .refine((u) => u.startsWith("https://"), {
        message: "Push endpoint must use HTTPS",
      }),
    keys: z.object({
      p256dh: z.string().min(10),
      auth: z.string().min(4),
    }),
  }),
});

const unsubscribeSchema = z.object({
  endpoint: z.string().url(),
});

// GET /api/push/public-key
pushRouter.get("/public-key", (_req, res) => {
  const publicKey = getPublicVapidKey();
  res.json({ enabled: Boolean(publicKey), publicKey });
});

// POST /api/push/subscribe
pushRouter.post(
  "/subscribe",
  asyncHandler(async (req, res) => {
    const publicKey = getPublicVapidKey();
    if (!publicKey) {
      throw new HttpError(503, "Web Push is not configured on this server");
    }

    const { matchId, subscription } = subscribeSchema.parse(req.body);
    await savePushSubscription({
      matchId,
      endpoint: subscription.endpoint,
      keys: subscription.keys,
    });

    res.status(201).json({ ok: true, matchId });
  })
);

// POST /api/push/unsubscribe
pushRouter.post(
  "/unsubscribe",
  asyncHandler(async (req, res) => {
    const { endpoint } = unsubscribeSchema.parse(req.body);
    await removePushSubscription(endpoint);
    res.json({ ok: true });
  })
);