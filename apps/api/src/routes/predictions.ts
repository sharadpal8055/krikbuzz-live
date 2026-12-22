import { Router } from "express";
import { Types } from "mongoose";
import { z } from "zod";
import { Ball, Match, Prediction, type IMatch } from "../models";
import { asyncHandler, HttpError } from "../middleware/errorHandler";
import { requireAuth, type AuthRequest } from "../middleware/auth";
import { getLeaderboard } from "../services/predictionScorer";

export const predictionsRouter = Router();

const createPredictionSchema = z.object({
  innings: z.coerce
    .number()
    .int()
    .refine((v) => v === 1 || v === 2, { message: "innings must be 1 or 2" }),
  over: z.coerce.number().int().min(1, "over must be at least 1"),
  bucket: z.enum(["0-5", "6-10", "11+"]),
});

// POST /api/matches/:id/predictions — Bearer auth required
predictionsRouter.post(
  "/:id/predictions",
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const matchId = req.params.id;
    const { innings, over, bucket } = createPredictionSchema.parse(req.body);
    const user = req.user!;

    const match = await Match.findById(matchId).lean<IMatch>();
    if (!match) {
      throw new HttpError(404, `Match '${matchId}' not found`);
    }

    if (match.status !== "live") {
      throw new HttpError(409, "Predictions are closed because this match is not live");
    }

    if (over > match.oversPerInnings) {
      throw new HttpError(
        400,
        `Invalid over ${over}: this match has ${match.oversPerInnings} overs per innings`
      );
    }

    if (innings < match.innings) {
      throw new HttpError(409, `Innings ${innings} is already complete`);
    }

    if (innings === match.innings) {
      const currentOver = Math.floor(match.legalBalls / 6) + 1;
      if (over < currentOver) {
        throw new HttpError(409, `Over ${over} has already finished`);
      }

      // Check persisted balls too so a wide/no-ball on ball 0.0 still locks the over
      const overStarted = await Ball.exists({
        matchId,
        cycleId: match.cycleId,
        innings,
        over,
      });

      if (overStarted || (over === currentOver && match.legalBalls % 6 !== 0)) {
        throw new HttpError(409, `Over ${over} has already started and is locked`);
      }
    }

    try {
      const created = await Prediction.create({
        matchId,
        cycleId: match.cycleId,
        userId: new Types.ObjectId(user.id),
        userName: user.name,
        innings: innings as 1 | 2,
        over,
        bucket,
        actualRuns: null,
        pointsAwarded: 0,
        scored: false,
      });

      res.status(201).json({
        prediction: {
          id: created._id.toString(),
          matchId: created.matchId,
          cycleId: created.cycleId,
          innings: created.innings,
          over: created.over,
          bucket: created.bucket,
          actualRuns: created.actualRuns,
          pointsAwarded: created.pointsAwarded,
          scored: created.scored,
          createdAt: created.createdAt,
        },
      });
    } catch (err) {
      if (
        typeof err === "object" &&
        err !== null &&
        "code" in err &&
        (err as { code: number }).code === 11000
      ) {
        throw new HttpError(
          409,
          `You already submitted a prediction for Innings ${innings}, Over ${over}`
        );
      }
      throw err;
    }
  })
);

// GET /api/matches/:id/predictions/me — logged-in fan's recent predictions
predictionsRouter.get(
  "/:id/predictions/me",
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const matchId = req.params.id;
    const docs = await Prediction.find({
      matchId,
      userId: new Types.ObjectId(req.user!.id),
    })
      .sort({ createdAt: -1 })
      .limit(25)
      .lean();

    res.json({
      predictions: docs.map((p) => ({
        id: String(p._id),
        matchId: p.matchId,
        cycleId: p.cycleId,
        innings: p.innings,
        over: p.over,
        bucket: p.bucket,
        actualRuns: p.actualRuns,
        pointsAwarded: p.pointsAwarded,
        scored: p.scored,
        createdAt: p.createdAt,
      })),
    });
  })
);

// GET /api/matches/:id/leaderboard
predictionsRouter.get(
  "/:id/leaderboard",
  asyncHandler(async (req, res) => {
    const matchId = req.params.id;
    const exists = await Match.exists({ _id: matchId });
    if (!exists) {
      throw new HttpError(404, `Match '${matchId}' not found`);
    }

    const leaderboard = await getLeaderboard(matchId);
    res.json({ leaderboard });
  })
);