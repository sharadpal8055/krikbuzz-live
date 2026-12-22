import { Ball, Match, type IBall, type IMatch } from "../models";
import { calcRunRate, formatOvers } from "./cricketEngine";

export interface BatterSummary {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  out: boolean;
  dismissal: string;
}

export interface BowlerSummary {
  name: string;
  legalBalls: number;
  overs: string;
  runsConceded: number;
  wickets: number;
  wides: number;
  noBalls: number;
  economy: number;
}

export interface OverSummary {
  innings: 1 | 2;
  over: number;
  runs: number;
  wickets: number;
  legalBalls: number;
  balls: string[];
}

export interface FallOfWicket {
  innings: 1 | 2;
  wicketNumber: number;
  score: number;
  overs: string;
  label: string;
  batter: string;
  bowler: string;
  wicketType: string | null;
}

export interface MatchData {
  title: string;
  teamA: string;
  teamB: string;
  oversPerInnings: number;
  status: string;
  innings: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  score: {
    runs: number;
    wickets: number;
    legalBalls: number;
    overs: string;
    runRate: number;
    target: number | null;
    runsNeeded: number | null;
    ballsRemaining: number | null;
    requiredRunRate: number | null;
  };
  extras: {
    total: number;
    wides: number;
    noBalls: number;
  };
  boundaries: {
    fours: number;
    sixes: number;
  };
  activePlayers: {
    striker: string;
    nonStriker: string;
    bowler: string;
  };
  topScorer: BatterSummary | null;
  topBowler: BowlerSummary | null;
  batters: BatterSummary[];
  bowlers: BowlerSummary[];
  recentOvers: OverSummary[];
  fallOfWickets: FallOfWicket[];
  lastBall: {
    label: string;
    batter: string;
    bowler: string;
    runsOffBat: number;
    extras: number;
    totalRuns: number;
    extraType: null | "WD" | "NB";
    isWicket: boolean;
    wicketType: string | null;
  } | null;
  firstInningsScore: {
    team: string;
    runs: number;
    wickets: number;
    overs: string;
  } | null;
  resultText: string | null;
}

export type MatchLike = Pick<
  IMatch,
  | "title"
  | "teamA"
  | "teamB"
  | "oversPerInnings"
  | "status"
  | "innings"
  | "battingTeam"
  | "bowlingTeam"
  | "runs"
  | "wickets"
  | "legalBalls"
  | "extras"
  | "target"
  | "striker"
  | "nonStriker"
  | "bowler"
  | "firstInningsScore"
  | "resultText"
>;

export type BallLike = Pick<
  IBall,
  | "innings"
  | "over"
  | "label"
  | "isLegal"
  | "extraType"
  | "runsOffBat"
  | "extras"
  | "totalRuns"
  | "isWicket"
  | "wicketType"
  | "batter"
  | "bowler"
  | "scoreboardSnapshot"
>;

function round2(value: number): number {
  return Number(value.toFixed(2));
}

function calcStrikeRate(runs: number, balls: number): number {
  if (balls <= 0) return 0;
  return round2((runs / balls) * 100);
}

function calcEconomy(runsConceded: number, legalBalls: number): number {
  if (legalBalls <= 0) return 0;
  return round2((runsConceded * 6) / legalBalls);
}

export function computeMatchDataFromDocs(
  match: MatchLike,
  inningsBalls: BallLike[]
): MatchData {
  const batterMap = new Map<string, BatterSummary>();
  const bowlerMap = new Map<string, BowlerSummary>();
  const overMap = new Map<number, OverSummary>();
  const fallOfWickets: FallOfWicket[] = [];

  let totalRuns = 0;
  let totalWickets = 0;
  let totalLegalBalls = 0;
  let wides = 0;
  let noBalls = 0;
  let totalExtras = 0;
  let fours = 0;
  let sixes = 0;

  for (const b of inningsBalls) {
    totalRuns += b.totalRuns;
    totalExtras += b.extras;
    if (b.extraType === "WD") wides += b.extras;
    if (b.extraType === "NB") noBalls += b.extras;
    if (b.isLegal) totalLegalBalls += 1;
    if (b.isWicket) totalWickets += 1;
    if (b.runsOffBat === 4) fours += 1;
    if (b.runsOffBat === 6) sixes += 1;

    // Batting aggregation (wides do not count as a ball faced)
    let bat = batterMap.get(b.batter);
    if (!bat) {
      bat = {
        name: b.batter,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        strikeRate: 0,
        out: false,
        dismissal: "not out",
      };
      batterMap.set(b.batter, bat);
    }
    bat.runs += b.runsOffBat;
    if (b.extraType !== "WD") bat.balls += 1;
    if (b.runsOffBat === 4) bat.fours += 1;
    if (b.runsOffBat === 6) bat.sixes += 1;
    if (b.isWicket) {
      bat.out = true;
      bat.dismissal = `${(b.wicketType ?? "out").toLowerCase().replace("_", " ")} b ${b.bowler}`;
    }
    bat.strikeRate = calcStrikeRate(bat.runs, bat.balls);

    // Bowling aggregation
    let bowl = bowlerMap.get(b.bowler);
    if (!bowl) {
      bowl = {
        name: b.bowler,
        legalBalls: 0,
        overs: "0.0",
        runsConceded: 0,
        wickets: 0,
        wides: 0,
        noBalls: 0,
        economy: 0,
      };
      bowlerMap.set(b.bowler, bowl);
    }
    bowl.runsConceded += b.totalRuns;
    if (b.isLegal) bowl.legalBalls += 1;
    if (b.extraType === "WD") bowl.wides += 1;
    if (b.extraType === "NB") bowl.noBalls += 1;
    if (b.isWicket && b.wicketType !== "RUN_OUT") bowl.wickets += 1;
    bowl.overs = formatOvers(bowl.legalBalls);
    bowl.economy = calcEconomy(bowl.runsConceded, bowl.legalBalls);

    // Over summary aggregation
    let ov = overMap.get(b.over);
    if (!ov) {
      ov = {
        innings: b.innings,
        over: b.over,
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        balls: [],
      };
      overMap.set(b.over, ov);
    }
    ov.runs += b.totalRuns;
    if (b.isWicket) ov.wickets += 1;
    if (b.isLegal) ov.legalBalls += 1;
    const token = b.isWicket
      ? "W"
      : b.extraType === "WD"
        ? b.totalRuns > 1
          ? `${b.totalRuns}WD`
          : "WD"
        : b.extraType === "NB"
          ? b.totalRuns > 1
            ? `${b.totalRuns}NB`
            : "NB"
          : String(b.totalRuns);
    ov.balls.push(token);

    if (b.isWicket) {
      fallOfWickets.push({
        innings: b.innings,
        wicketNumber: totalWickets,
        score: totalRuns,
        overs: b.scoreboardSnapshot?.overs ?? formatOvers(totalLegalBalls),
        label: b.label,
        batter: b.batter,
        bowler: b.bowler,
        wicketType: b.wicketType,
      });
    }
  }

  // Prefer ball-derived totals when balls exist; otherwise mirror match document state
  const runs = inningsBalls.length > 0 ? totalRuns : match.runs;
  const wickets = inningsBalls.length > 0 ? totalWickets : match.wickets;
  const legalBalls = inningsBalls.length > 0 ? totalLegalBalls : match.legalBalls;
  const extrasTotal = inningsBalls.length > 0 ? totalExtras : match.extras;

  const batters = [...batterMap.values()].sort(
    (a, b) => b.runs - a.runs || a.balls - b.balls || a.name.localeCompare(b.name)
  );
  const bowlers = [...bowlerMap.values()].sort(
    (a, b) =>
      b.wickets - a.wickets ||
      a.runsConceded - b.runsConceded ||
      a.name.localeCompare(b.name)
  );
  const recentOvers = [...overMap.values()].sort((a, b) => a.over - b.over).slice(-5);

  const maxLegal = match.oversPerInnings * 6;
  const isChasing = match.innings === 2 && match.target !== null;
  const runsNeeded = isChasing ? Math.max(0, match.target! - runs) : null;
  const ballsRemaining = isChasing ? Math.max(0, maxLegal - legalBalls) : null;
  const requiredRunRate =
    isChasing && ballsRemaining !== null && ballsRemaining > 0
      ? round2((runsNeeded! * 6) / ballsRemaining)
      : isChasing && runsNeeded === 0
        ? 0
        : null;

  const last = inningsBalls.length > 0 ? inningsBalls[inningsBalls.length - 1] : null;

  return {
    title: match.title,
    teamA: match.teamA,
    teamB: match.teamB,
    oversPerInnings: match.oversPerInnings,
    status: match.status,
    innings: match.innings,
    battingTeam: match.battingTeam,
    bowlingTeam: match.bowlingTeam,
    score: {
      runs,
      wickets,
      legalBalls,
      overs: formatOvers(legalBalls),
      runRate: calcRunRate(runs, legalBalls),
      target: match.target,
      runsNeeded,
      ballsRemaining,
      requiredRunRate,
    },
    extras: {
      total: extrasTotal,
      wides,
      noBalls,
    },
    boundaries: {
      fours,
      sixes,
    },
    activePlayers: {
      striker: match.striker,
      nonStriker: match.nonStriker,
      bowler: match.bowler,
    },
    topScorer: batters[0] ?? null,
    topBowler: bowlers[0] ?? null,
    batters,
    bowlers,
    recentOvers,
    fallOfWickets,
    lastBall: last
      ? {
          label: last.label,
          batter: last.batter,
          bowler: last.bowler,
          runsOffBat: last.runsOffBat,
          extras: last.extras,
          totalRuns: last.totalRuns,
          extraType: last.extraType,
          isWicket: last.isWicket,
          wicketType: last.wicketType,
        }
      : null,
    firstInningsScore: match.firstInningsScore,
    resultText: match.resultText,
  };
}

export async function buildMatchData(matchId: string): Promise<MatchData | null> {
  const match = await Match.findById(matchId).lean<IMatch>();
  if (!match) return null;

  const balls = await Ball.find({
    matchId,
    cycleId: match.cycleId,
    innings: match.innings,
  })
    .sort({ seq: 1 })
    .lean<IBall[]>();

  return computeMatchDataFromDocs(match, balls);
}

export async function buildInningsSnapshot(
  matchId: string,
  cycleId: number,
  innings: 1 | 2,
  meta: {
    battingTeam: string;
    bowlingTeam: string;
    runs: number;
    wickets: number;
    target: number | null;
    resultText: string | null;
  }
): Promise<MatchData | null> {
  const match = await Match.findById(matchId).lean<IMatch>();
  if (!match) return null;

  const balls = await Ball.find({ matchId, cycleId, innings })
    .sort({ seq: 1 })
    .lean<IBall[]>();

  const syntheticMatch: MatchLike = {
    title: match.title,
    teamA: match.teamA,
    teamB: match.teamB,
    oversPerInnings: match.oversPerInnings,
    status: innings === 2 ? "completed" : "innings_break",
    innings,
    battingTeam: meta.battingTeam,
    bowlingTeam: meta.bowlingTeam,
    runs: meta.runs,
    wickets: meta.wickets,
    legalBalls: balls.filter((b) => b.isLegal).length,
    extras: balls.reduce((acc, b) => acc + b.extras, 0),
    target: meta.target,
    striker: match.striker,
    nonStriker: match.nonStriker,
    bowler: match.bowler,
    firstInningsScore: match.firstInningsScore,
    resultText: meta.resultText,
  };

  return computeMatchDataFromDocs(syntheticMatch, balls);
}

function addNumberToken(set: Set<string>, value: unknown): void {
  if (typeof value === "number" && Number.isFinite(value)) {
    const raw = String(value);
    set.add(raw);
    set.add(String(Number(raw)));
    if (!Number.isInteger(value)) {
      set.add(value.toFixed(2));
    }
    return;
  }
  if (typeof value === "string") {
    const matches = value.match(/\d+(?:\.\d+)?/g);
    if (!matches) return;
    for (const m of matches) {
      set.add(m);
      set.add(String(Number(m)));
    }
  }
}

function walkValues(value: unknown, set: Set<string>): void {
  if (value === null || value === undefined) return;
  if (typeof value === "number") {
    addNumberToken(set, value);
    return;
  }
  if (typeof value === "string") {
    addNumberToken(set, value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) walkValues(item, set);
    return;
  }
  if (typeof value === "object") {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      // Never leak internal identifiers/sequence numbers into the allowed stat set
      if (
        k === "seq" ||
        k === "lastSeq" ||
        k === "cycleId" ||
        k === "matchId" ||
        k === "_id" ||
        k === "id" ||
        k === "createdAt" ||
        k === "updatedAt"
      ) {
        continue;
      }
      walkValues(v, set);
    }
  }
}

export function extractAllowedNumbers(data: MatchData): Set<string> {
  const allowed = new Set<string>();
  walkValues(data, allowed);
  return allowed;
}

export interface VerificationResult {
  ok: boolean;
  checkedNumbers: string[];
  ungroundedNumbers: string[];
}

export function verifyAnswerNumbers(text: string, data: MatchData): VerificationResult {
  const allowed = extractAllowedNumbers(data);
  return verifyTextAgainstAllowedNumbers(text, allowed, data.oversPerInnings);
}

export function verifyTextAgainstAllowedNumbers(
  text: string,
  allowed: Set<string>,
  oversPerInnings = 5
): VerificationResult {
  // Strip harmless cricket format/ordinal phrasing without stripping stat ordinals like "50th run"
  const formatRegex = new RegExp(`\\bT${oversPerInnings}\\b`, "gi");
  const cleaned = text
    .replace(formatRegex, "Tmatch")
    .replace(/\b(?:1st|2nd)\s+innings\b/gi, "innings");

  const tokens = cleaned.match(/\d+(?:\.\d+)?/g) ?? [];
  const ungroundedNumbers: string[] = [];

  for (const raw of tokens) {
    const canonical = String(Number(raw));
    if (!allowed.has(raw) && !allowed.has(canonical)) {
      ungroundedNumbers.push(raw);
    }
  }

  return {
    ok: ungroundedNumbers.length === 0,
    checkedNumbers: tokens,
    ungroundedNumbers,
  };
}