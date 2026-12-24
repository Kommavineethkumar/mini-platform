# __TITLE__

A Mini app in three parts:

- `src/main.tsx`: the screen, in React and TypeScript. It talks to the server with `api()` from `src/api.ts`.
- `server/app.ts`: the server, in TypeScript on Node.js, with its built-in SQLite (`node:sqlite`). Add a line to `routes`; `handle()` runs one request, so tests need no network.
- `src/worker.js`: the actions Mini's agent, schedules and other apps can call, also while the screen is closed. Each is listed in `manifest.json` under `actions`.

## Rules Mini holds it to

- The server reads this app's files, writes only in its data folder (`--data`) and listens only on its own port. It cannot reach the internet or your other files. The build puts npm packages it imports into its one file, so it can use any that need no install script or native part.
- A team can share one copy of this server on its Portal, when an admin there turns that on. `team` in `manifest.json` says how it starts, so keep it the same as in `src/api.ts` and `src/worker.js`. Only then each request carries `X-Mini-User` (an id), `X-Mini-User-Name` (percent-encoded), `X-Mini-Role` and `X-Mini-Workspace`, which the Portal writes and nobody else can. Guests and viewers send only `GET`, so a `GET` must never change anything.
- The screen reaches only this server, through Mini. One request may carry 2 MB and take 30 seconds, one answer 32 MB: send a large file in parts.
- Keep `src/mini.js`, `src/mini.d.ts` and `build.mjs` as they are. Every permission is in `manifest.json` under `capabilities`, and the person reads it when they add the app.
- Every action needs `sideEffect`: `none` (reads), `local` (changes this app's data), `destructive` (deletes).

## Build it

1. `npm install` (once)
2. `npm test`, `npm run typecheck`, `npm run build`
3. `mini app check dist`, then `mini app pack dist --out __NAME__-0.1.0.minipkg`

Open the `.minipkg` in Mini to add the app. For an update, raise `version` in `manifest.json` and pack into a new file: an old one is never replaced. The data stays, so a new version must open a database made by the one before it.
