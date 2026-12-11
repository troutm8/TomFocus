import {
  checkPassword,
  clearLoginAttempts,
  clientIp,
  countLoginAttempt,
  createSession,
  json,
  sameOrigin,
} from './_lib/auth.js';
import { OWNER_ID, ensureOwner, ensureSchema, getDb } from './_lib/db.js';

export async function POST(req: Request): Promise<Response> {
  if (!sameOrigin(req)) return json({ error: 'Bad origin' }, 403);
  let body: { password?: unknown };
  try {
    body = await req.json();
  } catch {
    return json({ error: 'Bad request' }, 400);
  }
  const q = getDb();
  await ensureSchema(q);

  const ip = clientIp(req);
  const wait = await countLoginAttempt(q, ip);
  if (wait !== null) {
    const minutes = Math.max(1, Math.ceil(wait / 60));
    return json(
      { error: `Too many sign-in attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.` },
      429,
      { 'retry-after': String(wait) },
    );
  }

  if (!checkPassword(body.password)) {
    // Slow down password guessing.
    await new Promise((r) => setTimeout(r, 800));
    return json({ error: 'Wrong password' }, 401);
  }
  await ensureOwner(q);
  await clearLoginAttempts(q, ip);
  const cookie = await createSession(q, OWNER_ID, req);
  return json({ ok: true, user: { id: OWNER_ID } }, 200, { 'set-cookie': cookie });
}
