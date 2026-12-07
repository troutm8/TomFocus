/**
 * Pure data operations: each takes the current Data and returns new Data.
 * The store wraps these; tests call them directly.
 */
import { addDays, addInterval, diffDays, toDateStr, todayStr } from './dates';
import {
  ancestors,
  childrenOf,
  descendantIds,
  foldersIn,
  isFolderDescendant,
  isTagDescendant,
  projectsIn,
  roots,
  siblingsOf,
  tagsIn,
} from './logic';
import type { Data, Folder, ID, Project, Tag, Task } from './types';

export type Position = 'start' | 'end' | { after: ID } | { before: ID };

export function newId(): ID {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

export function emptyData(): Data {
  return { version: 1, folders: {}, projects: {}, tasks: {}, tags: {} };
}

/** Insert or move `item` among `sibs` and renumber everyone 1..n. */
function reorder<T extends { id: ID; order: number }>(sibs: T[], item: T, pos: Position): T[] {
  const list = sibs.filter((s) => s.id !== item.id);
  let idx = list.length;
  if (pos === 'start') idx = 0;
  else if (pos !== 'end') {
    const ref = 'after' in pos ? pos.after : pos.before;
    const i = list.findIndex((s) => s.id === ref);
    if (i >= 0) idx = 'after' in pos ? i + 1 : i;
  }
  list.splice(idx, 0, item);
  return list.map((s, i) => (s.order === i + 1 ? s : { ...s, order: i + 1 }));
}

type Collection = 'tasks' | 'projects' | 'folders' | 'tags';
type ItemOf<K extends Collection> = Data[K][string];

function put<K extends Collection>(data: Data, key: K, items: ItemOf<K>[]): Data {
  const map = { ...data[key] } as Record<ID, ItemOf<K>>;
  for (const it of items) map[it.id] = it;
  return { ...data, [key]: map };
}

function siblingsFor(data: Data, projectId: ID | null, parentId: ID | null): Task[] {
  return parentId ? childrenOf(data, parentId) : roots(data, projectId);
}

// ---------------- Tasks ----------------

export function makeTask(init: Partial<Task> = {}): Task {
  return {
    id: newId(),
    title: '',
    note: '',
    projectId: null,
    parentId: null,
    order: 0,
    groupType: 'parallel',
    flagged: false,
    deferDate: null,
    dueDate: null,
    estimateMinutes: null,
    tagIds: [],
    repeat: null,
    completedAt: null,
    droppedAt: null,
    createdAt: new Date().toISOString(),
    ...init,
  };
}

export function addTask(data: Data, init: Partial<Task> = {}, pos: Position = 'end'): [Data, ID] {
  const parent = init.parentId ? data.tasks[init.parentId] : undefined;
  const projectId = parent ? parent.projectId : (init.projectId ?? null);
  const task = makeTask({ ...init, projectId, parentId: parent ? parent.id : null });
  return [put(data, 'tasks', reorder(siblingsFor(data, projectId, task.parentId), task, pos)), task.id];
}

export function updateTask(data: Data, id: ID, patch: Partial<Task>): Data {
  const t = data.tasks[id];
  if (!t) return data;
  return put(data, 'tasks', [{ ...t, ...patch }]);
}

export function deleteTask(data: Data, id: ID): Data {
  if (!data.tasks[id]) return data;
  const tasks = { ...data.tasks };
  for (const x of [id, ...descendantIds(data, id)]) delete tasks[x];
  return { ...data, tasks };
}

/** Create the next occurrence of a repeating task (with its subtasks) right after it. */
function spawnRepeat(data: Data, t: Task, today: string): Data {
  if (!t.repeat) return data;
  const { every, unit, from } = t.repeat;
  let due = t.dueDate;
  let defer = t.deferDate;
  if (from === 'due') {
    if (due) due = addInterval(due, every, unit);
    if (defer) defer = addInterval(defer, every, unit);
    if (!due && !defer) defer = addInterval(today, every, unit);
  } else {
    const anchor = addInterval(today, every, unit);
    if (due) {
      const lead = defer ? diffDays(defer, due) : null;
      due = anchor;
      defer = lead === null ? null : addDays(anchor, -lead);
    } else {
      defer = anchor;
    }
  }

  const subtree = [t.id, ...descendantIds(data, t.id)];
  const ids = new Map(subtree.map((x) => [x, newId()]));
  const created = new Date().toISOString();
  const clones = subtree.map((x) => {
    const o = data.tasks[x];
    const isRoot = x === t.id;
    return {
      ...o,
      id: ids.get(x)!,
      parentId: isRoot ? o.parentId : ids.get(o.parentId!)!,
      completedAt: null,
      droppedAt: null,
      createdAt: created,
      ...(isRoot ? { dueDate: due, deferDate: defer } : {}),
    };
  });
  let d = put(data, 'tasks', clones.slice(1));
  const root = clones[0];
  d = put(d, 'tasks', reorder(siblingsFor(d, root.projectId, root.parentId), root, { after: t.id }));
  return d;
}

export function setCompleted(data: Data, id: ID, done: boolean, now: Date = new Date()): Data {
  const t = data.tasks[id];
  if (!t) return data;
  if (!done) {
    let d = updateTask(data, id, { completedAt: null, droppedAt: null });
    for (const a of ancestors(d, t)) if (a.completedAt) d = updateTask(d, a.id, { completedAt: null });
    return d;
  }
  if (t.completedAt) return data;
  let d = data;
  if (t.repeat) d = spawnRepeat(d, t, toDateStr(now));
  const stamp = now.toISOString();
  const tasks = { ...d.tasks };
  for (const x of [id, ...descendantIds(d, id)]) {
    const it = tasks[x];
    if (!it.completedAt && !it.droppedAt) tasks[x] = { ...it, completedAt: stamp };
  }
  return { ...d, tasks };
}

export function setDropped(data: Data, id: ID, dropped: boolean, now: Date = new Date()): Data {
  const t = data.tasks[id];
  if (!t) return data;
  return updateTask(data, id, { droppedAt: dropped ? now.toISOString() : null, completedAt: null });
}

/** Make the task a subtask of the sibling above it. */
export function indentTask(data: Data, id: ID): Data {
  const t = data.tasks[id];
  if (!t) return data;
  const sibs = siblingsOf(data, t);
  const i = sibs.findIndex((s) => s.id === id);
  if (i <= 0) return data;
  const prev = sibs[i - 1];
  return put(data, 'tasks', reorder(childrenOf(data, prev.id), { ...t, parentId: prev.id }, 'end'));
}

/** Move the task out of its group, placing it just after the group. */
export function outdentTask(data: Data, id: ID): Data {
  const t = data.tasks[id];
  if (!t?.parentId) return data;
  const parent = data.tasks[t.parentId];
  const moved = { ...t, parentId: parent.parentId };
  return put(data, 'tasks', reorder(siblingsFor(data, parent.projectId, parent.parentId), moved, { after: parent.id }));
}

export function moveTask(data: Data, id: ID, dir: -1 | 1): Data {
  const t = data.tasks[id];
  if (!t) return data;
  const sibs = siblingsOf(data, t);
  const i = sibs.findIndex((s) => s.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= sibs.length) return data;
  return put(data, 'tasks', reorder(sibs, t, dir < 0 ? { before: sibs[j].id } : { after: sibs[j].id }));
}

export type DropZone = 'before' | 'after' | 'inside';

/**
 * Drag and drop: put a task just before or after another task (becoming its sibling),
 * or inside it (as its last subtask). Subtasks travel with it.
 */
export function moveTaskNear(data: Data, id: ID, targetId: ID, where: DropZone): Data {
  const t = data.tasks[id];
  const target = data.tasks[targetId];
  if (!t || !target || id === targetId) return data;
  if (descendantIds(data, id).includes(targetId)) return data; // can't drop a task into itself
  const moved: Task =
    where === 'inside'
      ? { ...t, parentId: target.id, projectId: target.projectId }
      : { ...t, parentId: target.parentId, projectId: target.projectId };
  const sibs = where === 'inside' ? childrenOf(data, target.id) : siblingsFor(data, target.projectId, target.parentId);
  const pos: Position = where === 'inside' ? 'end' : where === 'before' ? { before: targetId } : { after: targetId };
  let d = put(data, 'tasks', reorder(sibs, moved, pos));
  if (moved.projectId !== t.projectId) {
    d = put(
      d,
      'tasks',
      descendantIds(d, id).map((x) => ({ ...d.tasks[x], projectId: moved.projectId })),
    );
  }
  return d;
}

/** Move a task (and its subtasks) to the end of a project, or to the Inbox when projectId is null. */
export function moveTaskToProject(data: Data, id: ID, projectId: ID | null): Data {
  const t = data.tasks[id];
  if (!t || (t.projectId === projectId && !t.parentId)) return data;
  let d = put(data, 'tasks', reorder(roots(data, projectId), { ...t, projectId, parentId: null }, 'end'));
  d = put(
    d,
    'tasks',
    descendantIds(d, id).map((x) => ({ ...d.tasks[x], projectId })),
  );
  return d;
}

// ---------------- Projects ----------------

export function addProject(data: Data, init: Partial<Project> = {}, pos: Position = 'end'): [Data, ID] {
  const p: Project = {
    id: newId(),
    name: '',
    note: '',
    folderId: null,
    type: 'parallel',
    status: 'active',
    flagged: false,
    deferDate: null,
    dueDate: null,
    tagIds: [],
    reviewEveryDays: 7,
    lastReviewed: todayStr(),
    order: 0,
    createdAt: new Date().toISOString(),
    completedAt: null,
    ...init,
  };
  return [put(data, 'projects', reorder(projectsIn(data, p.folderId), p, pos)), p.id];
}

export function updateProject(data: Data, id: ID, patch: Partial<Project>): Data {
  const p = data.projects[id];
  if (!p) return data;
  const next: Project = { ...p, ...patch };
  if (patch.status && patch.status !== p.status) {
    const done = patch.status === 'completed' || patch.status === 'dropped';
    next.completedAt = done ? new Date().toISOString() : null;
  }
  if (patch.folderId !== undefined && patch.folderId !== p.folderId) {
    return put(data, 'projects', reorder(projectsIn(data, next.folderId), next, 'end'));
  }
  return put(data, 'projects', [next]);
}

export function deleteProject(data: Data, id: ID): Data {
  if (!data.projects[id]) return data;
  const projects = { ...data.projects };
  delete projects[id];
  const tasks = Object.fromEntries(Object.entries(data.tasks).filter(([, t]) => t.projectId !== id));
  return { ...data, projects, tasks };
}

export function markReviewed(data: Data, id: ID, today: string = todayStr()): Data {
  return updateProject(data, id, { lastReviewed: today });
}

// ---------------- Folders ----------------

export function addFolder(data: Data, init: Partial<Folder> = {}): [Data, ID] {
  const f: Folder = { id: newId(), name: '', parentId: null, order: 0, ...init };
  return [put(data, 'folders', reorder(foldersIn(data, f.parentId), f, 'end')), f.id];
}

export function updateFolder(data: Data, id: ID, patch: Partial<Folder>): Data {
  const f = data.folders[id];
  if (!f) return data;
  if (patch.parentId && isFolderDescendant(data, patch.parentId, id)) return data;
  const next = { ...f, ...patch };
  if (patch.parentId !== undefined && patch.parentId !== f.parentId) {
    return put(data, 'folders', reorder(foldersIn(data, next.parentId), next, 'end'));
  }
  return put(data, 'folders', [next]);
}

/** Deleting a folder keeps its contents, moving them up one level. */
export function deleteFolder(data: Data, id: ID): Data {
  const f = data.folders[id];
  if (!f) return data;
  const folders = { ...data.folders };
  delete folders[id];
  for (const c of Object.values(folders)) if (c.parentId === id) folders[c.id] = { ...c, parentId: f.parentId };
  const projects = { ...data.projects };
  for (const p of Object.values(projects)) if (p.folderId === id) projects[p.id] = { ...p, folderId: f.parentId };
  return { ...data, folders, projects };
}

// ---------------- Tags ----------------

export function addTag(data: Data, init: Partial<Tag> = {}): [Data, ID] {
  const t: Tag = { id: newId(), name: '', parentId: null, onHold: false, order: 0, ...init };
  return [put(data, 'tags', reorder(tagsIn(data, t.parentId), t, 'end')), t.id];
}

export function updateTag(data: Data, id: ID, patch: Partial<Tag>): Data {
  const t = data.tags[id];
  if (!t) return data;
  if (patch.parentId && isTagDescendant(data, patch.parentId, id)) return data;
  const next = { ...t, ...patch };
  if (patch.parentId !== undefined && patch.parentId !== t.parentId) {
    return put(data, 'tags', reorder(tagsIn(data, next.parentId), next, 'end'));
  }
  return put(data, 'tags', [next]);
}

export function deleteTag(data: Data, id: ID): Data {
  const tag = data.tags[id];
  if (!tag) return data;
  const tags = { ...data.tags };
  delete tags[id];
  for (const c of Object.values(tags)) if (c.parentId === id) tags[c.id] = { ...c, parentId: tag.parentId };
  const strip = <T extends { tagIds: ID[] }>(x: T): T =>
    x.tagIds.includes(id) ? { ...x, tagIds: x.tagIds.filter((t) => t !== id) } : x;
  const tasks = Object.fromEntries(Object.entries(data.tasks).map(([k, v]) => [k, strip(v)]));
  const projects = Object.fromEntries(Object.entries(data.projects).map(([k, v]) => [k, strip(v)]));
  return { ...data, tags, tasks, projects };
}

/** Find a tag by name (case-insensitive) or create it at the top level. */
export function ensureTag(data: Data, name: string): [Data, ID] {
  const wanted = name.trim().toLowerCase();
  const found = Object.values(data.tags).find((t) => t.name.toLowerCase() === wanted);
  if (found) return [data, found.id];
  return addTag(data, { name: name.trim() });
}
