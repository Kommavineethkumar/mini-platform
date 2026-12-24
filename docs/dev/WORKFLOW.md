# Workflow

How work moves through this repository: who may change what, how branches and commits look, how to ask for a change you cannot make yourself, how several people and agents share one checkout, and how a release goes out.

## The ground rule: own your paths

`docs/AGENTS.md` lists the **owner** of every area. You may change files in your own area. For anything else you do **not** edit; you file a change request ([below](#change-requests)) and work around it locally until it is applied. This is what lets many people and agents work in one tree without stepping on each other.

When you are unsure who owns a path, look at [REPO_LAYOUT](REPO_LAYOUT.md), then `docs/AGENTS.md`, then ask the integrator.

## Branching

* `main` is always releasable: the `build` workflow is green on it, and it is what gets tagged.
* Work on a **short-lived branch** from `main`, named for the area and the topic: `shell/palette-calculator`, `host/intents-delivery`, `docs/dev-guide`.
* One branch, one purpose. If you find a second problem, make a second branch.
* Raise the version of an app you change with a file, and leave the generated files alone: [MERGING](MERGING.md).
* Rebase on `main` before you open the pull request. Resolve conflicts in your own files; if the conflict is in someone else's area, stop and ask.
* Do not force-push to a branch someone else is reviewing or building on.
* In the shared checkout used by parallel agents, **no one runs git**: the integrator creates commits (see [Parallel agents](#parallel-agents-one-checkout-many-workers)).

## Commits

* **Small and complete:** each commit builds and passes the tests for what it touches.
* **Subject:** imperative, at most about 70 characters, prefixed with the area: `host: reject undeclared keys in agent input`, `shell: keep the palette open on resize`, `docs: add the SDK reference`. Releases use `release: 0.2.0`.
* **Body (when it helps):** why the change is needed, what you considered, how you tested it, and anything that looks odd but is deliberate. Reference the change-request or issue id.
* **Contract changes** (`mini-contract`, `sdk/types`, `docs/CONTRACT.md`) go in their own commit so they are easy to review and revert.
* **Never commit** secrets, tokens, `runtime.json`, local profiles, or build output (`target/`, `dist/`, `node_modules/`, `*.minipkg`). `packages/.local/` holds ignored packages and their generated catalog (`node tools/pack-apps.mjs` makes them); do not hand-edit them.
* Lockfile changes (`Cargo.lock`, `pnpm-lock.yaml`) belong in the commit that needed them.

## Pull requests

A good description answers five questions:

1. **What** changed, in a few lines.
2. **Why**: the problem or the requirement.
3. **How you tested it**: the exact commands, and for UI a screenshot in light and dark.
4. **What is missing or stubbed.** Be honest; a stub that is named is cheap, one that is discovered is not.
5. **Change requests** you filed or that this depends on.

Before you open it: scoped tests pass ([TESTING](TESTING.md)), `cargo clippy -p <crate>` and `pnpm typecheck` are clean for what you touched, docs that describe the behaviour are updated (or a doc change request is filed), and you have looked at it yourself.

Review looks for: ownership (only your paths), contract and docs agreement, security rules ([CONVENTIONS](CONVENTIONS.md#security-rules)), error messages and UI words, tests that would fail without the change, and budgets.

## Change requests

`docs/CHANGE_REQUESTS.md` is the queue for changes outside your paths: a contract field, another crate's API, a doc, a shell hook. It is a Markdown table that you **append to**; never rewrite or delete other rows.

| Column | What to put |
| --- | --- |
| `#` | A short id: your area's prefix and the next number (`H7`, `SB3`, `DOC4`) |
| `From` | Your area, as in `docs/AGENTS.md` |
| `Needs` | Who must change what, **the exact signature or text you need**, and why. Write it so the owner can act without asking you |
| `Status` | `open` when you file it; the owner sets `done` (with a note) when applied |

A good row names the owner and the file, gives the change as code or text, and says what you do in the meantime:

```md
| DOC4 | docs | **integrator (`sdk/types`)**: `ActionDef` lacks `view?: string`, which `mini-contract` has (CONTRACT § 5, `handler: "ui"` actions). Add it. Until then the docs describe it in prose. | open |
```

Read the file **before you start**: what you need may already be there, and an open row for the same thing should be extended, not duplicated. A request is not a way to avoid thinking: if you can work around it locally (a private shim in your own code), do that first and say so in the row.

When you find that **code and docs disagree**, file a row for whoever owns the one that should change. The contract says: if this document and the code disagree, raise it; do not silently diverge.

## Parallel agents: one checkout, many workers

Several agents (and people) work in `/home/claude/mini` at the same time. `docs/AGENTS.md` is the working agreement. The parts that matter day to day:

* **Ownership table:** stay in your paths. Do not delete or rewrite files you do not own.
* **Scoped commands:** `cargo build -p <crate>`, `cargo test -p <crate>`, `cargo clippy -p <crate>`; `pnpm --filter <package> <script>`. **Never `--workspace`** (other crates may be mid-change). The Rust target directory is shared: if cargo says "Blocking waiting for file lock on build directory", another build is running; wait.
* **No git:** no commit, stash, checkout or reset. The integrator commits. This keeps one agent's `git checkout` from erasing another's work.
* **Dependencies:** add them only to your own `package.json` or crate, keep them small, and say why in your report.
* **Quality bar:** the product, not a mock (real storage, processes, HTTP); follow `CONTRACT.md`, `HOST_API.md` and `PORTAL_API.md` exactly; UI uses the kit's tokens, light and dark; errors are typed and plain; every feature has tests; no secrets in logs.
* **Report:** end with a short report: what you built (files), how to run it, tests and results, what is missing or stubbed, and the change requests you filed.

Practical tips:

* Start by reading `docs/CHANGE_REQUESTS.md` and looking at the tree (`ls`, `grep`): someone may have just landed what you need. A binary under `target/` can be older than the source next to it; rebuild your crate before you trust a behaviour.
* Use a **throwaway profile and port** for every host you start (`--profile /tmp/...`, `--port` free) so you never collide with another agent's host or touch real data.
* Leave background processes cleaner than you found them: stop the hosts and dev servers you started.
* If another area's breakage blocks you, file a row and test against a harness of your own rather than editing their code.

## Docs are part of the change

If your change alters behaviour, an API, a manifest field or a message, update the doc that describes it in the same change, or file a doc change request if the doc is not yours. The documentation for app developers (`developer/`) is built from the repository: its SDK tables are generated from `sdk/js` and `sdk/types`, and its code samples are included from files that `developer/examples/verify.mjs` runs against the real binary. After a change to the SDK or the examples, run:

```sh
node tools/build-dev-docs.mjs sync      # rewrite generated blocks in place
node tools/build-dev-docs.mjs check     # fails on stale blocks, broken links, pages missing from the order file
node developer/examples/verify.mjs      # builds, packs, installs and calls the examples against the real binary
```

## Releasing

Releases are tagged from a green `main`. The full procedure, with version rules, packaging per OS, signing and notarization status, and the release-day checklist, is in [`docs/RELEASING.md`](../RELEASING.md). In short:

1. `main` is green (`build` workflow, including the Xvfb desktop check).
2. Bump `version` in the root `Cargo.toml` and commit as `release: <version>`.
3. Tag `v<version>` and push the tag; `release.yml` verifies the tag matches the crate version, builds on macOS, Windows and Linux, packages, signs where secrets exist, and **drafts** a release.
4. Check the artifacts on real machines, edit the notes, and publish the draft by hand.

Apps are versioned separately (semver: `manifest.json` raised by `apps/<app>/changes/`, [MERGING](MERGING.md)) and a Mini release does not renumber them. The build works each version out, so there is nothing to do for a release.

## Quick reference

| I want to... | Do this |
| --- | --- |
| Change my own area | Branch, change, test, PR |
| Change another area | Add a row to `docs/CHANGE_REQUESTS.md` |
| Add a contract field | Row for the integrator: `mini-contract`, `sdk/types`, `docs/CONTRACT.md` together |
| Learn who owns a path | [REPO_LAYOUT](REPO_LAYOUT.md), `docs/AGENTS.md` |
| Raise an app's version, or get through a clash | [MERGING](MERGING.md) |
| Run the checks for my change | [TESTING](TESTING.md) |
| Cut a release | `docs/RELEASING.md` |
