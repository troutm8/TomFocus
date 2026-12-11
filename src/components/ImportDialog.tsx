import { CheckCircle2, ClipboardPaste, Copy, ExternalLink, FileUp, History, TriangleAlert } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { type ImportResult, convertOmniFocus, isOmniFocusExport, mergeData } from '../omnifocus/convert';
import exportScript from '../omnifocus/exportScript.js?raw';
import { isValidData, pickData, useData } from '../store';
import { type BackupInfo, backupNow, fetchServerBackup, listServerBackups, syncsWithServer } from '../sync';
import type { Data } from '../types';
import { useUI } from '../ui';

type Parsed =
  | { kind: 'empty' }
  | { kind: 'error'; message: string }
  | { kind: 'omnifocus'; result: ImportResult }
  | { kind: 'backup'; data: Data };

function parse(text: string): Parsed {
  const trimmed = text.trim();
  if (!trimmed) return { kind: 'empty' };
  let json: unknown;
  try {
    json = JSON.parse(trimmed);
  } catch {
    return {
      kind: 'error',
      message: 'That isn’t a complete export. Run the export again and paste everything it copied.',
    };
  }
  if (isOmniFocusExport(json)) return { kind: 'omnifocus', result: convertOmniFocus(json) };
  if (isValidData(json)) return { kind: 'backup', data: pickData(json) };
  return { kind: 'error', message: 'This isn’t an OmniFocus export from the script below, or a TomFocus backup.' };
}

const KEEP_OPTIONS = [
  { value: 0, label: 'None' },
  { value: 30, label: 'Last 30 days' },
  { value: 90, label: 'Last 90 days' },
  { value: 365, label: 'Last year' },
  { value: -1, label: 'All of them' },
];

function scriptFor(keepDays: number) {
  return exportScript.replace(/const KEEP_DONE_DAYS = -?\d+;/, `const KEEP_DONE_DAYS = ${keepDays};`);
}

const count = (n: number, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;

function Summary({ parsed }: { parsed: Parsed }) {
  if (parsed.kind === 'omnifocus') {
    const { stats, warnings } = parsed.result;
    const t = stats.tasks;
    const p = stats.projects;
    return (
      <div className="import-summary">
        <div className="import-summary-title">
          <CheckCircle2 size={16} /> OmniFocus export ready to import
        </div>
        <ul>
          <li>
            {count(p.active + p.onHold + p.completed + p.dropped, 'project')}
            {p.onHold ? ` (${p.onHold} on hold)` : ''}
            {p.completed + p.dropped ? `, ${p.completed + p.dropped} finished` : ''} in {count(stats.folders, 'folder')}
          </li>
          <li>
            {count(t.remaining + t.inbox, 'remaining action')}
            {t.inbox ? `, ${t.inbox} of them in the Inbox` : ''}
          </li>
          {t.completed + t.dropped > 0 && <li>{count(t.completed + t.dropped, 'completed or dropped action')}</li>}
          <li>{count(stats.tags, 'tag')}</li>
          {stats.repeating > 0 && <li>{count(stats.repeating, 'repeating action')}</li>}
          {stats.skipped.completed + stats.skipped.dropped > 0 && (
            <li className="muted">
              {count(stats.skipped.completed + stats.skipped.dropped, 'older finished item')} left out
            </li>
          )}
        </ul>
        {warnings.length > 0 && (
          <div className="import-warnings">
            {warnings.map((w) => (
              <div key={w}>
                <TriangleAlert size={13} /> {w}
              </div>
            ))}
          </div>
        )}
        <div className="hint">Dates come in without times of day, since TomFocus tracks dates only.</div>
      </div>
    );
  }
  if (parsed.kind === 'backup') {
    const d = parsed.data;
    return (
      <div className="import-summary">
        <div className="import-summary-title">
          <CheckCircle2 size={16} /> TomFocus backup ready to restore
        </div>
        <ul>
          <li>{count(Object.keys(d.projects).length, 'project')}</li>
          <li>{count(Object.keys(d.tasks).length, 'action')}</li>
          <li>{count(Object.keys(d.tags).length, 'tag')}</li>
        </ul>
      </div>
    );
  }
  if (parsed.kind === 'error') {
    return (
      <div className="import-error">
        <TriangleAlert size={14} /> {parsed.message}
      </div>
    );
  }
  return null;
}

/**
 * Before replacing data, has the server save a backup of what's there now. Returns false if the
 * user would rather stop because that wasn't possible (for example while offline).
 */
async function backupFirst(reason: 'before-import' | 'before-restore'): Promise<boolean> {
  if (!syncsWithServer()) return true;
  const d = useData.getState();
  if (Object.keys(d.tasks).length + Object.keys(d.projects).length === 0) return true;
  try {
    await backupNow(reason);
    return true;
  } catch (err) {
    return confirm(
      `TomFocus couldn’t save a backup of your current data first (${(err as Error).message}). Continue anyway?`,
    );
  }
}

const REASON_LABEL: Record<BackupInfo['reason'], string> = {
  daily: 'Daily',
  'before-import': 'Before an import',
  'before-restore': 'Before a restore',
  manual: 'Manual',
};

function BackupList({ onRestored }: { onRestored: (message: string) => void }) {
  const [backups, setBackups] = useState<BackupInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [restoring, setRestoring] = useState<number | null>(null);

  useEffect(() => {
    listServerBackups()
      .then(setBackups)
      .catch((err: Error) => setError(err.message));
  }, []);

  const restore = async (b: BackupInfo) => {
    const when = new Date(b.createdAt).toLocaleString();
    if (
      !confirm(
        `Restore the backup from ${when}? Everything in TomFocus is replaced with it, on all your devices. ` +
          'What you have now is backed up first, so you can undo this.',
      )
    ) {
      return;
    }
    setRestoring(b.id);
    try {
      if (!(await backupFirst('before-restore'))) return;
      const data = await fetchServerBackup(b.id);
      if (!isValidData(data)) throw new Error('That backup couldn’t be read');
      useData.getState().replaceData(pickData(data));
      const ui = useUI.getState();
      ui.select(null);
      ui.setView({ kind: 'projects' });
      onRestored(`Restored the backup from ${when}. It’s syncing to your other devices now.`);
    } catch (err) {
      alert(`Couldn’t restore: ${(err as Error).message}`);
    } finally {
      setRestoring(null);
    }
  };

  return (
    <section className="import-step">
      <h3>
        <History size={14} /> Or restore a backup
      </h3>
      <p className="hint">
        The server saves your data once a day, and just before any import or restore. Backups are kept for 30 days.
      </p>
      {error && <div className="import-error">Couldn’t load backups: {error}</div>}
      {backups && backups.length === 0 && <p className="hint">No backups yet. The first one is made today.</p>}
      {backups && backups.length > 0 && (
        <ul className="backup-list">
          {backups.map((b) => (
            <li key={b.id}>
              <div>
                <div>{new Date(b.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</div>
                <div className="hint">
                  {REASON_LABEL[b.reason]} · {count(b.counts.tasks, 'action')}, {count(b.counts.projects, 'project')}
                </div>
              </div>
              <button className="btn" disabled={restoring !== null} onClick={() => void restore(b)}>
                {restoring === b.id ? 'Restoring…' : 'Restore'}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function ImportDialog() {
  const [text, setText] = useState('');
  const [keepDays, setKeepDays] = useState(90);
  const [copied, setCopied] = useState(false);
  const [doneMessage, setDoneMessage] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const parsed = useMemo(() => parse(text), [text]);
  const close = () => useUI.getState().setImport(false);
  const script = scriptFor(keepDays);
  const runUrl = `omnifocus://localhost/omnijs-run?script=${encodeURIComponent(script)}`;
  const current = useData((s) => Object.keys(s.tasks).length + Object.keys(s.projects).length);

  const incoming: Data | null =
    parsed.kind === 'omnifocus' ? parsed.result.data : parsed.kind === 'backup' ? parsed.data : null;

  const [busy, setBusy] = useState(false);

  const apply = async (mode: 'replace' | 'add') => {
    if (!incoming || busy) return;
    if (mode === 'replace' && current > 0) {
      if (!confirm('Replace everything currently in TomFocus with this import? This also removes it from your other devices.')) {
        return;
      }
    }
    setBusy(true);
    const ok = await backupFirst('before-import');
    setBusy(false);
    if (!ok) return;
    const store = useData.getState();
    store.replaceData(mode === 'replace' ? incoming : mergeData(pickData(store), incoming));
    const ui = useUI.getState();
    ui.select(null);
    ui.setView({ kind: 'projects' });
    const n = Object.keys(incoming.tasks).length;
    setDoneMessage(
      `Imported ${count(n, 'action')}. ${navigator.onLine ? 'They’re syncing to your other devices now.' : ''}` +
        (current > 0 && syncsWithServer() ? ' What you had before was backed up first.' : ''),
    );
    setText('');
    if (areaRef.current) areaRef.current.value = '';
  };

  const pasteFromClipboard = async () => {
    try {
      const t = await navigator.clipboard.readText();
      setText(t);
      if (areaRef.current) areaRef.current.value = t.length > 2000 ? `${t.slice(0, 2000)}…` : t;
    } catch {
      areaRef.current?.focus();
      alert('Your browser didn’t allow reading the clipboard. Long-press (or right-click) the box and choose Paste.');
    }
  };

  const copyScript = async () => {
    try {
      await navigator.clipboard.writeText(script);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      alert('Couldn’t copy automatically.');
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal import-dialog" role="dialog" aria-modal="true" aria-labelledby="import-title">
        <div className="modal-title" id="import-title">
          Import
        </div>

        {doneMessage ? (
          <>
            <div className="import-summary">
              <div className="import-summary-title">
                <CheckCircle2 size={16} /> Done
              </div>
              <p>{doneMessage}</p>
            </div>
            <div className="modal-actions">
              <div className="toolbar-spacer" />
              <button className="btn primary" onClick={close}>
                Close
              </button>
            </div>
          </>
        ) : (
          <>
            <section className="import-step">
              <h3>1. Export from OmniFocus</h3>
              <label className="inline">
                Include completed and dropped items:
                <select value={keepDays} onChange={(e) => setKeepDays(Number(e.target.value))}>
                  {KEEP_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
              <p>
                On a Mac, iPhone or iPad that has OmniFocus, tap the button below. OmniFocus opens and asks whether to run
                the TomFocus export script; choose <strong>Run</strong>. It only reads your data, and copies it to the
                clipboard.
              </p>
              <div className="import-buttons">
                <a className="btn primary" href={runUrl}>
                  <ExternalLink size={14} /> Run export in OmniFocus
                </a>
                <button className="btn" onClick={copyScript}>
                  <Copy size={14} /> {copied ? 'Copied!' : 'Copy script instead'}
                </button>
              </div>
              <p className="hint">
                If the button doesn’t open OmniFocus: copy the script, then in OmniFocus on your Mac choose{' '}
                <strong>Automation → Show Console</strong>, paste it, and press Return.
              </p>
            </section>

            <section className="import-step">
              <h3>2. Paste it here</h3>
              <div className="import-buttons">
                <button className="btn" onClick={pasteFromClipboard}>
                  <ClipboardPaste size={14} /> Paste from clipboard
                </button>
                <button className="btn" onClick={() => fileRef.current?.click()}>
                  <FileUp size={14} /> Choose a file…
                </button>
              </div>
              <textarea
                ref={areaRef}
                className="import-area"
                rows={3}
                placeholder="…or paste into this box. TomFocus backups (.json) work here too."
                onChange={(e) => setText(e.target.value)}
              />
              <input
                ref={fileRef}
                type="file"
                accept="application/json,.json,text/plain"
                hidden
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (f) setText(await f.text());
                  e.target.value = '';
                }}
              />
              <Summary parsed={parsed} />
            </section>

            {syncsWithServer() && <BackupList onRestored={setDoneMessage} />}

            <div className="modal-actions">
              <button className="btn" onClick={close}>
                Cancel
              </button>
              <div className="toolbar-spacer" />
              {incoming && current > 0 && (
                <button className="btn" disabled={busy} onClick={() => void apply('add')}>
                  Add to my data
                </button>
              )}
              <button className="btn primary" disabled={!incoming || busy} onClick={() => void apply('replace')}>
                {busy ? 'Backing up first…' : current > 0 ? 'Replace my data' : 'Import'}
              </button>
            </div>
            {incoming && current > 0 && (
              <p className="hint">
                <strong>Replace</strong> clears what’s in TomFocus now (good for a first import).{' '}
                <strong>Add</strong> keeps it; importing OmniFocus again with Add updates the same items rather than
                duplicating them.
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}
