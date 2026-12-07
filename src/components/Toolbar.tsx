import { Menu, PanelRight, Plus, Search, Zap } from 'lucide-react';
import { newActionInContext } from '../actions';
import { PERSPECTIVES } from '../perspectives';
import { useData } from '../store';
import { type Filter, useUI } from '../ui';

const FILTERS: { value: Filter; label: string }[] = [
  { value: 'available', label: 'Available' },
  { value: 'remaining', label: 'Remaining' },
  { value: 'all', label: 'All' },
];

export function Toolbar() {
  const view = useUI((s) => s.view);
  const filter = useUI((s) => s.filter);
  const search = useUI((s) => s.search);
  const inspectorOpen = useUI((s) => s.inspectorOpen);
  const title = useData((s) => {
    if (view.kind === 'project') return s.projects[view.id]?.name || 'Untitled project';
    if (view.kind === 'tag') return s.tags[view.id]?.name || 'Untitled tag';
    return PERSPECTIVES.find((p) => p.kind === view.kind)?.label ?? '';
  });
  const ui = useUI.getState();
  const showFilter = view.kind !== 'completed' && view.kind !== 'review' && view.kind !== 'forecast';

  return (
    <header className="toolbar">
      <button className="icon-btn mobile-only" onClick={() => ui.toggleSidebar()} aria-label="Menu">
        <Menu size={18} />
      </button>
      <h1 className="toolbar-title">{title}</h1>
      <div className="toolbar-spacer" />
      {showFilter && (
        <div className="segmented" role="radiogroup" aria-label="Show">
          {FILTERS.map((f) => (
            <button
              key={f.value}
              role="radio"
              aria-checked={filter === f.value}
              className={filter === f.value ? 'on' : ''}
              onClick={() => ui.setFilter(f.value)}
            >
              {f.label}
            </button>
          ))}
        </div>
      )}
      <label className="search">
        <Search size={14} />
        <input
          id="search"
          value={search}
          placeholder="Search"
          onChange={(e) => ui.setSearch(e.target.value)}
          onKeyDown={(e) => e.key === 'Escape' && (ui.setSearch(''), e.currentTarget.blur())}
        />
      </label>
      <button className="btn" onClick={() => ui.setQuickEntry(true)} title="Quick entry (Q)">
        <Zap size={14} /> <span className="hide-narrow">Quick entry</span>
      </button>
      <button className="btn primary" onClick={() => newActionInContext()} title="New action (N)">
        <Plus size={14} /> <span className="hide-narrow">New action</span>
      </button>
      <button
        className={`icon-btn ${inspectorOpen ? 'on' : ''}`}
        onClick={() => ui.toggleInspector()}
        title="Inspector (I)"
        aria-label="Toggle inspector"
      >
        <PanelRight size={18} />
      </button>
    </header>
  );
}
