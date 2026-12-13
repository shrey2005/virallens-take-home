import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import type { DbQueryable } from "../db/pool.js";
import { ConflictError, UnauthorizedError } from "../errors.js";
import { createUser, findUserByEmail, findUserById } from "../repositories/userRepository.js";
import type { AuthenticatedUser, PublicUser } from "../types/auth.js";

export const AUTH_COOKIE_NAME = "auth_token";
const BCRYPT_ROUNDS = 10;
const JWT_EXPIRES_IN = "7d";

export interface AuthResult {
  user: PublicUser;
  token: string;
}

interface JwtClaims {
  sub?: unknown;
  email?: unknown;
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function signAuthToken(user: AuthenticatedUser, jwtSecret: string): string {
  return jwt.sign({ email: user.email }, jwtSecret, {
    subject: user.id,
    expiresIn: JWT_EXPIRES_IN,
  });
}

function isPgUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "23505";
}

/** Registers a new user with a bcrypt password hash and issues a signed JWT. */
export async function signup(
  db: DbQueryable,
  jwtSecret: string,
  input: { email: string; password: string },
): Promise<AuthResult> {
  const email = normalizeEmail(input.email);
  const existing = await findUserByEmail(db, email);
  if (existing) {
    throw new ConflictError("Email is already registered");
  }

  const passwordHash = await bcrypt.hash(input.password, BCRYPT_ROUNDS);

  let user: PublicUser;
  try {
    user = await createUser(db, { email, passwordHash });
  } catch (error) {
    if (isPgUniqueViolation(error)) {
      throw new ConflictError("Email is already registered");
    }
    throw error;
  }

  const token = signAuthToken({ id: user.id, email: user.email }, jwtSecret);
  return { user, token };
}

/** Authenticates an existing user and issues a signed JWT. */
export async function login(
  db: DbQueryable,
  jwtSecret: string,
  input: { email: string; password: string },
): Promise<AuthResult> {
  const email = normalizeEmail(input.email);
  const record = await findUserByEmail(db, email);

  if (!record) {
    throw new UnauthorizedError("Invalid email or password");
  }

  const passwordMatches = await bcrypt.compare(input.password, record.passwordHash);
  if (!passwordMatches) {
    throw new UnauthorizedError("Invalid email or password");
  }

  const user: PublicUser = {
    id: record.id,
    email: record.email,
    createdAt: record.createdAt,
  };
  const token = signAuthToken({ id: user.id, email: user.email }, jwtSecret);
  return { user, token };
}

/** Verifies an auth JWT and extracts the authenticated user identity. */
export function verifyAuthToken(jwtSecret: string, token: string): AuthenticatedUser {
  try {
    const decoded = jwt.verify(token, jwtSecret) as JwtClaims;
    if (typeof decoded.sub !== "string" || typeof decoded.email !== "string") {
      throw new UnauthorizedError("Invalid authentication token");
    }
    return { id: decoded.sub, email: decoded.email };
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      throw error;
    }
    throw new UnauthorizedError("Invalid authentication token");
  }
}

/** Loads the currently authenticated user profile scoped strictly to userId. */
export async function getCurrentUser(db: DbQueryable, userId: string): Promise<PublicUser> {
  const user = await findUserById(db, userId);
  if (!user) {
    throw new UnauthorizedError("User not found");
  }
  return user;
}
