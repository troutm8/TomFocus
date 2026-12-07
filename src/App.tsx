import { useEffect } from 'react';
import { deleteTaskWithConfirm, focusAdjacentRow, newActionInContext, toggleComplete } from './actions';
import { DragLayer } from './components/DragLayer';
import { ImportDialog } from './components/ImportDialog';
import { Inspector } from './components/Inspector';
import { Fab, TabBar } from './components/MobileNav';
import { Help, QuickEntry } from './components/Modals';
import { Sidebar } from './components/Sidebar';
import { LoginScreen, Splash } from './components/SyncUI';
import { Toolbar } from './components/Toolbar';
import {
  CompletedView,
  FlaggedView,
  ForecastView,
  InboxView,
  ProjectView,
  ProjectsView,
  ReviewView,
  TagView,
  TagsView,
} from './components/Views';
import { PERSPECTIVES, viewFor } from './perspectives';
import { useData } from './store';
import { useSync } from './sync';
import { useIsMobile, useUI } from './ui';

function MainView() {
  const view = useUI((s) => s.view);
  switch (view.kind) {
    case 'inbox':
      return <InboxView />;
    case 'projects':
      return <ProjectsView />;
    case 'project':
      return <ProjectView id={view.id} />;
    case 'tags':
      return <TagsView />;
    case 'tag':
      return <TagView id={view.id} />;
    case 'forecast':
      return <ForecastView />;
    case 'flagged':
      return <FlaggedView />;
    case 'review':
      return <ReviewView />;
    case 'completed':
      return <CompletedView />;
  }
}

function isTyping(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (el as HTMLElement).isContentEditable;
}

function useGlobalShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A field (row title, quick entry…) already handled this key.
      if (e.defaultPrevented) return;
      const ui = useUI.getState();
      const data = useData.getState();
      const active = document.activeElement;

      if (e.key === 'Escape') {
        if (ui.importOpen) ui.setImport(false);
        else if (ui.quickEntryOpen) ui.setQuickEntry(false);
        else if (ui.helpOpen) ui.setHelp(false);
        else if (ui.sheetOpen) ui.closeSheet();
        else if (isTyping(active)) (active as HTMLElement).blur();
        else if (ui.sidebarOpen) ui.toggleSidebar(false);
        else ui.select(null);
        return;
      }
      if (isTyping(active) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (ui.quickEntryOpen || ui.helpOpen || ui.importOpen) return;

      const sel = ui.selection;
      const selTask = sel?.type === 'task' ? data.tasks[sel.id] : undefined;
      const digit = Number(e.key);
      if (digit >= 1 && digit <= PERSPECTIVES.length) {
        ui.setView(viewFor(PERSPECTIVES[digit - 1].kind)!);
        return;
      }
      switch (e.key) {
        case 'n':
        case 'N':
          e.preventDefault();
          newActionInContext();
          break;
        case 'q':
        case 'Q':
          e.preventDefault();
          ui.setQuickEntry(true);
          break;
        case 'i':
        case 'I':
          ui.toggleInspector();
          break;
        case '?':
          ui.setHelp(true);
          break;
        case '/':
          e.preventDefault();
          document.getElementById('search')?.focus();
          break;
        case ' ':
          if (selTask) {
            e.preventDefault();
            toggleComplete(selTask.id);
          }
          break;
        case 'f':
        case 'F':
          if (selTask) data.updateTask(selTask.id, { flagged: !selTask.flagged });
          break;
        case 'Enter':
          if (selTask) {
            e.preventDefault();
            ui.requestFocus(selTask.id);
          }
          break;
        case 'Backspace':
        case 'Delete':
          if (selTask) {
            e.preventDefault();
            deleteTaskWithConfirm(selTask.id);
          }
          break;
        case 'ArrowDown':
        case 'ArrowUp':
          e.preventDefault();
          focusAdjacentRow(selTask?.id ?? null, e.key === 'ArrowUp' ? -1 : 1);
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

export default function App() {
  const mode = useSync((s) => s.mode);
  const initialLoading = useSync((s) => s.initialLoading);
  if (mode === 'checking') return <Splash text="Loading…" />;
  if (mode === 'login') return <LoginScreen />;
  if (initialLoading) return <Splash text="Loading your data…" />;
  return <Workspace />;
}

function Workspace() {
  useGlobalShortcuts();
  const isMobile = useIsMobile();
  const inspectorOpen = useUI((s) => s.inspectorOpen);
  const sheetOpen = useUI((s) => s.sheetOpen);
  const sidebarOpen = useUI((s) => s.sidebarOpen);
  const quickEntryOpen = useUI((s) => s.quickEntryOpen);
  const helpOpen = useUI((s) => s.helpOpen);
  const importOpen = useUI((s) => s.importOpen);
  const view = useUI((s) => s.view);
  const showInspector = isMobile ? sheetOpen : inspectorOpen;
  const ui = useUI.getState();

  return (
    <div
      className={`app ${!isMobile && inspectorOpen ? 'with-inspector' : ''} ${sidebarOpen ? 'sidebar-open' : ''} ${isMobile ? 'is-mobile' : ''}`}
    >
      <Sidebar />
      {sidebarOpen && <div className="scrim" onClick={() => ui.toggleSidebar(false)} />}
      <main className="main">
        <Toolbar />
        <div className="content" key={JSON.stringify(view)}>
          <MainView />
        </div>
      </main>
      {isMobile && sheetOpen && <div className="scrim sheet-scrim" onClick={() => ui.closeSheet()} />}
      {showInspector && <Inspector />}
      {isMobile && !sheetOpen && <Fab />}
      {isMobile && <TabBar />}
      {quickEntryOpen && <QuickEntry />}
      {helpOpen && <Help />}
      {importOpen && <ImportDialog />}
      <DragLayer />
    </div>
  );
}
