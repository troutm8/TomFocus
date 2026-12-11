import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Query } from './db.js';

const COOKIE = 'tf_session';

/** A session ends after this long without use; using it pushes the end date back. */
export const SESSION_DAYS = 30;
/** How often a session's end date is pushed back (so not every request writes to the database). */
const RENEW_AFTER_MS = 86_400_000;

export interface Session {
  /** sha256 of the cookie's token; the token itself is never stored. */
  id: string;
  uid: string;
  /** Set when the end date was pushed back: send this cookie so the browser keeps it longer too. */
  renewedCookie?: string;
}

function sameString(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}

export function checkPassword(given: unknown): boolean {
  const expected = process.env.APP_PASSWORD;
  if (!expected || typeof given !== 'string') return false;
  return sameString(given, expected);
}

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

function sessionCookie(token: string, secure: boolean): string {
  return [
    `${COOKIE}=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${SESSION_DAYS * 86_400}`,
    secure ? 'Secure' : '',
  ]
    .filter(Boolean)
    .join('; ');
}

export function clearSessionCookie(): string {
  return `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

function cookieToken(req: Request): string | null {
  const header = req.headers.get('cookie') ?? '';
  const raw = header
    .split(/;\s*/)
    .find((c) => c.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1);
  // Tokens are 43 base64url characters; anything else (including old-style cookies) is ignored.
  return raw && /^[A-Za-z0-9_-]{43}$/.test(raw) ? raw : null;
}

/** Starts a session: a random token goes in the cookie, and only its hash in the database. */
export async function createSession(q: Query, uid: string, req: Request): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  const agent = (req.headers.get('user-agent') ?? '').slice(0, 300);
  await q(
    `insert into sessions (id, user_id, expires_at, user_agent)
     values ($1, $2, now() + make_interval(days => $3::int), $4)`,
    [hashToken(token), uid, SESSION_DAYS, agent],
  );
  // Tidy up while we're here.
  await q(`delete from sessions where expires_at < now()`);
  return sessionCookie(token, isSecure(req));
}

/** Looks up the session in the request's cookie. Null if missing, expired or signed out. */
export async function readSession(q: Query, req: Request): Promise<Session | null> {
  const token = cookieToken(req);
  if (!token) return null;
  const id = hashToken(token);
  const rows = await q(
    `select user_id, (extract(epoch from expires_at) * 1000)::float8 as expires_ms
     from sessions where id = $1 and expires_at > now()`,
    [id],
  );
  if (!rows.length) return null;
  const session: Session = { id, uid: rows[0].user_id as string };
  const expiresMs = Number(rows[0].expires_ms);
  if (expiresMs - Date.now() < SESSION_DAYS * 86_400_000 - RENEW_AFTER_MS) {
    await q(
      `update sessions set expires_at = now() + make_interval(days => $2::int), last_used_at = now() where id = $1`,
      [id, SESSION_DAYS],
    );
    session.renewedCookie = sessionCookie(token, isSecure(req));
  }
  return session;
}

/** Ends one session (this device) or every session the user has (all devices). */
export async function endSessions(q: Query, session: Session, everywhere: boolean): Promise<void> {
  if (everywhere) await q(`delete from sessions where user_id = $1`, [session.uid]);
  else await q(`delete from sessions where id = $1`, [session.id]);
}

// ---------------- Limiting sign-in attempts ----------------

/** Per network address, and across all addresses (for guessing spread over many machines). */
export const LOGIN_LIMITS = [
  { scope: 'ip', max: 10, minutes: 15 },
  { scope: 'all', max: 100, minutes: 60 },
] as const;

export function clientIp(req: Request): string {
  // On Vercel these headers are set by Vercel itself, so a client can't fake them.
  const ip = req.headers.get('x-real-ip') ?? req.headers.get('x-forwarded-for')?.split(',')[0];
  return ip?.trim().slice(0, 64) || 'unknown';
}

/**
 * Counts this sign-in attempt and says whether it may go ahead. Attempts are counted before the
 * password is checked, so a burst of simultaneous guesses can't slip past the limit.
 * Returns null if allowed, or how many seconds until the next attempt is allowed.
 */
export async function countLoginAttempt(q: Query, ip: string): Promise<number | null> {
  let waitSeconds = 0;
  for (const limit of LOGIN_LIMITS) {
    const key = limit.scope === 'ip' ? `ip:${ip}` : 'all';
    const [row] = await q(
      `insert into login_attempts (key, attempts, window_start) values ($1, 1, now())
       on conflict (key) do update set
         attempts = case when login_attempts.window_start < now() - make_interval(mins => $2::int)
                         then 1 else login_attempts.attempts + 1 end,
         window_start = case when login_attempts.window_start < now() - make_interval(mins => $2::int)
                             then now() else login_attempts.window_start end
       returning attempts,
         extract(epoch from (window_start + make_interval(mins => $2::int) - now()))::float8 as remaining`,
      [key, limit.minutes],
    );
    if (Number(row.attempts) > limit.max) waitSeconds = Math.max(waitSeconds, Math.ceil(Number(row.remaining)));
  }
  return waitSeconds > 0 ? waitSeconds : null;
}

/** After a successful sign-in, this address starts with a clean slate. */
export async function clearLoginAttempts(q: Query, ip: string): Promise<void> {
  await q(`delete from login_attempts where key = $1 or window_start < now() - interval '1 day'`, [`ip:${ip}`]);
}

// ---------------- Responses ----------------

export function isSecure(req: Request): boolean {
  return new URL(req.url).protocol === 'https:' || req.headers.get('x-forwarded-proto') === 'https';
}

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers },
  });
}

/** Rejects cross-site POSTs (the session cookie is SameSite=Lax, this is a second check). */
export function sameOrigin(req: Request): boolean {
  const origin = req.headers.get('origin');
  if (!origin) return true;
  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? new URL(req.url).host;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}
