import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import {
  Router,
  type NextFunction,
  type Request,
  type RequestHandler,
  type Response,
} from "express";
import multer from "multer";
import { z } from "zod";
import type { DbPool } from "../db/pool.js";
import { BadRequestError, PayloadTooLargeError } from "../errors.js";
import { createRequireAuth } from "../middleware/requireAuth.js";
import {
  deleteDocument,
  getActiveDocuments,
  ingestDocument,
  removeFileIfExists,
} from "../services/documentService.js";
import type { EmbeddingProvider } from "../services/embeddingService.js";
import type { PdfExtractor } from "../services/pdfExtractor.js";

const uuidSchema = z.uuid("Invalid UUID");

const uploadBodySchema = z.object({
  replaceDocumentId: z.preprocess(
    (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
    z.uuid("Invalid replaceDocumentId").optional(),
  ),
  groupKey: z.preprocess(
    (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
    z.string().trim().min(1).max(200).optional(),
  ),
  group_key: z.preprocess(
    (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
    z.string().trim().min(1).max(200).optional(),
  ),
});

export interface DocumentsRouterDeps {
  db: DbPool;
  jwtSecret: string;
  uploadDir: string;
  maxUploadSizeBytes: number;
  pdfExtractor: PdfExtractor;
  embeddingProvider: EmbeddingProvider;
}

function sanitizeOriginalFilename(filename: string): string {
  const base = path.basename(filename).trim();
  return base.length > 0 ? base.slice(0, 255) : "document.pdf";
}

function createPdfUploadMiddleware(uploadDir: string, maxFileSizeBytes: number): RequestHandler {
  const resolvedUploadDir = path.resolve(uploadDir);
  mkdirSync(resolvedUploadDir, { recursive: true });

  const storage = multer.diskStorage({
    destination: (_req, _file, cb) => {
      mkdirSync(resolvedUploadDir, { recursive: true });
      cb(null, resolvedUploadDir);
    },
    filename: (req, _file, cb) => {
      const userId = req.user?.id ?? "anonymous";
      cb(null, `${userId}-${randomUUID()}.pdf`);
    },
  });

  const upload = multer({
    storage,
    limits: {
      fileSize: maxFileSizeBytes,
      files: 1,
    },
    fileFilter: (_req, file, cb) => {
      const isPdfMime = file.mimetype === "application/pdf";
      const isPdfExt = path.extname(file.originalname).toLowerCase() === ".pdf";
      if (!isPdfMime || !isPdfExt) {
        cb(new BadRequestError("Only PDF files are allowed"));
        return;
      }
      cb(null, true);
    },
  });

  const singleUpload = upload.single("file");

  return (req, res, next) => {
    singleUpload(req, res, (error: unknown) => {
      if (!error) {
        next();
        return;
      }
      if (error instanceof multer.MulterError) {
        if (error.code === "LIMIT_FILE_SIZE") {
          next(new PayloadTooLargeError("PDF exceeds maximum allowed file size"));
          return;
        }
        next(new BadRequestError(error.message));
        return;
      }
      next(error);
    });
  };
}

/** Creates authenticated document upload, listing, and deletion routes. */
export function createDocumentsRouter(deps: DocumentsRouterDeps): Router {
  const router = Router();
  const requireAuth = createRequireAuth(deps.jwtSecret);
  const uploadPdf = createPdfUploadMiddleware(deps.uploadDir, deps.maxUploadSizeBytes);

  router.post(
    "/",
    requireAuth,
    uploadPdf,
    async (req: Request, res: Response, next: NextFunction) => {
      const file = req.file;
      if (!file) {
        next(new BadRequestError("PDF file is required"));
        return;
      }

      try {
        const parsedBody = uploadBodySchema.safeParse(req.body);
        console.log("Parsed body:", parsedBody);
        if (!parsedBody.success) {
          await removeFileIfExists(file.path);
          throw new BadRequestError(
            parsedBody.error.issues[0]?.message ?? "Invalid document upload parameters",
          );
        }

        const originalFilename = sanitizeOriginalFilename(file.originalname);
        const groupKey =
          parsedBody.data.groupKey ?? parsedBody.data.group_key ?? originalFilename;
        console.log({ originalFilename, groupKey });
        const document = await ingestDocument(
          {
            db: deps.db,
            uploadDir: deps.uploadDir,
            pdfExtractor: deps.pdfExtractor,
            embeddingProvider: deps.embeddingProvider,
          },
          {
            userId: req.user!.id,
            originalFilename,
            storedFileName: file.filename,
            storedFilePath: file.path,
            groupKey,
            replaceDocumentId: parsedBody.data.replaceDocumentId,
          },
        );
        console.log("Document ingested:", document);
        res.status(201).json({ document });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get("/", requireAuth, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const documents = await getActiveDocuments(deps.db, req.user!.id);
      res.status(200).json({ documents });
    } catch (error) {
      next(error);
    }
  });

  router.delete("/:id", requireAuth, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsedId = uuidSchema.safeParse(req.params.id);
      if (!parsedId.success) {
        throw new BadRequestError("Invalid document ID");
      }

      await deleteDocument(
        {
          db: deps.db,
          uploadDir: deps.uploadDir,
        },
        parsedId.data,
        req.user!.id,
      );

      res.status(200).json({ ok: true, id: parsedId.data });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
