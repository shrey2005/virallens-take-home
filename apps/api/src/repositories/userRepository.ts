import type { DbQueryable } from "../db/pool.js";
import type { PublicUser, UserRecord } from "../types/auth.js";

interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  created_at: Date;
}

interface PublicUserRow {
  id: string;
  email: string;
  created_at: Date;
}

function toPublicUser(row: PublicUserRow): PublicUser {
  return {
    id: row.id,
    email: row.email,
    createdAt: row.created_at,
  };
}

/** Finds a user by normalized email including password hash for authentication. */
export async function findUserByEmail(
  db: DbQueryable,
  email: string,
): Promise<UserRecord | null> {
  const result = await db.query<UserRow>(
    `SELECT id, email, password_hash, created_at
     FROM users
     WHERE email = $1
     LIMIT 1`,
    [email],
  );

  const row = result.rows[0];
  if (!row) {
    return null;
  }

  return {
    id: row.id,
    email: row.email,
    passwordHash: row.password_hash,
    createdAt: row.created_at,
  };
}

/** Finds a user by authenticated user_id without returning password hashes. */
export async function findUserById(
  db: DbQueryable,
  userId: string,
): Promise<PublicUser | null> {
  const result = await db.query<PublicUserRow>(
    `SELECT id, email, created_at
     FROM users
     WHERE id = $1
     LIMIT 1`,
    [userId],
  );

  const row = result.rows[0];
  return row ? toPublicUser(row) : null;
}

/** Inserts a new user record and returns its public projection. */
export async function createUser(
  db: DbQueryable,
  input: { email: string; passwordHash: string },
): Promise<PublicUser> {
  const result = await db.query<PublicUserRow>(
    `INSERT INTO users (email, password_hash)
     VALUES ($1, $2)
     RETURNING id, email, created_at`,
    [input.email, input.passwordHash],
  );

  const row = result.rows[0];
  if (!row) {
    throw new Error("Failed to insert user record");
  }

  return toPublicUser(row);
}
