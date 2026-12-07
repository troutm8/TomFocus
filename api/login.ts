import { checkPassword, isSecure, json, makeSessionCookie, sameOrigin } from './_lib/auth.js';
import { OWNER_ID, ensureOwner, ensureSchema, getDb } from './_lib/db.js';

export async function POST(req: Request): Promise<Response> {
  if (!sameOrigin(req)) return json({ error: 'Bad origin' }, 403);
  let body: { password?: unknown };
  try {
    body = await req.json();
  } catch {
    return json({ error: 'Bad request' }, 400);
  }
  if (!checkPassword(body.password)) {
    // Slow down password guessing.
    await new Promise((r) => setTimeout(r, 800));
    return json({ error: 'Wrong password' }, 401);
  }
  const q = getDb();
  await ensureSchema(q);
  await ensureOwner(q);
  return json(
    { ok: true, user: { id: OWNER_ID } },
    200,
    { 'set-cookie': makeSessionCookie(OWNER_ID, isSecure(req)) },
  );
}
