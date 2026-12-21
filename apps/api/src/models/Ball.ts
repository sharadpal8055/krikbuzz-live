import { Schema, model } from "mongoose";

export interface IBall {
  matchId: string;
  cycleId: number;
  seq: number;
  innings: 1 | 2;
  over: number; // 1-indexed over number (1..oversPerInnings)
  ballInOver: number; // 1..6 for legal balls; previous count for extras
  label: string; // e.g., "0.1", "0.1 WD", "0.6"
  isLegal: boolean;
  extraType: null | "WD" | "NB";
  runsOffBat: number;
  extras: number;
  totalRuns: number;
  isWicket: boolean;
  wicketType: string | null;
  batter: string;
  bowler: string;
  commentary: string;
  commentarySource: "llm" | "fallback" | "pending";
  scoreboardSnapshot: {
    runs: number;
    wickets: number;
    legalBalls: number;
    overs: string;
    runRate: number;
    innings: 1 | 2;
    target: number | null;
  };
  createdAt: Date;
}

const ballSchema = new Schema<IBall>(
  {
    matchId: { type: String, required: true },
    cycleId: { type: Number, required: true },
    seq: { type: Number, required: true },
    innings: { type: Number, enum: [1, 2], required: true },
    over: { type: Number, required: true },
    ballInOver: { type: Number, required: true },
    label: { type: String, required: true },
    isLegal: { type: Boolean, required: true },
    extraType: { type: String, enum: [null, "WD", "NB"], default: null },
    runsOffBat: { type: Number, required: true, min: 0 },
    extras: { type: Number, required: true, min: 0 },
    totalRuns: { type: Number, required: true, min: 0 },
    isWicket: { type: Boolean, default: false },
    wicketType: { type: String, default: null },
    batter: { type: String, required: true },
    bowler: { type: String, required: true },
    commentary: { type: String, default: "" },
    commentarySource: {
      type: String,
      enum: ["llm", "fallback", "pending"],
      default: "pending",
    },
    scoreboardSnapshot: {
      runs: { type: Number, required: true },
      wickets: { type: Number, required: true },
      legalBalls: { type: Number, required: true },
      overs: { type: String, required: true },
      runRate: { type: Number, required: true },
      innings: { type: Number, enum: [1, 2], required: true },
      target: { type: Number, default: null },
    },
    createdAt: { type: Date, default: Date.now },
  },
  { versionKey: false }
);

// Primary replay index: makes GET /balls?since=<seq> and WS catch-up an O(log N + K) index scan
ballSchema.index({ matchId: 1, seq: 1 }, { unique: true });
// Fast over-level stats & cleanup lookup
ballSchema.index({ matchId: 1, cycleId: 1, innings: 1, over: 1 });

export const Ball = model<IBall>("Ball", ballSchema);