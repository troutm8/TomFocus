/**
 * Runs the whole app locally with sync: the built app (dist/), the same API functions Vercel runs,
 * and an in-memory Postgres (PGlite) instead of Neon. Data is lost when it stops.
 *
 *   npm run build && npm run serve:local      → http://localhost:4174, password "secret"
 *
 * The browser tests (e2e/) use it. With TOMFOCUS_TEST=1 it also offers /__test/reset to start
 * each test from an empty database. Never deployed: Vercel only runs the files in api/.
 */
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import * as backups from '../api/backups.js';
import * as login from '../api/login.js';
import * as logout from '../api/logout.js';
import * as session from '../api/session.js';
import * as sync from '../api/sync.js';
import { setDb } from '../api/_lib/db.js';

const PORT = Number(process.env.PORT ?? 4174);
const ROOT = process.cwd();
const DIST = join(ROOT, 'dist');
const TESTING = process.env.TOMFOCUS_TEST === '1';

process.env.APP_PASSWORD ??= 'secret';
process.env.DATABASE_URL ??= 'pglite://memory';

let pg: PGlite;
/** A fresh, empty database (a new query function too, so the API creates its tables again). */
function freshDatabase() {
  const db = new PGlite();
  pg = db;
  setDb(async (text, params = []) => (await db.query<Record<string, unknown>>(text, params)).rows);
}
freshDatabase();

type Handler = (r: Request) => Response | Promise<Response>;
const routes: Record<string, Record<string, Handler>> = {
  '/api/session': session as Record<string, Handler>,
  '/api/login': login as Record<string, Handler>,
  '/api/logout': logout as Record<string, Handler>,
  '/api/sync': sync as Record<string, Handler>,
  '/api/backups': backups as Record<string, Handler>,
};

// The same headers Vercel adds (from vercel.json), minus the HTTPS-only ones that break plain-http localhost.
const vercel = JSON.parse(readFileSync(join(ROOT, 'vercel.json'), 'utf8')) as {
  headers: { source: string; headers: { key: string; value: string }[] }[];
};
const SECURITY: Record<string, string> = Object.fromEntries(
  vercel.headers[0].headers
    .filter((h) => h.key !== 'Strict-Transport-Security')
    .map((h) => [h.key, h.value.replace(/;\s*upgrade-insecure-requests/, '')]),
);

const TYPES: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', `http://localhost:${PORT}`);
    if (TESTING && url.pathname === '/__test/reset') {
      await pg.close();
      freshDatabase();
      res.writeHead(200).end('ok');
      return;
    }
    if (TESTING && url.pathname === '/__test/end-sessions') {
      await pg.query('delete from sessions');
      res.writeHead(200).end('ok');
      return;
    }
    const route = routes[url.pathname];
    if (route) {
      const handler = route[req.method ?? 'GET'];
      if (!handler) {
        res.writeHead(405).end();
        return;
      }
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
      const out = await handler(
        new Request(url, {
          method: req.method,
          headers,
          body: req.method === 'GET' ? undefined : Buffer.concat(chunks),
        }),
      );
      res.writeHead(out.status, { ...SECURITY, ...Object.fromEntries(out.headers) });
      res.end(Buffer.from(await out.arrayBuffer()));
      return;
    }
    const path = normalize(url.pathname === '/' ? '/index.html' : url.pathname);
    let file = join(DIST, path);
    if (!file.startsWith(DIST)) file = join(DIST, 'index.html');
    let body: Buffer;
    try {
      body = await readFile(file);
    } catch {
      file = join(DIST, 'index.html');
      body = await readFile(file);
    }
    res.writeHead(200, { ...SECURITY, 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(body);
  } catch (err) {
    console.error(err);
    res.writeHead(500).end('Server error');
  }
}).listen(PORT, () => console.log(`TomFocus on http://localhost:${PORT} (password: ${process.env.APP_PASSWORD})`));
