import { neon } from '@neondatabase/serverless';

/** Runs one SQL statement with $1-style parameters and returns the rows. */
export type Query = (text: string, params?: unknown[]) => Promise<Record<string, unknown>[]>;

let cached: Query | null = null;

/** Lets tests and local tools run the API against another Postgres (e.g. PGlite). */
export function setDb(q: Query): void {
  cached = q;
}

export function getDb(): Query {
  if (cached) return cached;
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  const sql = neon(url);
  cached = (text, params = []) => sql.query(text, params) as Promise<Record<string, unknown>[]>;
  return cached;
}

/**
 * Data model: every record (task, project, folder, tag) is stored as JSON in `items`,
 * owned by a user. `rev` comes from one global sequence and is the sync cursor.
 * Users get their own rows, so adding family members later needs no data changes.
 */
const SCHEMA = [
  `create table if not exists users (
     id text primary key,
     email text unique,
     name text,
     password_hash text,
     created_at timestamptz not null default now()
   )`,
  // Family accounts sign in by username (see users.ts).
  `alter table users add column if not exists username text unique`,
  `create sequence if not exists item_rev`,
  `create table if not exists items (
     user_id text not null references users(id) on delete cascade,
     kind text not null,
     id text not null,
     data jsonb,
     deleted boolean not null default false,
     updated_at bigint not null,
     rev bigint not null default nextval('item_rev'),
     primary key (user_id, kind, id)
   )`,
  `create index if not exists items_user_rev on items (user_id, rev)`,
  // Signed-in browsers. The id is a hash of the token in the cookie, so a database leak can't be used to sign in.
  `create table if not exists sessions (
     id text primary key,
     user_id text not null references users(id) on delete cascade,
     created_at timestamptz not null default now(),
     last_used_at timestamptz not null default now(),
     expires_at timestamptz not null,
     user_agent text
   )`,
  `create index if not exists sessions_user on sessions (user_id)`,
  // Daily snapshots of each user's data, plus one before any import or restore (see backups.ts).
  `create table if not exists backups (
     id bigserial primary key,
     user_id text not null references users(id) on delete cascade,
     created_at timestamptz not null default now(),
     reason text not null,
     counts jsonb not null,
     data text not null
   )`,
  `create index if not exists backups_user_time on backups (user_id, created_at)`,
  // Sign-in attempts per network address (and overall), to stop password guessing.
  `create table if not exists login_attempts (
     key text primary key,
     attempts integer not null,
     window_start timestamptz not null
   )`,
];

const ready = new WeakMap<Query, Promise<void>>();

/** Creates the tables on first use, once per server instance. */
export function ensureSchema(q: Query): Promise<void> {
  let p = ready.get(q);
  if (!p) {
    p = (async () => {
      for (const stmt of SCHEMA) await q(stmt);
    })();
    p.catch(() => ready.delete(q));
    ready.set(q, p);
  }
  return p;
}

/** The single account used while TomFocus is in one-password mode. */
export const OWNER_ID = 'owner';

export async function ensureOwner(q: Query): Promise<void> {
  await q(`insert into users (id, name) values ($1, 'Owner') on conflict (id) do nothing`, [OWNER_ID]);
}
