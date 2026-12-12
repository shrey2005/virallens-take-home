import express, { type Express } from "express";
import { createHealthRouter } from "./routes/health.js";

/** Creates and configures the Express application instance. */
export function createApp(): Express {
  const app = express();

  app.use(express.json());
  app.use(createHealthRouter());

  return app;
}
