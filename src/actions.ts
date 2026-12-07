/** UI-level actions that touch both the data store and the UI store. */
import { todayStr } from './dates';
import type { Position } from './ops';
import { useData } from './store';
import type { ID, Task } from './types';
import { useUI } from './ui';

/** Fields a new task inherits from the current perspective (e.g. a tag view tags it). */
function contextDefaults(): Partial<Task> {
  const { view, forecastDay } = useUI.getState();
  switch (view.kind) {
    case 'tag':
      return { tagIds: [view.id] };
    case 'flagged':
      return { flagged: true };
    case 'forecast':
      return { dueDate: forecastDay && /^\d{4}-/.test(forecastDay) ? forecastDay : todayStr() };
    default:
      return {};
  }
}

function created(id: ID): ID {
  const ui = useUI.getState();
  ui.addSticky(id);
  ui.select({ type: 'task', id });
  ui.requestFocus(id);
  return id;
}

/** "New action" in whatever the user is looking at. */
export function newActionInContext(): ID {
  const ui = useUI.getState();
  const data = useData.getState();
  const v = ui.view;
  const sel = ui.selection;
  const selTask = sel?.type === 'task' ? data.tasks[sel.id] : undefined;
  let init: Partial<Task> = { ...contextDefaults() };
  let pos: Position = 'end';

  const after = (t: Task) => {
    init = { ...init, projectId: t.projectId, parentId: t.parentId };
    pos = { after: t.id };
  };

  if (v.kind === 'inbox') {
    if (selTask && selTask.projectId === null) after(selTask);
  } else if (v.kind === 'project') {
    init.projectId = v.id;
    if (selTask?.projectId === v.id) after(selTask);
  } else if (v.kind === 'projects' || v.kind === 'review') {
    if (selTask) after(selTask);
    else if (sel?.type === 'project') init.projectId = sel.id;
  }
  return created(data.addTask(init, pos));
}

/** Enter in a row: a new sibling right below it. */
export function newActionAfter(task: Task): ID {
  const data = useData.getState();
  return created(
    data.addTask({ ...contextDefaults(), projectId: task.projectId, parentId: task.parentId }, { after: task.id }),
  );
}

export function newActionIn(projectId: ID | null): ID {
  return created(useData.getState().addTask({ ...contextDefaults(), projectId }));
}

export function toggleComplete(id: ID): void {
  const data = useData.getState();
  const t = data.tasks[id];
  if (!t) return;
  useUI.getState().addSticky(id);
  if (t.completedAt || t.droppedAt) data.setCompleted(id, false);
  else data.setCompleted(id, true);
}

export function toggleDropped(id: ID): void {
  const data = useData.getState();
  const t = data.tasks[id];
  if (!t) return;
  useUI.getState().addSticky(id);
  data.setDropped(id, !t.droppedAt);
}

export function deleteTaskWithConfirm(id: ID): void {
  const data = useData.getState();
  const t = data.tasks[id];
  if (!t) return;
  const hasKids = Object.values(data.tasks).some((x) => x.parentId === id);
  if (hasKids && !confirm(`Delete “${t.title || 'Untitled'}” and its subtasks?`)) return;
  const ui = useUI.getState();
  if (ui.selection?.id === id) {
    ui.select(null);
    ui.closeSheet();
  }
  data.deleteTask(id);
}

/** Move keyboard focus to the title of the row above or below. Returns the task id focused. */
export function focusAdjacentRow(fromId: ID | null, dir: -1 | 1): ID | null {
  const inputs = [...document.querySelectorAll<HTMLInputElement>('[data-task-input]')];
  if (!inputs.length) return null;
  const i = fromId ? inputs.findIndex((el) => el.dataset.taskInput === fromId) : -1;
  const target = i < 0 ? inputs[dir > 0 ? 0 : inputs.length - 1] : inputs[i + dir];
  if (!target) return null;
  target.focus();
  return target.dataset.taskInput ?? null;
}

export function exportData(): void {
  const s = useData.getState();
  const json = JSON.stringify(
    { version: 1, folders: s.folders, projects: s.projects, tasks: s.tasks, tags: s.tags },
    null,
    2,
  );
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
  a.download = `tomfocus-${todayStr()}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
}
