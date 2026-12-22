import type { NextFunction, Request, Response, RequestHandler } from "express";
import type { AuthRequest } from "./auth";

interface LimiterOptions {
  windowMs: number;
  maxRequests: number;
  keyFn: (req: Request) => string;
  message?: string;
}

export function createSlidingWindowLimiter(options: LimiterOptions): RequestHandler {
  const buckets = new Map<string, number[]>();

  // Periodically evict expired entries so memory stays bounded
  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [key, timestamps] of buckets) {
      const fresh = timestamps.filter((ts) => now - ts < options.windowMs);
      if (fresh.length === 0) {
        buckets.delete(key);
      } else {
        buckets.set(key, fresh);
      }
    }
  }, Math.max(options.windowMs * 6, 60_000));
  cleanup.unref();

  return (req: Request, res: Response, next: NextFunction) => {
    const key = options.keyFn(req);
    const now = Date.now();
    const recent = (buckets.get(key) ?? []).filter((ts) => now - ts < options.windowMs);

    if (recent.length >= options.maxRequests) {
      const oldestInWindow = recent[0];
      const retryAfterSec = Math.max(
        1,
        Math.ceil((options.windowMs - (now - oldestInWindow)) / 1000)
      );
      res.setHeader("Retry-After", String(retryAfterSec));
      res.status(429).json({
        error: options.message ?? "Rate limit exceeded. Please slow down.",
        retryAfterSec,
      });
      return;
    }

    recent.push(now);
    buckets.set(key, recent);
    next();
  };
}

export const chatRateLimiter = createSlidingWindowLimiter({
  windowMs: 10_000,
  maxRequests: 5,
  keyFn: (req) => {
    const authReq = req as AuthRequest;
    return `chat:${authReq.user?.id ?? req.ip ?? "anon"}`;
  },
  message: "Too many messages. Limit is 5 messages every 10 seconds.",
});