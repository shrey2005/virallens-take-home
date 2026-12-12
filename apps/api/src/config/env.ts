import dotenv from "dotenv";

dotenv.config();

export interface AppConfig {
  port: number;
  uploadDir: string;
}

/** Reads non-secret server configuration from environment variables. */
export function loadServerConfig(): AppConfig {
  const rawPort = process.env.PORT ?? "4000";
  const port = Number.parseInt(rawPort, 10);

  if (Number.isNaN(port) || port <= 0) {
    throw new Error("Invalid PORT environment variable");
  }

  return {
    port,
    uploadDir: process.env.UPLOAD_DIR ?? "./uploads",
  };
}
