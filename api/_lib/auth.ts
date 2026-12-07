import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

const COOKIE = 'tf_session';
const MAX_AGE_DAYS = 90;

export interface Session {
  uid: string;
  exp: number;
}

function secret(): string {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  const pw = process.env.APP_PASSWORD;
  if (!pw) throw new Error('APP_PASSWORD is not set');
  // Without a separate secret, changing the password signs everyone out, which is what we want.
  return createHash('sha256').update(`tomfocus-session:${pw}`).digest('hex');
}

function sign(payload: string): string {
  return createHmac('sha256', secret()).update(payload).digest('base64url');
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

export function makeSessionCookie(uid: string, secure: boolean): string {
  const payload = Buffer.from(JSON.stringify({ uid, exp: Date.now() + MAX_AGE_DAYS * 86_400_000 })).toString(
    'base64url',
  );
  const value = `${payload}.${sign(payload)}`;
  return [
    `${COOKIE}=${value}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${MAX_AGE_DAYS * 86_400}`,
    secure ? 'Secure' : '',
  ]
    .filter(Boolean)
    .join('; ');
}

export function clearSessionCookie(): string {
  return `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

export function readSession(req: Request): Session | null {
  const header = req.headers.get('cookie') ?? '';
  const raw = header
    .split(/;\s*/)
    .find((c) => c.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1);
  if (!raw) return null;
  const [payload, sig] = raw.split('.');
  if (!payload || !sig) return null;
  try {
    if (!sameString(sig, sign(payload))) return null;
    const s = JSON.parse(Buffer.from(payload, 'base64url').toString()) as Session;
    if (typeof s.uid !== 'string' || typeof s.exp !== 'number' || s.exp < Date.now()) return null;
    return s;
  } catch {
    return null;
  }
}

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
