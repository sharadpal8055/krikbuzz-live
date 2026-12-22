import { Router } from "express";
import { z } from "zod";
import { asyncHandler, HttpError } from "../middleware/errorHandler";
import { createSlidingWindowLimiter } from "../middleware/rateLimit";
import { askTheMatch } from "../services/aiService";

export const askRouter = Router();

const askRateLimiter = createSlidingWindowLimiter({
  windowMs: 60_000,
  maxRequests: 15,
  keyFn: (req) => `ask:${req.ip ?? "anon"}`,
  message: "Too many questions. Please wait a moment before asking again.",
});

const askSchema = z.object({
  question: z
    .string()
    .trim()
    .min(2, "Question must be at least 2 characters")
    .max(280, "Question must be 280 characters or fewer"),
});

// POST /api/matches/:id/ask
askRouter.post(
  "/:id/ask",
  askRateLimiter,
  asyncHandler(async (req, res) => {
    const matchId = req.params.id;
    const { question } = askSchema.parse(req.body);

    const result = await askTheMatch(matchId, question);
    if (!result) {
      throw new HttpError(404, `Match '${matchId}' not found`);
    }

    res.json({
      matchId,
      ...result,
    });
  })
);

const askAliasSchema = askSchema.extend({
  matchId: z.string().trim().min(1).optional(),
});

// POST /api/ask — convenience alias defaulting to matchId="demo"
export const askAliasRouter = Router();
askAliasRouter.post(
  "/",
  askRateLimiter,
  asyncHandler(async (req, res) => {
    const { question, matchId = "demo" } = askAliasSchema.parse(req.body);
    const result = await askTheMatch(matchId, question);
    if (!result) {
      throw new HttpError(404, `Match '${matchId}' not found`);
    }
    res.json({
      matchId,
      ...result,
    });
  })
);