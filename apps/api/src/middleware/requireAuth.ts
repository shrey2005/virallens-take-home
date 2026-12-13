import type { RequestHandler } from "express";
import { AUTH_COOKIE_NAME, verifyAuthToken } from "../services/authService.js";

/** Verifies the HTTP-only auth cookie and attaches req.user = { id, email }. */
export function createRequireAuth(jwtSecret: string): RequestHandler {
  return (req, res, next) => {
    const cookies = req.cookies as Record<string, unknown> | undefined;
    const token = cookies?.[AUTH_COOKIE_NAME];

    if (typeof token !== "string" || token.length === 0) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    try {
      req.user = verifyAuthToken(jwtSecret, token);
      next();
    } catch {
      res.status(401).json({ error: "Unauthorized" });
    }
  };
}
