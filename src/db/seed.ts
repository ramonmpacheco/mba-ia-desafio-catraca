import type { DbPool } from './pool.js';
import type { UserRole } from '../types.js';
import { hashPassword } from '../features/auth/password.js';

export interface SeedAccount {
  id: string;
  name: string;
  email: string;
  password: string;
  role: UserRole;
}

export const SEED_ACCOUNTS: readonly SeedAccount[] = [
  {
    id: 'usr_org_a',
    name: 'Organizador A',
    email: 'org.a@catraca.local',
    password: 'OrgA@123',
    role: 'organizer',
  },
  {
    id: 'usr_org_b',
    name: 'Organizador B',
    email: 'org.b@catraca.local',
    password: 'OrgB@123',
    role: 'organizer',
  },
  {
    id: 'usr_part_seed',
    name: 'Participante Seed',
    email: 'participante@catraca.local',
    password: 'Part@123',
    role: 'participant',
  },
];

export async function runSeed(pool: DbPool): Promise<void> {
  for (const account of SEED_ACCOUNTS) {
    const passwordHash = await hashPassword(account.password);
    await pool.query(
      `
        INSERT INTO users (id, name, email, password_hash, role)
        VALUES ($1, $2, $3, $4, $5)
        ON CONFLICT (email) DO UPDATE
        SET name = EXCLUDED.name,
            password_hash = EXCLUDED.password_hash,
            role = EXCLUDED.role
      `,
      [account.id, account.name, account.email.trim().toLowerCase(), passwordHash, account.role],
    );
  }

  await pool.query(`
    INSERT INTO schema_meta (key, updated_at)
    VALUES ('seed_f01_auth', NOW())
    ON CONFLICT (key) DO UPDATE SET updated_at = NOW()
  `);
}
