import { gunzipSync, gzipSync } from 'node:zlib';
import type { Query } from './db.js';
import { KINDS, type Kind } from './sync.js';

/**
 * Snapshots of one user's data, kept in the database: one a day (made during sync), and one
 * just before an import replaces everything or a backup is restored. Stored as gzipped JSON.
 */
export type BackupReason = 'daily' | 'before-import' | 'before-restore' | 'manual';
export const BACKUP_REASONS: BackupReason[] = ['daily', 'before-import', 'before-restore', 'manual'];

export interface BackupInfo {
  id: number;
  createdAt: string;
  reason: BackupReason;
  counts: Record<Kind, number>;
}

/** Backups older than this are deleted, but the newest few are always kept. */
export const KEEP_DAYS = 30;
const KEEP_AT_LEAST = 5;
/** A new daily backup is made on the first sync after this long. */
const DAILY_HOURS = 20;

type Snapshot = Record<Kind, Record<string, unknown>>;

async function snapshot(q: Query, userId: string): Promise<{ data: Snapshot; counts: Record<Kind, number> }> {
  const data = Object.fromEntries(KINDS.map((k) => [k, {}])) as Snapshot;
  const rows = await q(`select kind, id, data from items where user_id = $1 and not deleted`, [userId]);
  for (const r of rows) {
    const kind = r.kind as Kind;
    if (!data[kind]) continue;
    data[kind][r.id as string] = typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
  }
  const counts = Object.fromEntries(KINDS.map((k) => [k, Object.keys(data[k]).length])) as Record<Kind, number>;
  return { data, counts };
}

const toInfo = (r: Record<string, unknown>): BackupInfo => ({
  id: Number(r.id),
  createdAt: new Date(r.created_at as string).toISOString(),
  reason: r.reason as BackupReason,
  counts: (typeof r.counts === 'string' ? JSON.parse(r.counts) : r.counts) as Record<Kind, number>,
});

/** Saves a snapshot of everything the user has now. Returns null if they have no data yet. */
export async function createBackup(q: Query, userId: string, reason: BackupReason): Promise<BackupInfo | null> {
  const { data, counts } = await snapshot(q, userId);
  if (Object.values(counts).every((n) => n === 0)) return null;
  const packed = gzipSync(JSON.stringify({ version: 1, ...data })).toString('base64');
  const [row] = await q(
    `insert into backups (user_id, reason, counts, data) values ($1, $2, $3::jsonb, $4)
     returning id, created_at, reason, counts`,
    [userId, reason, JSON.stringify(counts), packed],
  );
  await q(
    `delete from backups
     where user_id = $1 and created_at < now() - make_interval(days => $2::int)
       and id not in (select id from backups where user_id = $1 order by created_at desc limit $3)`,
    [userId, KEEP_DAYS, KEEP_AT_LEAST],
  );
  return toInfo(row);
}

/** Makes the day's backup if there isn't a recent one. Cheap to call on every sync. */
export async function maybeDailyBackup(q: Query, userId: string): Promise<void> {
  const recent = await q(
    `select 1 from backups where user_id = $1 and created_at > now() - make_interval(hours => $2::int) limit 1`,
    [userId, DAILY_HOURS],
  );
  if (!recent.length) await createBackup(q, userId, 'daily');
}

export async function listBackups(q: Query, userId: string): Promise<BackupInfo[]> {
  const rows = await q(
    `select id, created_at, reason, counts from backups where user_id = $1 order by created_at desc`,
    [userId],
  );
  return rows.map(toInfo);
}

/** The backed-up data, in TomFocus's own format. Only the owner's backups can be read. */
export async function readBackup(q: Query, userId: string, id: number): Promise<Record<string, unknown> | null> {
  const [row] = await q(`select data from backups where user_id = $1 and id = $2`, [userId, id]);
  if (!row) return null;
  return JSON.parse(gunzipSync(Buffer.from(row.data as string, 'base64')).toString('utf8'));
}
