import { Router } from "express";
import { Types } from "mongoose";
import { z } from "zod";
import { ChatMessage, Match } from "../models";
import { asyncHandler, HttpError } from "../middleware/errorHandler";
import { requireAuth, type AuthRequest } from "../middleware/auth";
import { chatRateLimiter } from "../middleware/rateLimit";
import { broadcastEvent } from "../ws/hub";

export const chatRouter = Router();

const chatBodySchema = z.object({
  text: z
    .string()
    .trim()
    .min(1, "Message cannot be empty")
    .max(400, "Message must be 400 characters or fewer"),
});

// Initial fast local abuse filter (upgraded with LLM moderation on Day 4)
const BLOCKED_PATTERNS: RegExp[] = [
  /\b(fuck|fucking|fucker|shit|bitch|asshole|bastard|dickhead|motherfucker|slut|whore|cunt)\b/i,
  /\b(kill yourself|kys|die idiot|i will kill you|murder you)\b/i,
  /\b(madarchod|behenchod|bhosdike|chutiya|gaandu|harami|randi|lodu)\b/i,
  /\b(mc|bc)\b/i,
];

function normalizeForModeration(input: string): string {
  return input
    .toLowerCase()
    .replace(/[@]/g, "a")
    .replace(/[1!]/g, "i")
    .replace(/[0]/g, "o")
    .replace(/[3]/g, "e")
    .replace(/[$5]/g, "s")
    .replace(/[_\-*.]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function checkLocalAbuse(text: string): { allowed: boolean; reason?: string } {
  const rawLower = text.toLowerCase();
  const normalized = normalizeForModeration(text);

  for (const pattern of BLOCKED_PATTERNS) {
    if (pattern.test(rawLower) || pattern.test(normalized)) {
      return {
        allowed: false,
        reason: "Message contains abusive or unsafe language.",
      };
    }
  }
  return { allowed: true };
}

// GET /api/matches/:id/chat — latest 50 messages (oldest -> newest)
chatRouter.get(
  "/:id/chat",
  asyncHandler(async (req, res) => {
    const matchId = req.params.id;
    const exists = await Match.exists({ _id: matchId });
    if (!exists) {
      throw new HttpError(404, `Match '${matchId}' not found`);
    }

    const docs = await ChatMessage.find({ matchId })
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();

    const messages = docs.reverse().map((m) => ({
      id: String(m._id),
      matchId: m.matchId,
      userId: String(m.userId),
      userName: m.userName,
      text: m.text,
      createdAt: m.createdAt,
    }));

    res.json({ messages });
  })
);

// POST /api/matches/:id/chat — Bearer auth + 5/10s rate limit + moderation (422)
chatRouter.post(
  "/:id/chat",
  requireAuth,
  chatRateLimiter,
  asyncHandler(async (req: AuthRequest, res) => {
    const matchId = req.params.id;
    const { text } = chatBodySchema.parse(req.body);
    const user = req.user!;

    const exists = await Match.exists({ _id: matchId });
    if (!exists) {
      throw new HttpError(404, `Match '${matchId}' not found`);
    }

    const verdict = checkLocalAbuse(text);
    if (!verdict.allowed) {
      res.status(422).json({
        error: "Message blocked by moderation",
        reason: verdict.reason ?? "Abusive language is not allowed in fan chat.",
      });
      return;
    }

    const created = await ChatMessage.create({
      matchId,
      userId: new Types.ObjectId(user.id),
      userName: user.name,
      text,
      createdAt: new Date(),
    });

    const dto = {
      id: created._id.toString(),
      matchId: created.matchId,
      userId: created.userId.toString(),
      userName: created.userName,
      text: created.text,
      createdAt: created.createdAt.toISOString(),
    };

    broadcastEvent(matchId, "chat", { message: dto });
    res.status(201).json({ ...dto, message: dto });
  })
);