/*
 * TomFocus export for OmniFocus (Omni Automation).
 * Copies your folders, projects, tags and actions to the clipboard as JSON,
 * ready to paste into TomFocus → Import → From OmniFocus.
 * It only reads your OmniFocus database; it changes nothing.
 */
(() => {
  // Completed and dropped items finished within this many days are included.
  // Use 0 to skip them all, or -1 to include everything.
  const KEEP_DONE_DAYS = 90;

  const cutoff = KEEP_DONE_DAYS < 0 ? null : new Date(Date.now() - KEEP_DONE_DAYS * 86400000);
  const keepDone = (date) => cutoff === null || (!!date && date >= cutoff);
  const safe = (fn, fallback = null) => {
    try {
      const v = fn();
      return v === undefined ? fallback : v;
    } catch (e) {
      return fallback;
    }
  };
  const iso = (d) => (d ? d.toISOString() : null);
  const pk = (o) => (o ? o.id.primaryKey : null);
  const each = (list, fn) => {
    if (!list) return;
    for (let i = 0; i < list.length; i++) fn(list[i]);
  };

  const out = {
    format: 'omnifocus-export',
    version: 1,
    exportedAt: new Date().toISOString(),
    keepDoneDays: KEEP_DONE_DAYS,
    folders: [],
    projects: [],
    tags: [],
    tasks: [],
    skipped: { completed: 0, dropped: 0 },
  };

  // ---- Tags ----
  const tagStatus = (t) =>
    safe(() => t.status === Tag.Status.OnHold, false)
      ? 'onHold'
      : safe(() => t.status === Tag.Status.Dropped, false)
        ? 'dropped'
        : 'active';
  const walkTags = (list, parentId) =>
    each(list, (t) => {
      out.tags.push({ id: pk(t), name: t.name, parentId, status: tagStatus(t) });
      walkTags(safe(() => t.children) || safe(() => t.tags), pk(t));
    });
  walkTags(tags, null);

  // ---- Actions ----
  const repeatOf = (t) => {
    const r = safe(() => t.repetitionRule);
    if (!r) return null;
    let from = null;
    // OmniFocus 4.7+ describes repeats with a schedule type; older versions with a method.
    const st = safe(() => r.scheduleType);
    if (st) from = safe(() => st === Task.RepetitionScheduleType.FromCompletion, false) ? 'completion' : 'due';
    else from = safe(() => r.method === Task.RepetitionMethod.Fixed, false) ? 'due' : 'completion';
    return { rule: safe(() => r.ruleString, ''), from };
  };

  // insideDropped: the project or a parent group is already dropped, so this action reports "dropped" too.
  const exportTask = (t, projectId, parentId, insideDropped) => {
    const completed = !!t.completed;
    let dropDate = safe(() => t.dropDate);
    if (!dropDate && !completed && !insideDropped && safe(() => t.taskStatus === Task.Status.Dropped, false)) {
      dropDate = new Date(); // older OmniFocus versions have no drop date
    }
    if (completed && !keepDone(t.completionDate)) {
      out.skipped.completed++;
      return;
    }
    if (!completed && dropDate && !keepDone(dropDate)) {
      out.skipped.dropped++;
      return;
    }
    out.tasks.push({
      id: pk(t),
      name: t.name,
      note: safe(() => t.note, ''),
      projectId,
      parentId,
      flagged: !!t.flagged,
      deferDate: iso(safe(() => t.deferDate)),
      dueDate: iso(safe(() => t.dueDate)),
      completionDate: completed ? iso(t.completionDate) : null,
      dropDate: completed ? null : iso(dropDate),
      sequential: !!safe(() => t.sequential, false),
      estimatedMinutes: safe(() => t.estimatedMinutes),
      tagIds: (safe(() => t.tags) || []).map(pk),
      repeat: repeatOf(t),
    });
    each(t.children, (c) => exportTask(c, projectId, pk(t), insideDropped || !!dropDate));
  };

  // ---- Folders and projects, in library order ----
  const projectStatus = (p) => {
    if (safe(() => p.status === Project.Status.OnHold, false)) return 'onHold';
    if (safe(() => p.status === Project.Status.Done, false)) return 'done';
    if (safe(() => p.status === Project.Status.Dropped, false)) return 'dropped';
    return 'active';
  };

  const exportProject = (p, folderId) => {
    const status = projectStatus(p);
    const finished =
      status === 'done' ? safe(() => p.completionDate) : status === 'dropped' ? safe(() => p.dropDate) : null;
    if ((status === 'done' || status === 'dropped') && !keepDone(finished)) {
      out.skipped[status === 'done' ? 'completed' : 'dropped']++;
      return;
    }
    const ri = safe(() => p.reviewInterval);
    out.projects.push({
      id: pk(p),
      name: p.name,
      note: safe(() => p.note, ''),
      folderId,
      status,
      type: safe(() => p.containsSingletonActions, false) ? 'single' : safe(() => p.sequential, false) ? 'sequential' : 'parallel',
      flagged: !!safe(() => p.flagged, false),
      deferDate: iso(safe(() => p.deferDate)),
      dueDate: iso(safe(() => p.dueDate)),
      completionDate: iso(finished),
      tagIds: (safe(() => p.tags) || []).map(pk),
      review: ri ? { steps: safe(() => ri.steps, 1), unit: String(safe(() => ri.unit, 'weeks')) } : null,
      lastReviewDate: iso(safe(() => p.lastReviewDate)),
    });
    each(safe(() => p.task.children) || safe(() => p.children), (c) => exportTask(c, pk(p), null, status === 'dropped'));
  };

  const walkLibrary = (items, folderId) =>
    each(items, (item) => {
      if (item instanceof Folder) {
        out.folders.push({
          id: pk(item),
          name: item.name,
          parentId: folderId,
          dropped: safe(() => item.status === Folder.Status.Dropped, false),
        });
        walkLibrary(safe(() => item.sections) || item.children, pk(item));
      } else if (item instanceof Project) {
        exportProject(item, folderId);
      }
    });
  walkLibrary(library, null);

  // ---- Inbox ----
  each(inbox, (t) => exportTask(t, null, null, false));

  const json = JSON.stringify(out);
  Pasteboard.general.string = json;
  const message =
    `Copied ${out.tasks.length} actions, ${out.projects.length} projects, ${out.folders.length} folders ` +
    `and ${out.tags.length} tags. Now switch to TomFocus and paste it into Import → From OmniFocus.`;
  console.log(message);
  new Alert('Exported for TomFocus', message).show();
})();
