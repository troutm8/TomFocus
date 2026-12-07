import { Info, PanelRight, Plus, Search, X, Zap } from 'lucide-react';
import { flushSync } from 'react-dom';
import { newActionInContext } from '../actions';
import { PERSPECTIVES } from '../perspectives';
import { useData } from '../store';
import { type Filter, showDetails, useUI } from '../ui';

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
  const searchOpen = useUI((s) => s.searchOpen);
  const title = useData((s) => {
    if (view.kind === 'project') return s.projects[view.id]?.name || 'Untitled project';
    if (view.kind === 'tag') return s.tags[view.id]?.name || 'Untitled tag';
    return PERSPECTIVES.find((p) => p.kind === view.kind)?.label ?? '';
  });
  const ui = useUI.getState();
  const showFilter = view.kind !== 'completed' && view.kind !== 'review' && view.kind !== 'forecast';

  return (
    <header className="toolbar">
      <h1 className="toolbar-title">{title}</h1>
      <div className="toolbar-spacer" />
      {(view.kind === 'project' || view.kind === 'tag') && (
        <button
          className="icon-btn mobile-only"
          onClick={() => showDetails({ type: view.kind === 'project' ? 'project' : 'tag', id: view.id })}
          aria-label={view.kind === 'project' ? 'Project details' : 'Tag details'}
        >
          <Info size={20} />
        </button>
      )}
      <button
        className={`icon-btn mobile-only ${searchOpen ? 'on' : ''}`}
        onClick={() => {
          // Focus inside the tap (after the field is shown) so iOS opens the keyboard.
          flushSync(() => ui.toggleSearch());
          if (!searchOpen) document.getElementById('search')?.focus();
        }}
        aria-label="Search"
      >
        {searchOpen ? <X size={20} /> : <Search size={20} />}
      </button>
      <button className="icon-btn mobile-only" onClick={() => ui.setQuickEntry(true)} aria-label="Quick entry">
        <Zap size={20} />
      </button>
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
      <label className={`search ${searchOpen ? 'open' : ''}`}>
        <Search size={14} />
        <input
          id="search"
          value={search}
          placeholder="Search"
          onChange={(e) => ui.setSearch(e.target.value)}
          onKeyDown={(e) => e.key === 'Escape' && (ui.setSearch(''), e.currentTarget.blur())}
        />
      </label>
      <button className="btn desktop-only" onClick={() => ui.setQuickEntry(true)} title="Quick entry (Q)">
        <Zap size={14} /> <span className="hide-narrow">Quick entry</span>
      </button>
      <button className="btn primary desktop-only" onClick={() => newActionInContext()} title="New action (N)">
        <Plus size={14} /> <span className="hide-narrow">New action</span>
      </button>
      <button
        className={`icon-btn desktop-only ${inspectorOpen ? 'on' : ''}`}
        onClick={() => ui.toggleInspector()}
        title="Inspector (I)"
        aria-label="Toggle inspector"
      >
        <PanelRight size={18} />
      </button>
    </header>
  );
}
