import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

const DEFAULT_MAX_UPLOAD_SIZE_BYTES = 10 * 1024 * 1024;

function loadEnvFile(): void {
  dotenv.config({ quiet: true });

  if (!process.env.DATABASE_URL || !process.env.JWT_SECRET) {
    const rootEnvPath = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      "../../../../.env",
    );
    if (existsSync(rootEnvPath)) {
      dotenv.config({ path: rootEnvPath, quiet: true });
    }
  }
}

export interface AppConfig {
  port: number;
  uploadDir: string;
  maxUploadSizeBytes: number;
  corsOrigin: string;
  databaseUrl: string;
  jwtSecret: string;
  isProduction: boolean;
  embeddingProvider?: string;
  embeddingApiKey?: string;
  geminiApiKey?: string;
  llamaCloudApiKey?: string;
  pythonBin?: string;
}

function optionalTrimmed(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : undefined;
}

/** Reads and validates server configuration from environment variables without logging secrets. */
export function loadServerConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  if (env === process.env) {
    loadEnvFile();
  }

  const rawPort = env.PORT ?? "4000";
  const port = Number.parseInt(rawPort, 10);

  if (Number.isNaN(port) || port <= 0) {
    throw new Error("Invalid PORT environment variable");
  }

  const rawMaxUpload = env.MAX_UPLOAD_SIZE_BYTES;
  const maxUploadSizeBytes = rawMaxUpload
    ? Number.parseInt(rawMaxUpload, 10)
    : DEFAULT_MAX_UPLOAD_SIZE_BYTES;
  if (Number.isNaN(maxUploadSizeBytes) || maxUploadSizeBytes <= 0) {
    throw new Error("Invalid MAX_UPLOAD_SIZE_BYTES environment variable");
  }

  const databaseUrl = env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    throw new Error("Missing required DATABASE_URL environment variable");
  }

  const jwtSecret = env.JWT_SECRET?.trim();
  if (!jwtSecret) {
    throw new Error("Missing required JWT_SECRET environment variable");
  }

  return {
    port,
    uploadDir: env.UPLOAD_DIR ?? "./uploads",
    maxUploadSizeBytes,
    corsOrigin: env.CORS_ORIGIN ?? "http://localhost:3000",
    databaseUrl,
    jwtSecret,
    isProduction: env.NODE_ENV === "production",
    embeddingProvider: optionalTrimmed(env.EMBEDDING_PROVIDER),
    embeddingApiKey: optionalTrimmed(env.EMBEDDING_API_KEY),
    geminiApiKey: optionalTrimmed(env.GEMINI_API_KEY),
    llamaCloudApiKey: optionalTrimmed(env.LLAMA_CLOUD_API_KEY),
    pythonBin: optionalTrimmed(env.PYTHON_BIN),
  };
}
