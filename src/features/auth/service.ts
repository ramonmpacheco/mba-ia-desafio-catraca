import crypto from 'node:crypto';
import type { DbPool } from '../../db/pool.js';
import type { SessionUser, UserRole } from '../../types.js';
import { hashPassword, verifyPassword } from './password.js';

export const SESSION_COOKIE_NAME = 'catraca_session';
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 7;

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export function isValidEmail(email: string): boolean {
  return (
    email.length > 0 &&
    email.length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  );
}

export interface RegisterParticipantInput {
  name: string;
  email: string;
  password: string;
}

export type RegisterParticipantResult =
  | { ok: true; user: SessionUser }
  | {
      ok: false;
      code: 'INVALID_NAME' | 'INVALID_EMAIL' | 'INVALID_PASSWORD' | 'EMAIL_TAKEN';
      message: string;
    };

interface UserRow {
  id: string;
  name: string;
  email: string;
  password_hash: string;
  role: UserRole;
}

export async function registerParticipant(
  pool: DbPool,
  input: RegisterParticipantInput,
): Promise<RegisterParticipantResult> {
  const name = input.name.trim();
  const email = normalizeEmail(input.email);
  const password = input.password;

  if (!name) {
    return {
      ok: false,
      code: 'INVALID_NAME',
      message: 'Informe seu nome completo.',
    };
  }

  if (!isValidEmail(email)) {
    return {
      ok: false,
      code: 'INVALID_EMAIL',
      message: 'Informe um endereço de e-mail válido.',
    };
  }

  if (password.trim().length === 0) {
    return {
      ok: false,
      code: 'INVALID_PASSWORD',
      message: 'Informe uma senha válida.',
    };
  }

  const id = `usr_${crypto.randomBytes(8).toString('hex')}`;
  const passwordHash = await hashPassword(password);
  const role: UserRole = 'participant';

  try {
    await pool.query(
      `
        INSERT INTO users (id, name, email, password_hash, role)
        VALUES ($1, $2, $3, $4, $5)
      `,
      [id, name, email, passwordHash, role],
    );

    return {
      ok: true,
      user: { id, name, email, role },
    };
  } catch (err: unknown) {
    const pgCode = (err as { code?: string } | null)?.code;
    if (pgCode === '23505') {
      return {
        ok: false,
        code: 'EMAIL_TAKEN',
        message: 'Este e-mail já está cadastrado.',
      };
    }
    throw err;
  }
}

export async function authenticateUser(
  pool: DbPool,
  emailRaw: string,
  password: string,
): Promise<SessionUser | null> {
  const email = normalizeEmail(emailRaw);
  if (!email || !password) {
    return null;
  }

  const result = await pool.query<UserRow>(
    `
      SELECT id, name, email, password_hash, role
      FROM users
      WHERE email = $1
    `,
    [email],
  );

  const row = result.rows[0];
  if (!row) {
    return null;
  }

  const valid = await verifyPassword(password, row.password_hash);
  if (!valid) {
    return null;
  }

  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
  };
}

export async function createSession(
  pool: DbPool,
  userId: string,
): Promise<{ token: string; expiresAt: Date }> {
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + SESSION_MAX_AGE_SECONDS * 1000);

  await pool.query(
    `
      INSERT INTO sessions (token, user_id, expires_at)
      VALUES ($1, $2, $3)
    `,
    [token, userId, expiresAt],
  );

  return { token, expiresAt };
}

export async function getSessionUser(
  pool: DbPool,
  token: string,
): Promise<SessionUser | null> {
  if (!token || typeof token !== 'string') {
    return null;
  }

  const result = await pool.query<{
    id: string;
    name: string;
    email: string;
    role: UserRole;
  }>(
    `
      SELECT u.id, u.name, u.email, u.role
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.token = $1
        AND s.expires_at > NOW()
    `,
    [token],
  );

  return result.rows[0] ?? null;
}

export async function deleteSession(pool: DbPool, token: string): Promise<void> {
  if (!token || typeof token !== 'string') {
    return;
  }

  await pool.query('DELETE FROM sessions WHERE token = $1', [token]);
}
