import type { Query } from './db.js';

export const KINDS = ['tasks', 'projects', 'folders', 'tags'] as const;
export type Kind = (typeof KINDS)[number];

export interface Change {
  kind: Kind;
  id: string;
  /** The full record, or null when deleted. */
  data: Record<string, unknown> | null;
  deleted: boolean;
  /** Client time (ms) of the edit. The newest edit of a record wins. */
  updatedAt: number;
}

export interface RemoteChange extends Change {
  rev: number;
}

export const MAX_PUSH = 1000;
export const PULL_LIMIT = 1000;
/** Largest single record (a task with a very long note is still far below this). */
export const MAX_RECORD_BYTES = 256 * 1024;
/** Edits dated further ahead than this (a device with a wrong clock) are treated as made now. */
export const MAX_CLOCK_AHEAD_MS = 5 * 60_000;

export function validateChanges(input: unknown, now = Date.now()): Change[] {
  if (!Array.isArray(input)) throw new Error('changes must be an array');
  if (input.length > MAX_PUSH) throw new Error(`at most ${MAX_PUSH} changes per request`);
  const seen = new Map<string, Change>();
  for (const raw of input) {
    const c = raw as Partial<Change>;
    if (!c || !KINDS.includes(c.kind as Kind)) throw new Error('bad kind');
    if (typeof c.id !== 'string' || !c.id || c.id.length > 200) throw new Error('bad id');
    if (typeof c.updatedAt !== 'number' || !Number.isFinite(c.updatedAt)) throw new Error('bad updatedAt');
    const deleted = !!c.deleted;
    if (!deleted && (typeof c.data !== 'object' || c.data === null || Array.isArray(c.data))) {
      throw new Error('missing data');
    }
    if (!deleted && JSON.stringify(c.data).length > MAX_RECORD_BYTES) {
      throw new Error(`A record is too large to sync (over ${MAX_RECORD_BYTES / 1024} KB). Shorten its note.`);
    }
    const change: Change = {
      kind: c.kind as Kind,
      id: c.id,
      data: deleted ? null : (c.data as Record<string, unknown>),
      deleted,
      // Otherwise a device whose clock runs ahead would win every conflict, even against newer edits.
      updatedAt: Math.min(Math.trunc(c.updatedAt), now + MAX_CLOCK_AHEAD_MS),
    };
    // One row per record per statement: keep the newest if a client sends duplicates.
    const key = `${change.kind}:${change.id}`;
    const prev = seen.get(key);
    if (!prev || prev.updatedAt <= change.updatedAt) seen.set(key, change);
  }
  return [...seen.values()];
}

/** Saves changes in one statement; an incoming change only wins if it is at least as new. */
export async function pushChanges(q: Query, userId: string, changes: Change[]): Promise<void> {
  if (!changes.length) return;
  await q(
    `insert into items (user_id, kind, id, data, deleted, updated_at)
     select $1, t.kind, t.id, t.data::jsonb, t.deleted, t.updated_at
     from unnest($2::text[], $3::text[], $4::text[], $5::boolean[], $6::bigint[])
       as t(kind, id, data, deleted, updated_at)
     on conflict (user_id, kind, id) do update
       set data = excluded.data,
           deleted = excluded.deleted,
           updated_at = excluded.updated_at,
           rev = nextval('item_rev')
       where items.updated_at <= excluded.updated_at`,
    [
      userId,
      changes.map((c) => c.kind),
      changes.map((c) => c.id),
      changes.map((c) => (c.deleted ? null : JSON.stringify(c.data))),
      changes.map((c) => c.deleted),
      changes.map((c) => String(c.updatedAt)),
    ],
  );
}

export async function pullChanges(
  q: Query,
  userId: string,
  since: number,
  limit = PULL_LIMIT,
): Promise<{ changes: RemoteChange[]; cursor: number; hasMore: boolean }> {
  const rows = await q(
    `select kind, id, data, deleted, updated_at, rev from items
     where user_id = $1 and rev > $2
     order by rev
     limit $3`,
    [userId, String(since), limit + 1],
  );
  const hasMore = rows.length > limit;
  const changes = rows.slice(0, limit).map((r) => ({
    kind: r.kind as Kind,
    id: r.id as string,
    data: (typeof r.data === 'string' ? JSON.parse(r.data) : r.data) as Record<string, unknown> | null,
    deleted: r.deleted as boolean,
    updatedAt: Number(r.updated_at),
    rev: Number(r.rev),
  }));
  const cursor = changes.length ? changes[changes.length - 1].rev : since;
  return { changes, cursor, hasMore };
}
