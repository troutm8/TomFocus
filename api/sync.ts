import { json, readSession, sameOrigin } from './_lib/auth.js';
import { maybeDailyBackup } from './_lib/backups.js';
import { ensureSchema, getDb } from './_lib/db.js';
import { pullChanges, pushChanges, validateChanges } from './_lib/sync.js';

/**
 * Body: { changes: Change[], since: number | null }
 * Saves the changes, then returns records changed after `since` (unless since is null).
 */
export async function POST(req: Request): Promise<Response> {
  if (!sameOrigin(req)) return json({ error: 'Bad origin' }, 403);
  const q = getDb();
  await ensureSchema(q);
  const session = await readSession(q, req);
  if (!session) return json({ error: 'Not signed in' }, 401);
  const extra: Record<string, string> = session.renewedCookie ? { 'set-cookie': session.renewedCookie } : {};

  let body: { changes?: unknown; since?: unknown };
  let changes;
  try {
    body = await req.json();
    changes = validateChanges(body.changes ?? []);
  } catch (err) {
    return json({ error: (err as Error).message || 'Bad request' }, 400);
  }

  // Before saving, so the day's backup shows things as they were before the day's first change.
  try {
    await maybeDailyBackup(q, session.uid);
  } catch (err) {
    // A failed backup must never stop syncing; the next sync tries again.
    console.error('Daily backup failed', err);
  }
  await pushChanges(q, session.uid, changes);
  if (body.since === null || body.since === undefined) {
    return json({ changes: [], cursor: null, hasMore: false }, 200, extra);
  }
  const since = Number(body.since);
  if (!Number.isFinite(since) || since < 0) return json({ error: 'Bad cursor' }, 400);
  return json(await pullChanges(q, session.uid, since), 200, extra);
}
