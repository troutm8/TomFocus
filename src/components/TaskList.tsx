import { Plus } from 'lucide-react';
import { newActionIn } from '../actions';
import { childrenOf, isActionable, roots, taskAvailability } from '../logic';
import { useData } from '../store';
import type { Data, ID, Task } from '../types';
import { type Filter, useToday, useUI } from '../ui';
import { TaskRow } from './TaskRow';

export interface FilterCtx {
  data: Data;
  today: string;
  filter: Filter;
  search: string;
  sticky: Record<ID, true>;
  collapsed: Record<string, boolean>;
}

export function useFilterCtx(override?: Partial<FilterCtx>): FilterCtx {
  const data = useData();
  const today = useToday();
  const filter = useUI((s) => s.filter);
  const search = useUI((s) => s.search);
  const sticky = useUI((s) => s.sticky);
  const collapsed = useUI((s) => s.collapsed);
  return { data, today, filter, search: search.trim().toLowerCase(), sticky, collapsed, ...override };
}

function matchesSearch(ctx: FilterCtx, t: Task): boolean {
  return !ctx.search || t.title.toLowerCase().includes(ctx.search) || t.note.toLowerCase().includes(ctx.search);
}

/** Outline rows: a group stays visible while any subtask is. */
export function selfVisible(ctx: FilterCtx, t: Task): boolean {
  if (ctx.sticky[t.id]) return true;
  if (!matchesSearch(ctx, t)) return false;
  if (ctx.filter === 'all') return true;
  const a = taskAvailability(ctx.data, t, ctx.today);
  if (ctx.filter === 'remaining') return a !== 'completed' && a !== 'dropped';
  return a === 'available';
}

export function treeVisible(ctx: FilterCtx, t: Task): boolean {
  return selfVisible(ctx, t) || childrenOf(ctx.data, t.id).some((k) => treeVisible(ctx, k));
}

/** Flat lists: in Available mode only show things you can act on now (not groups). */
export function flatVisible(ctx: FilterCtx, t: Task): boolean {
  if (ctx.sticky[t.id]) return true;
  if (!matchesSearch(ctx, t)) return false;
  if (ctx.filter === 'all') return true;
  if (ctx.filter === 'remaining') {
    const a = taskAvailability(ctx.data, t, ctx.today);
    return a !== 'completed' && a !== 'dropped';
  }
  return isActionable(ctx.data, t, ctx.today);
}

function TreeNode({ task, depth, ctx }: { task: Task; depth: number; ctx: FilterCtx }) {
  const kids = ctx.collapsed[task.id] ? [] : childrenOf(ctx.data, task.id).filter((k) => treeVisible(ctx, k));
  return (
    <>
      <TaskRow task={task} depth={depth} outline />
      {kids.map((k) => (
        <TreeNode key={k.id} task={k} depth={depth + 1} ctx={ctx} />
      ))}
    </>
  );
}

export function Outline({ projectId, emptyText }: { projectId: ID | null; emptyText?: string }) {
  const ctx = useFilterCtx();
  const list = roots(ctx.data, projectId).filter((t) => treeVisible(ctx, t));
  return (
    <div className="outline">
      {list.length === 0 && emptyText && <div className="empty-inline">{emptyText}</div>}
      {list.map((t) => (
        <TreeNode key={t.id} task={t} depth={0} ctx={ctx} />
      ))}
      <AddRow onClick={() => newActionIn(projectId)} />
    </div>
  );
}

export function AddRow({ onClick, label = 'New action' }: { onClick: () => void; label?: string }) {
  return (
    <button className="add-row" onClick={onClick}>
      <Plus size={14} /> {label}
    </button>
  );
}

/** Tasks grouped under their project (Inbox first). */
export function GroupedByProject({ tasks }: { tasks: Task[] }) {
  const data = useData();
  const groups = new Map<ID | null, Task[]>();
  for (const t of tasks) {
    const list = groups.get(t.projectId);
    if (list) list.push(t);
    else groups.set(t.projectId, [t]);
  }
  const keys = [...groups.keys()].sort((a, b) => {
    if (a === null) return -1;
    if (b === null) return 1;
    return (data.projects[a]?.name ?? '').localeCompare(data.projects[b]?.name ?? '');
  });
  return (
    <>
      {keys.map((k) => (
        <section key={k ?? 'inbox'} className="group">
          <button
            className="group-header link"
            onClick={() => useUI.getState().setView(k ? { kind: 'project', id: k } : { kind: 'inbox' })}
          >
            {k ? (data.projects[k]?.name ?? 'Unknown project') : 'Inbox'}
          </button>
          {groups.get(k)!.map((t) => (
            <TaskRow key={t.id} task={t} />
          ))}
        </section>
      ))}
    </>
  );
}

export function EmptyState({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="empty">
      <div className="empty-title">{title}</div>
      {children && <div className="empty-body">{children}</div>}
    </div>
  );
}
