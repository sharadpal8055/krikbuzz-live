import { Router } from "express";
import { Types } from "mongoose";
import { z } from "zod";
import { ChatMessage, Match } from "../models";
import { asyncHandler, HttpError } from "../middleware/errorHandler";
import { requireAuth, type AuthRequest } from "../middleware/auth";
import { chatRateLimiter } from "../middleware/rateLimit";
import { moderateChatMessage } from "../services/moderation";
import { broadcastEvent } from "../ws/hub";

export const chatRouter = Router();

const chatBodySchema = z.object({
  text: z
    .string()
    .trim()
    .min(1, "Message cannot be empty")
    .max(400, "Message must be 400 characters or fewer"),
});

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

    const verdict = await moderateChatMessage(text);
    if (!verdict.allowed) {
      res.status(422).json({
        error: "Message blocked by moderation",
        reason: verdict.reason,
        source: verdict.source,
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