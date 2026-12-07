import { addDays, diffDays } from './dates';
import type { Data, DateStr, Folder, ID, Project, Tag, Task } from './types';

export function byOrder<T extends { order: number }>(list: T[]): T[] {
  return [...list].sort((a, b) => a.order - b.order);
}

// ---- Task tree index (cached per tasks object, which is replaced on every change) ----

const indexCache = new WeakMap<object, Map<string, Task[]>>();

export const rootKey = (projectId: ID | null) => `p:${projectId ?? 'inbox'}`;
const childKey = (taskId: ID) => `t:${taskId}`;

function childrenIndex(data: Data): Map<string, Task[]> {
  let idx = indexCache.get(data.tasks);
  if (idx) return idx;
  idx = new Map();
  for (const t of Object.values(data.tasks)) {
    const key = t.parentId ? childKey(t.parentId) : rootKey(t.projectId);
    const list = idx.get(key);
    if (list) list.push(t);
    else idx.set(key, [t]);
  }
  for (const list of idx.values()) list.sort((a, b) => a.order - b.order);
  indexCache.set(data.tasks, idx);
  return idx;
}

const EMPTY: Task[] = [];

export function roots(data: Data, projectId: ID | null): Task[] {
  return childrenIndex(data).get(rootKey(projectId)) ?? EMPTY;
}

export function childrenOf(data: Data, taskId: ID): Task[] {
  return childrenIndex(data).get(childKey(taskId)) ?? EMPTY;
}

export function siblingsOf(data: Data, task: Task): Task[] {
  return task.parentId ? childrenOf(data, task.parentId) : roots(data, task.projectId);
}

export function descendantIds(data: Data, taskId: ID): ID[] {
  const out: ID[] = [];
  const walk = (id: ID) => {
    for (const c of childrenOf(data, id)) {
      out.push(c.id);
      walk(c.id);
    }
  };
  walk(taskId);
  return out;
}

/** Parent first, root last. */
export function ancestors(data: Data, task: Task): Task[] {
  const out: Task[] = [];
  let cur = task.parentId ? data.tasks[task.parentId] : undefined;
  while (cur) {
    out.push(cur);
    cur = cur.parentId ? data.tasks[cur.parentId] : undefined;
  }
  return out;
}

/** All tasks of a project (or the Inbox) in outline order. */
export function tasksInOutlineOrder(data: Data, projectId: ID | null): Task[] {
  const out: Task[] = [];
  const walk = (list: Task[]) => {
    for (const t of list) {
      out.push(t);
      walk(childrenOf(data, t.id));
    }
  };
  walk(roots(data, projectId));
  return out;
}

// ---- Status ----

export const isDone = (t: Task) => !!t.completedAt || !!t.droppedAt;
export const isRemaining = (t: Task) => !isDone(t);
export const isProjectRemaining = (p: Project) => p.status === 'active' || p.status === 'onHold';

export function tagOnHold(data: Data, tagId: ID): boolean {
  let tag: Tag | undefined = data.tags[tagId];
  while (tag) {
    if (tag.onHold) return true;
    tag = tag.parentId ? data.tags[tag.parentId] : undefined;
  }
  return false;
}

function containerIsSequential(data: Data, task: Task): boolean {
  if (task.parentId) return data.tasks[task.parentId]?.groupType === 'sequential';
  if (task.projectId) return data.projects[task.projectId]?.type === 'sequential';
  return false;
}

function isFirstRemaining(data: Data, task: Task): boolean {
  const first = siblingsOf(data, task).find(isRemaining);
  return first?.id === task.id;
}

export type Availability = 'available' | 'blocked' | 'deferred' | 'onHold' | 'completed' | 'dropped';

/**
 * Whether a task can be worked on today.
 * - completed / dropped: the task, an enclosing group or its project is done
 * - onHold: its project is on hold, or one of its tags is on hold
 * - deferred: it, a group around it or its project has a defer date in the future
 * - blocked: it waits on an earlier item in a sequential project or group
 */
export function taskAvailability(data: Data, task: Task, today: DateStr): Availability {
  if (task.completedAt) return 'completed';
  if (task.droppedAt) return 'dropped';
  const chain = [task, ...ancestors(data, task)];
  for (const a of chain) {
    if (a.completedAt) return 'completed';
    if (a.droppedAt) return 'dropped';
  }
  const project = task.projectId ? data.projects[task.projectId] : undefined;
  if (project) {
    if (project.status === 'completed') return 'completed';
    if (project.status === 'dropped') return 'dropped';
    if (project.status === 'onHold') return 'onHold';
  }
  if (task.tagIds.some((id) => tagOnHold(data, id))) return 'onHold';
  if (project?.deferDate && project.deferDate > today) return 'deferred';
  for (const a of chain) if (a.deferDate && a.deferDate > today) return 'deferred';
  for (const a of chain) if (containerIsSequential(data, a) && !isFirstRemaining(data, a)) return 'blocked';
  return 'available';
}

export function hasRemainingChildren(data: Data, task: Task): boolean {
  return childrenOf(data, task.id).some(isRemaining);
}

/** Available and not a group that is waiting on its own subtasks. */
export function isActionable(data: Data, task: Task, today: DateStr): boolean {
  return taskAvailability(data, task, today) === 'available' && !hasRemainingChildren(data, task);
}

/** The earliest due date among the task, its groups and its project. */
export function effectiveDue(data: Data, task: Task): DateStr | null {
  let due: DateStr | null = null;
  const consider = (d: DateStr | null) => {
    if (d && (!due || d < due)) due = d;
  };
  consider(task.dueDate);
  for (const a of ancestors(data, task)) consider(a.dueDate);
  if (task.projectId) consider(data.projects[task.projectId]?.dueDate ?? null);
  return due;
}

export function effectiveFlagged(data: Data, task: Task): boolean {
  if (task.flagged) return true;
  if (ancestors(data, task).some((a) => a.flagged)) return true;
  return !!(task.projectId && data.projects[task.projectId]?.flagged);
}

export type DueState = 'overdue' | 'today' | 'soon' | null;

export function dueState(due: DateStr | null, today: DateStr): DueState {
  if (!due) return null;
  const d = diffDays(today, due);
  if (d < 0) return 'overdue';
  if (d === 0) return 'today';
  if (d <= 2) return 'soon';
  return null;
}

// ---- Projects, folders, tags ----

export function nextReviewDate(p: Project): DateStr {
  return addDays(p.lastReviewed, p.reviewEveryDays);
}

export function needsReview(p: Project, today: DateStr): boolean {
  return isProjectRemaining(p) && nextReviewDate(p) <= today;
}

export function foldersIn(data: Data, parentId: ID | null): Folder[] {
  return byOrder(Object.values(data.folders).filter((f) => f.parentId === parentId));
}

export function projectsIn(data: Data, folderId: ID | null): Project[] {
  return byOrder(Object.values(data.projects).filter((p) => p.folderId === folderId));
}

export function tagsIn(data: Data, parentId: ID | null): Tag[] {
  return byOrder(Object.values(data.tags).filter((t) => t.parentId === parentId));
}

/** Every project in sidebar order (folders first, depth-first). */
export function allProjectsInOrder(data: Data): Project[] {
  const out: Project[] = [];
  const walk = (folderId: ID | null) => {
    for (const f of foldersIn(data, folderId)) walk(f.id);
    out.push(...projectsIn(data, folderId));
  };
  walk(null);
  return out;
}

export function flattenTags(data: Data): { tag: Tag; depth: number }[] {
  const out: { tag: Tag; depth: number }[] = [];
  const walk = (parentId: ID | null, depth: number) => {
    for (const t of tagsIn(data, parentId)) {
      out.push({ tag: t, depth });
      walk(t.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

export function tagWithDescendants(data: Data, tagId: ID): Set<ID> {
  const out = new Set<ID>([tagId]);
  const walk = (id: ID) => {
    for (const t of tagsIn(data, id)) {
      out.add(t.id);
      walk(t.id);
    }
  };
  walk(tagId);
  return out;
}

export function folderPath(data: Data, folderId: ID | null): string {
  const names: string[] = [];
  let f = folderId ? data.folders[folderId] : undefined;
  while (f) {
    names.unshift(f.name);
    f = f.parentId ? data.folders[f.parentId] : undefined;
  }
  return names.join(' / ');
}

export function isFolderDescendant(data: Data, folderId: ID, maybeAncestor: ID): boolean {
  let f: Folder | undefined = data.folders[folderId];
  while (f) {
    if (f.id === maybeAncestor) return true;
    f = f.parentId ? data.folders[f.parentId] : undefined;
  }
  return false;
}

export function isTagDescendant(data: Data, tagId: ID, maybeAncestor: ID): boolean {
  let t: Tag | undefined = data.tags[tagId];
  while (t) {
    if (t.id === maybeAncestor) return true;
    t = t.parentId ? data.tags[t.parentId] : undefined;
  }
  return false;
}

export function countActionable(data: Data, tasks: Task[], today: DateStr): number {
  let n = 0;
  for (const t of tasks) if (isActionable(data, t, today)) n++;
  return n;
}
