import { Schema, model } from "mongoose";

export interface IBatterStat {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  out: boolean;
  dismissal: string;
}

export interface IBowlerStat {
  name: string;
  legalBalls: number;
  runsConceded: number;
  wickets: number;
  wides: number;
  noBalls: number;
}

export interface IInningsSummary {
  cycleId: number;
  innings: 1 | 2;
  battingTeam: string;
  runs: number;
  wickets: number;
  overs: string;
  highlights: string[];
  source: "llm" | "fallback";
  createdAt: Date;
}

export interface IMatch {
  _id: string; // e.g. "demo"
  title: string;
  teamA: string;
  teamB: string;
  oversPerInnings: number;
  maxWickets: number;
  status: "live" | "innings_break" | "completed";
  cycleId: number;
  nextSeq: number; // Strictly monotonic forever, never resets on loop
  innings: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  battingSquad: string[];
  bowlingSquad: string[];
  nextBatterIndex: number;
  bowlerIndex: number;
  legalBalls: number;
  runs: number;
  wickets: number;
  extras: number;
  currentOverRuns: number;
  target: number | null;
  striker: string;
  nonStriker: string;
  bowler: string;
  battingStats: IBatterStat[];
  bowlingStats: IBowlerStat[];
  firstInningsScore: { team: string; runs: number; wickets: number; overs: string } | null;
  resultText: string | null;
  summaryHistory: IInningsSummary[];
  updatedAt: Date;
  createdAt: Date;
}

const batterStatSchema = new Schema<IBatterStat>(
  {
    name: { type: String, required: true },
    runs: { type: Number, default: 0 },
    balls: { type: Number, default: 0 },
    fours: { type: Number, default: 0 },
    sixes: { type: Number, default: 0 },
    out: { type: Boolean, default: false },
    dismissal: { type: String, default: "not out" },
  },
  { _id: false }
);

const bowlerStatSchema = new Schema<IBowlerStat>(
  {
    name: { type: String, required: true },
    legalBalls: { type: Number, default: 0 },
    runsConceded: { type: Number, default: 0 },
    wickets: { type: Number, default: 0 },
    wides: { type: Number, default: 0 },
    noBalls: { type: Number, default: 0 },
  },
  { _id: false }
);

const inningsSummarySchema = new Schema<IInningsSummary>(
  {
    cycleId: { type: Number, required: true },
    innings: { type: Number, enum: [1, 2], required: true },
    battingTeam: { type: String, required: true },
    runs: { type: Number, required: true },
    wickets: { type: Number, required: true },
    overs: { type: String, required: true },
    highlights: { type: [String], default: [] },
    source: { type: String, enum: ["llm", "fallback"], default: "fallback" },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const matchSchema = new Schema<IMatch>(
  {
    _id: { type: String, required: true },
    title: { type: String, required: true },
    teamA: { type: String, required: true },
    teamB: { type: String, required: true },
    oversPerInnings: { type: Number, default: 5, required: true },
    maxWickets: { type: Number, default: 10, required: true },
    status: {
      type: String,
      enum: ["live", "innings_break", "completed"],
      default: "live",
    },
    cycleId: { type: Number, default: 1, required: true },
    nextSeq: { type: Number, default: 1, required: true },
    innings: { type: Number, enum: [1, 2], default: 1, required: true },
    battingTeam: { type: String, required: true },
    bowlingTeam: { type: String, required: true },
    battingSquad: { type: [String], default: [] },
    bowlingSquad: { type: [String], default: [] },
    nextBatterIndex: { type: Number, default: 2 },
    bowlerIndex: { type: Number, default: 0 },
    legalBalls: { type: Number, default: 0 },
    runs: { type: Number, default: 0 },
    wickets: { type: Number, default: 0 },
    extras: { type: Number, default: 0 },
    currentOverRuns: { type: Number, default: 0 },
    target: { type: Number, default: null },
    striker: { type: String, required: true },
    nonStriker: { type: String, required: true },
    bowler: { type: String, required: true },
    battingStats: { type: [batterStatSchema], default: [] },
    bowlingStats: { type: [bowlerStatSchema], default: [] },
    firstInningsScore: {
      type: new Schema(
        {
          team: { type: String, required: true },
          runs: { type: Number, required: true },
          wickets: { type: Number, required: true },
          overs: { type: String, required: true },
        },
        { _id: false }
      ),
      default: null,
    },
    resultText: { type: String, default: null },
    summaryHistory: { type: [inningsSummarySchema], default: [] },
  },
  { timestamps: true }
);

export const Match = model<IMatch>("Match", matchSchema);