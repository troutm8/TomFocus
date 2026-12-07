# TomFocus

A personal task manager built around GTD (Getting Things Done) ideas: an inbox, projects and folders, tags, defer and due dates, and saved views ("perspectives") of what you can do right now.

## Running it

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # unit tests for the task logic
npm run build      # production build in dist/
```

Right now your data is stored in the browser (localStorage). Use **Export** and **Import** in the sidebar footer to back it up or move it. Syncing between computers through a database is the next step (see the roadmap).

## Concepts

- **Inbox**: capture first and organize later.
- **Projects** live in **folders**, and each one is one of three types:
  - *Parallel*: any action can be done.
  - *Sequential*: only the first remaining action is available.
  - *Single actions*: a list of unrelated actions.
  - A project's status is Active, On hold, Completed or Dropped.
- **Action groups**: press Tab on a row to make it a subtask of the row above. A group's subtasks can be parallel or sequential.
- **Tags**: an action can have several. Putting a tag on hold (for example "Waiting For") makes its actions unavailable.
- **Defer** hides an action until a date. **Due** is the deadline.
- **Repeat**: when you complete a repeating action, the next one is created. It repeats either from the previous dates or from the day you completed it.
- **Availability** drives the filter at the top: *Available* shows what you can do now, *Remaining* shows everything not done, *All* includes completed and dropped.
- **Perspectives**: Inbox, Projects, Tags, Forecast (the next 7 days), Flagged, Review (projects due for their periodic review) and Completed.

## Quick entry

Press **Q** and type something like:

```
Call Alex about the lease @Calls ::Home_repairs due:fri defer:+2d !
```

`@tag`, `::project`, `due:` and `defer:` (today, tomorrow, mon, +3d, +2w, 12/25, 2026-12-25), and `!` to flag. Use `_` for spaces in names.

## Keyboard

Press **?** in the app for the full list. The essentials:

| Key | Action |
| --- | --- |
| N | New action in the current view |
| Q | Quick entry |
| 1–7 | Switch perspective |
| / | Search |
| I | Toggle inspector |
| Enter (editing) | New action below |
| Tab / Shift-Tab | Indent / outdent |
| Ctrl/⌘-Enter | Complete |
| Ctrl/⌘-Shift-↑/↓ | Move up / down |
| Space / F (row selected) | Complete / flag |

## Code layout

- `src/types.ts`: the data model
- `src/logic.ts`: availability, due dates, tree helpers (pure functions)
- `src/ops.ts`: editing operations (pure Data → Data functions)
- `src/store.ts`: the Zustand store that wraps `ops`, saved to localStorage
- `src/ui.ts`: view, selection and filter state
- `src/components/`: sidebar, toolbar, outline rows, views, inspector, modals

## Roadmap

- [ ] Sync between computers through a hosted database (Neon Postgres plus a small API and login)
- [ ] Custom perspectives (saved filters)
- [ ] Drag and drop to reorder and move actions
- [ ] Planned dates and times of day
