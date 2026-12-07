import { useDrag } from '../gestures';
import { useData } from '../store';

/** The label that follows the pointer while dragging, with where it will land. */
export function DragLayer() {
  const { dragId, title, x, y, touch, overProject } = useDrag();
  const projectName = useData((s) =>
    overProject ? (overProject === 'inbox' ? 'Inbox' : (s.projects[overProject]?.name ?? '')) : null,
  );
  if (!dragId) return null;
  // On touch, float it above the finger so it stays visible.
  const dx = touch ? -40 : 14;
  const dy = touch ? -64 : 10;
  return (
    <div className="drag-ghost" style={{ transform: `translate(${x + dx}px, ${y + dy}px)` }}>
      <span className="drag-ghost-title">{title}</span>
      {projectName !== null && <span className="drag-ghost-dest">→ {projectName || 'Untitled project'}</span>}
    </div>
  );
}
