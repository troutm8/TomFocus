import { CheckCircle2, ListOrdered, ListTodo, CircleDot } from 'lucide-react';
import { useLayoutEffect, useRef } from 'react';
import { addDays, diffDays, formatDate, formatLongDate, toDateStr, weekdayName, parseDateStr } from '../dates';
import {
  allProjectsInOrder,
  effectiveFlagged,
  flattenTags,
  folderPath,
  foldersIn,
  isRemaining,
  needsReview,
  nextReviewDate,
  projectsIn,
  tagWithDescendants,
  tasksInOutlineOrder,
} from '../logic';
import { useData } from '../store';
import type { ID, Project, ProjectType, Task } from '../types';
import { useToday, useUI } from '../ui';
import { useDrag } from '../gestures';
import { EmptyState, GroupedByProject, Outline, flatVisible, useFilterCtx } from './TaskList';
import { TaskRow } from './TaskRow';

/** Every task, in sidebar order. */
function useAllTasksOrdered(): Task[] {
  const data = useData();
  return [null, ...allProjectsInOrder(data).map((p) => p.id)].flatMap((pid) => tasksInOutlineOrder(data, pid));
}

export function ProjectTypeIcon({ type, size = 14 }: { type: ProjectType; size?: number }) {
  if (type === 'sequential') return <ListOrdered size={size} aria-label="Sequential" />;
  if (type === 'single') return <CircleDot size={size} aria-label="Single actions" />;
  return <ListTodo size={size} aria-label="Parallel" />;
}

const TYPE_LABEL: Record<ProjectType, string> = {
  parallel: 'Parallel',
  sequential: 'Sequential',
  single: 'Single actions',
};

const STATUS_LABEL = { active: 'Active', onHold: 'On hold', completed: 'Completed', dropped: 'Dropped' } as const;

// ---------------- Inbox ----------------

export function InboxView() {
  return <Outline projectId={null} emptyText="Inbox zero. Press N to add an action, or Q for quick entry." />;
}

// ---------------- Project ----------------

export function ProjectHeader({ project, compact = false }: { project: Project; compact?: boolean }) {
  const data = useData();
  const today = useToday();
  const focusId = useUI((s) => s.focusId);
  const selected = useUI((s) => s.selection?.type === 'project' && s.selection.id === project.id);
  const ref = useRef<HTMLInputElement>(null);
  const isDropTarget = useDrag((s) => s.overProject === project.id);

  useLayoutEffect(() => {
    if (focusId === `project:${project.id}` && ref.current) {
      ref.current.focus();
      ref.current.select();
      useUI.getState().requestFocus(null);
    }
  }, [focusId, project.id]);

  const path = folderPath(data, project.folderId);
  return (
    <div
      className={`project-header ${compact ? 'compact' : ''} ${selected ? 'selected' : ''} ${isDropTarget ? 'drop-target' : ''} status-${project.status}`}
      data-drop-project={project.id}
      onMouseDown={() => useUI.getState().select({ type: 'project', id: project.id })}
    >
      <div className="project-title-row">
        <span className="project-icon">
          <ProjectTypeIcon type={project.type} size={compact ? 14 : 18} />
        </span>
        {compact ? (
          <button
            className="project-title link"
            onClick={() => useUI.getState().setView({ kind: 'project', id: project.id })}
          >
            {project.name || 'Untitled project'}
          </button>
        ) : (
          <input
            ref={ref}
            className="project-title"
            value={project.name}
            placeholder="Untitled project"
            onChange={(e) => useData.getState().updateProject(project.id, { name: e.target.value })}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          />
        )}
      </div>
      <div className="project-meta">
        <span>{TYPE_LABEL[project.type]}</span>
        {project.status !== 'active' && <span className={`pill pill-${project.status}`}>{STATUS_LABEL[project.status]}</span>}
        {path && <span>{path}</span>}
        {project.deferDate && project.deferDate > today && <span>Defer · {formatDate(project.deferDate, today)}</span>}
        {project.dueDate && <span className="due">Due · {formatDate(project.dueDate, today)}</span>}
        {!compact && <span>Next review · {formatDate(nextReviewDate(project), today)}</span>}
      </div>
      {!compact && project.note.trim() && <p className="project-note">{project.note}</p>}
    </div>
  );
}

export function ProjectView({ id }: { id: ID }) {
  const project = useData((s) => s.projects[id]);
  if (!project) return <EmptyState title="This project no longer exists." />;
  return (
    <>
      <ProjectHeader project={project} />
      <Outline projectId={id} emptyText="Nothing to show here with the current filter." />
    </>
  );
}

// ---------------- Projects (all) ----------------

export function ProjectsView() {
  const data = useData();
  const filter = useUI((s) => s.filter);
  const show = (p: Project) =>
    filter === 'all' ? true : filter === 'remaining' ? p.status === 'active' || p.status === 'onHold' : p.status === 'active';

  const renderFolder = (folderId: ID | null, depth: number): React.ReactNode[] => {
    const out: React.ReactNode[] = [];
    for (const f of foldersIn(data, folderId)) {
      const inner = renderFolder(f.id, depth + 1);
      if (inner.length)
        out.push(
          <section key={f.id} className="folder-section">
            <h3 className="folder-heading">{f.name || 'Untitled folder'}</h3>
            {inner}
          </section>,
        );
    }
    for (const p of projectsIn(data, folderId).filter(show)) {
      out.push(
        <section key={p.id} className="project-block">
          <ProjectHeader project={p} compact />
          <Outline projectId={p.id} />
        </section>,
      );
    }
    return out;
  };
  const content = renderFolder(null, 0);
  return content.length ? <>{content}</> : <EmptyState title="No projects yet.">Use the + next to Projects in the sidebar.</EmptyState>;
}

// ---------------- Tags ----------------

export function TagsView() {
  const ctx = useFilterCtx();
  const all = useAllTasksOrdered();
  const sections = flattenTags(ctx.data)
    .map(({ tag }) => ({ tag, tasks: all.filter((t) => t.tagIds.includes(tag.id) && flatVisible(ctx, t)) }))
    .filter((s) => s.tasks.length);
  const untagged = all.filter((t) => t.tagIds.length === 0 && flatVisible(ctx, t));
  if (!sections.length && !untagged.length) return <EmptyState title="Nothing to show with the current filter." />;
  return (
    <>
      {sections.map(({ tag, tasks }) => (
        <section key={tag.id} className="group">
          <button className="group-header link" onClick={() => useUI.getState().setView({ kind: 'tag', id: tag.id })}>
            {tag.name}
            {tag.onHold && <span className="pill pill-onHold">On hold</span>}
          </button>
          {tasks.map((t) => (
            <TaskRow key={t.id} task={t} showProject />
          ))}
        </section>
      ))}
      {untagged.length > 0 && (
        <section className="group">
          <div className="group-header">No tags</div>
          {untagged.map((t) => (
            <TaskRow key={t.id} task={t} showProject />
          ))}
        </section>
      )}
    </>
  );
}

export function TagView({ id }: { id: ID }) {
  const ctx = useFilterCtx();
  const all = useAllTasksOrdered();
  const tag = ctx.data.tags[id];
  if (!tag) return <EmptyState title="This tag no longer exists." />;
  const ids = tagWithDescendants(ctx.data, id);
  const tasks = all.filter((t) => t.tagIds.some((x) => ids.has(x)) && flatVisible(ctx, t));
  return (
    <>
      {tag.onHold && (
        <div className="banner">This tag is on hold, so its actions are not available. Change that in the inspector.</div>
      )}
      {tasks.length ? <GroupedByProject tasks={tasks} /> : <EmptyState title={`Nothing tagged “${tag.name}” to show.`} />}
    </>
  );
}

// ---------------- Flagged ----------------

export function FlaggedView() {
  const ctx = useFilterCtx();
  const all = useAllTasksOrdered();
  const tasks = all.filter((t) => effectiveFlagged(ctx.data, t) && flatVisible(ctx, t));
  return tasks.length ? (
    <GroupedByProject tasks={tasks} />
  ) : (
    <EmptyState title="No flagged actions.">Flag the actions you want to focus on and they will show up here.</EmptyState>
  );
}

// ---------------- Forecast ----------------

interface ForecastItem {
  task: Task;
  kind: 'due' | 'defer';
}

export function ForecastView() {
  // Forecast always shows remaining items (plus completed ones when the filter is "All").
  const ctx = useFilterCtx();
  const remainingCtx = { ...ctx, filter: ctx.filter === 'all' ? ('all' as const) : ('remaining' as const) };
  const all = useAllTasksOrdered();
  const day = useUI((s) => s.forecastDay);
  const today = ctx.today;
  const days = Array.from({ length: 7 }, (_, i) => addDays(today, i));
  const lastDay = days[days.length - 1];

  const buckets = new Map<string, ForecastItem[]>();
  const push = (key: string, item: ForecastItem) => {
    const list = buckets.get(key);
    if (list) list.push(item);
    else buckets.set(key, [item]);
  };
  for (const t of all) {
    if (!flatVisible(remainingCtx, t)) continue;
    if (t.dueDate) {
      push(t.dueDate < today ? 'past' : t.dueDate > lastDay ? 'later' : t.dueDate, { task: t, kind: 'due' });
    } else if (t.deferDate && t.deferDate >= today && t.deferDate <= lastDay && isRemaining(t)) {
      push(t.deferDate, { task: t, kind: 'defer' });
    }
  }
  for (const list of buckets.values())
    list.sort((a, b) => (a.task.dueDate ?? a.task.deferDate ?? '').localeCompare(b.task.dueDate ?? b.task.deferDate ?? ''));

  const keys = ['past', ...days, 'later'];
  const label = (k: string) => (k === 'past' ? 'Past due' : k === 'later' ? 'Later' : k === today ? 'Today' : formatLongDate(k));
  const shown = day ? [day] : keys;
  const count = (k: string) => buckets.get(k)?.filter((i) => i.kind === 'due').length ?? 0;

  return (
    <>
      <div className="forecast-strip">
        {keys.map((k) => {
          const isDate = k !== 'past' && k !== 'later';
          return (
            <button
              key={k}
              className={`forecast-day ${day === k ? 'active' : ''} ${k === 'past' && count(k) ? 'has-overdue' : ''}`}
              onClick={() => useUI.getState().setForecastDay(day === k ? null : k)}
            >
              <span className="fd-top">{k === 'past' ? 'Past' : k === 'later' ? 'Later' : k === today ? 'Today' : weekdayName(k, true)}</span>
              <span className="fd-num">{isDate ? parseDateStr(k).getDate() : '·'}</span>
              <span className="fd-count">{count(k) || ''}</span>
            </button>
          );
        })}
      </div>
      {shown.every((k) => !buckets.get(k)?.length) && <EmptyState title="Nothing due." />}
      {shown.map((k) => {
        const items = buckets.get(k);
        if (!items?.length) return null;
        return (
          <section key={k} className="group">
            <div className={`group-header ${k === 'past' ? 'overdue-text' : ''}`}>{label(k)}</div>
            {items.map(({ task }) => (
              <TaskRow key={task.id} task={task} showProject />
            ))}
          </section>
        );
      })}
    </>
  );
}

// ---------------- Review ----------------

export function ReviewView() {
  const data = useData();
  const today = useToday();
  const projects = allProjectsInOrder(data);
  const due = projects
    .filter((p) => needsReview(p, today))
    .sort((a, b) => nextReviewDate(a).localeCompare(nextReviewDate(b)));
  const upcoming = projects
    .filter((p) => (p.status === 'active' || p.status === 'onHold') && !needsReview(p, today))
    .sort((a, b) => nextReviewDate(a).localeCompare(nextReviewDate(b)));

  return (
    <>
      {due.length === 0 ? (
        <EmptyState title="All caught up.">No projects are due for review.</EmptyState>
      ) : (
        due.map((p) => (
          <section key={p.id} className="review-card">
            <div className="review-card-top">
              <ProjectHeader project={p} compact />
              <button className="btn primary" onClick={() => useData.getState().markReviewed(p.id)}>
                <CheckCircle2 size={14} /> Mark reviewed
              </button>
            </div>
            <div className="review-sub">
              Last reviewed {formatDate(p.lastReviewed, today).toLowerCase()} · every {p.reviewEveryDays} days
            </div>
            <Outline projectId={p.id} />
          </section>
        ))
      )}
      {upcoming.length > 0 && (
        <section className="group">
          <div className="group-header">Upcoming reviews</div>
          {upcoming.map((p) => (
            <button
              key={p.id}
              className="simple-row"
              onClick={() => {
                useUI.getState().select({ type: 'project', id: p.id });
              }}
            >
              <ProjectTypeIcon type={p.type} />
              <span className="grow">{p.name || 'Untitled project'}</span>
              <span className="muted">{formatDate(nextReviewDate(p), today)}</span>
            </button>
          ))}
        </section>
      )}
    </>
  );
}

// ---------------- Completed ----------------

export function CompletedView() {
  const data = useData();
  const today = useToday();
  const search = useUI((s) => s.search.trim().toLowerCase());
  const tasks = Object.values(data.tasks)
    .filter((t) => t.completedAt && (!search || t.title.toLowerCase().includes(search)))
    .sort((a, b) => b.completedAt!.localeCompare(a.completedAt!));
  if (!tasks.length) return <EmptyState title="Nothing completed yet." />;

  const groups = new Map<string, Task[]>();
  for (const t of tasks) {
    const key = toDateStr(new Date(t.completedAt!));
    const list = groups.get(key);
    if (list) list.push(t);
    else groups.set(key, [t]);
  }
  return (
    <>
      {[...groups.entries()].map(([d, list]) => (
        <section key={d} className="group">
          <div className="group-header">
            {diffDays(d, today) < 7 ? formatDate(d, today) : formatLongDate(d)}
          </div>
          {list.map((t) => (
            <TaskRow key={t.id} task={t} showProject />
          ))}
        </section>
      ))}
    </>
  );
}
