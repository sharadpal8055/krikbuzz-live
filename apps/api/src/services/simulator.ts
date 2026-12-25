import { Ball, Match, type IBall, type IMatch } from "../models";
import { env } from "../config/env";
import {
  applyDelivery,
  calcRunRate,
  createInningsState,
  formatOvers,
  pickRandomDelivery,
  type ComputedBall,
  type DeliveryInput,
  type MatchEngineState,
} from "./cricketEngine";
import { broadcastBall, broadcastEvent } from "../ws/hub";
import { HttpError } from "../middleware/errorHandler";

const MAX_STORED_BALLS = 1000;

export interface OverCompletedEvent {
  matchId: string;
  cycleId: number;
  innings: 1 | 2;
  over: number;
  runsInOver: number;
}

export interface InningsEndedEvent {
  matchId: string;
  cycleId: number;
  innings: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  overs: string;
  target: number | null;
  resultText: string | null;
}

export interface BallCreatedMeta {
  battingTeam: string;
  bowlingTeam: string;
}

export type BallCreatedHook = (
  matchId: string,
  ball: IBall,
  meta?: BallCreatedMeta
) => void | Promise<void>;
export type OverCompletedHook = (event: OverCompletedEvent) => void | Promise<void>;
export type InningsEndedHook = (event: InningsEndedEvent) => void | Promise<void>;

const ballCreatedHooks: BallCreatedHook[] = [];
const overCompletedHooks: OverCompletedHook[] = [];
const inningsEndedHooks: InningsEndedHook[] = [];

export function registerBallCreatedHook(fn: BallCreatedHook): void {
  ballCreatedHooks.push(fn);
}
export function registerOverCompletedHook(fn: OverCompletedHook): void {
  overCompletedHooks.push(fn);
}
export function registerInningsEndedHook(fn: InningsEndedHook): void {
  inningsEndedHooks.push(fn);
}

const matchLocks = new Map<string, Promise<unknown>>();
let simulatorTimer: NodeJS.Timeout | null = null;

function withMatchLock<T>(matchId: string, fn: () => Promise<T>): Promise<T> {
  const prev = matchLocks.get(matchId) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  matchLocks.set(
    matchId,
    next.finally(() => {
      if (matchLocks.get(matchId) === next) {
        matchLocks.delete(matchId);
      }
    })
  );
  return next;
}

function extractEngineState(doc: IMatch): MatchEngineState {
  return {
    teamA: doc.teamA,
    teamB: doc.teamB,
    oversPerInnings: doc.oversPerInnings,
    maxWickets: doc.maxWickets,
    innings: doc.innings,
    battingTeam: doc.battingTeam,
    bowlingTeam: doc.bowlingTeam,
    battingSquad: doc.battingSquad,
    bowlingSquad: doc.bowlingSquad,
    nextBatterIndex: doc.nextBatterIndex,
    bowlerIndex: doc.bowlerIndex,
    legalBalls: doc.legalBalls,
    runs: doc.runs,
    wickets: doc.wickets,
    extras: doc.extras,
    currentOverRuns: doc.currentOverRuns,
    target: doc.target,
    striker: doc.striker,
    nonStriker: doc.nonStriker,
    bowler: doc.bowler,
    battingStats: doc.battingStats,
    bowlingStats: doc.bowlingStats,
    firstInningsScore: doc.firstInningsScore,
  };
}

export function buildFallbackCommentary(ball: ComputedBall): string {
  if (ball.isWicket) {
    const how = (ball.wicketType ?? "OUT").toLowerCase().replace("_", " ");
    return `WICKET! ${ball.bowler} removes ${ball.batter} (${how}). Score moves to ${ball.scoreboardSnapshot.runs}/${ball.scoreboardSnapshot.wickets}.`;
  }
  if (ball.extraType === "WD") {
    return `${ball.label}: Wide ball from ${ball.bowler}, ${ball.extras} extra added.`;
  }
  if (ball.extraType === "NB") {
    return `${ball.label}: No-ball from ${ball.bowler}! ${ball.totalRuns} total run(s) off the delivery.`;
  }
  if (ball.runsOffBat === 6) {
    return `${ball.label}: SIX! ${ball.batter} launches ${ball.bowler} over the ropes!`;
  }
  if (ball.runsOffBat === 4) {
    return `${ball.label}: FOUR! ${ball.batter} finds the boundary off ${ball.bowler}.`;
  }
  if (ball.runsOffBat === 0) {
    return `${ball.label}: Dot ball. Tight line from ${ball.bowler} to ${ball.batter}.`;
  }
  return `${ball.label}: ${ball.batter} takes ${ball.runsOffBat} run(s) off ${ball.bowler}.`;
}

export function formatMatchResponse(m: IMatch) {
  const maxLegal = m.oversPerInnings * 6;
  const currentOver =
    m.legalBalls >= maxLegal ? m.oversPerInnings : Math.floor(m.legalBalls / 6) + 1;
  const hasBallsInCurrentOver = m.legalBalls % 6 !== 0 || m.currentOverRuns > 0;
  const rawNextOpenOver = hasBallsInCurrentOver ? currentOver + 1 : currentOver;
  const nextOpenOver =
    m.status !== "live" || rawNextOpenOver > m.oversPerInnings ? null : rawNextOpenOver;

  return {
    id: m._id,
    _id: m._id,
    title: m.title,
    teamA: m.teamA,
    teamB: m.teamB,
    oversPerInnings: m.oversPerInnings,
    maxWickets: m.maxWickets,
    status: m.status,
    cycleId: m.cycleId,
    innings: m.innings,
    battingTeam: m.battingTeam,
    bowlingTeam: m.bowlingTeam,
    legalBalls: m.legalBalls,
    runs: m.runs,
    wickets: m.wickets,
    extras: m.extras,
    overs: formatOvers(m.legalBalls),
    runRate: calcRunRate(m.runs, m.legalBalls),
    target: m.target,
    currentOver,
    nextOpenOver,
    currentOverRuns: m.currentOverRuns,
    striker: m.striker,
    nonStriker: m.nonStriker,
    bowler: m.bowler,
    battingStats: m.battingStats,
    bowlingStats: m.bowlingStats,
    firstInningsScore: m.firstInningsScore,
    resultText: m.resultText,
    summaryHistory: m.summaryHistory,
    lastSeq: Math.max(0, m.nextSeq - 1),
    updatedAt: m.updatedAt,
  };
}

async function pruneOldBalls(matchId: string): Promise<void> {
  const cutoff = await Ball.find({ matchId })
    .sort({ seq: -1 })
    .skip(MAX_STORED_BALLS - 1)
    .limit(1)
    .select({ seq: 1 })
    .lean();

  if (cutoff.length > 0) {
    await Ball.deleteMany({ matchId, seq: { $lt: cutoff[0].seq } });
  }
}

async function stepSingleBall(
  matchId: string,
  deliveryOverride?: DeliveryInput
): Promise<{ ball: IBall; match: IMatch }> {
  // Atomically reserve a monotonic seq (kept increasing across match loops)
  const prevMatch = await Match.findOneAndUpdate(
    { _id: matchId },
    { $inc: { nextSeq: 1 } },
    { new: false }
  ).lean<IMatch>();

  if (!prevMatch) {
    throw new HttpError(404, `Match '${matchId}' not found`);
  }

  const seq = prevMatch.nextSeq;
  const delivery = deliveryOverride ?? pickRandomDelivery();
  const result = applyDelivery(extractEngineState(prevMatch), delivery);

  const fallbackText = buildFallbackCommentary(result.ball);
  const createdDoc = await Ball.create({
    matchId,
    cycleId: prevMatch.cycleId,
    seq,
    ...result.ball,
    commentary: fallbackText,
    commentarySource: "fallback",
    createdAt: new Date(),
  });

  const persistedBall: IBall = {
    matchId,
    cycleId: prevMatch.cycleId,
    seq,
    ...result.ball,
    commentary: fallbackText,
    commentarySource: "fallback",
    createdAt: createdDoc.createdAt,
  };

  // Emit live ball FIRST (< 1s SLA); async AI and secondary hooks run afterward
  // broadcastBall(matchId, seq, {
  //   ...persistedBall,
  //   inningsEnded: result.inningsEnded,
  //   matchEnded: result.matchEnded,
  //   resultText: result.resultText,
  //   striker: result.nextState.striker,
  //   nonStriker: result.nextState.nonStriker,
  //   bowler: result.nextState.bowler,
  // });
broadcastBall(matchId, seq, {
    ...persistedBall,
    inningsEnded: result.inningsEnded,
    matchEnded: result.matchEnded,
    resultText: result.resultText,
    striker: result.nextState.striker,
    nonStriker: result.nextState.nonStriker,
    nextBowler: result.nextState.bowler,
    scorecard: {
      striker: result.nextState.striker,
      nonStriker: result.nextState.nonStriker,
      bowler: result.nextState.bowler,
      extras: result.nextState.extras,
      battingStats: result.nextState.battingStats,
      bowlingStats: result.nextState.bowlingStats,
    },
  });
  // Persist next match state without touching nextSeq
  let updatedMatch: IMatch | null;

  if (result.matchEnded) {
    const freshInnings1 = createInningsState(1, prevMatch.oversPerInnings);
    const nextCycleId = prevMatch.cycleId + 1;

    updatedMatch = await Match.findByIdAndUpdate(
      matchId,
      {
        $set: {
          ...freshInnings1,
          status: "live",
          cycleId: nextCycleId,
          resultText: result.resultText,
        },
      },
      { new: true }
    ).lean<IMatch>();

    broadcastEvent(matchId, "match_reset", {
      matchId,
      previousCycleId: prevMatch.cycleId,
      cycleId: nextCycleId,
      resultText: result.resultText,
      match: updatedMatch ? formatMatchResponse(updatedMatch) : null,
    });

    void pruneOldBalls(matchId).catch((err) =>
      console.error("[simulator] prune error:", err)
    );
  } else if (result.inningsEnded) {
    const firstInningsScore = {
      team: result.nextState.battingTeam,
      runs: result.nextState.runs,
      wickets: result.nextState.wickets,
      overs: formatOvers(result.nextState.legalBalls),
    };
    const innings2 = createInningsState(
      2,
      prevMatch.oversPerInnings,
      result.nextState.runs + 1,
      firstInningsScore
    );

    updatedMatch = await Match.findByIdAndUpdate(
      matchId,
      {
        $set: {
          ...innings2,
          status: "live",
          resultText: null,
        },
      },
      { new: true }
    ).lean<IMatch>();

    broadcastEvent(matchId, "innings_change", {
      matchId,
      cycleId: prevMatch.cycleId,
      innings: 2,
      target: innings2.target,
      firstInningsScore,
      match: updatedMatch ? formatMatchResponse(updatedMatch) : null,
    });
  } else {
    updatedMatch = await Match.findByIdAndUpdate(
      matchId,
      {
        $set: {
          ...result.nextState,
          status: "live",
        },
      },
      { new: true }
    ).lean<IMatch>();
  }

  // Fire async hooks after ball emission (non-blocking)
// Fire async hooks after ball emission (non-blocking)
// Fire async hooks after ball emission (non-blocking)
  const ballMeta: BallCreatedMeta = {
    battingTeam: prevMatch.battingTeam,
    bowlingTeam: prevMatch.bowlingTeam,
  };
  for (const hook of ballCreatedHooks) {
    Promise.resolve(hook(matchId, persistedBall, ballMeta)).catch((err) =>
      console.error("[hook:ballCreated]", err)
    );
  }
  if (
    result.overCompleted &&
    result.completedOverNumber !== null &&
    result.completedOverRuns !== null
  ) {
    const evt: OverCompletedEvent = {
      matchId,
      cycleId: prevMatch.cycleId,
      innings: prevMatch.innings,
      over: result.completedOverNumber,
      runsInOver: result.completedOverRuns,
    };
    for (const hook of overCompletedHooks) {
      Promise.resolve(hook(evt)).catch((err) =>
        console.error("[hook:overCompleted]", err)
      );
    }
  }

  if (result.inningsEnded) {
    const evt: InningsEndedEvent = {
      matchId,
      cycleId: prevMatch.cycleId,
      innings: prevMatch.innings,
      battingTeam: result.nextState.battingTeam,
      bowlingTeam: result.nextState.bowlingTeam,
      runs: result.nextState.runs,
      wickets: result.nextState.wickets,
      overs: formatOvers(result.nextState.legalBalls),
      target: result.nextState.target,
      resultText: result.resultText,
    };
    for (const hook of inningsEndedHooks) {
      Promise.resolve(hook(evt)).catch((err) =>
        console.error("[hook:inningsEnded]", err)
      );
    }
  }

  return {
    ball: persistedBall,
    match: updatedMatch ?? prevMatch,
  };
}

export function simulateDeliveries(
  matchId: string,
  count = 1,
  deliveryOverride?: DeliveryInput
): Promise<{ balls: IBall[]; match: IMatch }> {
  return withMatchLock(matchId, async () => {
    const balls: IBall[] = [];
    let latestMatch: IMatch | null = null;

    for (let i = 0; i < count; i++) {
      const { ball, match } = await stepSingleBall(
        matchId,
        i === 0 ? deliveryOverride : undefined
      );
      balls.push(ball);
      latestMatch = match;
    }

    if (!latestMatch) {
      throw new HttpError(404, `Match '${matchId}' not found`);
    }
    return { balls, match: latestMatch };
  });
}

export function startDemoSimulator(): void {
  if (!env.SIMULATOR_ENABLED) {
    console.log("[simulator] Disabled via SIMULATOR_ENABLED=false");
    return;
  }
  if (simulatorTimer) return;

  console.log(
    `[simulator] Starting always-live 'demo' loop every ${env.SIMULATOR_INTERVAL_MS}ms`
  );

  let ticking = false;
  simulatorTimer = setInterval(() => {
    if (ticking) return;
    ticking = true;
    simulateDeliveries("demo", 1)
      .catch((err) => {
        console.error("[simulator] Tick failed:", err);
      })
      .finally(() => {
        ticking = false;
      });
  }, env.SIMULATOR_INTERVAL_MS);
}

export function stopDemoSimulator(): void {
  if (!simulatorTimer) return;
  clearInterval(simulatorTimer);
  simulatorTimer = null;
  console.log("[simulator] Stopped");
}