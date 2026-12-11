# TomFocus

A personal task manager built around GTD (Getting Things Done) ideas: an inbox, projects and folders, tags, defer and due dates, and saved views ("perspectives") of what you can do right now.

## Running it

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # unit tests for the task logic
npm run build      # production build in dist/
```

`npm run dev` runs the app in **local-only mode**: data stays in that browser's localStorage. The sidebar shows "Local only". Deployed on Vercel with a Neon database, the app syncs between computers instead (see below). **Export** and **Import** in the sidebar footer back up and restore everything as JSON in either mode.

## Deploying to Vercel with sync

How it works: the app saves every change in the browser first, so it's instant and works offline. It then syncs in the background through a few serverless functions in `api/` that store your data in Neon Postgres. When the same item is edited on two computers, the most recent edit wins. Tables are created automatically on first sign-in.

1. **Create the Vercel project.** At vercel.com choose **Add New → Project**, import `troutm8/tomfocus`, and keep the detected settings (framework: Vite). Vercel will redeploy every time `main` changes.
2. **Connect Neon.** In the Neon console, open your project → **Connect**, and copy the *pooled* connection string. In Vercel → Project → **Settings → Environment Variables**, add `DATABASE_URL` with that value. (Vercel's Storage → Neon integration works too; it sets `DATABASE_URL` for you.)
3. **Set your password.** Add `APP_PASSWORD` in the same place.
4. **Redeploy** (Deployments → ⋯ → Redeploy) so the functions pick up the variables. Then open the site and sign in.

Each browser stays signed in while you use it, and is asked for the password again after 30 days unused. The icon next to "Synced" offers **Sign out of this device** (removes the data from that browser; it stays on the server) and **Sign out everywhere** (ends every session on every device, for a lost phone or after changing the password). Signing in on a new browser downloads everything from the server.

### Security

- **Sessions:** the cookie holds a random token. The database keeps only a hash of it, so sessions can be ended from the server, and a database leak can't be used to sign in.
- **Password guessing:** sign-in attempts are limited to 10 per 15 minutes per network address, and 100 per hour overall. Over the limit, even the right password is refused until the time is up. Devices already signed in are unaffected.
- **Backups:** the server saves a snapshot of your data once a day (at the first sync), and just before any "Replace my data" import or restore. They're kept for 30 days and listed under **Import → Or restore a backup**. Restoring is undoable, since the current data is backed up first.
- **Limits:** records over 256 KB are refused, and an edit dated in the future (a device with a wrong clock) counts as made now, so it can't override newer edits.
- **Family accounts (groundwork):** accounts in the `users` table sign in with a username and their own password, stored as a salted scrypt hash. Each person's data, backups and sessions are separate (tested in `api/_lib/server.test.ts`). There's no screen to add people yet.
- **Headers:** `vercel.json` adds a strict Content Security Policy (only TomFocus's own scripts and styles run), blocks other sites from showing TomFocus in a frame, and forces HTTPS.

To run the full app with the API locally, use the Vercel CLI (`npx vercel dev`) with the same variables in `.env.local`.

### Sync API

| Endpoint | Purpose |
| --- | --- |
| `GET /api/session` | Is sync configured, and is this browser signed in? |
| `POST /api/login` | `{ password }`, starts a session (HttpOnly cookie); rate limited |
| `POST /api/logout` | `{ everywhere? }`, ends this session, or all of them |
| `POST /api/sync` | `{ changes, since }`: saves changes, returns records changed after the `since` cursor |

The database has a `users` table, and every record belongs to a user. For now there's one user (`owner`), signed in with `APP_PASSWORD`. Adding family members later means adding accounts with their own passwords; existing data doesn't need to change.

## On iPhone

The phone layout has a tab bar (Inbox, Forecast, Flagged, Projects, Menu), a **+** button for new actions, and an ⓘ button on each row that opens its details as a sheet. Swipe a row right to complete it or left to flag it. Press and hold a row, then drag, to move it. To install it like an app, open the site in Safari, tap **Share → Add to Home Screen**. It then opens full screen, and works offline once you've opened it with a connection.

## Importing from OmniFocus

Open **Import** (sidebar footer, or Menu on the phone).

1. Choose how many completed and dropped items to bring along, then tap **Run export in OmniFocus** on a Mac, iPhone or iPad that has OmniFocus. OmniFocus asks whether to run the script; choose **Run**. The script (`src/omnifocus/exportScript.js`) only reads your database, and copies folders, projects, tags and actions to the clipboard as JSON. If the button doesn't open OmniFocus, use **Copy script instead**, then paste it into **Automation → Show Console** in OmniFocus on the Mac and press Return.
2. Back in TomFocus, tap **Paste from clipboard** (or paste into the box, or choose a saved file). Check the summary, then **Import** / **Replace my data**. **Add to my data** keeps what's already there; re-importing with Add updates the same items instead of duplicating them.

The data goes straight from OmniFocus to your TomFocus database. Running scripts needs Omni Automation, which on OmniFocus 3 is part of Pro. Notes on the conversion:

- Dates come in as calendar dates, without times of day.
- Repeats map to "every N days/weeks/months/years" from the due date or from completion. Rules TomFocus can't express exactly (such as specific weekdays) use the nearest simple interval, and the original rule is copied into the action's note.
- Dropped tags come in on hold; dropped folders become normal folders.
- Review intervals and last-reviewed dates carry over.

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

**Moving things:** drag a row by the ⋮⋮ handle that appears on hover (or press and hold on a touchscreen). Drop on the top or bottom edge of a row to put it above or below, on the middle to make it a subtask, or on a project in the sidebar or a project heading to move it there. Esc cancels.

## Tests

```bash
npm run check
```

That runs everything: type checks, unit and server tests (`npm test`, with an in-memory Postgres), the build, and the browser tests (`npm run e2e`: desktop and iPhone-sized Chromium against the full app). GitHub runs the same checks on every push (`.github/workflows/checks.yml`); a red ✗ next to a commit means something failed.

`npm run build && npm run serve:local` runs the whole app with sync on http://localhost:4174 (password `secret`), using an in-memory database that's empty each time it starts.

## Code layout

- `src/types.ts`: the data model
- `src/logic.ts`: availability, due dates, tree helpers (pure functions)
- `src/ops.ts`: editing operations (pure Data → Data functions)
- `src/store.ts`: the Zustand store that wraps `ops`, saved to localStorage
- `src/ui.ts`: view, selection and filter state
- `src/sync.ts`: background sync (change tracking, push/pull, sign-in)
- `api/`: Vercel serverless functions; `api/_lib/` holds the shared database, sync and session code
- `src/omnifocus/`: the export script run inside OmniFocus, and the converter to TomFocus data
- `src/components/`: sidebar, toolbar, outline rows, views, inspector, modals

## Roadmap

- [x] Sync between computers (Vercel + Neon), single password
- [ ] Separate accounts for family members (and maybe shared projects)
- [x] Import from OmniFocus
- [ ] Custom perspectives (saved filters)
- [ ] Planned dates and times of day
