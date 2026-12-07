import { describe, expect, it } from 'vitest';
import { addInterval, diffDays, parseNaturalDate } from './dates';
import { childrenOf, effectiveDue, isActionable, roots, taskAvailability } from './logic';
import * as ops from './ops';
import { parseQuickEntry } from './quickEntry';
import { seedData } from './seed';
import type { Data, ID, Task } from './types';

const TODAY = '2026-12-07'; // a Monday

function build() {
  let d: Data = ops.emptyData();
  const take = (r: [Data, ID]) => {
    d = r[0];
    return r[1];
  };
  return {
    get data() {
      return d;
    },
    set data(v: Data) {
      d = v;
    },
    take,
    task: (title: string, extra: Partial<Task> = {}) => take(ops.addTask(d, { title, ...extra })),
  };
}

describe('availability', () => {
  it('only the first remaining action of a sequential project is available', () => {
    const b = build();
    const p = b.take(ops.addProject(b.data, { name: 'Seq', type: 'sequential' }));
    const a = b.task('A', { projectId: p });
    const c = b.task('B', { projectId: p });
    expect(taskAvailability(b.data, b.data.tasks[a], TODAY)).toBe('available');
    expect(taskAvailability(b.data, b.data.tasks[c], TODAY)).toBe('blocked');
    b.data = ops.setCompleted(b.data, a, true);
    expect(taskAvailability(b.data, b.data.tasks[c], TODAY)).toBe('available');
  });

  it('parallel and single-action projects make everything available', () => {
    const b = build();
    for (const type of ['parallel', 'single'] as const) {
      const p = b.take(ops.addProject(b.data, { type }));
      const x = b.task('x', { projectId: p });
      const y = b.task('y', { projectId: p });
      expect(taskAvailability(b.data, b.data.tasks[x], TODAY)).toBe('available');
      expect(taskAvailability(b.data, b.data.tasks[y], TODAY)).toBe('available');
    }
  });

  it('defer dates, on-hold tags and on-hold projects block actions', () => {
    const b = build();
    const later = b.task('later', { deferDate: '2026-12-10' });
    const now = b.task('now', { deferDate: TODAY });
    const tag = b.take(ops.addTag(b.data, { name: 'Waiting', onHold: true }));
    const waiting = b.task('waiting', { tagIds: [tag] });
    const p = b.take(ops.addProject(b.data, { status: 'onHold' }));
    const held = b.task('held', { projectId: p });
    expect(taskAvailability(b.data, b.data.tasks[later], TODAY)).toBe('deferred');
    expect(taskAvailability(b.data, b.data.tasks[now], TODAY)).toBe('available');
    expect(taskAvailability(b.data, b.data.tasks[waiting], TODAY)).toBe('onHold');
    expect(taskAvailability(b.data, b.data.tasks[held], TODAY)).toBe('onHold');
  });

  it('sequential groups inside a parallel project', () => {
    const b = build();
    const p = b.take(ops.addProject(b.data, { type: 'parallel' }));
    const g = b.task('group', { projectId: p, groupType: 'sequential' });
    const s1 = b.task('s1', { parentId: g });
    const s2 = b.task('s2', { parentId: g });
    expect(b.data.tasks[s1].projectId).toBe(p);
    expect(isActionable(b.data, b.data.tasks[g], TODAY)).toBe(false); // has remaining subtasks
    expect(isActionable(b.data, b.data.tasks[s1], TODAY)).toBe(true);
    expect(isActionable(b.data, b.data.tasks[s2], TODAY)).toBe(false);
  });

  it('effective due date is the earliest of task, group and project', () => {
    const b = build();
    const p = b.take(ops.addProject(b.data, { dueDate: '2026-12-20' }));
    const g = b.task('g', { projectId: p, dueDate: '2026-12-15' });
    const s = b.task('s', { parentId: g, dueDate: '2026-12-18' });
    expect(effectiveDue(b.data, b.data.tasks[s])).toBe('2026-12-15');
  });
});

describe('editing operations', () => {
  it('indents under the previous sibling and outdents back after the group', () => {
    const b = build();
    const a = b.task('a');
    const c = b.task('c');
    b.data = ops.indentTask(b.data, c);
    expect(b.data.tasks[c].parentId).toBe(a);
    expect(roots(b.data, null).map((t) => t.title)).toEqual(['a']);
    b.data = ops.outdentTask(b.data, c);
    expect(b.data.tasks[c].parentId).toBeNull();
    expect(roots(b.data, null).map((t) => t.title)).toEqual(['a', 'c']);
  });

  it('inserts after a given task and moves up and down', () => {
    const b = build();
    const a = b.task('a');
    b.task('c');
    b.take(ops.addTask(b.data, { title: 'b' }, { after: a }));
    expect(roots(b.data, null).map((t) => t.title)).toEqual(['a', 'b', 'c']);
    b.data = ops.moveTask(b.data, a, 1);
    expect(roots(b.data, null).map((t) => t.title)).toEqual(['b', 'a', 'c']);
  });

  it('drag and drop: before, after, inside, across projects, never into itself', () => {
    const b = build();
    const a = b.task('a');
    const c = b.task('c');
    const d = b.task('d');
    b.data = ops.moveTaskNear(b.data, d, a, 'before');
    expect(roots(b.data, null).map((t) => t.title)).toEqual(['d', 'a', 'c']);
    b.data = ops.moveTaskNear(b.data, d, c, 'after');
    expect(roots(b.data, null).map((t) => t.title)).toEqual(['a', 'c', 'd']);
    b.data = ops.moveTaskNear(b.data, d, a, 'inside');
    expect(childrenOf(b.data, a).map((t) => t.title)).toEqual(['d']);
    const before = b.data;
    b.data = ops.moveTaskNear(b.data, a, d, 'inside'); // a parent into its own subtask
    expect(b.data).toBe(before);
    const p = b.take(ops.addProject(b.data, {}));
    const x = b.task('x', { projectId: p });
    b.data = ops.moveTaskNear(b.data, a, x, 'after');
    expect(b.data.tasks[a].projectId).toBe(p);
    expect(b.data.tasks[d].projectId).toBe(p);
    expect(roots(b.data, p).map((t) => t.title)).toEqual(['x', 'a']);
  });

  it('moving a group to a project moves its subtasks too', () => {
    const b = build();
    const g = b.task('g');
    const s = b.task('s', { parentId: g });
    const p = b.take(ops.addProject(b.data, {}));
    b.data = ops.moveTaskToProject(b.data, g, p);
    expect(b.data.tasks[g].projectId).toBe(p);
    expect(b.data.tasks[s].projectId).toBe(p);
    expect(childrenOf(b.data, g).map((t) => t.id)).toEqual([s]);
  });

  it('completing a group completes its subtasks', () => {
    const b = build();
    const g = b.task('g');
    const s = b.task('s', { parentId: g });
    b.data = ops.setCompleted(b.data, g, true);
    expect(b.data.tasks[s].completedAt).not.toBeNull();
  });

  it('repeating from the previous due date', () => {
    const b = build();
    const t = b.task('weekly', { dueDate: '2026-12-07', repeat: { every: 1, unit: 'week', from: 'due' } });
    b.data = ops.setCompleted(b.data, t, true, new Date(2026, 11, 9));
    const list = roots(b.data, null);
    expect(list).toHaveLength(2);
    expect(list[1].completedAt).toBeNull();
    expect(list[1].dueDate).toBe('2026-12-14');
  });

  it('repeating from completion keeps the defer-to-due lead time', () => {
    const b = build();
    const t = b.task('monthly', {
      deferDate: '2026-11-28',
      dueDate: '2026-12-01',
      repeat: { every: 1, unit: 'month', from: 'completion' },
    });
    b.data = ops.setCompleted(b.data, t, true, new Date(2026, 11, 9));
    const next = roots(b.data, null).find((x) => !x.completedAt)!;
    expect(next.dueDate).toBe('2027-01-09');
    expect(next.deferDate).toBe('2027-01-06');
  });

  it('deleting a tag removes it from tasks', () => {
    const b = build();
    const tag = b.take(ops.addTag(b.data, { name: 'x' }));
    const t = b.task('t', { tagIds: [tag] });
    b.data = ops.deleteTag(b.data, tag);
    expect(b.data.tasks[t].tagIds).toEqual([]);
  });
});

describe('dates', () => {
  it('parses natural dates', () => {
    expect(parseNaturalDate('today', TODAY)).toBe(TODAY);
    expect(parseNaturalDate('tomorrow', TODAY)).toBe('2026-12-08');
    expect(parseNaturalDate('fri', TODAY)).toBe('2026-12-11');
    expect(parseNaturalDate('mon', TODAY)).toBe('2026-12-14');
    expect(parseNaturalDate('+3d', TODAY)).toBe('2026-12-10');
    expect(parseNaturalDate('2w', TODAY)).toBe('2026-12-21');
    expect(parseNaturalDate('1/15', TODAY)).toBe('2027-01-15');
    expect(parseNaturalDate('nonsense', TODAY)).toBeNull();
  });

  it('clamps month ends', () => {
    expect(addInterval('2026-01-31', 1, 'month')).toBe('2026-02-28');
    expect(diffDays('2026-12-31', '2027-01-02')).toBe(2);
  });
});

describe('quick entry', () => {
  it('parses tags, project, dates and flag', () => {
    const data = seedData(TODAY);
    const r = parseQuickEntry('Call Alex @calls @New_Tag ::home due:fri defer:tomorrow !', data, TODAY);
    expect(r.title).toBe('Call Alex');
    expect(r.flagged).toBe(true);
    expect(r.dueDate).toBe('2026-12-11');
    expect(r.deferDate).toBe('2026-12-08');
    expect(data.projects[r.projectId!].name).toBe('Home repairs');
    expect(r.tags.map((t) => [t.name, !!t.id])).toEqual([
      ['Calls', true],
      ['New Tag', false],
    ]);
  });
});
