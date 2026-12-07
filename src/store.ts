import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { todayStr } from './dates';
import * as ops from './ops';
import { seedData } from './seed';
import type { Data, Folder, ID, Project, Tag, Task } from './types';

export interface DataStore extends Data {
  addTask(init?: Partial<Task>, pos?: ops.Position): ID;
  updateTask(id: ID, patch: Partial<Task>): void;
  deleteTask(id: ID): void;
  setCompleted(id: ID, done: boolean): void;
  setDropped(id: ID, dropped: boolean): void;
  indentTask(id: ID): void;
  outdentTask(id: ID): void;
  moveTask(id: ID, dir: -1 | 1): void;
  moveTaskToProject(id: ID, projectId: ID | null): void;
  moveTaskNear(id: ID, targetId: ID, where: ops.DropZone): void;

  addProject(init?: Partial<Project>): ID;
  updateProject(id: ID, patch: Partial<Project>): void;
  deleteProject(id: ID): void;
  markReviewed(id: ID): void;

  addFolder(init?: Partial<Folder>): ID;
  updateFolder(id: ID, patch: Partial<Folder>): void;
  deleteFolder(id: ID): void;

  addTag(init?: Partial<Tag>): ID;
  updateTag(id: ID, patch: Partial<Tag>): void;
  deleteTag(id: ID): void;
  ensureTag(name: string): ID;

  replaceData(data: Data): void;
}

export function pickData(s: Data): Data {
  return { version: 1, folders: s.folders, projects: s.projects, tasks: s.tasks, tags: s.tags };
}

export function isValidData(x: unknown): x is Data {
  if (!x || typeof x !== 'object') return false;
  const d = x as Record<string, unknown>;
  return ['folders', 'projects', 'tasks', 'tags'].every((k) => d[k] && typeof d[k] === 'object');
}

export const useData = create<DataStore>()(
  persist(
    (set, get) => {
      const apply = (fn: (d: Data) => Data) => set(fn(pickData(get())));
      const applyId = (fn: (d: Data) => [Data, ID]) => {
        const [d, id] = fn(pickData(get()));
        set(d);
        return id;
      };
      return {
        ...seedData(),
        addTask: (init, pos) => applyId((d) => ops.addTask(d, init, pos)),
        updateTask: (id, patch) => apply((d) => ops.updateTask(d, id, patch)),
        deleteTask: (id) => apply((d) => ops.deleteTask(d, id)),
        setCompleted: (id, done) => apply((d) => ops.setCompleted(d, id, done)),
        setDropped: (id, dropped) => apply((d) => ops.setDropped(d, id, dropped)),
        indentTask: (id) => apply((d) => ops.indentTask(d, id)),
        outdentTask: (id) => apply((d) => ops.outdentTask(d, id)),
        moveTask: (id, dir) => apply((d) => ops.moveTask(d, id, dir)),
        moveTaskToProject: (id, projectId) => apply((d) => ops.moveTaskToProject(d, id, projectId)),
        moveTaskNear: (id, targetId, where) => apply((d) => ops.moveTaskNear(d, id, targetId, where)),

        addProject: (init) => applyId((d) => ops.addProject(d, init)),
        updateProject: (id, patch) => apply((d) => ops.updateProject(d, id, patch)),
        deleteProject: (id) => apply((d) => ops.deleteProject(d, id)),
        markReviewed: (id) => apply((d) => ops.markReviewed(d, id, todayStr())),

        addFolder: (init) => applyId((d) => ops.addFolder(d, init)),
        updateFolder: (id, patch) => apply((d) => ops.updateFolder(d, id, patch)),
        deleteFolder: (id) => apply((d) => ops.deleteFolder(d, id)),

        addTag: (init) => applyId((d) => ops.addTag(d, init)),
        updateTag: (id, patch) => apply((d) => ops.updateTag(d, id, patch)),
        deleteTag: (id) => apply((d) => ops.deleteTag(d, id)),
        ensureTag: (name) => applyId((d) => ops.ensureTag(d, name)),

        replaceData: (data) => set(pickData(data)),
      };
    },
    { name: 'tomfocus-data', version: 1, partialize: (s) => pickData(s) },
  ),
);
