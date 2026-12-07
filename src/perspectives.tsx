import { CalendarDays, CheckCheck, Flag, FolderTree, Inbox, RefreshCcw, Tags } from 'lucide-react';
import type { View } from './ui';

export const PERSPECTIVES: { kind: View['kind']; label: string; icon: React.ComponentType<{ size?: number }> }[] = [
  { kind: 'inbox', label: 'Inbox', icon: Inbox },
  { kind: 'projects', label: 'Projects', icon: FolderTree },
  { kind: 'tags', label: 'Tags', icon: Tags },
  { kind: 'forecast', label: 'Forecast', icon: CalendarDays },
  { kind: 'flagged', label: 'Flagged', icon: Flag },
  { kind: 'review', label: 'Review', icon: RefreshCcw },
  { kind: 'completed', label: 'Completed', icon: CheckCheck },
];

export function viewFor(kind: View['kind']): View | null {
  return kind === 'project' || kind === 'tag' ? null : ({ kind } as View);
}
