# __TITLE__

A Mini app with its database in the page and no server, so it runs the same on a Mac, on Windows, on Linux and on a phone:

- `src/db/`: the database. Your tables are in `schema.ts`; the rest stays as it is.
- `src/screens/`: one file for each screen. `src/main.tsx` says which address opens which.
- `src/parts/`: what screens share: the long list (`Rows`), the addresses (`route`), and what is saved (`SaveState`).
- `src/worker.ts`: the actions Mini's agent, schedules and other apps can call, also while the screen is closed. Each is listed in `manifest.json` under `actions`.
- `src/app.test.ts`: your tests. They use the same tables, with no screen. Any `*.test.ts` in `src` runs.

## The database

- **Read** with `useDb()` in a screen: `db.tables.items.find({ words, where, filter, sort, offset, limit })` gives `{ rows, total }`, `get(id)` one row. The screen is drawn again after every change. A search through 50,000 rows takes about 20 milliseconds, so ask on every key press. Join tables with `get`.
- **Write** with `db.write("Add tea", (t) => t.items.insert({ … }))`, `update` and `remove`. All of a write happens or none of it. Name it as the person would: they read the name if it cannot be stored.
- **A write may run twice**, on top of what another window changed. So read the row again inside it (`t.items.get(id)`), and take the time or anything random before it. Never copy a number from the screen into it: `quantity: row.quantity - 1` keeps both windows' changes, `quantity: 4` does not.
- **A mistake** is a `throw new Problem("…")` inside the write, in plain words. `needs` and `unique` in `schema.ts` do it for you.
- **Rows** are never changed in place. A value is text, a number, true or false, null, or a list or object of these. One row holds 400,000 characters at most.
- **Saving** is by itself, right after each write. When Mini refuses, `SaveState` says so and the app goes on trying: keep it on every screen. After an import, `await db.saved()` before you say that it is done.
- **New fields** get their value from `defaults`. For any other change raise `version` in `schema.ts` and add a step to `upgrade`. Raise `dataVersion` in `manifest.json` with it: the person can then go back to the version before until the new one has saved something, and never lands on a version that cannot read the data. Mini refuses such an update above 16 MB, about 100,000 rows of eight short fields. There, leave `dataVersion` as it is.

## Rules Mini holds it to

- The page is on its own: no internet, no `localStorage`, no IndexedDB, no WebAssembly. Everything is stored through `src/db`, or in Mini's storage (`storage.kv`) under names that do not start with `db.`.
- All rows are in memory while the app is open. 100,000 rows of eight short fields work well. For much more, for files, or for data that other programs use, start with `react-python` or `react-node` instead.
- An action opens the whole database each time, which takes about two seconds for 50,000 rows. It has room for about 70,000 and says so above that. For more, give the action `"handler": "ui"` and answer it in `src/main.tsx` with `mini.handle(id, fn)`: that uses the page's own data, and works only while Mini itself is open.
- Every permission is in `manifest.json` under `capabilities`, and the person reads it when they add the app. Every action needs `sideEffect`: `none` (reads), `local` (changes this app's data), `destructive` (deletes).
- Keep `src/mini.js`, `src/mini.d.ts`, `build.mjs`, `src/parts/SaveState.tsx` and `src/db/` apart from `schema.ts` as they are.

## Build it

1. `npm install` (once)
2. `npm test`, `npm run typecheck`, `npm run build`
3. `mini app check dist`, then `mini app pack dist --out __NAME__-0.1.0.minipkg`

Open the `.minipkg` in Mini to add the app. For an update, raise `version` in `manifest.json` and pack into a new file: an old one is never replaced. The data stays, so a new version must open the data of the one before it.
