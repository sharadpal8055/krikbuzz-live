import { Schema, model } from "mongoose";

export interface IPushSubscription {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
  matchId: string;
  createdAt: Date;
}

const pushSubscriptionSchema = new Schema<IPushSubscription>(
  {
    endpoint: { type: String, required: true, unique: true },
    keys: {
      p256dh: { type: String, required: true },
      auth: { type: String, required: true },
    },
    matchId: { type: String, default: "demo", required: true },
    createdAt: { type: Date, default: Date.now },
  },
  { versionKey: false }
);

export const PushSubscription = model<IPushSubscription>(
  "PushSubscription",
  pushSubscriptionSchema
);