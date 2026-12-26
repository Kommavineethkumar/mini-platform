# Contributing to Mini

Thank you for helping. Mini is one Rust binary with a Preact shell and a set of mini apps. This page gets you from a fresh checkout to a first change; the details are in `docs/dev/`.

## Five-minute start

```sh
scripts/build.sh --debug          # macOS and Linux; on Windows: scripts\build.ps1 -Debug
target/debug/mini serve --dev     # the host, headless, on http://127.0.0.1:7410
```

Open `http://127.0.0.1:7410` in a browser to see the shell. Run the tests that do not need a window:

```sh
cargo test --workspace --exclude mini-desktop
pnpm -r test
```

If anything fails before this point, read [docs/dev/SETUP.md](docs/dev/SETUP.md); it covers macOS, Linux and Windows and the usual problems.

## Where to read next

| You want to | Read |
| --- | --- |
| Install tools and build | [docs/dev/SETUP.md](docs/dev/SETUP.md) |
| Understand how the pieces fit | [docs/dev/ARCHITECTURE_TOUR.md](docs/dev/ARCHITECTURE_TOUR.md), then `docs/ARCHITECTURE.md` and `docs/CONTRACT.md` |
| Find the code for something | [docs/dev/REPO_LAYOUT.md](docs/dev/REPO_LAYOUT.md) |
| Run or add tests | [docs/dev/TESTING.md](docs/dev/TESTING.md) |
| Debug a problem | [docs/dev/DEBUGGING.md](docs/dev/DEBUGGING.md) |
| Follow the code, UX and security rules | [docs/dev/CONVENTIONS.md](docs/dev/CONVENTIONS.md) |
| Branch, commit, propose a change, release | [docs/dev/WORKFLOW.md](docs/dev/WORKFLOW.md) |
| Raise an app's version, add to a shared list, merge without a clash | [docs/dev/MERGING.md](docs/dev/MERGING.md) |
| Build an app for Mini (not change Mini itself) | [developer/](developer/welcome.md), built with `node tools/build-dev-docs.mjs serve` |

## The short rules

1. **Stay in your lane.** Several people and agents work in one checkout. `docs/AGENTS.md` says who owns which paths. If you need a change outside yours, append a row to `docs/CHANGE_REQUESTS.md` instead of editing it.
2. **The contract is the source of truth.** `crates/mini-contract` and `sdk/types` define the shared types; `docs/CONTRACT.md`, `docs/HOST_API.md` and `docs/PORTAL_API.md` describe them. If code and docs disagree, raise it; do not quietly diverge.
3. **This is the product, not a mock.** Real SQLite, real processes, real HTTP. Seed data goes through the same code paths as normal use.
4. **Test what you build.** Rust unit and integration tests, vitest for TypeScript logic, a browser or binary check for anything a person would click.
5. **Scope your commands.** `cargo test -p <crate>`, `pnpm --filter <package> test`. Do not run workspace-wide builds while someone else is mid-change.
6. **Words matter.** Errors are typed and shown to people in plain sentences; the UI follows the kit's tokens and copy rules ([CONVENTIONS](docs/dev/CONVENTIONS.md)).
7. **Never log or commit secrets.** Tokens are random, 32 bytes, hashed where persisted.

## The merge gate

`tools/gate.sh` is required before merge. It is one command that runs every check and says whether the tree is healthy; every step runs even after a failure, and any failed or missing step makes it exit non-zero.

```sh
tools/gate.sh --fast                              # a quick loop: case check, typecheck, lint, JS tests, cargo test
tools/gate.sh --e2e --binary target/debug/mini    # the full gate, with the end-to-end scripts
```

`pnpm lint` runs the lint ratchet: Biome and clippy counts may fall but never rise. A fall also fails until it is recorded: when you fix some, run `pnpm lint --update` and commit `tools/lint-baseline.json` with your change, so the room you freed cannot be used again.

The Rust version is pinned in `rust-toolchain.toml`, and CI installs exactly that version. The baseline's clippy counts depend on it, so a toolchain bump is its own commit: change the channel, run `pnpm lint --update` on macOS to re-record the clippy section, and commit both together with nothing else. (`--update` refuses to raise a count, so lints the new clippy adds are fixed in that same commit.)

A new end-to-end script joins `tools/e2e/gate-list.txt` once it passes against the real binary, and is never removed without a recorded reason. CI runs the gate on macOS for every change.

## Making a change

1. Read `docs/AGENTS.md` and `docs/CHANGE_REQUESTS.md`.
2. Branch from `main` and keep the change small and focused ([WORKFLOW](docs/dev/WORKFLOW.md)).
3. Write the code and the tests together; run the scoped checks.
4. For anything visible, look at it in light and dark, narrow and wide, with the keyboard.
5. Open a pull request with what changed, why, how you tested it, and what is missing or stubbed. Be honest about the last one.

## Reporting a problem

Say what you did, what you expected, what happened, and your OS and `mini --version`. Attach the output of the host with `RUST_LOG=debug` if you can, and never paste tokens from `runtime.json`.
