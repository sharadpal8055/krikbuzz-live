import type { NextFunction, Request, Response, RequestHandler } from "express";
import jwt from "jsonwebtoken";
import { env } from "../config/env";
import type { UserRole } from "../models/User";
import { HttpError } from "./errorHandler";

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

export interface AuthRequest extends Request {
  user?: AuthUser;
}

interface TokenPayload {
  sub: string;
  email: string;
  name: string;
  role: UserRole;
}

export function signToken(user: AuthUser): string {
  const payload: TokenPayload = {
    sub: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
  };
  return jwt.sign(payload, env.JWT_SECRET, {
    expiresIn: env.JWT_EXPIRES_IN as jwt.SignOptions["expiresIn"],
  });
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) return null;
  const token = header.slice(7).trim();
  return token.length > 0 ? token : null;
}

export const requireAuth: RequestHandler = (
  req: AuthRequest,
  _res: Response,
  next: NextFunction
) => {
  const token = extractBearerToken(req);
  if (!token) {
    next(new HttpError(401, "Missing Bearer token"));
    return;
  }

  try {
    const decoded = jwt.verify(token, env.JWT_SECRET) as TokenPayload;
    req.user = {
      id: decoded.sub,
      email: decoded.email,
      name: decoded.name,
      role: decoded.role,
    };
    next();
  } catch {
    next(new HttpError(401, "Invalid or expired token"));
  }
};

export function requireRole(...allowedRoles: UserRole[]): RequestHandler {
  return (req: AuthRequest, _res: Response, next: NextFunction) => {
    if (!req.user) {
      next(new HttpError(401, "Authentication required"));
      return;
    }
    if (!allowedRoles.includes(req.user.role)) {
      next(new HttpError(403, "Forbidden: insufficient permissions"));
      return;
    }
    next();
  };
}