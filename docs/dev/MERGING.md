# Merging without clashes

Many branches are built here at the same time, and `main` moves every few minutes. On Dec 24, 2026, half of about 4,000 merges
clashed, and most of those clashes were not about the work: every branch changed the same version numbers, the same copied files
and the ends of the same lists. This page is how that stays away. It holds for people and for coding agents.

## Raise an app's version with a file, not in its manifest

When you change an app, run this once in your branch and commit the small file it writes:

```sh
node tools/app-version.mjs raise notes minor "Turn a note into a template"    # or patch, or major
node tools/app-version.mjs                                                    # every app and its version now
```

* The file goes to `apps/notes/changes/`. The app's version is `version` in its `manifest.json`, raised by the files in that folder.
  The packer writes the result into the package, so that is what people install and what updates compare.
* **Leave `version` in `manifest.json` alone.** A check says so when it changes (`node tools/app-permissions.mjs`, part of `pnpm test:tools`).
* A new or wider permission needs `node tools/app-permissions.mjs --update`. It also raises the version, so you need no second file for it.
* To take a merged change back, keep its file and raise again. Without the file the version would go down, and nobody who has the
  change would be offered the older code.

## Leave these to the tools

| Not in your branch | Because |
| --- | --- |
| `packages/catalog.json` | It is gone. Builds write their own to `packages/.local/`, which is not in git. To read every app, use `builtInApps()` in `tools/app-version.mjs`. |
| Versions on the homepage | `tools/site-web/public/index.html` is kept without them. Serving it, or publishing it, writes them. A new app still adds its card and its description. |
| `version` in `tools/app-permissions.lock.json` | It follows the manifests when changes are folded (below). |
| `developer/actions-list.md`, `developer/app-actions/` | They are written from the manifests when the docs are built, and here when changes are folded. Only a branch that adds an app writes them, for its page: `node tools/build-actions-list.mjs`. |

## Lists that many branches add to

Two branches that add at the end of a list always clash. So:

* **Order means nothing to the program** (names of labs, imports, words for a search): one entry to a line, between `// sorted:begin`
  and `// sorted:end`. `node tools/sorted-lines.mjs --write` puts your line where it belongs. Mark a list this way when you see it clash.
* **Order is seen by people** (the rows of a menu, the labs of a group): put yours beside the entry it is most like, not at the end.
* **A test that repeats the whole list, or counts it,** clashes with every new entry. Check a rule instead ("ids are unique", "each has a name").
* **Kept results** (scores, sizes) go in a file for each part, as `apps/agent/test/harness-eval/tasks/jobs/` does.

## When a merge clashes in one of these anyway

Your branch is older than this page, most likely. Take the side of `main`, then do it the new way:

| Clash in | Do |
| --- | --- |
| `packages/catalog.json` | `git rm packages/catalog.json` |
| `version` in an app's `manifest.json` | Keep the line of `main`, then `node tools/app-version.mjs raise <app> <kind> "What changed"` |
| `tools/app-permissions.lock.json` | `git checkout origin/main -- tools/app-permissions.lock.json`, then `node tools/app-permissions.mjs --update` |
| `tools/site-web/public/index.html` | Keep the side of `main`, and add your own words again if you changed some |
| `developer/actions-list.md`, `developer/app-actions/` | `git checkout origin/main -- developer/actions-list.md developer/app-actions` |
| Words of a lab in `ui/shell/src/pages/settings/search.ts` | Keep the side of `main`. Your lab's words are one line in `ui/shell/src/state/labWords.ts` |
| Between `sorted:begin` and `sorted:end` | Keep both sides, then `node tools/sorted-lines.mjs --write` |

## Folding the changes

`node tools/app-version.mjs fold` writes the versions of now into the manifests, takes the files away, and writes the lock and the
pages of actions again. No version changes, and a package from before has the same bytes as one from after, so a release needs no
fold. It is housekeeping, for when the folders get long. Do it on `main`, on its own: a branch that raised a version in the meantime still merges.
