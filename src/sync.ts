/**
 * Background sync with the TomFocus API (Vercel functions + Neon Postgres).
 *
 * The app always reads and writes the local store first, so it is instant and works offline.
 * This module watches the store for changed records, sends them to /api/sync, and pulls down
 * records other devices changed. When the same record is edited in two places, the newest edit wins.
 *
 * When no API is reachable (e.g. `npm run dev`), the app runs in local-only mode.
 */
import { create } from 'zustand';
import { emptyData } from './ops';
import { pickData, useData } from './store';
import type { Data } from './types';

type Kind = 'tasks' | 'projects' | 'folders' | 'tags';
const KINDS: Kind[] = ['tasks', 'projects', 'folders', 'tags'];
const META_KEY = 'tomfocus-sync';
const PUSH_CHUNK = 500;
/** Keep each request well under Vercel's 4.5 MB body limit. */
const PUSH_BYTES = 1_500_000;

interface Pending {
  kind: Kind;
  id: string;
  deleted: boolean;
  updatedAt: number;
}

interface Meta {
  /** Last server revision seen; null until this browser has done its first full download. */
  cursor: number | null;
  pending: Record<string, Pending>;
}

interface RemoteChange {
  kind: Kind;
  id: string;
  data: Record<string, unknown> | null;
  deleted: boolean;
}

interface SyncResponse {
  changes: RemoteChange[];
  cursor: number | null;
  hasMore: boolean;
}

export type SyncMode =
  | 'checking' // asking the server whether sync is available
  | 'local' // no server: data stays in this browser
  | 'unconfigured' // server is missing DATABASE_URL or APP_PASSWORD
  | 'login'
  | 'syncing'
  | 'synced'
  | 'offline'
  | 'error';

interface SyncState {
  mode: SyncMode;
  /** True during the first download after signing in, so the UI can show a loading screen. */
  initialLoading: boolean;
  lastSyncedAt: number | null;
  error: string | null;
  pendingCount: number;
}

export const useSync = create<SyncState>(() => ({
  mode: 'checking',
  initialLoading: false,
  lastSyncedAt: null,
  error: null,
  pendingCount: 0,
}));

class AuthError extends Error {}

// ---------------- Local bookkeeping ----------------

function loadMeta(): Meta {
  try {
    const m = JSON.parse(localStorage.getItem(META_KEY) ?? 'null');
    if (m && typeof m === 'object') return { cursor: m.cursor ?? null, pending: m.pending ?? {} };
  } catch {
    // fall through
  }
  return { cursor: null, pending: {} };
}

let meta: Meta = loadMeta();

function saveMeta() {
  localStorage.setItem(META_KEY, JSON.stringify(meta));
  useSync.setState({ pendingCount: Object.keys(meta.pending).length });
}

let lastStamp = 0;
/** Strictly increasing timestamps, so two quick edits never tie. */
function stamp(): number {
  const now = Date.now();
  lastStamp = now > lastStamp ? now : lastStamp + 1;
  return lastStamp;
}

let applyingRemote = false;
let unsubscribe: (() => void) | null = null;

/** Records changed locally are found by object identity: ops only replace the records they change. */
function trackChanges() {
  if (unsubscribe) return;
  unsubscribe = useData.subscribe((next, prev) => {
    if (applyingRemote) return;
    let changed = false;
    for (const kind of KINDS) {
      const a = prev[kind] as Record<string, unknown>;
      const b = next[kind] as Record<string, unknown>;
      if (a === b) continue;
      for (const id in b) {
        if (a[id] !== b[id]) {
          meta.pending[`${kind}:${id}`] = { kind, id, deleted: false, updatedAt: stamp() };
          changed = true;
        }
      }
      for (const id in a) {
        if (!(id in b)) {
          meta.pending[`${kind}:${id}`] = { kind, id, deleted: true, updatedAt: stamp() };
          changed = true;
        }
      }
    }
    if (changed) {
      saveMeta();
      scheduleSync(1500);
    }
  });
}

function setDataQuietly(data: Data) {
  applyingRemote = true;
  try {
    useData.setState(pickData(data));
  } finally {
    applyingRemote = false;
  }
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

// ---------------- Network ----------------

async function api<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: 'same-origin',
    cache: 'no-store',
  });
  if (res.status === 401) throw new AuthError('Not signed in');
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error((data && data.error) || `Server error (${res.status})`);
  return data as T;
}

async function initialDownload() {
  useSync.setState({ initialLoading: true });
  const collected = emptyData();
  let cursor = 0;
  for (;;) {
    const r = await api<SyncResponse>('/api/sync', { changes: [], since: cursor });
    for (const c of r.changes) {
      const map = collected[c.kind] as Record<string, unknown>;
      if (c.deleted || !c.data) delete map[c.id];
      else map[c.id] = c.data;
    }
    cursor = r.cursor ?? cursor;
    if (!r.hasMore) break;
  }
  setDataQuietly(collected);
  meta = { cursor, pending: {} };
  saveMeta();
  useSync.setState({ initialLoading: false });
}

async function pushPending() {
  const entries = Object.values(meta.pending);
  if (!entries.length) return;
  const state = useData.getState();
  const changes = entries.map((p) => {
    const rec = (state[p.kind] as Record<string, unknown>)[p.id];
    const deleted = p.deleted || rec === undefined;
    return { kind: p.kind, id: p.id, deleted, data: deleted ? null : rec, updatedAt: p.updatedAt };
  });
  const chunks: (typeof changes)[] = [];
  let chunk: typeof changes = [];
  let bytes = 0;
  for (const c of changes) {
    const size = JSON.stringify(c).length;
    if (chunk.length && (chunk.length >= PUSH_CHUNK || bytes + size > PUSH_BYTES)) {
      chunks.push(chunk);
      chunk = [];
      bytes = 0;
    }
    chunk.push(c);
    bytes += size;
  }
  if (chunk.length) chunks.push(chunk);
  for (const chunk of chunks) {
    await api<SyncResponse>('/api/sync', { changes: chunk, since: null });
    for (const c of chunk) {
      const key = `${c.kind}:${c.id}`;
      // Only clear it if it wasn't edited again while the request was in flight.
      if (meta.pending[key]?.updatedAt === c.updatedAt) delete meta.pending[key];
    }
    saveMeta();
  }
}

function applyRemote(changes: RemoteChange[]) {
  if (!changes.length) return;
  const s = useData.getState();
  const next: Data = {
    version: 1,
    tasks: { ...s.tasks },
    projects: { ...s.projects },
    folders: { ...s.folders },
    tags: { ...s.tags },
  };
  let any = false;
  for (const c of changes) {
    if (meta.pending[`${c.kind}:${c.id}`]) continue; // a newer local edit is waiting to be sent
    const map = next[c.kind] as Record<string, unknown>;
    const cur = map[c.id];
    if (c.deleted || !c.data) {
      if (cur !== undefined) {
        delete map[c.id];
        any = true;
      }
    } else if (!deepEqual(cur, c.data)) {
      map[c.id] = c.data;
      any = true;
    }
  }
  if (any) setDataQuietly(next);
}

async function pullSince() {
  let cursor = meta.cursor ?? 0;
  for (;;) {
    const r = await api<SyncResponse>('/api/sync', { changes: [], since: cursor });
    applyRemote(r.changes);
    cursor = r.cursor ?? cursor;
    meta.cursor = cursor;
    saveMeta();
    if (!r.hasMore) break;
  }
}

// ---------------- Scheduling ----------------

let running: Promise<void> | null = null;
let again = false;
let timer: ReturnType<typeof setTimeout> | undefined;
let interval: ReturnType<typeof setInterval> | undefined;
let active = false;

export function syncNow(): Promise<void> {
  if (!active) return Promise.resolve();
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    try {
      do {
        again = false;
        useSync.setState({ mode: 'syncing' });
        if (meta.cursor === null) await initialDownload();
        else {
          await pushPending();
          await pullSince();
        }
      } while (again);
      useSync.setState({ mode: 'synced', lastSyncedAt: Date.now(), error: null });
    } catch (err) {
      useSync.setState({ initialLoading: false });
      if (err instanceof AuthError) {
        stop();
        signedOutByServer();
      } else if (err instanceof TypeError || !navigator.onLine) {
        useSync.setState({ mode: 'offline', error: null });
      } else {
        useSync.setState({ mode: 'error', error: (err as Error).message });
      }
    } finally {
      running = null;
    }
  })();
  return running;
}

function scheduleSync(ms: number) {
  if (!active) return;
  clearTimeout(timer);
  timer = setTimeout(() => void syncNow(), ms);
}

const onWake = () => void syncNow();
const onVisible = () => document.visibilityState === 'visible' && void syncNow();

function start() {
  active = true;
  trackChanges();
  clearInterval(interval);
  interval = setInterval(() => void syncNow(), 30_000);
  window.addEventListener('focus', onWake);
  window.addEventListener('online', onWake);
  document.addEventListener('visibilitychange', onVisible);
  void syncNow();
}

function stop() {
  active = false;
  clearTimeout(timer);
  clearInterval(interval);
  window.removeEventListener('focus', onWake);
  window.removeEventListener('online', onWake);
  document.removeEventListener('visibilitychange', onVisible);
}

// ---------------- Public API ----------------

interface SessionInfo {
  api?: string;
  configured?: boolean;
  authenticated?: boolean;
}

export async function initSync(): Promise<void> {
  saveMeta();
  let s: SessionInfo | null = null;
  try {
    const res = await fetch('/api/session', { cache: 'no-store', credentials: 'same-origin' });
    s = await res.json();
  } catch {
    s = null;
  }
  if (!s || s.api !== 'tomfocus') {
    if (meta.cursor !== null) {
      // This browser has synced before, so the server exists and we're probably offline.
      start();
    } else {
      useSync.setState({ mode: 'local' });
    }
    return;
  }
  if (!s.configured) {
    useSync.setState({ mode: 'unconfigured' });
    return;
  }
  if (!s.authenticated) {
    signedOutByServer();
    return;
  }
  start();
}

/**
 * The session ended elsewhere (expired, or "sign out everywhere"). Remove this browser's copy of
 * the data, unless it holds edits that haven't synced yet: those are kept, and sent once you sign in.
 */
function signedOutByServer() {
  if (Object.keys(meta.pending).length === 0 && meta.cursor !== null) {
    meta = { cursor: null, pending: {} };
    saveMeta();
    setDataQuietly(emptyData());
  }
  useSync.setState({ mode: 'login', lastSyncedAt: null });
}

export async function login(password: string): Promise<void> {
  try {
    await api('/api/login', { password });
  } catch (err) {
    if (err instanceof AuthError) throw new Error('Wrong password');
    throw err;
  }
  // With a cursor, this browser is picking up where it left off (its session had ended): unsynced
  // edits are sent first. Otherwise it starts from what the server has.
  if (meta.cursor === null) {
    meta = { cursor: null, pending: {} };
    saveMeta();
  }
  start();
}

/** Signs out this browser, or (everywhere) every browser and phone signed in to this account. */
export async function logout(everywhere = false): Promise<void> {
  const pending = Object.keys(meta.pending).length;
  if (pending && !confirm(`${pending} change(s) haven't synced yet and will be lost. Sign out anyway?`)) return;
  stop();
  if (everywhere) {
    try {
      await api('/api/logout', { everywhere: true });
    } catch (err) {
      if (!(err instanceof AuthError)) {
        alert(`Couldn't reach the server to sign out other devices: ${(err as Error).message}`);
        start();
        return;
      }
    }
  } else {
    try {
      await api('/api/logout', {});
    } catch {
      // Signing out locally is what matters.
    }
  }
  meta = { cursor: null, pending: {} };
  saveMeta();
  setDataQuietly(emptyData());
  useSync.setState({ mode: 'login', lastSyncedAt: null, error: null });
}

// ---------------- Backups (kept on the server) ----------------

export interface BackupInfo {
  id: number;
  createdAt: string;
  reason: 'daily' | 'before-import' | 'before-restore' | 'manual';
  counts: { tasks: number; projects: number; folders: number; tags: number };
}

/** True when this browser syncs with the server (so server backups are available). */
export function syncsWithServer(): boolean {
  const { mode } = useSync.getState();
  return mode === 'synced' || mode === 'syncing' || mode === 'offline' || mode === 'error';
}

/** Sends any unsynced edits, then has the server save a backup of everything. */
export async function backupNow(reason: BackupInfo['reason']): Promise<void> {
  await syncNow();
  if (Object.keys(meta.pending).length) throw new Error('Some changes haven’t synced yet');
  await api('/api/backups', { reason });
}

export async function listServerBackups(): Promise<BackupInfo[]> {
  return (await api<{ backups: BackupInfo[] }>('/api/backups')).backups;
}

export async function fetchServerBackup(id: number): Promise<unknown> {
  return (await api<{ data: unknown }>(`/api/backups?id=${id}`)).data;
}
