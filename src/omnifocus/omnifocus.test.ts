import { describe, expect, it } from 'vitest';
import { childrenOf, roots, taskAvailability } from '../logic';
import { convertOmniFocus, convertRepeat, isOmniFocusExport, mergeData } from './convert';
import script from './exportScript.js?raw';

// ---- A tiny stand-in for OmniFocus's automation objects ----
const status = (...names: string[]) => Object.fromEntries(names.map((n) => [n, { name: n }]));
let seq = 0;
const ident = () => ({ primaryKey: `k${++seq}` });

class Tag {
  static Status = status('Active', 'OnHold', 'Dropped');
  id = ident();
  children: Tag[] = [];
  constructor(public name: string, public status = Tag.Status.Active, kids: Tag[] = []) {
    this.children = kids;
  }
}
class Task {
  static Status = status('Available', 'Blocked', 'Completed', 'Dropped');
  static RepetitionMethod = status('Fixed', 'DeferUntilDate', 'DueDate', 'None');
  static RepetitionScheduleType = status('Regularly', 'FromCompletion', 'None');
  id = ident();
  note = '';
  flagged = false;
  deferDate: Date | null = null;
  dueDate: Date | null = null;
  completed = false;
  completionDate: Date | null = null;
  dropDate: Date | null = null;
  sequential = false;
  estimatedMinutes: number | null = null;
  tags: Tag[] = [];
  repetitionRule: unknown = null;
  taskStatus = Task.Status.Available;
  children: Task[] = [];
  constructor(public name: string, props: Partial<Task> = {}) {
    Object.assign(this, props);
  }
}
class Project {
  static Status = status('Active', 'OnHold', 'Done', 'Dropped');
  id = ident();
  note = '';
  status = Project.Status.Active;
  sequential = false;
  containsSingletonActions = false;
  flagged = false;
  deferDate: Date | null = null;
  dueDate: Date | null = null;
  completionDate: Date | null = null;
  tags: Tag[] = [];
  reviewInterval = { steps: 2, unit: 'weeks' };
  lastReviewDate = new Date('2026-12-01T12:00:00Z');
  task: { children: Task[] };
  constructor(public name: string, children: Task[], props: Partial<Project> = {}) {
    this.task = { children };
    Object.assign(this, props);
  }
}
class Folder {
  static Status = status('Active', 'Dropped');
  id = ident();
  status = Folder.Status.Active;
  constructor(public name: string, public sections: (Folder | Project)[]) {}
}

function runExport(db: { library: (Folder | Project)[]; inbox: Task[]; tags: Tag[] }) {
  const pasteboard = { general: { string: '' } };
  class Alert {
    constructor(public title: string, public message: string) {}
    show() {}
  }
  const quiet = { log: () => {} };
  new Function('Folder', 'Project', 'Tag', 'Task', 'Pasteboard', 'Alert', 'library', 'inbox', 'tags', 'console', script)(
    Folder, Project, Tag, Task, pasteboard, Alert, db.library, db.inbox, db.tags, quiet,
  );
  return JSON.parse(pasteboard.general.string);
}

function sampleDb() {
  const errands = new Tag('Errands');
  const waiting = new Tag('Waiting', Tag.Status.OnHold);
  const old = new Tag('Old context', Tag.Status.Dropped);
  const home = new Tag('Home', Tag.Status.Active, [new Tag('Garage')]);
  const recently = new Date(Date.now() - 5 * 86400000);
  const longAgo = new Date(Date.now() - 400 * 86400000);

  const offsite = new Project(
    'Team offsite',
    [
      new Task('Pick dates', { tags: [waiting] }),
      new Task('Book venue', {
        dueDate: new Date('2026-12-20T17:00:00'),
        flagged: true,
        children: [new Task('Shortlist venues'), new Task('Call venues', { tags: [errands] })],
        sequential: true,
      }),
      new Task('Done a while ago', { completed: true, completionDate: longAgo }),
      new Task('Done recently', { completed: true, completionDate: recently }),
    ],
    { sequential: true },
  );
  const chores = new Project(
    'Chores',
    [
      new Task('Water plants', { repetitionRule: { ruleString: 'FREQ=WEEKLY;INTERVAL=1', method: Task.RepetitionMethod.Fixed } }),
      new Task('Pay rent', {
        repetitionRule: { ruleString: 'FREQ=MONTHLY;BYMONTHDAY=1', scheduleType: Task.RepetitionScheduleType.Regularly },
      }),
      new Task('Change filter', {
        estimatedMinutes: 15,
        repetitionRule: { ruleString: 'FREQ=MONTHLY;INTERVAL=3', method: Task.RepetitionMethod.DueDate },
      }),
    ],
    { containsSingletonActions: true },
  );
  const someday = new Project('Learn piano', [new Task('Find a teacher')], { status: Project.Status.OnHold });
  const finished = new Project('Old project', [new Task('x')], { status: Project.Status.Done, completionDate: longAgo });

  return {
    tags: [errands, waiting, old, home],
    library: [new Folder('Work', [offsite, new Folder('Archive', [])]), new Folder('Home', [chores, someday]), finished],
    inbox: [new Task('Call mom', { deferDate: new Date('2026-12-09T08:00:00') })],
  };
}

describe('OmniFocus export script + converter', () => {
  it('exports and converts a whole database', () => {
    const exported = runExport(sampleDb());
    expect(isOmniFocusExport(exported)).toBe(true);
    expect(exported.skipped).toEqual({ completed: 2, dropped: 0 }); // the old task and the old project

    const { data, stats, warnings } = convertOmniFocus(exported, new Date(2026, 11, 7, 12));
    expect(stats.folders).toBe(3);
    expect(stats.tags).toBe(5);
    expect(stats.projects).toEqual({ active: 2, onHold: 1, completed: 0, dropped: 0 });
    expect(stats.tasks).toEqual({ inbox: 1, remaining: 8, completed: 1, dropped: 0 });
    expect(stats.repeating).toBe(3);
    expect(warnings.some((w) => w.includes('dropped tag'))).toBe(true);
    expect(warnings.some((w) => w.includes("can't fully express"))).toBe(true);

    const projects = Object.values(data.projects);
    const offsite = projects.find((p) => p.name === 'Team offsite')!;
    expect(offsite.type).toBe('sequential');
    expect(offsite.reviewEveryDays).toBe(14);
    expect(data.folders[offsite.folderId!].name).toBe('Work');
    expect(projects.find((p) => p.name === 'Chores')!.type).toBe('single');
    expect(projects.find((p) => p.name === 'Learn piano')!.status).toBe('onHold');

    // Order and nesting
    expect(roots(data, offsite.id).map((t) => t.title)).toEqual(['Pick dates', 'Book venue', 'Done recently']);
    const venue = roots(data, offsite.id)[1];
    expect(venue.groupType).toBe('sequential');
    expect(venue.dueDate).toBe('2026-12-20');
    expect(venue.flagged).toBe(true);
    expect(childrenOf(data, venue.id).map((t) => t.title)).toEqual(['Shortlist venues', 'Call venues']);
    expect(childrenOf(data, venue.id)[1].projectId).toBe(offsite.id);

    // Tags and availability: "Pick dates" is tagged with an on-hold tag
    const pick = roots(data, offsite.id)[0];
    expect(data.tags[pick.tagIds[0]].onHold).toBe(true);
    expect(taskAvailability(data, pick, '2026-12-07')).toBe('onHold');
    const garage = Object.values(data.tags).find((t) => t.name === 'Garage')!;
    expect(data.tags[garage.parentId!].name).toBe('Home');

    // Repeats
    const chores = projects.find((p) => p.name === 'Chores')!;
    const [water, rent, filter] = roots(data, chores.id);
    expect(water.repeat).toEqual({ every: 1, unit: 'week', from: 'due' });
    expect(rent.repeat).toEqual({ every: 1, unit: 'month', from: 'due' });
    expect(rent.note).toContain('FREQ=MONTHLY;BYMONTHDAY=1');
    expect(filter.repeat).toEqual({ every: 3, unit: 'month', from: 'completion' });
    expect(filter.estimateMinutes).toBe(15);

    // Inbox
    const [mom] = roots(data, null);
    expect(mom.title).toBe('Call mom');
    expect(mom.deferDate).toBe('2026-12-09');
  });

  it('re-importing with merge updates the same items instead of duplicating', () => {
    seq = 0;
    const first = convertOmniFocus(runExport(sampleDb())).data;
    seq = 0;
    const again = convertOmniFocus(runExport(sampleDb())).data;
    const merged = mergeData(first, again);
    expect(Object.keys(merged.tasks).length).toBe(Object.keys(first.tasks).length);
  });

  it('maps repeat rules', () => {
    expect(convertRepeat({ rule: 'FREQ=DAILY;INTERVAL=2', from: 'completion' })).toEqual({
      rule: { every: 2, unit: 'day', from: 'completion' },
      approximate: false,
    });
    expect(convertRepeat({ rule: 'FREQ=WEEKLY;BYDAY=MO,WE', from: 'due' }).approximate).toBe(true);
    expect(convertRepeat({ rule: 'FREQ=HOURLY', from: 'due' }).rule?.unit).toBe('day');
    expect(convertRepeat(null).rule).toBeNull();
  });
});
