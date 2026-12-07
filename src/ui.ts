import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { todayStr } from './dates';
import type { ID } from './types';

export type View =
  | { kind: 'inbox' }
  | { kind: 'projects' }
  | { kind: 'project'; id: ID }
  | { kind: 'tags' }
  | { kind: 'tag'; id: ID }
  | { kind: 'forecast' }
  | { kind: 'flagged' }
  | { kind: 'review' }
  | { kind: 'completed' };

export type Selection = { type: 'task' | 'project' | 'folder' | 'tag'; id: ID } | null;
export type Filter = 'available' | 'remaining' | 'all';
/** null = all days, 'past' = past due, 'later' = after the next week, or a date. */
export type ForecastDay = string | null;

interface UIState {
  view: View;
  selection: Selection;
  filter: Filter;
  search: string;
  inspectorOpen: boolean;
  sidebarOpen: boolean;
  quickEntryOpen: boolean;
  helpOpen: boolean;
  importOpen: boolean;
  /** Phone layout: the details sheet (the inspector) is showing. */
  sheetOpen: boolean;
  /** Phone layout: the search field is showing. */
  searchOpen: boolean;
  collapsed: Record<string, boolean>;
  /** Items that stay visible until the view changes, even if they no longer match the filter. */
  sticky: Record<ID, true>;
  focusId: string | null;
  forecastDay: ForecastDay;

  setView(v: View): void;
  select(s: Selection): void;
  setFilter(f: Filter): void;
  setSearch(q: string): void;
  toggleInspector(open?: boolean): void;
  toggleSidebar(open?: boolean): void;
  setQuickEntry(open: boolean): void;
  setHelp(open: boolean): void;
  setImport(open: boolean): void;
  openSheet(sel: Selection): void;
  closeSheet(): void;
  toggleSearch(open?: boolean): void;
  toggleCollapsed(key: string): void;
  addSticky(id: ID): void;
  requestFocus(id: string | null): void;
  setForecastDay(d: ForecastDay): void;
}

export const useUI = create<UIState>()(
  persist(
    (set) => ({
      view: { kind: 'inbox' },
      selection: null,
      filter: 'available',
      search: '',
      inspectorOpen: true,
      sidebarOpen: false,
      quickEntryOpen: false,
      helpOpen: false,
      importOpen: false,
      sheetOpen: false,
      searchOpen: false,
      collapsed: {},
      sticky: {},
      focusId: null,
      forecastDay: null,

      setView: (view) =>
        set({ view, sticky: {}, search: '', forecastDay: null, sidebarOpen: false, sheetOpen: false, searchOpen: false }),
      select: (selection) => set({ selection }),
      setFilter: (filter) => set({ filter, sticky: {} }),
      setSearch: (search) => set({ search }),
      toggleInspector: (open) => set((s) => ({ inspectorOpen: open ?? !s.inspectorOpen })),
      toggleSidebar: (open) => set((s) => ({ sidebarOpen: open ?? !s.sidebarOpen })),
      setQuickEntry: (quickEntryOpen) => set({ quickEntryOpen }),
      setHelp: (helpOpen) => set({ helpOpen }),
      setImport: (importOpen) => set({ importOpen, sidebarOpen: false }),
      openSheet: (selection) => set({ selection, sheetOpen: true, sidebarOpen: false }),
      closeSheet: () => set({ sheetOpen: false }),
      toggleSearch: (open) => set((s) => ({ searchOpen: open ?? !s.searchOpen, search: open === false ? '' : s.search })),
      toggleCollapsed: (key) => set((s) => ({ collapsed: { ...s.collapsed, [key]: !s.collapsed[key] } })),
      addSticky: (id) => set((s) => ({ sticky: { ...s.sticky, [id]: true } })),
      requestFocus: (focusId) => set({ focusId }),
      setForecastDay: (forecastDay) => set({ forecastDay }),
    }),
    {
      name: 'tomfocus-ui',
      version: 1,
      partialize: (s) => ({ view: s.view, filter: s.filter, inspectorOpen: s.inspectorOpen, collapsed: s.collapsed }),
    },
  ),
);

/** Today's date, refreshed every minute so defer dates roll over at midnight. */
export function useToday(): string {
  const [today, setToday] = useState(todayStr);
  useEffect(() => {
    const h = setInterval(() => setToday(todayStr()), 60_000);
    return () => clearInterval(h);
  }, []);
  return today;
}

const MOBILE_QUERY = '(max-width: 760px)';

export function isMobileNow(): boolean {
  return typeof window !== 'undefined' && window.matchMedia(MOBILE_QUERY).matches;
}

/** True on phone-sized screens, where the layout switches to tabs and sheets. */
export function useIsMobile(): boolean {
  const [mobile, setMobile] = useState(isMobileNow);
  useEffect(() => {
    const mq = window.matchMedia(MOBILE_QUERY);
    const onChange = () => setMobile(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return mobile;
}

/** Show an item's details: the side inspector on desktop, the bottom sheet on a phone. */
export function showDetails(sel: Selection): void {
  const ui = useUI.getState();
  if (isMobileNow()) ui.openSheet(sel);
  else {
    ui.select(sel);
    ui.toggleInspector(true);
  }
}
