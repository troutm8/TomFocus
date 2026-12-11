import { clearSessionCookie, endSessions, json, readSession, sameOrigin } from './_lib/auth.js';
import { ensureSchema, getDb } from './_lib/db.js';

/** Body: { everywhere?: boolean }. Ends this browser's session, or every session for this user. */
export async function POST(req: Request): Promise<Response> {
  if (!sameOrigin(req)) return json({ error: 'Bad origin' }, 403);
  let everywhere = false;
  try {
    everywhere = !!((await req.json()) as { everywhere?: unknown })?.everywhere;
  } catch {
    // No body: sign out this browser only.
  }
  const q = getDb();
  await ensureSchema(q);
  const session = await readSession(q, req);
  if (session) await endSessions(q, session, everywhere);
  else if (everywhere) return json({ error: 'Not signed in' }, 401, { 'set-cookie': clearSessionCookie() });
  return json({ ok: true }, 200, { 'set-cookie': clearSessionCookie() });
}
