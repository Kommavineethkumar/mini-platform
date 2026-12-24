# Working on __TITLE__

This folder is one Mini app. Read `README.md` first: it says what each part is and what Mini allows the app.

- Work only in this folder. Keep `src/mini.js`, `src/mini.d.ts`, `src/db/engine.ts` and `build.mjs` as they are.
- This app has no server. Its database is in the page: describe the tables in `src/db/schema.ts`, and show a save that failed, never hide it.
- Offer the app's useful work as actions in `manifest.json` and `src/worker.ts`.
- Before you say it is done: `npm test`, `npm run typecheck`, `npm run build`, `mini app check dist`.
- Tests do not see a screen. `mini app try .` opens the built app in a throwaway Mini, and `mini app call . <action id> '<input as JSON>'` runs one action the way Mini does.
- Add a package or a permission only when the app cannot do without it, and say why.
- For each package you give out, raise `version` in `manifest.json`. When the tables change, follow "The database" in `README.md`.
- Do not add the app to Mini or publish it. The person does that.
