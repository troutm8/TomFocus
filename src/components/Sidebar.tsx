import { ChevronRight, Download, Folder as FolderIcon, FolderPlus, HelpCircle, Plus, RotateCcw, Tag as TagIcon, Upload } from 'lucide-react';
import { useRef } from 'react';
import { exportData } from '../actions';
import {
  allProjectsInOrder,
  countActionable,
  dueState,
  effectiveFlagged,
  foldersIn,
  isActionable,
  isProjectRemaining,
  needsReview,
  projectsIn,
  tagsIn,
  tasksInOutlineOrder,
} from '../logic';
import { PERSPECTIVES, viewFor } from '../perspectives';
import { seedData } from '../seed';
import { isValidData, useData } from '../store';
import type { ID } from '../types';
import { type View, useToday, useUI } from '../ui';
import { SyncStatus } from './SyncUI';
import { ProjectTypeIcon } from './Views';

function sameView(a: View, b: View) {
  return a.kind === b.kind && ('id' in a ? a.id : null) === ('id' in b ? b.id : null);
}

export function Sidebar() {
  const data = useData();
  const today = useToday();
  const view = useUI((s) => s.view);
  const selection = useUI((s) => s.selection);
  const collapsed = useUI((s) => s.collapsed);
  const filter = useUI((s) => s.filter);
  const fileRef = useRef<HTMLInputElement>(null);
  const ui = useUI.getState();

  const allTasks = Object.values(data.tasks);
  const badges: Partial<Record<View['kind'], { n: number; tone?: string }>> = {
    inbox: { n: tasksInOutlineOrder(data, null).filter((t) => !t.completedAt && !t.droppedAt).length },
    forecast: (() => {
      let overdue = 0;
      let todayN = 0;
      for (const t of allTasks) {
        if (t.completedAt || t.droppedAt) continue;
        const ds = dueState(t.dueDate, today);
        if (ds === 'overdue') overdue++;
        else if (ds === 'today') todayN++;
      }
      return { n: overdue + todayN, tone: overdue ? 'danger' : 'warn' };
    })(),
    flagged: { n: allTasks.filter((t) => effectiveFlagged(data, t) && isActionable(data, t, today)).length, tone: 'flag' },
    review: { n: Object.values(data.projects).filter((p) => needsReview(p, today)).length },
  };

  const go = (v: View, sel: typeof selection = null) => {
    ui.setView(v);
    if (sel) ui.select(sel);
  };

  const showProject = (status: string) =>
    filter === 'all' || status === 'active' || status === 'onHold';

  const renderFolder = (folderId: ID | null, depth: number): React.ReactNode[] => {
    const out: React.ReactNode[] = [];
    for (const f of foldersIn(data, folderId)) {
      const key = `f:${f.id}`;
      const isCollapsed = !!collapsed[key];
      out.push(
        <div key={f.id}>
          <div
            className={`nav-item folder ${selection?.type === 'folder' && selection.id === f.id ? 'selected' : ''}`}
            style={{ paddingLeft: 8 + depth * 14 }}
            onClick={() => ui.select({ type: 'folder', id: f.id })}
          >
            <button
              className={`disclosure ${isCollapsed ? '' : 'open'}`}
              onClick={(e) => {
                e.stopPropagation();
                ui.toggleCollapsed(key);
              }}
              aria-label={isCollapsed ? 'Expand folder' : 'Collapse folder'}
            >
              <ChevronRight size={12} />
            </button>
            <FolderIcon size={14} />
            <span className="nav-label">{f.name || 'Untitled folder'}</span>
          </div>
          {!isCollapsed && renderFolder(f.id, depth + 1)}
        </div>,
      );
    }
    for (const p of projectsIn(data, folderId)) {
      if (!showProject(p.status)) continue;
      const active = view.kind === 'project' && view.id === p.id;
      const n = countActionable(data, tasksInOutlineOrder(data, p.id), today);
      out.push(
        <div
          key={p.id}
          className={`nav-item project status-${p.status} ${active ? 'active' : ''}`}
          style={{ paddingLeft: 8 + depth * 14 + 16 }}
          onClick={() => go({ kind: 'project', id: p.id }, { type: 'project', id: p.id })}
          title={p.status === 'onHold' ? 'On hold' : undefined}
        >
          <ProjectTypeIcon type={p.type} />
          <span className="nav-label">{p.name || 'Untitled project'}</span>
          {n > 0 && <span className="badge">{n}</span>}
        </div>,
      );
    }
    return out;
  };

  const renderTags = (parentId: ID | null, depth: number): React.ReactNode[] =>
    tagsIn(data, parentId).flatMap((t) => {
      const active = view.kind === 'tag' && view.id === t.id;
      const n = allTasks.filter((x) => x.tagIds.includes(t.id) && isActionable(data, x, today)).length;
      return [
        <div
          key={t.id}
          className={`nav-item tag ${t.onHold ? 'on-hold' : ''} ${active ? 'active' : ''}`}
          style={{ paddingLeft: 8 + depth * 14 + 16 }}
          onClick={() => go({ kind: 'tag', id: t.id }, { type: 'tag', id: t.id })}
        >
          <TagIcon size={14} />
          <span className="nav-label">{t.name || 'Untitled tag'}</span>
          {n > 0 && <span className="badge">{n}</span>}
        </div>,
        ...renderTags(t.id, depth + 1),
      ];
    });

  const newProject = () => {
    const folderId =
      selection?.type === 'folder'
        ? selection.id
        : selection?.type === 'project'
          ? (data.projects[selection.id]?.folderId ?? null)
          : null;
    const id = useData.getState().addProject({ name: 'New project', folderId });
    go({ kind: 'project', id }, { type: 'project', id });
    ui.requestFocus(`project:${id}`);
  };
  const newFolder = () => {
    const parentId = selection?.type === 'folder' ? selection.id : null;
    const id = useData.getState().addFolder({ name: 'New folder', parentId });
    ui.select({ type: 'folder', id });
    ui.toggleInspector(true);
  };
  const newTag = () => {
    const id = useData.getState().addTag({ name: 'New tag' });
    go({ kind: 'tag', id }, { type: 'tag', id });
    ui.toggleInspector(true);
  };

  const onImport = async (file: File) => {
    try {
      const parsed = JSON.parse(await file.text());
      if (!isValidData(parsed)) throw new Error('Not a TomFocus export');
      if (!confirm('Replace all your current data with this file?')) return;
      useData.getState().replaceData(parsed);
      ui.select(null);
    } catch (err) {
      alert(`Could not import: ${(err as Error).message}`);
    }
  };

  const hiddenCount = allProjectsInOrder(data).filter((p) => !isProjectRemaining(p)).length;

  return (
    <nav className="sidebar">
      <div className="brand">
        <svg viewBox="0 0 32 32" width="22" height="22" aria-hidden>
          <circle cx="16" cy="16" r="13" fill="none" stroke="currentColor" strokeWidth="3.5" />
          <path d="M10 16.5l4 4 8-9" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        TomFocus
      </div>

      <div className="nav-section">
        {PERSPECTIVES.map(({ kind, label, icon: Icon }) => {
          const v = viewFor(kind)!;
          const b = badges[kind];
          return (
            <div key={kind} className={`nav-item perspective ${sameView(view, v) ? 'active' : ''}`} onClick={() => go(v)}>
              <Icon size={16} />
              <span className="nav-label">{label}</span>
              {b && b.n > 0 && <span className={`badge ${b.tone ? `badge-${b.tone}` : ''}`}>{b.n}</span>}
            </div>
          );
        })}
      </div>

      <div className="nav-heading">
        <span>Projects</span>
        <span className="nav-heading-actions">
          <button onClick={newFolder} title="New folder" aria-label="New folder">
            <FolderPlus size={14} />
          </button>
          <button onClick={newProject} title="New project" aria-label="New project">
            <Plus size={14} />
          </button>
        </span>
      </div>
      <div className="nav-section">
        {renderFolder(null, 0)}
        {filter !== 'all' && hiddenCount > 0 && (
          <div className="nav-hint">{hiddenCount} completed or dropped hidden. Choose “All” to see them.</div>
        )}
      </div>

      <div className="nav-heading">
        <span>Tags</span>
        <span className="nav-heading-actions">
          <button onClick={newTag} title="New tag" aria-label="New tag">
            <Plus size={14} />
          </button>
        </span>
      </div>
      <div className="nav-section">{renderTags(null, 0)}</div>

      <div className="sidebar-footer">
        <SyncStatus />
        <button onClick={exportData} title="Export a backup (JSON)">
          <Download size={14} /> Export
        </button>
        <button onClick={() => fileRef.current?.click()} title="Import a backup">
          <Upload size={14} /> Import
        </button>
        <button
          onClick={() => {
            if (confirm('Replace all data with the sample data?')) {
              useData.getState().replaceData(seedData());
              ui.select(null);
            }
          }}
          title="Reset to sample data"
        >
          <RotateCcw size={14} />
        </button>
        <button onClick={() => ui.setHelp(true)} title="Keyboard shortcuts (?)" aria-label="Help">
          <HelpCircle size={14} />
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onImport(f);
            e.target.value = '';
          }}
        />
      </div>
    </nav>
  );
}
