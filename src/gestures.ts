/**
 * Drag to reorder (mouse via a handle, touch via long-press) and swipe to complete/flag (touch).
 *
 * Drop targets are found with elementFromPoint:
 *   [data-row-id]          a task row; data-row-outline="1" allows dropping *inside* it
 *   [data-drop-project]    a project (sidebar item or project heading), or "inbox"
 */
import { useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { toggleComplete } from './actions';
import { descendantIds } from './logic';
import type { DropZone } from './ops';
import { useData } from './store';
import type { ID } from './types';
import { useUI } from './ui';

interface DragState {
  dragId: ID | null;
  title: string;
  touch: boolean;
  x: number;
  y: number;
  overRow: ID | null;
  zone: DropZone | null;
  overProject: string | null;
}

export const useDrag = create<DragState>(() => ({
  dragId: null,
  title: '',
  touch: false,
  x: 0,
  y: 0,
  overRow: null,
  zone: null,
  overProject: null,
}));

const IDLE: Omit<DragState, 'x' | 'y'> = {
  dragId: null,
  title: '',
  touch: false,
  overRow: null,
  zone: null,
  overProject: null,
};

export function startDrag(taskId: ID, x: number, y: number, touch: boolean): void {
  const data = useData.getState();
  const task = data.tasks[taskId];
  if (!task || useDrag.getState().dragId) return;
  const forbidden = new Set([taskId, ...descendantIds(data, taskId)]);
  (document.activeElement as HTMLElement | null)?.blur?.();
  useUI.getState().select({ type: 'task', id: taskId });
  useDrag.setState({ ...IDLE, dragId: taskId, title: task.title || 'Untitled', touch, x, y });
  document.body.classList.add('dragging');
  navigator.vibrate?.(10);

  const hitTest = (px: number, py: number) => {
    const el = document.elementFromPoint(px, py) as HTMLElement | null;
    const row = el?.closest<HTMLElement>('[data-row-id]');
    const proj = el?.closest<HTMLElement>('[data-drop-project]');
    let overRow: ID | null = null;
    let zone: DropZone | null = null;
    let overProject: string | null = null;
    if (row && !forbidden.has(row.dataset.rowId!)) {
      const r = row.getBoundingClientRect();
      const f = (py - r.top) / r.height;
      overRow = row.dataset.rowId!;
      zone = row.dataset.rowOutline === '1' ? (f < 0.3 ? 'before' : f > 0.7 ? 'after' : 'inside') : f < 0.5 ? 'before' : 'after';
    } else if (proj && !row) {
      overProject = proj.dataset.dropProject!;
    }
    useDrag.setState({ x: px, y: py, overRow, zone, overProject });
  };

  // Scroll the list when dragging near its top or bottom edge.
  let raf = 0;
  const autoScroll = () => {
    const { y: py, dragId } = useDrag.getState();
    if (!dragId) return;
    const scroller = document.querySelector<HTMLElement>('.content');
    if (scroller) {
      const r = scroller.getBoundingClientRect();
      const edge = 60;
      let dy = 0;
      if (py < r.top + edge) dy = -Math.ceil((r.top + edge - py) / 4);
      else if (py > r.bottom - edge) dy = Math.ceil((py - (r.bottom - edge)) / 4);
      if (dy) {
        scroller.scrollTop += dy;
        const { x: px } = useDrag.getState();
        hitTest(px, py);
      }
    }
    raf = requestAnimationFrame(autoScroll);
  };
  raf = requestAnimationFrame(autoScroll);

  const onPointerMove = (e: PointerEvent) => hitTest(e.clientX, e.clientY);
  const onTouchMove = (e: TouchEvent) => {
    e.preventDefault(); // stop the page scrolling while dragging
    const t = e.touches[0];
    if (t) hitTest(t.clientX, t.clientY);
  };
  const onKey = (e: KeyboardEvent) => e.key === 'Escape' && finish(false);
  const onUp = () => finish(true);
  const onCancel = () => finish(false);

  function finish(drop: boolean) {
    cancelAnimationFrame(raf);
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('touchmove', onTouchMove);
    window.removeEventListener('touchend', onUp);
    window.removeEventListener('touchcancel', onCancel);
    window.removeEventListener('keydown', onKey, true);
    document.body.classList.remove('dragging');
    const s = useDrag.getState();
    useDrag.setState({ ...IDLE });
    if (!drop || !s.dragId) return;
    const store = useData.getState();
    const ui = useUI.getState();
    if (s.overRow && s.zone) {
      store.moveTaskNear(s.dragId, s.overRow, s.zone);
      if (s.zone === 'inside' && ui.collapsed[s.overRow]) ui.toggleCollapsed(s.overRow);
    } else if (s.overProject) {
      store.moveTaskToProject(s.dragId, s.overProject === 'inbox' ? null : s.overProject);
    } else {
      return;
    }
    ui.addSticky(s.dragId);
  }

  if (touch) {
    window.addEventListener('touchmove', onTouchMove, { passive: false });
    window.addEventListener('touchend', onUp);
    window.addEventListener('touchcancel', onCancel);
  } else {
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onUp);
  }
  window.addEventListener('keydown', onKey, true);
  hitTest(x, y);
}

/** Mouse drag from a handle: starts once the pointer has moved a few pixels. */
export function onHandlePointerDown(taskId: ID, e: React.PointerEvent): void {
  if (e.pointerType === 'touch' || e.button !== 0) return;
  e.preventDefault();
  e.stopPropagation();
  const x0 = e.clientX;
  const y0 = e.clientY;
  const move = (ev: PointerEvent) => {
    if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return;
    cleanup();
    startDrag(taskId, ev.clientX, ev.clientY, false);
  };
  const cleanup = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', cleanup);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', cleanup);
}

export const SWIPE_THRESHOLD = 80;
const LONG_PRESS_MS = 400;

type Mode = 'idle' | 'pending' | 'swipe' | 'scroll' | 'drag';

/**
 * Touch gestures on a task row: swipe right to complete, swipe left to flag,
 * long-press to start dragging. Taps and vertical scrolling behave normally.
 */
export function useRowGestures(taskId: ID, opts: { drag: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [offset, setOffset] = useState(0);
  const g = useRef({ mode: 'idle' as Mode, x0: 0, y0: 0, pointerId: -1, offset: 0, consumed: false, timer: 0 });

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // After a swipe or long-press, cancel the tap that would otherwise focus the title.
    const onTouchEnd = (e: TouchEvent) => {
      if (g.current.consumed) {
        e.preventDefault();
        g.current.consumed = false;
      }
    };
    const onTouchMove = (e: TouchEvent) => {
      if (g.current.mode === 'swipe') e.preventDefault();
    };
    el.addEventListener('touchend', onTouchEnd, { passive: false });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    return () => {
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchmove', onTouchMove);
    };
  }, []);

  const setOff = (v: number) => {
    g.current.offset = v;
    setOffset(v);
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.pointerType !== 'touch') return;
    const target = e.target as HTMLElement;
    if (target === document.activeElement) return; // editing the title: leave text selection alone
    const s = g.current;
    clearTimeout(s.timer);
    s.mode = 'pending';
    s.x0 = e.clientX;
    s.y0 = e.clientY;
    s.pointerId = e.pointerId;
    s.consumed = false;
    if (opts.drag) {
      s.timer = window.setTimeout(() => {
        if (s.mode !== 'pending') return;
        s.mode = 'drag';
        s.consumed = true;
        startDrag(taskId, s.x0, s.y0, true);
      }, LONG_PRESS_MS);
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const s = g.current;
    if (e.pointerId !== s.pointerId) return;
    const dx = e.clientX - s.x0;
    const dy = e.clientY - s.y0;
    if (s.mode === 'pending') {
      if (Math.abs(dx) > 8 || Math.abs(dy) > 8) clearTimeout(s.timer);
      if (Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.5) {
        s.mode = 'swipe';
        s.consumed = true;
      } else if (Math.abs(dy) > 10) {
        s.mode = 'scroll';
      }
    }
    if (s.mode === 'swipe') {
      // Follow the finger, with resistance past the trigger point.
      const mag = Math.abs(dx);
      const eased = mag <= SWIPE_THRESHOLD ? mag : SWIPE_THRESHOLD + (mag - SWIPE_THRESHOLD) * 0.35;
      setOff(Math.sign(dx) * Math.min(eased, 160));
    }
  };

  const end = (e: React.PointerEvent, cancelled: boolean) => {
    const s = g.current;
    if (e.pointerId !== s.pointerId) return;
    clearTimeout(s.timer);
    if (s.mode === 'swipe' && !cancelled) {
      if (s.offset >= SWIPE_THRESHOLD) toggleComplete(taskId);
      else if (s.offset <= -SWIPE_THRESHOLD) {
        const store = useData.getState();
        const t = store.tasks[taskId];
        if (t) store.updateTask(taskId, { flagged: !t.flagged });
      }
    }
    s.mode = 'idle';
    s.pointerId = -1;
    if (s.offset !== 0) setOff(0);
  };

  return {
    ref,
    offset,
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp: (e: React.PointerEvent) => end(e, false),
      onPointerCancel: (e: React.PointerEvent) => end(e, true),
    },
  };
}
