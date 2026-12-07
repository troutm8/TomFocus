import { Menu, Plus } from 'lucide-react';
import { flushSync } from 'react-dom';
import { newActionInContext } from '../actions';
import { usePerspectiveBadges } from '../badges';
import { PERSPECTIVES, viewFor } from '../perspectives';
import { useUI } from '../ui';

const TAB_KINDS = ['inbox', 'forecast', 'flagged', 'projects'] as const;

/** Bottom tab bar for phones. "Menu" opens the full sidebar (tags, review, completed, every project). */
export function TabBar() {
  const view = useUI((s) => s.view);
  const sidebarOpen = useUI((s) => s.sidebarOpen);
  const badges = usePerspectiveBadges();
  const current = view.kind === 'project' ? 'projects' : view.kind;
  return (
    <nav className="tabbar" aria-label="Perspectives">
      {TAB_KINDS.map((kind) => {
        const p = PERSPECTIVES.find((x) => x.kind === kind)!;
        const Icon = p.icon;
        const b = badges[kind];
        return (
          <button
            key={kind}
            className={`tab ${current === kind && !sidebarOpen ? 'active' : ''}`}
            onClick={() => useUI.getState().setView(viewFor(kind)!)}
          >
            <span className="tab-icon">
              <Icon size={22} />
              {b && b.n > 0 && <span className={`tab-badge ${b.tone ? `badge-${b.tone}` : ''}`}>{b.n}</span>}
            </span>
            <span className="tab-label">{p.label}</span>
          </button>
        );
      })}
      <button className={`tab ${sidebarOpen ? 'active' : ''}`} onClick={() => useUI.getState().toggleSidebar()}>
        <span className="tab-icon">
          <Menu size={22} />
        </span>
        <span className="tab-label">Menu</span>
      </button>
    </nav>
  );
}

/** Floating "new action" button. flushSync lets the new row focus inside the tap, so iOS shows the keyboard. */
export function Fab() {
  return (
    <button className="fab" aria-label="New action" onClick={() => flushSync(() => void newActionInContext())}>
      <Plus size={26} />
    </button>
  );
}
