import { Flag, Folder, Inbox, Tag } from 'lucide-react';
import { useState } from 'react';
import { formatDate } from '../dates';
import { parseQuickEntry } from '../quickEntry';
import { useData } from '../store';
import { useToday, useUI } from '../ui';

function Modal({ onClose, children, className = '' }: { onClose: () => void; children: React.ReactNode; className?: string }) {
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${className}`} role="dialog" aria-modal="true">
        {children}
      </div>
    </div>
  );
}

export function QuickEntry() {
  const data = useData();
  const today = useToday();
  const [text, setText] = useState('');
  const [keepOpen, setKeepOpen] = useState(false);
  const parsed = parseQuickEntry(text, data, today);
  const close = () => useUI.getState().setQuickEntry(false);

  const save = () => {
    if (!parsed.title.trim()) return;
    const store = useData.getState();
    const tagIds = parsed.tags.map((t) => t.id ?? store.ensureTag(t.name));
    store.addTask({
      title: parsed.title,
      projectId: parsed.projectId,
      tagIds,
      dueDate: parsed.dueDate,
      deferDate: parsed.deferDate,
      flagged: parsed.flagged,
    });
    setText('');
    if (!keepOpen) close();
  };

  return (
    <Modal onClose={close} className="quick-entry">
      <div className="modal-title">Quick entry</div>
      <input
        autoFocus
        className="qe-input"
        value={text}
        placeholder="Call Alex about the lease @Calls ::Home_repairs due:fri !"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            e.preventDefault();
            save();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            close();
          }
        }}
      />
      <div className="qe-preview">
        <span className="chip">
          {parsed.projectId ? <Folder size={11} /> : <Inbox size={11} />}{' '}
          {parsed.projectId ? data.projects[parsed.projectId]?.name : 'Inbox'}
        </span>
        {parsed.tags.map((t) => (
          <span key={t.name} className="chip">
            <Tag size={11} /> {t.name}
            {!t.id && <em> (new)</em>}
          </span>
        ))}
        {parsed.deferDate && <span className="chip">Defer · {formatDate(parsed.deferDate, today)}</span>}
        {parsed.dueDate && <span className="chip">Due · {formatDate(parsed.dueDate, today)}</span>}
        {parsed.flagged && (
          <span className="chip chip-flag">
            <Flag size={11} /> Flagged
          </span>
        )}
      </div>
      <div className="qe-help">
        <code>@tag</code> <code>::project</code> <code>due:fri</code> <code>defer:+3d</code> <code>!</code> flag · use _ for
        spaces in names
      </div>
      <div className="modal-actions">
        <label className="inline">
          <input type="checkbox" checked={keepOpen} onChange={(e) => setKeepOpen(e.target.checked)} />
          Keep open to add more
        </label>
        <div className="toolbar-spacer" />
        <button className="btn" onClick={close}>
          Cancel
        </button>
        <button className="btn primary" onClick={save} disabled={!parsed.title.trim()}>
          Save
        </button>
      </div>
    </Modal>
  );
}

const SHORTCUTS: [string, string][] = [
  ['N', 'New action in the current view'],
  ['Q', 'Quick entry (to the Inbox, or anywhere with ::project)'],
  ['1 – 7', 'Switch perspective'],
  ['/', 'Search'],
  ['I', 'Show or hide the inspector'],
  ['↑ / ↓', 'Move between rows'],
  ['Space', 'Complete the selected action'],
  ['F', 'Flag the selected action'],
  ['Enter', 'Edit the selected action'],
  ['Delete', 'Delete the selected action'],
  ['Esc', 'Stop editing / close'],
];

const EDITING: [string, string][] = [
  ['Enter', 'New action below'],
  ['Tab / Shift-Tab', 'Indent (make a subtask) / outdent'],
  ['Ctrl/⌘-Enter', 'Complete'],
  ['Ctrl/⌘-Shift-↑ / ↓', 'Move up / down'],
  ['Backspace on an empty row', 'Delete it'],
  ['Alt/Option-click the circle', 'Drop the action'],
  ['Drag the ⋮⋮ handle', 'Move: top/bottom edge of a row = above/below, middle = inside, or onto a project in the sidebar'],
  ['Touch: swipe right / left', 'Complete / flag'],
  ['Touch: press and hold, then drag', 'Move'],
];

export function Help() {
  const close = () => useUI.getState().setHelp(false);
  return (
    <Modal onClose={close} className="help">
      <div className="modal-title">Keyboard shortcuts</div>
      <div className="help-cols">
        <div>
          <h4>Anywhere</h4>
          <dl>
            {SHORTCUTS.map(([k, v]) => (
              <div key={k}>
                <dt>
                  <kbd>{k}</kbd>
                </dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        </div>
        <div>
          <h4>While editing a row</h4>
          <dl>
            {EDITING.map(([k, v]) => (
              <div key={k}>
                <dt>
                  <kbd>{k}</kbd>
                </dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
      <div className="modal-actions">
        <div className="toolbar-spacer" />
        <button className="btn primary" onClick={close}>
          Done
        </button>
      </div>
    </Modal>
  );
}
