import { Router, type Request, type Response } from "express";

/** Health-check router for readiness and liveness probes. */
export function createHealthRouter(): Router {
  const router = Router();

  router.get("/health", (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  return router;
}
