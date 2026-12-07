import { json, readSession } from './_lib/auth.js';

/** Tells the app whether sync is available and whether this browser is signed in. */
export function GET(req: Request): Response {
  const configured = !!process.env.DATABASE_URL && !!process.env.APP_PASSWORD;
  const session = configured ? readSession(req) : null;
  return json({
    api: 'tomfocus',
    configured,
    authenticated: !!session,
    user: session ? { id: session.uid } : null,
  });
}
