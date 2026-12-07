/** Converts the JSON produced by exportScript.js (run inside OmniFocus) into TomFocus data. */
import { toDateStr, todayStr } from '../dates';
import { emptyData } from '../ops';
import type { Data, DateStr, Folder, Project, RepeatRule, Tag, Task } from '../types';

export interface OFFolder {
  id: string;
  name: string;
  parentId: string | null;
  dropped?: boolean;
}

export interface OFTag {
  id: string;
  name: string;
  parentId: string | null;
  status: 'active' | 'onHold' | 'dropped';
}

export interface OFProject {
  id: string;
  name: string;
  note?: string;
  folderId: string | null;
  status: 'active' | 'onHold' | 'done' | 'dropped';
  type: 'parallel' | 'sequential' | 'single';
  flagged?: boolean;
  deferDate?: string | null;
  dueDate?: string | null;
  completionDate?: string | null;
  tagIds?: string[];
  review?: { steps: number; unit: string } | null;
  lastReviewDate?: string | null;
}

export interface OFTask {
  id: string;
  name: string;
  note?: string;
  projectId: string | null;
  parentId: string | null;
  flagged?: boolean;
  deferDate?: string | null;
  dueDate?: string | null;
  completionDate?: string | null;
  dropDate?: string | null;
  sequential?: boolean;
  estimatedMinutes?: number | null;
  tagIds?: string[];
  repeat?: { rule: string; from: 'due' | 'completion' } | null;
}

export interface OFExport {
  format: 'omnifocus-export';
  version: number;
  exportedAt?: string;
  keepDoneDays?: number;
  folders: OFFolder[];
  projects: OFProject[];
  tags: OFTag[];
  tasks: OFTask[];
  skipped?: { completed: number; dropped: number };
}

export interface ImportStats {
  folders: number;
  projects: { active: number; onHold: number; completed: number; dropped: number };
  tasks: { inbox: number; remaining: number; completed: number; dropped: number };
  tags: number;
  repeating: number;
  skipped: { completed: number; dropped: number };
  keepDoneDays: number | null;
}

export interface ImportResult {
  data: Data;
  stats: ImportStats;
  warnings: string[];
}

export function isOmniFocusExport(x: unknown): x is OFExport {
  if (!x || typeof x !== 'object') return false;
  const o = x as Record<string, unknown>;
  return (
    o.format === 'omnifocus-export' &&
    Array.isArray(o.folders) &&
    Array.isArray(o.projects) &&
    Array.isArray(o.tags) &&
    Array.isArray(o.tasks)
  );
}

/** IDs are prefixed so OmniFocus items can never collide with TomFocus ones, and re-importing updates them. */
const idOf = (ofId: string) => `of-${ofId}`;

/** OmniFocus stores date-times; TomFocus uses calendar dates in your time zone. */
function localDate(isoStr: string | null | undefined): DateStr | null {
  if (!isoStr) return null;
  const d = new Date(isoStr);
  return Number.isNaN(d.getTime()) ? null : toDateStr(d);
}

function reviewDays(review: OFProject['review']): number {
  if (!review) return 7;
  const steps = Math.max(1, Number(review.steps) || 1);
  const unit = String(review.unit).toLowerCase();
  const per = unit.startsWith('day') ? 1 : unit.startsWith('week') ? 7 : unit.startsWith('month') ? 30 : unit.startsWith('year') ? 365 : 7;
  return steps * per;
}

const FREQ: Record<string, RepeatRule['unit']> = { DAILY: 'day', WEEKLY: 'week', MONTHLY: 'month', YEARLY: 'year' };

/** Maps an iCalendar RRULE to TomFocus's simpler repeat. Returns whether detail was lost. */
export function convertRepeat(
  repeat: OFTask['repeat'],
): { rule: RepeatRule | null; approximate: boolean } {
  if (!repeat?.rule) return { rule: null, approximate: false };
  const parts = Object.fromEntries(
    repeat.rule
      .replace(/^RRULE:/i, '')
      .split(';')
      .map((kv) => kv.split('=') as [string, string])
      .filter(([k, v]) => k && v)
      .map(([k, v]) => [k.toUpperCase(), v]),
  );
  const freq = String(parts.FREQ ?? '').toUpperCase();
  const unit = FREQ[freq];
  const every = Math.max(1, Number(parts.INTERVAL) || 1);
  const extras = Object.keys(parts).filter((k) => k !== 'FREQ' && k !== 'INTERVAL');
  if (!unit) {
    // Hourly or minutely repeats: the closest TomFocus can do is daily.
    return { rule: { every: 1, unit: 'day', from: repeat.from }, approximate: true };
  }
  return { rule: { every, unit, from: repeat.from }, approximate: extras.length > 0 };
}

export function convertOmniFocus(src: OFExport, now: Date = new Date()): ImportResult {
  const data = emptyData();
  const warnings: string[] = [];
  const today = todayStr(now);
  const stamp = now.toISOString();
  const stats: ImportStats = {
    folders: 0,
    projects: { active: 0, onHold: 0, completed: 0, dropped: 0 },
    tasks: { inbox: 0, remaining: 0, completed: 0, dropped: 0 },
    tags: 0,
    repeating: 0,
    skipped: { completed: src.skipped?.completed ?? 0, dropped: src.skipped?.dropped ?? 0 },
    keepDoneDays: typeof src.keepDoneDays === 'number' ? src.keepDoneDays : null,
  };

  // Folders (dropped folders are kept; TomFocus folders have no status).
  const folderIds = new Set(src.folders.map((f) => f.id));
  src.folders.forEach((f, i) => {
    const folder: Folder = {
      id: idOf(f.id),
      name: f.name || 'Untitled folder',
      parentId: f.parentId && folderIds.has(f.parentId) ? idOf(f.parentId) : null,
      order: i + 1,
    };
    data.folders[folder.id] = folder;
    stats.folders++;
  });
  const droppedFolders = src.folders.filter((f) => f.dropped).length;
  if (droppedFolders) warnings.push(`${droppedFolders} dropped folder(s) were imported as normal folders.`);

  // Tags. TomFocus has no "dropped" tags, so those come in on hold.
  const tagIds = new Set(src.tags.map((t) => t.id));
  let droppedTags = 0;
  src.tags.forEach((t, i) => {
    if (t.status === 'dropped') droppedTags++;
    const tag: Tag = {
      id: idOf(t.id),
      name: t.name || 'Untitled tag',
      parentId: t.parentId && tagIds.has(t.parentId) ? idOf(t.parentId) : null,
      onHold: t.status !== 'active',
      order: i + 1,
    };
    data.tags[tag.id] = tag;
    stats.tags++;
  });
  if (droppedTags) warnings.push(`${droppedTags} dropped tag(s) were imported as on hold.`);
  const mapTags = (ids: string[] | undefined) => (ids ?? []).filter((id) => tagIds.has(id)).map(idOf);

  // Projects
  const projectIds = new Set<string>();
  src.projects.forEach((p, i) => {
    projectIds.add(p.id);
    const status: Project['status'] =
      p.status === 'done' ? 'completed' : p.status === 'dropped' ? 'dropped' : p.status === 'onHold' ? 'onHold' : 'active';
    const project: Project = {
      id: idOf(p.id),
      name: p.name || 'Untitled project',
      note: p.note ?? '',
      folderId: p.folderId && folderIds.has(p.folderId) ? idOf(p.folderId) : null,
      type: p.type === 'sequential' || p.type === 'single' ? p.type : 'parallel',
      status,
      flagged: !!p.flagged,
      deferDate: localDate(p.deferDate),
      dueDate: localDate(p.dueDate),
      tagIds: mapTags(p.tagIds),
      reviewEveryDays: reviewDays(p.review),
      lastReviewed: localDate(p.lastReviewDate) ?? today,
      order: i + 1,
      createdAt: stamp,
      completedAt: status === 'completed' || status === 'dropped' ? (p.completionDate ?? stamp) : null,
    };
    data.projects[project.id] = project;
    stats.projects[status]++;
  });

  // Actions. The export lists them in outline order, so the index is their order.
  const taskIds = new Set(src.tasks.map((t) => t.id));
  let approximateRepeats = 0;
  let orphans = 0;
  src.tasks.forEach((t, i) => {
    const projectId = t.projectId && projectIds.has(t.projectId) ? t.projectId : null;
    if (t.projectId && !projectId) orphans++;
    const parentId = t.parentId && taskIds.has(t.parentId) ? t.parentId : null;
    const { rule, approximate } = convertRepeat(t.repeat);
    let note = t.note ?? '';
    if (rule) stats.repeating++;
    if (approximate && t.repeat) {
      approximateRepeats++;
      note = `${note}${note ? '\n\n' : ''}[OmniFocus repeat: ${t.repeat.rule}]`;
    }
    const task: Task = {
      id: idOf(t.id),
      title: t.name ?? '',
      note,
      projectId: projectId ? idOf(projectId) : null,
      parentId: parentId ? idOf(parentId) : null,
      order: i + 1,
      groupType: t.sequential ? 'sequential' : 'parallel',
      flagged: !!t.flagged,
      deferDate: localDate(t.deferDate),
      dueDate: localDate(t.dueDate),
      estimateMinutes: typeof t.estimatedMinutes === 'number' && t.estimatedMinutes > 0 ? t.estimatedMinutes : null,
      tagIds: mapTags(t.tagIds),
      repeat: rule,
      completedAt: t.completionDate ?? null,
      droppedAt: t.completionDate ? null : (t.dropDate ?? null),
      createdAt: stamp,
    };
    data.tasks[task.id] = task;
    if (task.completedAt) stats.tasks.completed++;
    else if (task.droppedAt) stats.tasks.dropped++;
    else if (!task.projectId) stats.tasks.inbox++;
    else stats.tasks.remaining++;
  });

  // A subtask must live in the same project as its parent.
  for (const task of Object.values(data.tasks)) {
    if (task.parentId) {
      const parent = data.tasks[task.parentId];
      if (parent && parent.projectId !== task.projectId) task.projectId = parent.projectId;
    }
  }

  if (approximateRepeats) {
    warnings.push(
      `${approximateRepeats} repeating action(s) use rules TomFocus can't fully express (e.g. specific weekdays). ` +
        'They repeat at the closest simple interval, and the original rule is copied into their note.',
    );
  }
  if (orphans) warnings.push(`${orphans} action(s) belonged to a project that wasn't exported; they went to the Inbox.`);
  return { data, stats, warnings };
}

/** Adds imported records on top of existing data (same IDs are replaced, so re-importing updates). */
export function mergeData(current: Data, incoming: Data): Data {
  return {
    version: 1,
    folders: { ...current.folders, ...incoming.folders },
    projects: { ...current.projects, ...incoming.projects },
    tasks: { ...current.tasks, ...incoming.tasks },
    tags: { ...current.tags, ...incoming.tags },
  };
}

