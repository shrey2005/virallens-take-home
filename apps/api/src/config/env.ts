import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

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
  corsOrigin: string;
  databaseUrl: string;
  jwtSecret: string;
  isProduction: boolean;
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
    corsOrigin: env.CORS_ORIGIN ?? "http://localhost:3000",
    databaseUrl,
    jwtSecret,
    isProduction: env.NODE_ENV === "production",
  };
}
