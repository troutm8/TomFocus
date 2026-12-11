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
import { checkUserPassword } from './_lib/users.js';

export async function POST(req: Request): Promise<Response> {
  if (!sameOrigin(req)) return json({ error: 'Bad origin' }, 403);
  /** name is optional: without it, the password is checked against APP_PASSWORD (the owner). */
  let body: { name?: unknown; password?: unknown };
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

  let userId: string | null = null;
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (name) {
    if (typeof body.password === 'string' && body.password.length <= 200) {
      userId = await checkUserPassword(q, name, body.password);
    }
  } else if (checkPassword(body.password)) {
    await ensureOwner(q);
    userId = OWNER_ID;
  }
  if (!userId) {
    // Slow down password guessing.
    await new Promise((r) => setTimeout(r, 800));
    return json({ error: name ? 'Wrong name or password' : 'Wrong password' }, 401);
  }
  await clearLoginAttempts(q, ip);
  const cookie = await createSession(q, userId, req);
  return json({ ok: true, user: { id: userId } }, 200, { 'set-cookie': cookie });
}
