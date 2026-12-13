import { Router, type CookieOptions, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import type { DbQueryable } from "../db/pool.js";
import { BadRequestError } from "../errors.js";
import { createRequireAuth } from "../middleware/requireAuth.js";
import { AUTH_COOKIE_NAME, getCurrentUser, login, signup } from "../services/authService.js";

const COOKIE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

const credentialsSchema = z.object({
  email: z.email("Valid email is required"),
  password: z.string().min(8, "Password must be at least 8 characters"),
});

const loginSchema = z.object({
  email: z.email("Valid email is required"),
  password: z.string().min(1, "Password is required"),
});

export interface AuthRouterDeps {
  db: DbQueryable;
  jwtSecret: string;
  isProduction: boolean;
}

function buildCookieOptions(isProduction: boolean): CookieOptions {
  return {
    httpOnly: true,
    sameSite: "lax",
    secure: isProduction,
    path: "/",
    maxAge: COOKIE_MAX_AGE_MS,
  };
}

function parseBody<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    const message = parsed.error.issues[0]?.message ?? "Invalid request body";
    throw new BadRequestError(message);
  }
  return parsed.data;
}

/** Creates auth routes for signup, login, logout, and current-user lookup. */
export function createAuthRouter(deps: AuthRouterDeps): Router {
  const router = Router();
  const requireAuth = createRequireAuth(deps.jwtSecret);
  const cookieOptions = buildCookieOptions(deps.isProduction);

  router.post("/signup", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const input = parseBody(credentialsSchema, req.body);
      const { user, token } = await signup(deps.db, deps.jwtSecret, input);
      res.cookie(AUTH_COOKIE_NAME, token, cookieOptions);
      res.status(201).json({ user });
    } catch (error) {
      next(error);
    }
  });

  router.post("/login", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const input = parseBody(loginSchema, req.body);
      const { user, token } = await login(deps.db, deps.jwtSecret, input);
      res.cookie(AUTH_COOKIE_NAME, token, cookieOptions);
      res.status(200).json({ user });
    } catch (error) {
      next(error);
    }
  });

  router.post("/logout", (_req: Request, res: Response) => {
    res.clearCookie(AUTH_COOKIE_NAME, {
      httpOnly: true,
      sameSite: "lax",
      secure: deps.isProduction,
      path: "/",
    });
    res.status(200).json({ ok: true });
  });

  router.get("/me", requireAuth, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = await getCurrentUser(deps.db, req.user!.id);
      res.status(200).json({ user });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
