import { PGlite } from '@electric-sql/pglite';
import { beforeEach, describe, expect, it } from 'vitest';
import { clearSessionCookie, makeSessionCookie, readSession } from './auth.js';
import { OWNER_ID, ensureOwner, ensureSchema, type Query } from './db.js';
import { pullChanges, pushChanges, validateChanges } from './sync.js';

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

describe('sessions', () => {
  it('round-trips a signed cookie and rejects tampering', () => {
    process.env.APP_PASSWORD = 'test-pass';
    const cookie = makeSessionCookie('owner', true).split(';')[0];
    const req = (c: string) => new Request('https://x.test/api/session', { headers: { cookie: c } });
    expect(readSession(req(cookie))?.uid).toBe('owner');
    expect(readSession(req(cookie.replace(/.$/, (ch) => (ch === 'A' ? 'B' : 'A'))))).toBeNull();
    expect(readSession(req(clearSessionCookie().split(';')[0]))).toBeNull();
    process.env.APP_PASSWORD = 'changed';
    expect(readSession(req(cookie))).toBeNull();
  });
});
