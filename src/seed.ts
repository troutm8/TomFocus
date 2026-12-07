import { addDays, todayStr } from './dates';
import { addFolder, addProject, addTag, addTask, emptyData } from './ops';
import type { Data, ID, Task } from './types';

/** Sample data shown on first launch, so every view has something in it. */
export function seedData(today: string = todayStr()): Data {
  let d: Data = emptyData();
  const take = (r: [Data, ID]) => {
    d = r[0];
    return r[1];
  };
  const task = (title: string, extra: Partial<Task> = {}) => take(addTask(d, { title, ...extra }));

  const errands = take(addTag(d, { name: 'Errands' }));
  const calls = take(addTag(d, { name: 'Calls' }));
  const home = take(addTag(d, { name: 'Home' }));
  const office = take(addTag(d, { name: 'Office' }));
  const waiting = take(addTag(d, { name: 'Waiting For', onHold: true }));

  const work = take(addFolder(d, { name: 'Work' }));
  const personal = take(addFolder(d, { name: 'Personal' }));

  // Inbox
  task('Call dentist to reschedule cleaning', { tagIds: [calls] });
  task('Look into standing desks');
  task('Idea: monthly team newsletter');

  // Work
  const offsite = take(
    addProject(d, {
      name: 'Plan team offsite',
      folderId: work,
      type: 'sequential',
      dueDate: addDays(today, 14),
      note: 'Two days, somewhere within driving distance.',
    }),
  );
  task('Pick dates with the team', { projectId: offsite, tagIds: [calls] });
  task('Book venue', { projectId: offsite, dueDate: addDays(today, 5), flagged: true });
  task('Arrange catering', { projectId: offsite });
  task('Send agenda to everyone', { projectId: offsite });

  const report = take(
    addProject(d, {
      name: 'Quarterly report',
      folderId: work,
      type: 'parallel',
      lastReviewed: addDays(today, -10),
    }),
  );
  task('Gather sales numbers', { projectId: report, tagIds: [office], dueDate: today });
  task('Draft executive summary', { projectId: report, estimateMinutes: 60 });
  const charts = task('Build charts', { projectId: report, groupType: 'sequential' });
  task('Revenue chart', { parentId: charts });
  task('Pipeline chart', { parentId: charts });
  task('Finance team’s Q4 figures', { projectId: report, tagIds: [waiting] });

  // Personal
  const repairs = take(addProject(d, { name: 'Home repairs', folderId: personal, type: 'parallel' }));
  task('Fix leaky kitchen faucet', { projectId: repairs, tagIds: [home], deferDate: addDays(today, 3) });
  task('Replace smoke detector batteries', {
    projectId: repairs,
    tagIds: [home],
    dueDate: addDays(today, -1),
    repeat: { every: 6, unit: 'month', from: 'completion' },
  });
  task('Buy furnace filter', { projectId: repairs, tagIds: [errands] });

  const errandList = take(addProject(d, { name: 'Errands', folderId: personal, type: 'single' }));
  task('Pick up dry cleaning', { projectId: errandList, tagIds: [errands], flagged: true });
  task('Return library books', { projectId: errandList, tagIds: [errands], dueDate: addDays(today, 1) });
  task('Get a birthday card for Sam', { projectId: errandList, dueDate: addDays(today, 2) });
  task('Renew passport', {
    projectId: errandList,
    completedAt: new Date(Date.now() - 86_400_000).toISOString(),
  });

  const someday = take(addProject(d, { name: 'Someday / Maybe', type: 'single', status: 'onHold' }));
  task('Learn to play guitar', { projectId: someday });
  task('Visit Japan', { projectId: someday });

  return d;
}
