import { PGlite } from '@electric-sql/pglite';
import { beforeEach, describe, expect, it } from 'vitest';
import * as backups from '../backups.js';
import * as login from '../login.js';
import * as logout from '../logout.js';
import * as session from '../session.js';
import * as sync from '../sync.js';
import { LOGIN_LIMITS, SESSION_DAYS, countLoginAttempt } from './auth.js';
import { OWNER_ID, ensureOwner, ensureSchema, setDb, type Query } from './db.js';
import { MAX_CLOCK_AHEAD_MS, MAX_RECORD_BYTES, pullChanges, pushChanges, validateChanges } from './sync.js';
import { hashPassword, setUserPassword, verifyPassword } from './users.js';

let q: Query;

beforeEach(async () => {
  const pg = new PGlite();
  q = async (text, params = []) => (await pg.query<Record<string, unknown>>(text, params)).rows;
  await ensureSchema(q);
  await ensureOwner(q);
});

const task = (id: string, title: string, updatedAt: number) => ({
  kind: 'tasks' as const,
  id,
  data: { id, title },
  deleted: false,
  updatedAt,
});

describe('sync storage', () => {
  it('starts empty and returns pushed records', async () => {
    expect((await pullChanges(q, OWNER_ID, 0)).changes).toEqual([]);
    await pushChanges(q, OWNER_ID, validateChanges([task('a', 'A', 1), task('b', 'B', 1)]));
    const r = await pullChanges(q, OWNER_ID, 0);
    expect(r.changes.map((c) => c.data?.title)).toEqual(['A', 'B']);
    expect(r.cursor).toBeGreaterThan(0);
    expect((await pullChanges(q, OWNER_ID, r.cursor)).changes).toEqual([]);
  });

  it('keeps the newest edit and ignores stale ones', async () => {
    await pushChanges(q, OWNER_ID, validateChanges([task('a', 'new', 200)]));
    const { cursor } = await pullChanges(q, OWNER_ID, 0);
    await pushChanges(q, OWNER_ID, validateChanges([task('a', 'old', 100)]));
    expect((await pullChanges(q, OWNER_ID, cursor)).changes).toEqual([]);
    const all = await pullChanges(q, OWNER_ID, 0);
    expect(all.changes[0].data?.title).toBe('new');
    await pushChanges(q, OWNER_ID, validateChanges([task('a', 'newer', 300)]));
    expect((await pullChanges(q, OWNER_ID, cursor)).changes[0].data?.title).toBe('newer');
  });

  it('records deletions as tombstones', async () => {
    await pushChanges(q, OWNER_ID, validateChanges([task('a', 'A', 1)]));
    await pushChanges(q, OWNER_ID, validateChanges([{ kind: 'tasks', id: 'a', data: null, deleted: true, updatedAt: 2 }]));
    const [c] = (await pullChanges(q, OWNER_ID, 0)).changes;
    expect(c).toMatchObject({ id: 'a', deleted: true, data: null });
  });

  it('pages through large pulls', async () => {
    await pushChanges(q, OWNER_ID, validateChanges(Array.from({ length: 25 }, (_, i) => task(`t${i}`, `T${i}`, 1))));
    const p1 = await pullChanges(q, OWNER_ID, 0, 10);
    expect(p1.changes).toHaveLength(10);
    expect(p1.hasMore).toBe(true);
    const p2 = await pullChanges(q, OWNER_ID, p1.cursor, 10);
    const p3 = await pullChanges(q, OWNER_ID, p2.cursor, 10);
    expect(p3.changes).toHaveLength(5);
    expect(p3.hasMore).toBe(false);
  });

  it('keeps each user’s data separate', async () => {
    await q(`insert into users (id, name) values ('kid', 'Kid')`);
    await pushChanges(q, OWNER_ID, validateChanges([task('a', 'mine', 1)]));
    expect((await pullChanges(q, 'kid', 0)).changes).toEqual([]);
  });

  it('rejects malformed changes and collapses duplicates', () => {
    expect(() => validateChanges([{ kind: 'nope', id: 'x', updatedAt: 1 }])).toThrow();
    expect(() => validateChanges([{ kind: 'tasks', id: 'x', updatedAt: 1 }])).toThrow();
    const r = validateChanges([task('a', 'one', 1), task('a', 'two', 2)]);
    expect(r).toHaveLength(1);
    expect(r[0].data?.title).toBe('two');
  });
});

describe('sign-in and sessions', () => {
  const BASE = 'https://tomfocus.test';
  const call = (
    handler: (r: Request) => Response | Promise<Response>,
    path: string,
    opts: { body?: unknown; cookie?: string; ip?: string } = {},
  ) =>
    handler(
      new Request(BASE + path, {
        method: opts.body === undefined ? 'GET' : 'POST',
        headers: {
          ...(opts.cookie ? { cookie: opts.cookie } : {}),
          'x-real-ip': opts.ip ?? '1.1.1.1',
          'content-type': 'application/json',
        },
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      }),
    );
  const cookieOf = (res: Response) => (res.headers.get('set-cookie') ?? '').split(';')[0];
  const signIn = async (ip?: string) => {
    const res = await call(login.POST, '/api/login', { body: { password: 'test-pass' }, ip });
    expect(res.status).toBe(200);
    return cookieOf(res);
  };
  const isSignedIn = async (cookie: string) =>
    ((await (await call(session.GET, '/api/session', { cookie })).json()) as { authenticated: boolean }).authenticated;

  beforeEach(() => {
    process.env.APP_PASSWORD = 'test-pass';
    process.env.DATABASE_URL = 'pglite://test';
    setDb(q);
  });

  it('signs in with the password and keeps only a hash of the token', async () => {
    const res = await call(login.POST, '/api/login', { body: { password: 'nope' } });
    expect(res.status).toBe(401);
    const cookie = await signIn();
    expect(cookie).toMatch(/^tf_session=[A-Za-z0-9_-]{43}$/);
    expect(await isSignedIn(cookie)).toBe(true);
    const [row] = await q(`select id from sessions`);
    expect(row.id).not.toContain(cookie.split('=')[1]);
  });

  it('rejects made-up, altered and old-style cookies', async () => {
    const cookie = await signIn();
    const altered = cookie.replace(/.$/, (ch) => (ch === 'A' ? 'B' : 'A'));
    expect(await isSignedIn(altered)).toBe(false);
    expect(await isSignedIn('tf_session=eyJ1aWQiOiJvd25lciJ9.c2ln')).toBe(false);
    const res = await call(sync.POST, '/api/sync', { body: { changes: [], since: 0 }, cookie: altered });
    expect(res.status).toBe(401);
  });

  it('signing out ends that session on the server', async () => {
    const cookie = await signIn();
    const other = await signIn();
    await call(logout.POST, '/api/logout', { body: {}, cookie });
    expect(await isSignedIn(cookie)).toBe(false);
    expect(await isSignedIn(other)).toBe(true);
  });

  it('"sign out everywhere" ends every session', async () => {
    const a = await signIn();
    const b = await signIn('2.2.2.2');
    await call(logout.POST, '/api/logout', { body: { everywhere: true }, cookie: a });
    expect(await isSignedIn(a)).toBe(false);
    expect(await isSignedIn(b)).toBe(false);
  });

  it('expired sessions stop working, and active ones are extended', async () => {
    const cookie = await signIn();
    await q(`update sessions set expires_at = now() + interval '10 days'`);
    const res = await call(session.GET, '/api/session', { cookie });
    expect(res.headers.get('set-cookie')).toContain(`Max-Age=${SESSION_DAYS * 86400}`);
    const [row] = await q(`select (expires_at > now() + interval '29 days') as extended from sessions`);
    expect(row.extended).toBe(true);
    // A session used recently isn't rewritten on every request.
    expect((await call(session.GET, '/api/session', { cookie })).headers.get('set-cookie')).toBeNull();
    await q(`update sessions set expires_at = now() - interval '1 minute'`);
    expect(await isSignedIn(cookie)).toBe(false);
  });

  it('locks out an address after too many attempts, even with the right password', async () => {
    const ipMax = LOGIN_LIMITS[0].max;
    for (let i = 0; i < ipMax; i++) expect(await countLoginAttempt(q, '9.9.9.9')).toBeNull();
    const res = await call(login.POST, '/api/login', { body: { password: 'test-pass' }, ip: '9.9.9.9' });
    expect(res.status).toBe(429);
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(((await res.json()) as { error: string }).error).toMatch(/Too many/);
    // Other addresses are unaffected.
    await signIn('8.8.8.8');
    // The window passes.
    await q(`update login_attempts set window_start = now() - interval '16 minutes'`);
    await signIn('9.9.9.9');
  });

  it('limits attempts across all addresses', async () => {
    const allMax = LOGIN_LIMITS[1].max;
    for (let i = 0; i < allMax; i++) await countLoginAttempt(q, `10.0.${Math.floor(i / 5)}.${i % 5}`);
    const res = await call(login.POST, '/api/login', { body: { password: 'test-pass' }, ip: '7.7.7.7' });
    expect(res.status).toBe(429);
  });

  it('a successful sign-in clears that address’s count', async () => {
    for (let i = 0; i < 5; i++) await countLoginAttempt(q, '1.1.1.1');
    await signIn('1.1.1.1');
    expect(await q(`select * from login_attempts where key = 'ip:1.1.1.1'`)).toEqual([]);
  });
});

describe('limits on incoming changes', () => {
  it('rejects oversized records', () => {
    const big = { kind: 'tasks', id: 'x', data: { note: 'a'.repeat(MAX_RECORD_BYTES) }, deleted: false, updatedAt: 1 };
    expect(() => validateChanges([big])).toThrow(/too large/);
  });

  it('treats edits dated in the future as made now', () => {
    const now = 1_000_000;
    const [c] = validateChanges([task('a', 'from a fast clock', now + 365 * 86_400_000)], now);
    expect(c.updatedAt).toBe(now + MAX_CLOCK_AHEAD_MS);
    const [d] = validateChanges([task('b', 'normal', now - 5)], now);
    expect(d.updatedAt).toBe(now - 5);
  });
});

describe('passwords', () => {
  it('stores salted hashes and checks them', async () => {
    const a = await hashPassword('correct horse battery');
    const b = await hashPassword('correct horse battery');
    expect(a).not.toContain('correct');
    expect(a).not.toBe(b);
    expect(await verifyPassword(a, 'correct horse battery')).toBe(true);
    expect(await verifyPassword(a, 'correct horse batterz')).toBe(false);
  });

  it('refuses short passwords and odd names', async () => {
    await expect(setUserPassword(q, 'kid', 'kid', 'short')).rejects.toThrow(/at least/);
    await expect(setUserPassword(q, 'kid', 'bad name!', 'long enough pass')).rejects.toThrow(/Names/);
  });
});

describe('separate accounts', () => {
  const BASE = 'https://tomfocus.test';
  const req = (path: string, opts: { body?: unknown; cookie?: string } = {}) =>
    new Request(BASE + path, {
      method: opts.body === undefined ? 'GET' : 'POST',
      headers: { 'content-type': 'application/json', 'x-real-ip': '5.5.5.5', ...(opts.cookie ? { cookie: opts.cookie } : {}) },
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    });
  const signIn = async (body: Record<string, string>) => {
    const res = await login.POST(req('/api/login', { body }));
    expect(res.status).toBe(200);
    return (res.headers.get('set-cookie') ?? '').split(';')[0];
  };
  const pull = async (cookie: string) =>
    ((await (await sync.POST(req('/api/sync', { body: { changes: [], since: 0 }, cookie }))).json()) as {
      changes: { id: string; data: { title: string } }[];
    }).changes;
  const push = (cookie: string, changes: unknown[]) =>
    sync.POST(req('/api/sync', { body: { changes, since: null }, cookie }));

  let owner: string;
  let kid: string;
  beforeEach(async () => {
    process.env.APP_PASSWORD = 'test-pass';
    setDb(q);
    await setUserPassword(q, 'u-kid', 'Kid', 'kids own password', 'Kid');
    owner = await signIn({ password: 'test-pass' });
    kid = await signIn({ name: 'kid', password: 'kids own password' });
  });

  it('signs in by name only with that person’s password', async () => {
    expect((await login.POST(req('/api/login', { body: { name: 'kid', password: 'test-pass' } }))).status).toBe(401);
    expect((await login.POST(req('/api/login', { body: { name: 'nobody', password: 'x' } }))).status).toBe(401);
    // Names are not case sensitive.
    await signIn({ name: '  KID ', password: 'kids own password' });
  });

  it('never shows one person’s records to another, even with the same ids', async () => {
    await push(owner, [task('a', 'owner secret', 1)]);
    expect(await pull(kid)).toEqual([]);
    await push(kid, [task('a', 'kid version', 999)]);
    expect((await pull(owner)).map((c) => c.data.title)).toEqual(['owner secret']);
    expect((await pull(kid)).map((c) => c.data.title)).toEqual(['kid version']);
  });

  it('keeps backups private', async () => {
    await push(owner, [task('a', 'owner secret', 1)]);
    const made = (await (await backups.POST(req('/api/backups', { body: { reason: 'manual' }, cookie: owner }))).json()) as {
      backup: { id: number };
    };
    const kidList = (await (await backups.GET(req('/api/backups', { cookie: kid }))).json()) as { backups: unknown[] };
    expect(kidList.backups).toEqual([]);
    expect((await backups.GET(req(`/api/backups?id=${made.backup.id}`, { cookie: kid }))).status).toBe(404);
    expect((await backups.GET(req(`/api/backups?id=${made.backup.id}`))).status).toBe(401);
  });

  it('"sign out everywhere" only signs out that person', async () => {
    await logout.POST(req('/api/logout', { body: { everywhere: true }, cookie: kid }));
    expect((await push(kid, [])).status).toBe(401);
    expect((await push(owner, [])).status).toBe(200);
  });
});

describe('backups', () => {
  it('makes one daily backup, from before the day’s first change, and restores it', async () => {
    await pushChanges(q, OWNER_ID, validateChanges([task('a', 'yesterday', 1)]));
    setDb(q);
    process.env.APP_PASSWORD = 'test-pass';
    const res = await login.POST(
      new Request('https://t.test/api/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-real-ip': '6.6.6.6' },
        body: JSON.stringify({ password: 'test-pass' }),
      }),
    );
    const cookie = (res.headers.get('set-cookie') ?? '').split(';')[0];
    const call = (path: string, body?: unknown) =>
      new Request('https://t.test' + path, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    await sync.POST(call('/api/sync', { changes: [task('a', 'oops, overwritten', 2)], since: null }));
    await sync.POST(call('/api/sync', { changes: [task('b', 'another', 3)], since: null }));
    const { backups: list } = (await (await backups.GET(call('/api/backups'))).json()) as {
      backups: { id: number; reason: string; counts: { tasks: number } }[];
    };
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ reason: 'daily', counts: { tasks: 1 } });
    const { data } = (await (await backups.GET(call(`/api/backups?id=${list[0].id}`))).json()) as {
      data: { tasks: Record<string, { title: string }> };
    };
    expect(data.tasks.a.title).toBe('yesterday');
  });

  it('deletes backups after 30 days but keeps the newest few', async () => {
    await pushChanges(q, OWNER_ID, validateChanges([task('a', 'x', 1)]));
    const { createBackup } = await import('./backups.js');
    for (let i = 0; i < 8; i++) await createBackup(q, OWNER_ID, 'manual');
    await q(`update backups set created_at = now() - interval '40 days'`);
    await createBackup(q, OWNER_ID, 'manual');
    const [{ n }] = await q(`select count(*)::int as n from backups`);
    expect(n).toBe(5);
  });
});
