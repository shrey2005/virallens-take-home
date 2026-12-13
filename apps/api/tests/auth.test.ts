import jwt from "jsonwebtoken";
import type { Pool } from "pg";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { loadServerConfig } from "../src/config/env.js";
import { runMigrations } from "../src/db/migrate.js";
import { createDbPool } from "../src/db/pool.js";
import { AUTH_COOKIE_NAME } from "../src/services/authService.js";

const TEST_EMAIL_PREFIX = "auth-int-test-";

function makeTestEmail(suffix: string): string {
  return `${TEST_EMAIL_PREFIX}${suffix}-${Date.now()}@example.com`;
}

function readSetCookie(headers: Record<string, unknown>): string {
  const header = headers["set-cookie"];
  if (Array.isArray(header)) {
    return header.join("; ");
  }
  return typeof header === "string" ? header : "";
}

describe("Auth API integration", () => {
  let pool: Pool;
  let jwtSecret: string;
  let app: ReturnType<typeof createApp>;

  beforeAll(async () => {
    const config = loadServerConfig();
    jwtSecret = config.jwtSecret;
    pool = createDbPool(config.databaseUrl);
    await runMigrations(pool);
    app = createApp({
      db: pool,
      jwtSecret,
      corsOrigin: config.corsOrigin,
      isProduction: false,
    });
  });

  beforeEach(async () => {
    await pool.query("DELETE FROM users WHERE email LIKE $1", [`${TEST_EMAIL_PREFIX}%`]);
  });

  afterAll(async () => {
    await pool.query("DELETE FROM users WHERE email LIKE $1", [`${TEST_EMAIL_PREFIX}%`]);
    await pool.end();
  });

  it("signs up a user with bcrypt hash, sets HTTP-only SameSite=Lax cookie, and authenticates /me", async () => {
    const email = makeTestEmail("signup");
    const password = "StrongPassword123!";
    const agent = request.agent(app);

    const signupRes = await agent
      .post("/api/auth/signup")
      .send({ email, password })
      .expect(201);

    expect(signupRes.body.user).toMatchObject({ email });
    expect(typeof signupRes.body.user.id).toBe("string");
    expect(signupRes.body.user.passwordHash).toBeUndefined();
    expect(signupRes.body.user.password_hash).toBeUndefined();

    const cookieStr = readSetCookie(signupRes.headers);
    expect(cookieStr).toContain(`${AUTH_COOKIE_NAME}=`);
    expect(cookieStr).toContain("HttpOnly");
    expect(cookieStr).toContain("SameSite=Lax");

    const dbUser = await pool.query<{ password_hash: string }>(
      "SELECT password_hash FROM users WHERE email = $1",
      [email],
    );
    expect(dbUser.rows[0]?.password_hash).toMatch(/^\$2[aby]\$/);
    expect(dbUser.rows[0]?.password_hash).not.toBe(password);

    const meRes = await agent.get("/api/auth/me").expect(200);
    expect(meRes.body.user).toMatchObject({
      id: signupRes.body.user.id,
      email,
    });
  });

  it("rejects duplicate signup with 409", async () => {
    const email = makeTestEmail("dup");
    const password = "StrongPassword123!";

    await request(app).post("/api/auth/signup").send({ email, password }).expect(201);
    await request(app).post("/api/auth/signup").send({ email, password }).expect(409);
  });

  it("logs in an existing user, accesses /me, and logs out", async () => {
    const email = makeTestEmail("login");
    const password = "StrongPassword123!";

    await request(app).post("/api/auth/signup").send({ email, password }).expect(201);

    const agent = request.agent(app);

    await agent
      .post("/api/auth/login")
      .send({ email, password: "WrongPassword!" })
      .expect(401);

    const loginRes = await agent
      .post("/api/auth/login")
      .send({ email, password })
      .expect(200);

    expect(loginRes.body.user).toMatchObject({ email });
    const loginCookieStr = readSetCookie(loginRes.headers);
    expect(loginCookieStr).toContain(`${AUTH_COOKIE_NAME}=`);
    expect(loginCookieStr).toContain("HttpOnly");
    expect(loginCookieStr).toContain("SameSite=Lax");

    const meRes = await agent.get("/api/auth/me").expect(200);
    expect(meRes.body.user).toMatchObject({
      id: loginRes.body.user.id,
      email,
    });

    await agent.post("/api/auth/logout").expect(200);
    await agent.get("/api/auth/me").expect(401);
  });

  it("returns 401 on /api/auth/me when cookie is missing or invalid", async () => {
    await request(app).get("/api/auth/me").expect(401);

    await request(app)
      .get("/api/auth/me")
      .set("Cookie", `${AUTH_COOKIE_NAME}=not-a-valid-jwt`)
      .expect(401);

    const forgedToken = jwt.sign({ email: "forged@example.com" }, "wrong-secret-key", {
      subject: "00000000-0000-0000-0000-000000000000",
      expiresIn: "1h",
    });

    await request(app)
      .get("/api/auth/me")
      .set("Cookie", `${AUTH_COOKIE_NAME}=${forgedToken}`)
      .expect(401);
  });
});
