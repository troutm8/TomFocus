import { dueState, effectiveFlagged, isActionable, needsReview, tasksInOutlineOrder } from './logic';
import { useData } from './store';
import { type View, useToday } from './ui';

export type Badge = { n: number; tone?: 'danger' | 'warn' | 'flag' };

/** Counts shown next to perspectives in the sidebar and the phone tab bar. */
export function usePerspectiveBadges(): Partial<Record<View['kind'], Badge>> {
  const data = useData();
  const today = useToday();
  const all = Object.values(data.tasks);
  let overdue = 0;
  let dueToday = 0;
  for (const t of all) {
    if (t.completedAt || t.droppedAt) continue;
    const ds = dueState(t.dueDate, today);
    if (ds === 'overdue') overdue++;
    else if (ds === 'today') dueToday++;
  }
  return {
    inbox: { n: tasksInOutlineOrder(data, null).filter((t) => !t.completedAt && !t.droppedAt).length },
    forecast: { n: overdue + dueToday, tone: overdue ? 'danger' : 'warn' },
    flagged: { n: all.filter((t) => effectiveFlagged(data, t) && isActionable(data, t, today)).length, tone: 'flag' },
    review: { n: Object.values(data.projects).filter((p) => needsReview(p, today)).length },
  };
}
