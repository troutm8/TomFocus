import { CheckCircle2, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { deleteTaskWithConfirm, toggleComplete, toggleDropped } from '../actions';
import { addDays, formatDate, formatLongDate, parseNaturalDate } from '../dates';
import {
  allProjectsInOrder,
  childrenOf,
  flattenTags,
  folderPath,
  foldersIn,
  isFolderDescendant,
  isProjectRemaining,
  isTagDescendant,
  nextReviewDate,
  taskAvailability,
} from '../logic';
import { useData } from '../store';
import type { DateStr, Folder, ID, Project, RepeatRule, Tag, Task } from '../types';
import { useIsMobile, useToday, useUI } from '../ui';

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="field">
      <div className="field-label">{label}</div>
      <div className="field-body">{children}</div>
    </div>
  );
}

function DateField({ value, onChange }: { value: DateStr | null; onChange: (v: DateStr | null) => void }) {
  const today = useToday();
  const [text, setText] = useState('');
  return (
    <div className="date-field">
      <div className="date-row">
        <input type="date" value={value ?? ''} onChange={(e) => onChange(e.target.value || null)} />
        {value && (
          <button className="icon-btn small" onClick={() => onChange(null)} aria-label="Clear date">
            <X size={12} />
          </button>
        )}
      </div>
      <div className="date-row">
        <button className="chip-btn" onClick={() => onChange(today)}>Today</button>
        <button className="chip-btn" onClick={() => onChange(addDays(today, 1))}>Tomorrow</button>
        <button className="chip-btn" onClick={() => onChange(addDays(today, 7))}>+1 week</button>
        <input
          className="date-text"
          placeholder="e.g. fri, +3d"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              const d = parseNaturalDate(text, today);
              if (d) {
                onChange(d);
                setText('');
              }
            }
          }}
        />
      </div>
      {value && <div className="hint">{formatLongDate(value)} · {formatDate(value, today)}</div>}
    </div>
  );
}

function TagEditor({ tagIds, onChange }: { tagIds: ID[]; onChange: (ids: ID[]) => void }) {
  const data = useData();
  const [text, setText] = useState('');
  const all = flattenTags(data);
  const add = () => {
    const name = text.trim();
    if (!name) return;
    const id = useData.getState().ensureTag(name);
    if (!tagIds.includes(id)) onChange([...tagIds, id]);
    setText('');
  };
  return (
    <div className="tag-editor">
      <div className="chips">
        {tagIds.map((id) => (
          <span key={id} className="chip removable">
            {data.tags[id]?.name ?? '?'}
            <button onClick={() => onChange(tagIds.filter((x) => x !== id))} aria-label="Remove tag">
              <X size={10} />
            </button>
          </span>
        ))}
      </div>
      <input
        list="tag-options"
        placeholder="Add tag…"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && add()}
        onBlur={add}
      />
      <datalist id="tag-options">
        {all.filter(({ tag }) => !tagIds.includes(tag.id)).map(({ tag }) => (
          <option key={tag.id} value={tag.name} />
        ))}
      </datalist>
    </div>
  );
}

function ProjectSelect({ value, onChange }: { value: ID | null; onChange: (id: ID | null) => void }) {
  const data = useData();
  const projects = allProjectsInOrder(data).filter((p) => isProjectRemaining(p) || p.id === value);
  return (
    <select value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">Inbox</option>
      {projects.map((p) => {
        const path = folderPath(data, p.folderId);
        return (
          <option key={p.id} value={p.id}>
            {path ? `${path} / ` : ''}
            {p.name || 'Untitled project'}
          </option>
        );
      })}
    </select>
  );
}

function FolderSelect({ value, exclude, onChange }: { value: ID | null; exclude?: ID; onChange: (id: ID | null) => void }) {
  const data = useData();
  const opts: { f: Folder; depth: number }[] = [];
  const walk = (parentId: ID | null, depth: number) => {
    for (const f of foldersIn(data, parentId)) {
      if (exclude && isFolderDescendant(data, f.id, exclude)) continue;
      opts.push({ f, depth });
      walk(f.id, depth + 1);
    }
  };
  walk(null, 0);
  return (
    <select value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">(Top level)</option>
      {opts.map(({ f, depth }) => (
        <option key={f.id} value={f.id}>
          {'  '.repeat(depth)}
          {f.name || 'Untitled folder'}
        </option>
      ))}
    </select>
  );
}

const AVAIL_LABEL = {
  available: 'Available',
  blocked: 'Blocked (waiting on an earlier action)',
  deferred: 'Deferred',
  onHold: 'On hold',
  completed: 'Completed',
  dropped: 'Dropped',
} as const;

function RepeatEditor({ value, onChange }: { value: RepeatRule | null; onChange: (r: RepeatRule | null) => void }) {
  return (
    <div className="repeat-editor">
      <select
        value={value ? value.unit : ''}
        onChange={(e) =>
          onChange(
            e.target.value
              ? { every: value?.every ?? 1, unit: e.target.value as RepeatRule['unit'], from: value?.from ?? 'due' }
              : null,
          )
        }
      >
        <option value="">Doesn’t repeat</option>
        <option value="day">Daily</option>
        <option value="week">Weekly</option>
        <option value="month">Monthly</option>
        <option value="year">Yearly</option>
      </select>
      {value && (
        <>
          <label className="inline">
            every
            <input
              type="number"
              min={1}
              value={value.every}
              onChange={(e) => onChange({ ...value, every: Math.max(1, Number(e.target.value) || 1) })}
            />
            {value.unit}
            {value.every === 1 ? '' : 's'}
          </label>
          <select value={value.from} onChange={(e) => onChange({ ...value, from: e.target.value as RepeatRule['from'] })}>
            <option value="due">from the previous dates</option>
            <option value="completion">from when I complete it</option>
          </select>
        </>
      )}
    </div>
  );
}

function TaskInspector({ task }: { task: Task }) {
  const data = useData();
  const today = useToday();
  const store = useData.getState();
  const update = (patch: Partial<Task>) => store.updateTask(task.id, patch);
  const avail = taskAvailability(data, task, today);
  const hasKids = childrenOf(data, task.id).length > 0;

  return (
    <>
      <div className="inspector-head">
        <textarea
          className="inspector-title"
          rows={2}
          value={task.title}
          placeholder="New action"
          onChange={(e) => update({ title: e.target.value.replace(/\n/g, ' ') })}
        />
        <div className={`status-line avail-${avail}`}>{AVAIL_LABEL[avail]}</div>
      </div>
      <Field label="Project">
        <ProjectSelect value={task.projectId} onChange={(id) => store.moveTaskToProject(task.id, id)} />
        {task.parentId && <div className="hint">Subtask of “{data.tasks[task.parentId]?.title || 'Untitled'}”</div>}
      </Field>
      <Field label="Tags">
        <TagEditor tagIds={task.tagIds} onChange={(tagIds) => update({ tagIds })} />
      </Field>
      <Field label="Flagged">
        <label className="inline">
          <input type="checkbox" checked={task.flagged} onChange={(e) => update({ flagged: e.target.checked })} />
          Flag this action
        </label>
      </Field>
      <Field label="Defer until">
        <DateField value={task.deferDate} onChange={(deferDate) => update({ deferDate })} />
      </Field>
      <Field label="Due">
        <DateField value={task.dueDate} onChange={(dueDate) => update({ dueDate })} />
      </Field>
      <Field label="Estimate">
        <label className="inline">
          <input
            type="number"
            min={0}
            step={5}
            value={task.estimateMinutes ?? ''}
            onChange={(e) => update({ estimateMinutes: e.target.value ? Math.max(0, Number(e.target.value)) : null })}
          />
          minutes
        </label>
      </Field>
      <Field label="Repeat">
        <RepeatEditor value={task.repeat} onChange={(repeat) => update({ repeat })} />
      </Field>
      <Field label="Subtasks">
        <div className="segmented small">
          {(['parallel', 'sequential'] as const).map((g) => (
            <button key={g} className={task.groupType === g ? 'on' : ''} onClick={() => update({ groupType: g })}>
              {g === 'parallel' ? 'Parallel' : 'Sequential'}
            </button>
          ))}
        </div>
        {!hasKids && <div className="hint">Press Tab on the row below this one to make it a subtask.</div>}
      </Field>
      <Field label="Note">
        <textarea className="note" rows={6} value={task.note} onChange={(e) => update({ note: e.target.value })} />
      </Field>
      <div className="inspector-actions">
        <button className="btn" onClick={() => toggleComplete(task.id)}>
          <CheckCircle2 size={14} /> {task.completedAt ? 'Mark incomplete' : 'Complete'}
        </button>
        <button className="btn" onClick={() => toggleDropped(task.id)}>
          {task.droppedAt ? 'Undrop' : 'Drop'}
        </button>
        <button className="btn danger" onClick={() => deleteTaskWithConfirm(task.id)}>
          <Trash2 size={14} /> Delete
        </button>
      </div>
      <div className="hint meta-foot">
        Added {formatDate(task.createdAt.slice(0, 10), today).toLowerCase()}
        {task.completedAt && ` · completed ${new Date(task.completedAt).toLocaleString()}`}
      </div>
    </>
  );
}

function ProjectInspector({ project }: { project: Project }) {
  const today = useToday();
  const store = useData.getState();
  const update = (patch: Partial<Project>) => store.updateProject(project.id, patch);
  return (
    <>
      <div className="inspector-head">
        <textarea
          className="inspector-title"
          rows={2}
          value={project.name}
          placeholder="Untitled project"
          onChange={(e) => update({ name: e.target.value.replace(/\n/g, ' ') })}
        />
        <div className="status-line">Project</div>
      </div>
      <Field label="Folder">
        <FolderSelect value={project.folderId} onChange={(folderId) => update({ folderId })} />
      </Field>
      <Field label="Type">
        <select value={project.type} onChange={(e) => update({ type: e.target.value as Project['type'] })}>
          <option value="parallel">Parallel: any action can be done</option>
          <option value="sequential">Sequential: one action at a time</option>
          <option value="single">Single actions: a list of unrelated actions</option>
        </select>
      </Field>
      <Field label="Status">
        <select value={project.status} onChange={(e) => update({ status: e.target.value as Project['status'] })}>
          <option value="active">Active</option>
          <option value="onHold">On hold</option>
          <option value="completed">Completed</option>
          <option value="dropped">Dropped</option>
        </select>
      </Field>
      <Field label="Tags">
        <TagEditor tagIds={project.tagIds} onChange={(tagIds) => update({ tagIds })} />
      </Field>
      <Field label="Flagged">
        <label className="inline">
          <input type="checkbox" checked={project.flagged} onChange={(e) => update({ flagged: e.target.checked })} />
          Flag this project
        </label>
      </Field>
      <Field label="Defer until">
        <DateField value={project.deferDate} onChange={(deferDate) => update({ deferDate })} />
      </Field>
      <Field label="Due">
        <DateField value={project.dueDate} onChange={(dueDate) => update({ dueDate })} />
      </Field>
      <Field label="Review">
        <label className="inline">
          every
          <input
            type="number"
            min={1}
            value={project.reviewEveryDays}
            onChange={(e) => update({ reviewEveryDays: Math.max(1, Number(e.target.value) || 1) })}
          />
          days
        </label>
        <div className="hint">
          Last reviewed {formatDate(project.lastReviewed, today).toLowerCase()} · next{' '}
          {formatDate(nextReviewDate(project), today).toLowerCase()}
        </div>
        <button className="btn small" onClick={() => store.markReviewed(project.id)}>
          Mark reviewed
        </button>
      </Field>
      <Field label="Note">
        <textarea className="note" rows={6} value={project.note} onChange={(e) => update({ note: e.target.value })} />
      </Field>
      <div className="inspector-actions">
        <button
          className="btn danger"
          onClick={() => {
            if (!confirm(`Delete project “${project.name || 'Untitled'}” and all of its actions?`)) return;
            const ui = useUI.getState();
            ui.select(null);
            ui.closeSheet();
            if (ui.view.kind === 'project' && ui.view.id === project.id) ui.setView({ kind: 'projects' });
            store.deleteProject(project.id);
          }}
        >
          <Trash2 size={14} /> Delete project
        </button>
      </div>
    </>
  );
}

function FolderInspector({ folder }: { folder: Folder }) {
  const store = useData.getState();
  return (
    <>
      <div className="inspector-head">
        <input
          className="inspector-title single"
          value={folder.name}
          placeholder="Untitled folder"
          onChange={(e) => store.updateFolder(folder.id, { name: e.target.value })}
        />
        <div className="status-line">Folder</div>
      </div>
      <Field label="Inside">
        <FolderSelect value={folder.parentId} exclude={folder.id} onChange={(parentId) => store.updateFolder(folder.id, { parentId })} />
      </Field>
      <div className="inspector-actions">
        <button
          className="btn danger"
          onClick={() => {
            if (!confirm('Delete this folder? Its projects and folders move up a level.')) return;
            useUI.getState().select(null);
            useUI.getState().closeSheet();
            store.deleteFolder(folder.id);
          }}
        >
          <Trash2 size={14} /> Delete folder
        </button>
      </div>
    </>
  );
}

function TagInspector({ tag }: { tag: Tag }) {
  const data = useData();
  const store = useData.getState();
  const parents = flattenTags(data).filter(({ tag: t }) => !isTagDescendant(data, t.id, tag.id));
  return (
    <>
      <div className="inspector-head">
        <input
          className="inspector-title single"
          value={tag.name}
          placeholder="Untitled tag"
          onChange={(e) => store.updateTag(tag.id, { name: e.target.value })}
        />
        <div className="status-line">Tag</div>
      </div>
      <Field label="Inside">
        <select value={tag.parentId ?? ''} onChange={(e) => store.updateTag(tag.id, { parentId: e.target.value || null })}>
          <option value="">(Top level)</option>
          {parents.map(({ tag: t, depth }) => (
            <option key={t.id} value={t.id}>
              {'  '.repeat(depth)}
              {t.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Status">
        <label className="inline">
          <input type="checkbox" checked={tag.onHold} onChange={(e) => store.updateTag(tag.id, { onHold: e.target.checked })} />
          On hold (its actions are unavailable)
        </label>
      </Field>
      <div className="inspector-actions">
        <button
          className="btn danger"
          onClick={() => {
            if (!confirm(`Delete tag “${tag.name}”? It is removed from every action.`)) return;
            const ui = useUI.getState();
            ui.select(null);
            ui.closeSheet();
            if (ui.view.kind === 'tag' && ui.view.id === tag.id) ui.setView({ kind: 'tags' });
            store.deleteTag(tag.id);
          }}
        >
          <Trash2 size={14} /> Delete tag
        </button>
      </div>
    </>
  );
}

export function Inspector() {
  const isMobile = useIsMobile();
  const selection = useUI((s) => s.selection);
  const item = useData((s) => {
    if (!selection) return null;
    switch (selection.type) {
      case 'task':
        return s.tasks[selection.id];
      case 'project':
        return s.projects[selection.id];
      case 'folder':
        return s.folders[selection.id];
      case 'tag':
        return s.tags[selection.id];
    }
  });

  let body: React.ReactNode = <div className="inspector-empty">Select an action, project, folder or tag to see its details.</div>;
  if (selection && item) {
    if (selection.type === 'task') body = <TaskInspector key={item.id} task={item as Task} />;
    if (selection.type === 'project') body = <ProjectInspector key={item.id} project={item as Project} />;
    if (selection.type === 'folder') body = <FolderInspector key={item.id} folder={item as Folder} />;
    if (selection.type === 'tag') body = <TagInspector key={item.id} tag={item as Tag} />;
  }
  return (
    <aside className="inspector">
      <div className="inspector-bar">
        {isMobile && <div className="sheet-grabber" />}
        <span>{isMobile ? 'Details' : 'Inspector'}</span>
        {isMobile ? (
          <button className="btn primary sheet-done" onClick={() => useUI.getState().closeSheet()}>
            Done
          </button>
        ) : (
          <button className="icon-btn small" onClick={() => useUI.getState().toggleInspector(false)} aria-label="Close inspector">
            <X size={14} />
          </button>
        )}
      </div>
      <div className="inspector-scroll">{body}</div>
    </aside>
  );
}
