export type UserRole = "fan" | "admin";
export type PredictionBucket = "0-5" | "6-10" | "11+";

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

export interface ScoreboardSnapshot {
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  innings: 1 | 2;
  target: number | null;
}

export interface BatterStat {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  out: boolean;
  dismissal: string;
}

export interface BowlerStat {
  name: string;
  legalBalls: number;
  runsConceded: number;
  wickets: number;
  wides: number;
  noBalls: number;
}

export interface InningsSummary {
  cycleId: number;
  innings: 1 | 2;
  battingTeam: string;
  runs: number;
  wickets: number;
  overs: string;
  highlights: string[];
  source: "llm" | "fallback";
  createdAt: string;
}

export interface MatchState {
  id: string;
  title: string;
  teamA: string;
  teamB: string;
  oversPerInnings: number;
  maxWickets: number;
  status: "live" | "innings_break" | "completed";
  cycleId: number;
  innings: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  legalBalls: number;
  runs: number;
  wickets: number;
  extras: number;
  overs: string;
  runRate: number;
  target: number | null;
  currentOver: number;
  nextOpenOver: number | null;
  currentOverRuns: number;
  striker: string;
  nonStriker: string;
  bowler: string;
  battingStats: BatterStat[];
  bowlingStats: BowlerStat[];
  firstInningsScore: { team: string; runs: number; wickets: number; overs: string } | null;
  resultText: string | null;
  summaryHistory: InningsSummary[];
  lastSeq: number;
}

export interface BallEvent {
  matchId: string;
  cycleId: number;
  seq: number;
  innings: 1 | 2;
  over: number;
  ballInOver: number;
  label: string;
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
  scoreboardSnapshot: ScoreboardSnapshot;
  createdAt: string;
  striker?: string;
  nonStriker?: string;
}

export interface PredictionRecord {
  id: string;
  matchId: string;
  cycleId: number;
  innings: 1 | 2;
  over: number;
  bucket: PredictionBucket;
  actualRuns: number | null;
  pointsAwarded: number;
  scored: boolean;
  createdAt: string;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  points: number;
  exactHits: number;
  closeHits: number;
  totalPredictions: number;
  scoredPredictions: number;
}

export interface ChatMessageItem {
  id: string;
  matchId: string;
  userId: string;
  userName: string;
  text: string;
  createdAt: string;
}