import { Router } from "express";
import { z } from "zod";
import { Ball, Match, type IMatch } from "../models";
import { asyncHandler, HttpError } from "../middleware/errorHandler";
import { requireAuth, requireRole } from "../middleware/auth";
import { formatMatchResponse, simulateDeliveries } from "../services/simulator";
import type { DeliveryInput } from "../services/cricketEngine";

export const matchesRouter = Router();

const simulateSchema = z
  .object({
    runsOffBat: z.number().int().min(0).max(6).optional(),
    extraType: z.enum(["WD", "NB"]).nullable().optional(),
    extraRuns: z.number().int().min(0).max(4).optional(),
    isWicket: z.boolean().optional(),
    wicketType: z.enum(["BOWLED", "CAUGHT", "LBW", "RUN_OUT", "STUMPED"]).optional(),
    count: z.number().int().min(1).max(12).optional(),
  })
  .optional();

// GET /api/matches
matchesRouter.get(
  "/",
  asyncHandler(async (_req, res) => {
    const docs = await Match.find().sort({ _id: 1 }).lean<IMatch[]>();
    res.json({
      matches: docs.map(formatMatchResponse),
    });
  })
);

// GET /api/matches/:id
matchesRouter.get(
  "/:id",
  asyncHandler(async (req, res) => {
    const doc = await Match.findById(req.params.id).lean<IMatch>();
    if (!doc) {
      throw new HttpError(404, `Match '${req.params.id}' not found`);
    }
    res.json({ match: formatMatchResponse(doc) });
  })
);

// GET /api/matches/:id/balls?since=<seq>
matchesRouter.get(
  "/:id/balls",
  asyncHandler(async (req, res) => {
    const matchId = req.params.id;
    const exists = await Match.exists({ _id: matchId });
    if (!exists) {
      throw new HttpError(404, `Match '${matchId}' not found`);
    }

    const rawSince = req.query.since;
    let since = 0;
    if (typeof rawSince === "string" && rawSince.trim() !== "") {
      const parsed = Number(rawSince);
      if (!Number.isInteger(parsed) || parsed < 0) {
        throw new HttpError(400, "Query param 'since' must be a non-negative integer");
      }
      since = parsed;
    }

    const balls = await Ball.find({ matchId, seq: { $gt: since } })
      .sort({ seq: 1 })
      .limit(1000)
      .lean();

    res.json({ balls });
  })
);

// POST /api/matches/:id/simulate — Admin Bearer only
matchesRouter.post(
  "/:id/simulate",
  requireAuth,
  requireRole("admin"),
  asyncHandler(async (req, res) => {
    const body = simulateSchema.parse(req.body ?? {}) ?? {};
    const count = body.count ?? 1;

    const hasOverride =
      body.runsOffBat !== undefined ||
      body.extraType !== undefined ||
      body.isWicket !== undefined;

    const deliveryOverride: DeliveryInput | undefined = hasOverride
      ? {
          runsOffBat: body.runsOffBat ?? 0,
          extraType: body.extraType ?? null,
          extraRuns: body.extraRuns,
          isWicket: body.isWicket ?? false,
          wicketType: body.wicketType ?? null,
        }
      : undefined;

    const { balls, match } = await simulateDeliveries(req.params.id, count, deliveryOverride);
    const lastBall = balls[balls.length - 1];

    res.status(200).json({
      ball: lastBall,
      balls,
      scoreboard: lastBall.scoreboardSnapshot,
      match: formatMatchResponse(match),
    });
  })
);