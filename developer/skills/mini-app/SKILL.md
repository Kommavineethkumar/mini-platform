---
name: mini-app
description: Build a Mini app, add-on, service, pack or browser extension from the command line. Use when asked to make something that runs inside Mini, such as a widget, a tool, a theme or a new action for the agent.
---

# Build a Mini app

Use this to build for Mini with the `mini` command. Mini's own scaffold, check and pack steps do the work; you fill in the files they write.

## Before you start

- You need Node on this computer, and the `mini` command. Run `mini --version`. If it is missing, stop and tell the person: you cannot build without it.
- Work in a folder the person chose. Do not write outside it.
- The app needs Mini's own packages (`@mini/kit`, `@mini/sdk`, `@mini/types`), which are not on a registry. There are two ways to have them, and a `--script` service (see step 2) needs neither:
  - **A folder of its own** (the usual way): the person has a folder with a `mini-sdk.json` in it. Pass it with `--sdk DIR` in step 2, and use `npm`. To make that folder, run `node tools/pack-sdk.mjs --out DIR` in a Mini checkout.
  - **Inside a Mini checkout**, under `apps/`: leave `--sdk` out and use `pnpm`.
  - With neither, stop and ask the person where their checkout or that folder is. Do not edit the code to get around it.

## Steps

1. Pick the smallest kind that does the job (ask in this order):
   - `app`: the person needs a screen of its own.
   - `service`: it runs in the background or answers actions, no screen.
   - `plugin`: it adds to another app (needs `--for HOST-APP-ID`).
   - `pack`: data only, such as a theme (`--pack-type theme`), a language or skills. No code.
   - `extension`: it changes web pages in the browser.
2. Scaffold: `mini app new <name> --kind <kind>`. **When the app keeps things (notes, tasks, books, contacts), add `--start list`**: you get a working app with typed storage, add, search, edit, delete with undo, a widget, launcher commands and tests, and you change it into theirs. Without it you get one button. Add `--surfaces widget,status` only when the person wants a widget or a status item. For a small background job with no screen, `--kind service --script` writes one plain `worker.js` and needs no build: `mini app check` and `mini app pack` run on the folder as it is.
3. Edit the files it wrote; its `README.md` says which file is what. The manifest is `manifest.json`; the code is under `src/`. An action is in two places with the same id: `manifest.json` and `src/worker.ts`. Keep the tests in step with the code: `createTestHost` from `@mini/sdk/testing` refuses what Mini would refuse. The icon is `icon.svg`, with optional layers in `iconLayers`; draw it as `developer/app-icons.md` says and check it with the build command that page gives.
4. Build and test (a `--script` service has no build; go to 5). In the app's folder: `npm install` once, then `npm run typecheck`, `npm test` and `npm run build`. In a checkout: `pnpm install` once, then `pnpm --filter @mini-app/<name> typecheck`, and `test` and `build` the same way.
5. Check the build: `mini app check <folder> --json`. The errors are plain sentences; fix what they say and run it again until `ok` is true. Then fix every warning, or tell the person why it stays: a warning names something that fails or reads badly later, such as a permission the worker uses and the manifest does not ask for.
6. Look at it when there is a Mini checkout and a browser: `node tools/dev-host/server.mjs --app <folder>` in the checkout shows the screen, the widgets and the launcher commands. Look in light and dark and at a narrow width, with nothing stored, and with each permission turned off.
7. Pack: `mini app pack <folder>/dist --out <name>.minipkg`.
8. Tell the person the file is ready and where it is. Installing is their decision (see below).

## Keep the screen simple

- One primary action per view, at most about 6 controls in a toolbar and 5 tabs; put the rest in a "More" menu or a "More options" section.
- Plain words in labels: no ids, JSON, setting keys or command syntax. Show actions only when they apply (a selection, a non-zero count).
- Say what is there when nothing is: an empty screen names the first thing to do. A failure is a sentence, never a code.
- Colours, type and spacing come from the kit's tokens, never written out. Icon names are the kit's own (the list is in the UI guidelines); a wrong one is a type error.
- The full rule is the "Simple first" section of the UI guidelines (`developer/ui-guidelines.md`).

## Declare only what you need

- Read the capability guide before you choose: what each capability does, the manifest entry and the call. When you are connected to Mini, call `mini_capabilities` (or the action `platform.guide.v1`); otherwise read `developer/capabilities.md`.
- List only the capabilities the app really uses. Every one is shown to the person when they install it.
- Before you write something Mini already has (notes, tasks, events, files), look in `developer/actions-list.md`: each of Mini's apps has a page with its actions, their fields, what comes back and a line to copy. Do not guess an id or a field. An app made in Builder offers `<app>.<list>.list.v1`, `.add.v1`, `.update.v1`, `.remove.v1` and `.import.v1` for each list it keeps.
- To use another app's action, declare `actions.invoke` and list the ids: `{ "id": "actions.invoke", "reason": "Read today's events", "actions": ["schedule.events.list.v1"] }`. A worker calls it with `ctx.invoke(id, input)` and gets the answer itself, or an error with a `code` when that app is missing or the person said no. Say so on the screen in words, and keep the rest of the app working.
- Offer the app's useful operations as actions, each with a description that says when to use it and an `output` schema that is true (test it with `answerProblems`). Mini's agent and connected agents call them as tools.
- Give each action the lowest `sideEffect` that is true: `none` (reads or computes), `local` (changes data on this device), `external` (reaches a site or sends something), `destructive` (deletes or cannot be undone).
- Answer a change with the item as you saved it, under the names of the input's fields. When nothing was changed, answer `false`, `0` or an empty list and say why in `note`. Mini holds that answer against what was asked, so an agent never says "done" when it was not, and never has to read the item back.
- Do not add network access unless the app cannot work without it, and name the hosts.

## Put it in the launcher

- Add one to three `launcher.commands` for what people do most: `run` an action, `open` a view, or answer with a `screen` (a list to search, drawn by Mini) from an action with `sideEffect: "none"`. Titles start with a verb.
- On a row, put opening first, then copying, then changes with `after: "refresh"`, and anything that deletes last with `tone: "danger"`. Test the answer with `checkLauncherScreen`.
- A screen can also have formatted text (`markdown`), pictures, one `filter`, an `empty` state with a button, and `refreshEvery` for what changes while it is open.
- The fields, the limits and a whole example are in `developer/launcher.md`.

## Installing

- Never run `mini app install` with `--yes` on your own. The install review is where the person sees what the app can do and says yes. Hand them the `.minipkg` and tell them to open it in Mini, or run `mini app install <file>` and let them approve it.
- If the person tells you to install it and approve the permissions, show them the permission list from `mini app check --json` first.

## When something fails

- `mini app check` fails: the message says what to change. Do not work around it by removing the check.
- The install cannot find `@mini/kit`, `@mini/sdk` or `@mini/types`: the folder is neither inside a Mini checkout nor made with `--sdk`, or the packed files moved. It is not a source error, so do not edit the code. Scaffold again with `--sdk`, or ask the person.
- The build fails after a good install: read the first error. Fix the source, not the config.
- You are not sure a command exists: run `mini --help`. That output is the source of truth, not this file.

## Not covered here

`mini app sign` and `mini app publish` are the person's own steps. `mini app dev` needs the person's own host started with `--dev`; leave it to them.
