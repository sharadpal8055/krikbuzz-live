import { Prediction } from "../models";
import { scorePrediction } from "./cricketEngine";
import { registerOverCompletedHook, type OverCompletedEvent } from "./simulator";
import { broadcastEvent } from "../ws/hub";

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

interface AggRow {
  _id: string;
  name: string;
  points: number;
  exactHits: number;
  closeHits: number;
  totalPredictions: number;
  scoredPredictions: number;
}

export async function getLeaderboard(matchId: string, limit = 50): Promise<LeaderboardEntry[]> {
  const rows = await Prediction.aggregate<AggRow>([
    { $match: { matchId } },
    { $sort: { createdAt: -1 } }, {$group: {
        _id: "$userId",
        name: { $first: "$userName" },
        points: { $sum: "$pointsAwarded" },
        exactHits: {
          $sum: {$cond: [{ $eq: ["$pointsAwarded", 10] }, 1, 0] },
        },
        closeHits: {
          $sum: {$cond: [{ $eq: ["$pointsAwarded", 3] }, 1, 0] },
        },
        totalPredictions: { $sum: 1 },
        scoredPredictions: {
          $sum: { $cond: ["$scored", 1, 0] },
        },
      },
    },
    {
      $sort: { points: -1, exactHits: -1, closeHits: -1, name: 1, }, }, {$limit: limit },
  ]);

  return rows.map((row, idx) => ({
    rank: idx + 1,
    userId: String(row._id),
    name: row.name,
    points: row.points,
    exactHits: row.exactHits,
    closeHits: row.closeHits,
    totalPredictions: row.totalPredictions,
    scoredPredictions: row.scoredPredictions,
  }));
}

export async function scoreCompletedOver(event: OverCompletedEvent): Promise<number> {
  const pending = await Prediction.find({
    matchId: event.matchId,
    cycleId: event.cycleId,
    innings: event.innings,
    over: event.over,
    scored: false,
  }).lean();

  let scoredCount = 0;

  for (const pred of pending) {
    const points = scorePrediction(pred.bucket, event.runsInOver);
    // Atomic guard: only flips scored false -> true once
    const updated = await Prediction.findOneAndUpdate(
      { _id: pred._id, scored: false },
      {
        $set: {
          scored: true,
          actualRuns: event.runsInOver,
          pointsAwarded: points,
        },
      },
      { new: true }
    );
    if (updated) scoredCount += 1;
  }

  if (scoredCount > 0) {
    const leaderboard = await getLeaderboard(event.matchId);
    broadcastEvent(event.matchId, "leaderboard", {
      matchId: event.matchId,
      cycleId: event.cycleId,
      innings: event.innings,
      over: event.over,
      runsInOver: event.runsInOver,
      scoredCount,
      leaderboard,
    });
  }

  return scoredCount;
}

let hookRegistered = false;

export function initPredictionScorer(): void {
  if (hookRegistered) return;
  hookRegistered = true;
  registerOverCompletedHook(async (event) => {
    await scoreCompletedOver(event);
  });
  console.log("[predictions] Auto-scorer hook registered");
}