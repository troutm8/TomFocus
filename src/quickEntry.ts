import { parseNaturalDate } from './dates';
import { allProjectsInOrder, isProjectRemaining } from './logic';
import type { Data, DateStr, ID } from './types';

export interface ParsedEntry {
  title: string;
  projectId: ID | null;
  tags: { name: string; id: ID | null }[];
  dueDate: DateStr | null;
  deferDate: DateStr | null;
  flagged: boolean;
}

/**
 * Quick entry syntax (all optional, in any order):
 *   @tag            add a tag (existing tags match by prefix; otherwise a new tag is created)
 *   ::project       put it in a project (matches by prefix, then substring)
 *   due:friday      due date (today, tomorrow, mon, +3d, 12/25, 2026-12-25 ...)
 *   defer:+1w       defer date
 *   !               flag it
 * Use underscores for spaces inside a tag or project name, e.g. @Grocery_Store.
 */
export function parseQuickEntry(text: string, data: Data, today: DateStr): ParsedEntry {
  const out: ParsedEntry = { title: '', projectId: null, tags: [], dueDate: null, deferDate: null, flagged: false };
  const words: string[] = [];
  const tags = Object.values(data.tags);
  const projects = allProjectsInOrder(data).filter(isProjectRemaining);

  for (const token of text.split(/\s+/).filter(Boolean)) {
    const lower = token.toLowerCase();
    if (token === '!') {
      out.flagged = true;
    } else if (token.startsWith('@') && token.length > 1) {
      const name = token.slice(1).replace(/_/g, ' ');
      const q = name.toLowerCase();
      const match =
        tags.find((t) => t.name.toLowerCase() === q) ?? tags.find((t) => t.name.toLowerCase().startsWith(q));
      const entry = match ? { name: match.name, id: match.id } : { name, id: null };
      if (!out.tags.some((t) => t.name.toLowerCase() === entry.name.toLowerCase())) out.tags.push(entry);
    } else if (token.startsWith('::') && token.length > 2) {
      const q = token.slice(2).replace(/_/g, ' ').toLowerCase();
      const match =
        projects.find((p) => p.name.toLowerCase().startsWith(q)) ??
        projects.find((p) => p.name.toLowerCase().includes(q));
      if (match) out.projectId = match.id;
      else words.push(token);
    } else if (/^(due|defer|start):/.test(lower)) {
      const [key, ...rest] = token.split(':');
      const date = parseNaturalDate(rest.join(':'), today);
      if (!date) words.push(token);
      else if (key.toLowerCase() === 'due') out.dueDate = date;
      else out.deferDate = date;
    } else {
      words.push(token);
    }
  }
  out.title = words.join(' ');
  return out;
}
