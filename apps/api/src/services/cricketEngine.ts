import type { IBatterStat, IBowlerStat } from "../models/Match";
import type { PredictionBucket } from "../models/Prediction";

export type ExtraType = null | "WD" | "NB";
export type WicketType = "BOWLED" | "CAUGHT" | "LBW" | "RUN_OUT" | "STUMPED";

export const TEAM_A = {
  name: "Mumbai Blazers",
  batters: [
    "R. Sharma",
    "I. Kishan",
    "S. Yadav",
    "T. Varma",
    "H. Pandya",
    "T. David",
    "N. Dhir",
    "P. Chawla",
    "J. Bumrah",
    "A. Madhwal",
    "T. Boult",
  ],
  bowlers: ["J. Bumrah", "T. Boult", "H. Pandya", "P. Chawla", "A. Madhwal"],
};

export const TEAM_B = {
  name: "Bengaluru Titans",
  batters: [
    "V. Kohli",
    "F. du Plessis",
    "R. Patidar",
    "G. Maxwell",
    "C. Green",
    "D. Karthik",
    "M. Lomror",
    "K. Sharma",
    "M. Siraj",
    "Y. Dayal",
    "L. Ferguson",
  ],
  bowlers: ["M. Siraj", "L. Ferguson", "Y. Dayal", "G. Maxwell", "K. Sharma"],
};

export const BUCKET_ORDER: PredictionBucket[] = ["0-5", "6-10", "11+"];

export interface MatchEngineState {
  teamA: string;
  teamB: string;
  oversPerInnings: number;
  maxWickets: number;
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
}

export interface DeliveryInput {
  runsOffBat: number;
  extraType?: ExtraType;
  extraRuns?: number; // Additional runs on a wide beyond the 1 penalty run
  isWicket?: boolean;
  wicketType?: WicketType | null;
}

export interface ComputedBall {
  innings: 1 | 2;
  over: number; // 1-indexed (1..oversPerInnings)
  ballInOver: number;
  label: string;
  isLegal: boolean;
  extraType: ExtraType;
  runsOffBat: number;
  extras: number;
  totalRuns: number;
  isWicket: boolean;
  wicketType: string | null;
  batter: string;
  bowler: string;
  scoreboardSnapshot: {
    runs: number;
    wickets: number;
    legalBalls: number;
    overs: string;
    runRate: number;
    innings: 1 | 2;
    target: number | null;
  };
}

export interface DeliveryResult {
  nextState: MatchEngineState;
  ball: ComputedBall;
  overCompleted: boolean;
  completedOverNumber: number | null;
  completedOverRuns: number | null;
  inningsEnded: boolean;
  matchEnded: boolean;
  resultText: string | null;
}

export function formatOvers(legalBalls: number): string {
  const safe = Math.max(0, Math.floor(legalBalls));
  return `${Math.floor(safe / 6)}.${safe % 6}`;
}

export function calcRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) return 0;
  return Number(((runs * 6) / legalBalls).toFixed(2));
}

export function isValidBucket(value: string): value is PredictionBucket {
  return BUCKET_ORDER.includes(value as PredictionBucket);
}

export function getBucketIndex(runsInOver: number): number {
  if (runsInOver <= 5) return 0;
  if (runsInOver <= 10) return 1;
  return 2;
}

export function getBucketForRuns(runsInOver: number): PredictionBucket {
  return BUCKET_ORDER[getBucketIndex(runsInOver)];
}

export function scorePrediction(predictedBucket: PredictionBucket, actualOverRuns: number): number {
  const predIdx = BUCKET_ORDER.indexOf(predictedBucket);
  const actualIdx = getBucketIndex(actualOverRuns);
  const diff = Math.abs(predIdx - actualIdx);
  if (diff === 0) return 10;
  if (diff === 1) return 3;
  return 0;
}

function getOrCreateBatter(stats: IBatterStat[], name: string): IBatterStat {
  let entry = stats.find((b) => b.name === name);
  if (!entry) {
    entry = { name, runs: 0, balls: 0, fours: 0, sixes: 0, out: false, dismissal: "not out" };
    stats.push(entry);
  }
  return entry;
}

function getOrCreateBowler(stats: IBowlerStat[], name: string): IBowlerStat {
  let entry = stats.find((b) => b.name === name);
  if (!entry) {
    entry = { name, legalBalls: 0, runsConceded: 0, wickets: 0, wides: 0, noBalls: 0 };
    stats.push(entry);
  }
  return entry;
}

export function createInningsState(
  innings: 1 | 2,
  oversPerInnings = 5,
  target: number | null = null,
  firstInningsScore: MatchEngineState["firstInningsScore"] = null
): MatchEngineState {
  const batting = innings === 1 ? TEAM_A : TEAM_B;
  const bowling = innings === 1 ? TEAM_B : TEAM_A;
  const maxWickets = Math.min(10, batting.batters.length - 1);

  const battingStats: IBatterStat[] = [];
  const bowlingStats: IBowlerStat[] = [];
  getOrCreateBatter(battingStats, batting.batters[0]);
  getOrCreateBatter(battingStats, batting.batters[1]);
  getOrCreateBowler(bowlingStats, bowling.bowlers[0]);

  return {
    teamA: TEAM_A.name,
    teamB: TEAM_B.name,
    oversPerInnings,
    maxWickets,
    innings,
    battingTeam: batting.name,
    bowlingTeam: bowling.name,
    battingSquad: [...batting.batters],
    bowlingSquad: [...bowling.bowlers],
    nextBatterIndex: 2,
    bowlerIndex: 0,
    legalBalls: 0,
    runs: 0,
    wickets: 0,
    extras: 0,
    currentOverRuns: 0,
    target,
    striker: batting.batters[0],
    nonStriker: batting.batters[1],
    bowler: bowling.bowlers[0],
    battingStats,
    bowlingStats,
    firstInningsScore,
  };
}

export function applyDelivery(
  currentState: MatchEngineState,
  input: DeliveryInput
): DeliveryResult {
  const state = structuredClone(currentState);
  const extraType: ExtraType = input.extraType ?? null;
  const isLegal = extraType === null;

  const prevLegalBalls = state.legalBalls;
  const over = Math.floor(prevLegalBalls / 6) + 1; // 1-indexed
  const ballInOver = isLegal ? (prevLegalBalls % 6) + 1 : prevLegalBalls % 6;
  const baseOverIdx = Math.floor(prevLegalBalls / 6);
  const label = isLegal
    ? `${baseOverIdx}.${ballInOver}`
    : `${baseOverIdx}.${Math.max(1, ballInOver === 0 ? 1 : ballInOver)} ${extraType}`;

  const runsOffBat = extraType === "WD" ? 0 : Math.max(0, input.runsOffBat);
  const extras =
    extraType === "WD" ? 1 + Math.max(0, input.extraRuns ?? 0) : extraType === "NB" ? 1 : 0;
  const totalRuns = runsOffBat + extras;
  const isWicket = Boolean(input.isWicket);
  const wicketType = isWicket ? input.wicketType ?? "CAUGHT" : null;

  const batterName = state.striker;
  const bowlerName = state.bowler;
  const batter = getOrCreateBatter(state.battingStats, batterName);
  const bowler = getOrCreateBowler(state.bowlingStats, bowlerName);

  // Update match totals
  state.runs += totalRuns;
  state.extras += extras;
  state.currentOverRuns += totalRuns;
  if (isLegal) {
    state.legalBalls += 1;
  }

  // Update batter stats (no-balls count as balls faced; wides do not)
  if (extraType !== "WD") {
    batter.balls += 1;
    batter.runs += runsOffBat;
    if (runsOffBat === 4) batter.fours += 1;
    if (runsOffBat === 6) batter.sixes += 1;
  }

  // Update bowler stats
  bowler.runsConceded += totalRuns;
  if (isLegal) bowler.legalBalls += 1;
  if (extraType === "WD") bowler.wides += 1;
  if (extraType === "NB") bowler.noBalls += 1;

  // Handle dismissal
  if (isWicket) {
    state.wickets += 1;
    batter.out = true;
    batter.dismissal =
      wicketType === "RUN_OUT" ? "run out" : `${wicketType?.toLowerCase()} b ${bowlerName}`;
    if (wicketType !== "RUN_OUT") {
      bowler.wickets += 1;
    }
  }

  // Detect over and innings/match completion
  const overCompleted = isLegal && state.legalBalls % 6 === 0;
  const completedOverNumber = overCompleted ? state.legalBalls / 6 : null;
  const completedOverRuns = overCompleted ? state.currentOverRuns : null;

  const allOut = state.wickets >= state.maxWickets;
  const oversFinished = state.legalBalls >= state.oversPerInnings * 6;
  const targetChased = state.innings === 2 && state.target !== null && state.runs >= state.target;
  const inningsEnded = allOut || oversFinished || targetChased;
  const matchEnded = state.innings === 2 && inningsEnded;

  // Replace dismissed striker if innings continues
  if (isWicket && !inningsEnded && state.nextBatterIndex < state.battingSquad.length) {
    const newBatter = state.battingSquad[state.nextBatterIndex++];
    state.striker = newBatter;
    getOrCreateBatter(state.battingStats, newBatter);
  } else if (!isWicket) {
    // Rotate strike on odd runs scored off bat (or odd extra runs on wide)
    const swapRuns = extraType === "WD" ? Math.max(0, input.extraRuns ?? 0) : runsOffBat;
    if (swapRuns % 2 === 1) {
      [state.striker, state.nonStriker] = [state.nonStriker, state.striker];
    }
  }

  // End-of-over strike rotation & bowler change
  if (overCompleted) {
    state.currentOverRuns = 0;
    if (!inningsEnded) {
      [state.striker, state.nonStriker] = [state.nonStriker, state.striker];
      state.bowlerIndex = (state.bowlerIndex + 1) % state.bowlingSquad.length;
      state.bowler = state.bowlingSquad[state.bowlerIndex];
      getOrCreateBowler(state.bowlingStats, state.bowler);
    }
  }

  let resultText: string | null = null;
  if (matchEnded && state.target !== null) {
    const firstRuns = state.target - 1;
    if (state.runs >= state.target) {
      resultText = `${state.battingTeam} won by ${state.maxWickets - state.wickets} wicket(s)`;
    } else if (state.runs === firstRuns) {
      resultText = "Match tied";
    } else {
      resultText = `${state.bowlingTeam} won by ${firstRuns - state.runs} run(s)`;
    }
  }

  const ball: ComputedBall = {
    innings: state.innings,
    over,
    ballInOver,
    label,
    isLegal,
    extraType,
    runsOffBat,
    extras,
    totalRuns,
    isWicket,
    wicketType,
    batter: batterName,
    bowler: bowlerName,
    scoreboardSnapshot: {
      runs: state.runs,
      wickets: state.wickets,
      legalBalls: state.legalBalls,
      overs: formatOvers(state.legalBalls),
      runRate: calcRunRate(state.runs, state.legalBalls),
      innings: state.innings,
      target: state.target,
    },
  };

  return {
    nextState: state,
    ball,
    overCompleted,
    completedOverNumber,
    completedOverRuns,
    inningsEnded,
    matchEnded,
    resultText,
  };
}

const OUTCOME_WEIGHTS: Array<{ weight: number; delivery: DeliveryInput }> = [
  { weight: 28, delivery: { runsOffBat: 0 } },
  { weight: 28, delivery: { runsOffBat: 1 } },
  { weight: 10, delivery: { runsOffBat: 2 } },
  { weight: 2, delivery: { runsOffBat: 3 } },
  { weight: 12, delivery: { runsOffBat: 4 } },
  { weight: 6, delivery: { runsOffBat: 6 } },
  { weight: 6, delivery: { runsOffBat: 0, isWicket: true, wicketType: "CAUGHT" } },
  { weight: 2, delivery: { runsOffBat: 0, isWicket: true, wicketType: "BOWLED" } },
  { weight: 4, delivery: { runsOffBat: 0, extraType: "WD" } },
  { weight: 2, delivery: { runsOffBat: 1, extraType: "NB" } },
];

export function pickRandomDelivery(rand = Math.random): DeliveryInput {
  const totalWeight = OUTCOME_WEIGHTS.reduce((sum, item) => sum + item.weight, 0);
  let r = rand() * totalWeight;
  for (const item of OUTCOME_WEIGHTS) {
    r -= item.weight;
    if (r <= 0) return item.delivery;
  }
  return { runsOffBat: 0 };
}