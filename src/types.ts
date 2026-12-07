export type ID = string;

/** How the children of a container become available. */
export type GroupType = 'parallel' | 'sequential';

/** Single-action lists hold unrelated actions; they behave like parallel projects. */
export type ProjectType = 'parallel' | 'sequential' | 'single';

export type ProjectStatus = 'active' | 'onHold' | 'completed' | 'dropped';

export type RepeatUnit = 'day' | 'week' | 'month' | 'year';

export interface RepeatRule {
  every: number;
  unit: RepeatUnit;
  /** 'due': next dates are shifted from the previous dates. 'completion': from the day it was completed. */
  from: 'due' | 'completion';
}

/** Calendar dates are stored as local 'YYYY-MM-DD' strings. Timestamps are ISO strings. */
export type DateStr = string;

export interface Folder {
  id: ID;
  name: string;
  parentId: ID | null;
  order: number;
}

export interface Project {
  id: ID;
  name: string;
  note: string;
  folderId: ID | null;
  type: ProjectType;
  status: ProjectStatus;
  flagged: boolean;
  deferDate: DateStr | null;
  dueDate: DateStr | null;
  tagIds: ID[];
  reviewEveryDays: number;
  lastReviewed: DateStr;
  order: number;
  createdAt: string;
  completedAt: string | null;
}

export interface Task {
  id: ID;
  title: string;
  note: string;
  /** null means the task lives in the Inbox. */
  projectId: ID | null;
  /** Set when this task is a subtask of another task (an action group). */
  parentId: ID | null;
  order: number;
  /** How this task's own subtasks become available. */
  groupType: GroupType;
  flagged: boolean;
  deferDate: DateStr | null;
  dueDate: DateStr | null;
  estimateMinutes: number | null;
  tagIds: ID[];
  repeat: RepeatRule | null;
  completedAt: string | null;
  droppedAt: string | null;
  createdAt: string;
}

export interface Tag {
  id: ID;
  name: string;
  parentId: ID | null;
  onHold: boolean;
  order: number;
}

export interface Data {
  version: 1;
  folders: Record<ID, Folder>;
  projects: Record<ID, Project>;
  tasks: Record<ID, Task>;
  tags: Record<ID, Tag>;
}
