import type { ErrorRequestHandler } from "express";
import { AppError } from "../errors.js";

/** Central error handler that avoids leaking stack traces, cookies, headers, or secrets. */
export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof AppError) {
    res.status(err.statusCode).json({ error: err.message });
    return;
  }

  console.error("Unhandled request error", err);
  res.status(500).json({ error: "Internal server error" });
};
