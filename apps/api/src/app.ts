import cookieParser from "cookie-parser";
import cors from "cors";
import express, { type Express } from "express";
import type { DbQueryable } from "./db/pool.js";
import { errorHandler } from "./middleware/errorHandler.js";
import { createAuthRouter } from "./routes/auth.js";
import { createHealthRouter } from "./routes/health.js";

export interface CreateAppOptions {
  db: DbQueryable;
  jwtSecret: string;
  corsOrigin: string;
  isProduction?: boolean;
}

/** Creates and configures the Express application instance. */
export function createApp(options: CreateAppOptions): Express {
  const app = express();

  app.use(
    cors({
      origin: options.corsOrigin,
      credentials: true,
    }),
  );
  app.use(express.json());
  app.use(cookieParser());

  app.use(createHealthRouter());
  app.use(
    "/api/auth",
    createAuthRouter({
      db: options.db,
      jwtSecret: options.jwtSecret,
      isProduction: options.isProduction ?? false,
    }),
  );

  app.use(errorHandler);

  return app;
}
