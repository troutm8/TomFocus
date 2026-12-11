/**
 * Family accounts (groundwork): each person signs in with a name and their own password.
 * Passwords are stored only as salted scrypt hashes, which are slow to guess even if the
 * database leaked. The original single password (APP_PASSWORD) still signs in the owner.
 */
import { randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from 'node:crypto';
import type { Query } from './db.js';

const scrypt = (password: string, salt: Buffer, keylen: number, opts: ScryptOptions) =>
  new Promise<Buffer>((resolve, reject) =>
    scryptCb(password, salt, keylen, opts, (err, key) => (err ? reject(err) : resolve(key))),
  );

/** About 100ms per check: harmless for signing in, very slow for guessing. */
const PARAMS = { N: 2 ** 15, r: 8, p: 1 };
const KEY_LEN = 32;
const MAX_MEM = 64 * 1024 * 1024;

export const MIN_PASSWORD_LENGTH = 10;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, KEY_LEN, { ...PARAMS, maxmem: MAX_MEM });
  return ['scrypt', PARAMS.N, PARAMS.r, PARAMS.p, salt.toString('base64url'), key.toString('base64url')].join('$');
}

export async function verifyPassword(stored: string, given: string): Promise<boolean> {
  const [alg, n, r, p, saltB64, keyB64] = stored.split('$');
  if (alg !== 'scrypt' || !saltB64 || !keyB64) return false;
  const expected = Buffer.from(keyB64, 'base64url');
  const key = await scrypt(given, Buffer.from(saltB64, 'base64url'), expected.length, {
    N: Number(n),
    r: Number(r),
    p: Number(p),
    maxmem: MAX_MEM,
  });
  return key.length === expected.length && timingSafeEqual(key, expected);
}

/** A hash of a random password, checked when the name is unknown so timing doesn't reveal valid names. */
let decoy: Promise<string> | null = null;

export const normalizeName = (name: string) => name.trim().toLowerCase();

/** Returns the user id if the name and password match an account. */
export async function checkUserPassword(q: Query, name: string, password: string): Promise<string | null> {
  const [row] = await q(`select id, password_hash from users where username = $1 and password_hash is not null`, [
    normalizeName(name),
  ]);
  if (!row) {
    decoy ??= hashPassword(randomBytes(16).toString('hex'));
    await verifyPassword(await decoy, password);
    return null;
  }
  return (await verifyPassword(row.password_hash as string, password)) ? (row.id as string) : null;
}

/** Creates an account, or changes an existing account's name and password. */
export async function setUserPassword(
  q: Query,
  userId: string,
  name: string,
  password: string,
  displayName = name,
): Promise<void> {
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`Passwords need at least ${MIN_PASSWORD_LENGTH} characters`);
  }
  const username = normalizeName(name);
  if (!/^[a-z0-9._-]{1,40}$/.test(username)) throw new Error('Names can use letters, numbers, dots and dashes');
  await q(
    `insert into users (id, username, name, password_hash) values ($1, $2, $3, $4)
     on conflict (id) do update set username = excluded.username, name = excluded.name,
       password_hash = excluded.password_hash`,
    [userId, username, displayName, await hashPassword(password)],
  );
}
