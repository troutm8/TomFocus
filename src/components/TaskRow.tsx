import { Check, ChevronRight, Flag, GripVertical, Info, ListOrdered, Repeat, StickyNote } from 'lucide-react';
import { memo, useLayoutEffect, useRef } from 'react';
import { useShallow } from 'zustand/react/shallow';
import {
  deleteTaskWithConfirm,
  focusAdjacentRow,
  newActionAfter,
  toggleComplete,
  toggleDropped,
} from '../actions';
import { formatDate, formatEstimate } from '../dates';
import { SWIPE_THRESHOLD, onHandlePointerDown, useDrag, useRowGestures } from '../gestures';
import { childrenOf, dueState, effectiveFlagged, taskAvailability } from '../logic';
import { useData } from '../store';
import type { Task } from '../types';
import { showDetails, useToday, useUI } from '../ui';

interface Props {
  task: Task;
  depth?: number;
  /** Outline rows support Tab / Shift-Tab to indent and outdent. */
  outline?: boolean;
  showProject?: boolean;
}

/**
 * Everything a row shows that depends on other records, reduced to primitives so a row only
 * re-renders when what it displays changes (large libraries have thousands of rows).
 */
function useRowFacts(task: Task, today: string) {
  return useData(
    useShallow((data) => {
      const project = task.projectId ? data.projects[task.projectId] : undefined;
      const parent = task.parentId ? data.tasks[task.parentId] : undefined;
      const tags = task.tagIds
        .map((id) => data.tags[id])
        .filter(Boolean)
        .map((t) => `${t.onHold ? '1' : '0'}${t.id}\u0000${t.name}`)
        .join('\u0001');
      return {
        avail: taskAvailability(data, task, today),
        isGroup: childrenOf(data, task.id).length > 0,
        flagged: effectiveFlagged(data, task),
        projectName: project ? project.name : null,
        parentTitle: parent ? parent.title || 'Untitled' : null,
        tags,
      };
    }),
  );
}

export const TaskRow = memo(function TaskRow({ task, depth = 0, outline = false, showProject = false }: Props) {
  const today = useToday();
  const selected = useUI((s) => s.selection?.type === 'task' && s.selection.id === task.id);
  const focusId = useUI((s) => s.focusId);
  const collapsed = useUI((s) => !!s.collapsed[task.id]);
  const inputRef = useRef<HTMLInputElement>(null);
  const gestures = useRowGestures(task.id, { drag: true });
  const dropZone = useDrag((s) => (s.overRow === task.id ? s.zone : null));
  const beingDragged = useDrag((s) => s.dragId === task.id);

  useLayoutEffect(() => {
    if (focusId === task.id && inputRef.current) {
      inputRef.current.focus();
      useUI.getState().requestFocus(null);
    }
  }, [focusId, task.id]);

  const { avail, isGroup, flagged, projectName, parentTitle, tags } = useRowFacts(task, today);
  const ds = avail === 'completed' || avail === 'dropped' ? null : dueState(task.dueDate, today);

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    const mod = e.metaKey || e.ctrlKey;
    const store = useData.getState();
    const ui = useUI.getState();
    if (e.key === 'Enter' && mod) {
      e.preventDefault();
      toggleComplete(task.id);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      newActionAfter(task);
    } else if (e.key === 'Tab' && outline) {
      e.preventDefault();
      if (e.shiftKey) store.outdentTask(task.id);
      else store.indentTask(task.id);
      ui.requestFocus(task.id);
    } else if (e.key === 'Backspace' && task.title === '' && !isGroup) {
      e.preventDefault();
      focusAdjacentRow(task.id, -1);
      deleteTaskWithConfirm(task.id);
    } else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && mod && e.shiftKey) {
      e.preventDefault();
      store.moveTask(task.id, e.key === 'ArrowUp' ? -1 : 1);
      ui.requestFocus(task.id);
    } else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.shiftKey && !e.altKey && !mod) {
      e.preventDefault();
      focusAdjacentRow(task.id, e.key === 'ArrowUp' ? -1 : 1);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.currentTarget.blur();
    }
  };

  const meta: React.ReactNode[] = [];
  if (showProject) {
    meta.push(
      <span key="proj" className="meta-project">
        {projectName ?? 'Inbox'}
        {parentTitle ? ` › ${parentTitle}` : ''}
      </span>,
    );
  }
  for (const entry of tags ? tags.split('\u0001') : []) {
    const [key, name] = entry.split('\u0000');
    meta.push(
      <span key={key} className={`chip ${key[0] === '1' ? 'chip-hold' : ''}`}>
        {name}
      </span>,
    );
  }
  if (task.deferDate && task.deferDate > today)
    meta.push(
      <span key="defer" className="meta-defer">
        Defer · {formatDate(task.deferDate, today)}
      </span>,
    );
  if (task.dueDate)
    meta.push(
      <span key="due" className={`due ${ds ? `due-${ds}` : ''}`}>
        Due · {formatDate(task.dueDate, today)}
      </span>,
    );
  if (task.estimateMinutes) meta.push(<span key="est">{formatEstimate(task.estimateMinutes)}</span>);
  if (task.repeat) meta.push(<Repeat key="rep" size={12} aria-label="Repeats" />);
  if (task.note.trim()) meta.push(<StickyNote key="note" size={12} aria-label="Has note" />);
  if (isGroup && task.groupType === 'sequential')
    meta.push(<ListOrdered key="seq" size={12} aria-label="Sequential subtasks" />);

  const swipe = gestures.offset;
  const armed = Math.abs(swipe) >= SWIPE_THRESHOLD;
  const indent = 8 + depth * 22;

  return (
    <div
      ref={gestures.ref}
      className={`row-wrap ${dropZone ? `drop-${dropZone}` : ''} ${beingDragged ? 'being-dragged' : ''}`}
      data-row-id={task.id}
      data-row-outline={outline ? '1' : undefined}
      style={{ '--indent': `${indent + 24}px` } as React.CSSProperties}
      {...gestures.handlers}
    >
      {swipe !== 0 && (
        <div className={`swipe-bg ${swipe > 0 ? 'swipe-complete' : 'swipe-flag'} ${armed ? 'armed' : ''}`}>
          {swipe > 0 ? <Check size={20} /> : <Flag size={20} />}
          <span>{swipe > 0 ? (avail === 'completed' ? 'Not done' : 'Done') : task.flagged ? 'Unflag' : 'Flag'}</span>
        </div>
      )}
      <div
        className={`row avail-${avail} ${selected ? 'selected' : ''} ${ds ? `row-${ds}` : ''} ${swipe ? 'swiping' : ''}`}
        style={{ paddingLeft: indent, transform: swipe ? `translateX(${swipe}px)` : undefined }}
        onMouseDown={() => useUI.getState().select({ type: 'task', id: task.id })}
      >
        <span
          className="drag-handle"
          onPointerDown={(e) => onHandlePointerDown(task.id, e)}
          title="Drag to move"
          aria-hidden
        >
          <GripVertical size={14} />
        </span>
        {isGroup ? (
          <button
            className={`disclosure ${collapsed ? '' : 'open'}`}
            onClick={() => useUI.getState().toggleCollapsed(task.id)}
            aria-label={collapsed ? 'Expand' : 'Collapse'}
            tabIndex={-1}
          >
            <ChevronRight size={14} />
          </button>
        ) : (
          <span className="disclosure" />
        )}
        <button
          className={`check ${flagged ? 'check-flagged' : ''} ${ds === 'overdue' ? 'check-overdue' : ''}`}
          onClick={(e) => (e.altKey ? toggleDropped(task.id) : toggleComplete(task.id))}
          title="Complete (Option/Alt-click to drop)"
          aria-label={avail === 'completed' ? 'Mark incomplete' : 'Complete'}
          tabIndex={-1}
        >
          {avail === 'completed' && <span>✓</span>}
          {avail === 'dropped' && <span>✕</span>}
        </button>
        <div className="row-body">
          <input
            ref={inputRef}
            data-task-input={task.id}
            className="row-title"
            value={task.title}
            placeholder={isGroup ? 'Untitled group' : 'New action'}
            onChange={(e) => useData.getState().updateTask(task.id, { title: e.target.value })}
            onKeyDown={onKeyDown}
            onFocus={() => useUI.getState().select({ type: 'task', id: task.id })}
          />
          {meta.length > 0 && <div className="row-meta">{meta}</div>}
        </div>
        <button
          className={`row-flag ${task.flagged ? 'on' : ''}`}
          onClick={() => useData.getState().updateTask(task.id, { flagged: !task.flagged })}
          aria-label={task.flagged ? 'Unflag' : 'Flag'}
          tabIndex={-1}
        >
          <Flag size={14} />
        </button>
        <button
          className="row-info"
          onClick={() => showDetails({ type: 'task', id: task.id })}
          aria-label="Details"
          tabIndex={-1}
        >
          <Info size={18} />
        </button>
      </div>
    </div>
  );
});
