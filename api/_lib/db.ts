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
