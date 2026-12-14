import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import type { DbQueryable } from "../db/pool.js";
import { BadRequestError } from "../errors.js";
import { createRequireAuth } from "../middleware/requireAuth.js";
import type { ChatLlmClient } from "../services/geminiChatClient.js";
import { answerQuestion } from "../services/chatService.js";
import type { EmbeddingProvider } from "../services/embeddingService.js";

const chatBodySchema = z.object({
  question: z
    .string({ error: "Question is required" })
    .trim()
    .min(1, "Question is required")
    .max(4000, "Question is too long"),
});

export interface ChatRouterDeps {
  db: DbQueryable;
  jwtSecret: string;
  embeddingProvider: EmbeddingProvider;
  llmClient: ChatLlmClient;
  minSimilarity?: number;
}

/** Creates authenticated RAG chat routes under /api/chat. */
export function createChatRouter(deps: ChatRouterDeps): Router {
  const router = Router();
  const requireAuth = createRequireAuth(deps.jwtSecret);

  router.post("/", requireAuth, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = chatBodySchema.safeParse(req.body);
      if (!parsed.success) {
        throw new BadRequestError(parsed.error.issues[0]?.message ?? "Question is required");
      }

      const response = await answerQuestion(
        {
          db: deps.db,
          embeddingProvider: deps.embeddingProvider,
          llmClient: deps.llmClient,
          minSimilarity: deps.minSimilarity,
        },
        {
          userId: req.user!.id,
          question: parsed.data.question,
        },
      );

      res.status(200).json(response);
    } catch (error) {
      next(error);
    }
  });

  return router;
}
