---
name: mini-app
description: Build a Mini app, add-on, service, pack or browser extension from the command line. Use when asked to make something that runs inside Mini, such as a widget, a tool, a theme or a new action for the agent.
---

# Build a Mini app

Use this to build for Mini with the `mini` command. Mini's own scaffold, check and pack steps do the work; you fill in the files they write.

## Before you start

- You need Node and pnpm on this computer, and the `mini` command. Run `mini --version`. If it is missing, stop and tell the person: you cannot build without it.
- Work in a folder the person chose. Do not write outside it.
- Unless it is a `--script` service (see step 2), the app folder must be inside a Mini repository checkout. The template depends on `@mini/kit`, `@mini/sdk` and `@mini/types` as workspace packages, and they are not published, so outside a checkout `pnpm install` cannot work. If there is no checkout, stop and ask the person where theirs is. Do not edit the code to get around it.

## Steps

1. Pick the smallest kind that does the job (ask in this order):
   - `app`: the person needs a screen of its own.
   - `service`: it runs in the background or answers actions, no screen.
   - `plugin`: it adds to another app (needs `--for HOST-APP-ID`).
   - `pack`: data only, such as a theme (`--pack-type theme`), a language or skills. No code.
   - `extension`: it changes web pages in the browser.
2. Scaffold: `mini app new <name> --kind <kind>`. Add `--surfaces widget,status` only when the person wants a widget or a status item. For a small background job with no screen, `--kind service --script` writes one plain `worker.js` and needs no build: `mini app check` and `mini app pack` run on the folder as it is.
3. Edit the files it wrote. The manifest is `manifest.json`; the code is under `src/`. The icon is `icon.svg`, with optional layers in `iconLayers`; draw it as `developer/app-icons.md` says and check it with the build command that page gives.
4. Check, and read the messages: `mini app check <folder> --json`. The errors are plain sentences; fix what they say and run it again until `ok` is true. Warnings are worth reading too.
5. Build (a `--script` service has no build; skip to 6 with the folder itself). In the checkout, run `pnpm install` once, then `pnpm --filter @mini-app/<name> build`.
6. Check the build: `mini app check <folder>/dist --json`.
7. Pack: `mini app pack <folder>/dist --out <name>.minipkg`.
8. Tell the person the file is ready and where it is. Installing is their decision (see below).

## Keep the screen simple

- One primary action per view, at most about 6 controls in a toolbar and 5 tabs; put the rest in a "More" menu or a "More options" section.
- Plain words in labels: no ids, JSON, setting keys or command syntax. Show actions only when they apply (a selection, a non-zero count).
- The full rule is the "Simple first" section of the UI guidelines (`developer/ui-guidelines.md`).

## Declare only what you need

- Read the capability guide before you choose: what each capability does, the manifest entry and the call. When you are connected to Mini, call `mini_capabilities` (or the action `platform.guide.v1`); otherwise read `developer/capabilities.md`.
- List only the capabilities the app really uses. Every one is shown to the person when they install it.
- Offer the app's useful operations as actions, each with a description that says when to use it. Mini's agent and connected agents call them as tools.
- Give each action the lowest `sideEffect` that is true: `none` (reads or computes), `local` (changes data on this device), `external` (reaches a site or sends something), `destructive` (deletes or cannot be undone).
- Do not add network access unless the app cannot work without it, and name the hosts.

## Put it in the launcher

- Add one to three `launcher.commands` for what people do most: `run` an action, `open` a view, or answer with a `screen` (a list to search, drawn by Mini) from an action with `sideEffect: "none"`. Titles start with a verb.
- On a row, put opening first, then copying, then changes with `after: "refresh"`, and anything that deletes last with `tone: "danger"`. Test the answer with `checkLauncherScreen`.
- If people name things in your app, set `launcher.search` to a read-only action that lists them, so typing a name finds it from anywhere. Test the answer with `checkLauncherSearch`.
- The fields, the limits and a whole example are in `developer/launcher.md`.

## Installing

- Never run `mini app install` with `--yes` on your own. The install review is where the person sees what the app can do and says yes. Hand them the `.minipkg` and tell them to open it in Mini, or run `mini app install <file>` and let them approve it.
- If the person tells you to install it and approve the permissions, show them the permission list from `mini app check --json` first.

## When something fails

- `mini app check` fails: the message says what to change. Do not work around it by removing the check.
- `pnpm install` fails, or cannot find `@mini/kit`, `@mini/sdk` or `@mini/types`: the folder is not inside a Mini checkout. Stop and ask the person. It is not a source error, so do not edit the code.
- The build fails after a good install: read the first error. Fix the source, not the config.
- You are not sure a command exists: run `mini --help`. That output is the source of truth, not this file.

## Not covered here

`mini app test`, `sign` and `publish` are not available yet. `mini app dev` needs the person's own host started with `--dev`; leave it to them.
