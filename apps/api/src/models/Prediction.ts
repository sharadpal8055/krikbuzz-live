import { Schema, model, type Types } from "mongoose";

export type PredictionBucket = "0-5" | "6-10" | "11+";

export interface IPrediction {
  matchId: string;
  cycleId: number;
  userId: Types.ObjectId;
  userName: string;
  innings: 1 | 2;
  over: number; // 1-indexed
  bucket: PredictionBucket;
  actualRuns: number | null;
  pointsAwarded: number;
  scored: boolean;
  createdAt: Date;
}

const predictionSchema = new Schema<IPrediction>(
  {
    matchId: { type: String, required: true },
    cycleId: { type: Number, required: true },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    userName: { type: String, required: true },
    innings: { type: Number, enum: [1, 2], required: true },
    over: { type: Number, required: true, min: 1 },
    bucket: { type: String, enum: ["0-5", "6-10", "11+"], required: true },
    actualRuns: { type: Number, default: null },
    pointsAwarded: { type: Number, default: 0 },
    scored: { type: Boolean, default: false },
  },
  { timestamps: true }
);

// Hard DB guarantee: one prediction per fan per over per cycle
predictionSchema.index(
  { matchId: 1, cycleId: 1, userId: 1, innings: 1, over: 1 },
  { unique: true }
);
predictionSchema.index({ matchId: 1, scored: 1, cycleId: 1, innings: 1, over: 1 });

export const Prediction = model<IPrediction>("Prediction", predictionSchema);