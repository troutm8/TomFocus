import { json, readSession } from './_lib/auth.js';
import { ensureSchema, getDb } from './_lib/db.js';

/** Tells the app whether sync is available and whether this browser is signed in. */
export async function GET(req: Request): Promise<Response> {
  const configured = !!process.env.DATABASE_URL && !!process.env.APP_PASSWORD;
  let session = null;
  if (configured) {
    const q = getDb();
    await ensureSchema(q);
    session = await readSession(q, req);
  }
  return json(
    { api: 'tomfocus', configured, authenticated: !!session, user: session ? { id: session.uid } : null },
    200,
    session?.renewedCookie ? { 'set-cookie': session.renewedCookie } : {},
  );
}
