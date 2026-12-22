import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { User, toSafeUser } from "../models/User";
import { asyncHandler, HttpError } from "../middleware/errorHandler";
import { requireAuth, signToken, type AuthRequest } from "../middleware/auth";

export const authRouter = Router();

const signupSchema = z.object({
  email: z.string().trim().email("Valid email is required"),
  password: z.string().min(6, "Password must be at least 6 characters").max(128),
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(60),
});

const loginSchema = z.object({
  email: z.string().trim().email("Valid email is required"),
  password: z.string().min(1, "Password is required"),
});

// POST /api/auth/signup — always creates role="fan" regardless of request body
authRouter.post(
  "/signup",
  asyncHandler(async (req, res) => {
    const { email, password, name } = signupSchema.parse(req.body);
    const normalizedEmail = email.toLowerCase();

    const existing = await User.findOne({ email: normalizedEmail }).lean();
    if (existing) {
      throw new HttpError(409, "An account with this email already exists");
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const created = await User.create({
      email: normalizedEmail,
      name,
      passwordHash,
      role: "fan", // Server-enforced: client can never self-assign admin
    });

    const user = toSafeUser(created);
    const token = signToken(user);
    res.status(201).json({ token, user });
  })
);

// POST /api/auth/login
authRouter.post(
  "/login",
  asyncHandler(async (req, res) => {
    const { email, password } = loginSchema.parse(req.body);
    const normalizedEmail = email.toLowerCase();

    const doc = await User.findOne({ email: normalizedEmail }).select("+passwordHash");
    if (!doc) {
      throw new HttpError(401, "Invalid email or password");
    }

    const isMatch = await bcrypt.compare(password, doc.passwordHash);
    if (!isMatch) {
      throw new HttpError(401, "Invalid email or password");
    }

    const user = toSafeUser(doc);
    const token = signToken(user);
    res.status(200).json({ token, user });
  })
);

// GET /api/auth/me — convenience endpoint for frontend session restore
authRouter.get(
  "/me",
  requireAuth,
  (req: AuthRequest, res) => {
    res.json({ user: req.user });
  }
);