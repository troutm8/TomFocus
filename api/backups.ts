import { json, readSession, sameOrigin } from './_lib/auth.js';
import { BACKUP_REASONS, type BackupReason, createBackup, listBackups, readBackup } from './_lib/backups.js';
import { ensureSchema, getDb } from './_lib/db.js';

/** GET: the list of backups. GET ?id=N: that backup's data. */
export async function GET(req: Request): Promise<Response> {
  const q = getDb();
  await ensureSchema(q);
  const session = await readSession(q, req);
  if (!session) return json({ error: 'Not signed in' }, 401);
  const idParam = new URL(req.url).searchParams.get('id');
  if (idParam === null) return json({ backups: await listBackups(q, session.uid) });
  const id = Number(idParam);
  if (!Number.isSafeInteger(id) || id <= 0) return json({ error: 'Bad backup id' }, 400);
  const data = await readBackup(q, session.uid, id);
  return data ? json({ data }) : json({ error: 'No such backup' }, 404);
}

/** POST { reason }: backs up now (the app does this before replacing or restoring data). */
export async function POST(req: Request): Promise<Response> {
  if (!sameOrigin(req)) return json({ error: 'Bad origin' }, 403);
  const q = getDb();
  await ensureSchema(q);
  const session = await readSession(q, req);
  if (!session) return json({ error: 'Not signed in' }, 401);
  let reason: BackupReason = 'manual';
  try {
    const body = (await req.json()) as { reason?: unknown };
    if (BACKUP_REASONS.includes(body.reason as BackupReason)) reason = body.reason as BackupReason;
  } catch {
    // No body: a manual backup.
  }
  return json({ backup: await createBackup(q, session.uid, reason) });
}
