Mini release polish — shared brief (remote machine, round 3)

Goal: the owner says Mini's UI has many visual bugs and regressions across themes and wants it top notch, well polished and well thought through before it ships to users. Find and fix real visual defects. Verify each fix by looking at a screenshot of the running app, not just by tests passing.

Repo: this checkout of Kommavineethkumar/mini-platform (pnpm + Rust monorepo). Shell: `ui/shell` (Preact). Kit: `ui/kit`. Apps: `apps/*`. SDK: `sdk/js`. Desktop app: `crates/mini-desktop`.
Integration branch: `origin/release/visual-combined` (ahead of main; holds all earlier fixes). First `git fetch origin`, then create YOUR branch from `origin/release/visual-combined` with the name given in your task. Never commit to main or to release/visual-combined, never open or merge a PR; push only your own branch.

Themes are "packs", each drawn by a "frame": classic (no frame), night→lamp, shapes→wall, spine→ruler, pearl→island, dial→dial, pencil→leaf, poster→poster, matte→sheet, tint→tint. Frames: `ui/shell/src/frame/frames/<frame>/`. Packs: `ui/shell/src/themes/<pack>/theme.json`. Design mocks: `ui/mock/designs/`, `ui/mock/matte/`, `ui/mock/index.html`.
localStorage keys: `mini.themePack` (JSON string), `mini.theme` (light/dark), `mini.onboarded`, `mini.accent`, `mini.motion`.

Running a host: `pnpm install --frozen-lockfile`; `(cd sdk/js && pnpm build)`; `(cd ui/shell && pnpm build)` after each shell change; build the host binary with cargo (find the package that produces `target/release/mini`; put `$HOME/.cargo/bin` on PATH) and start it as
`MINI_DEV_UI=<checkout>/ui/shell/dist MINI_HOME=<a fresh dir you own> MINI_KEYSTORE=keyfile target/release/mini serve --port <your port> --profile <a fresh dir you own>`
A fresh home has no apps: see `tools/visual-gate/lib/launch.mjs` and `tools/deploy.sh` for how apps are built and installed into a home. App bundles are separate from the shell dist; an app change is only visible after that app is rebuilt and redeployed into your home.
Use only your own port and home. Stop your host and browsers when you finish. Do not touch anything outside this checkout and directories you create.
Capture with Playwright (already a dependency; use WebKit as well as installed Chrome where you can). `tools/visual-gate` (README there) can run single cells against your host. The macOS window buttons occupy the top-left zone, roughly 80x40px; nothing interactive or readable may sit under it.

Standards
- Check light and dark, and widths 1440, 1000, 700 and 390, for whatever you touch. Open the menus, dialogs and toasts, not just the resting state. Look at your screenshots yourself (read the image files). Judge alignment, spacing rhythm, clipping, contrast (text 4.5:1, icons and control boundaries 3:1), focus rings, hover/pressed states, hit targets (24px minimum), and fidelity to the mock.
- Fix causes, not symptoms; use kit components and tokens rather than one-off values. `node tools/lint-style.mjs` must stay ok (never raise a baseline).
- Each fix gets a test where one is practical. Before finishing: `pnpm -r typecheck`, lint-style, and the test suites of the packages you touched must pass.
- Commit in small commits with plain-language messages (no AI attribution). Other agents on another machine are editing the same branch family in parallel, so keep each change narrow and local to the defect; do not reformat or reorganise files; `git fetch` and merge `origin/release/visual-combined` into your branch before the final push and resolve conflicts.
- Do not stop to report progress. Finish, push, then return a report: what you checked and how, each defect (theme, scheme, size, element, measured value), what you fixed (commit), what you verified by screenshot, what you could not check, and what remains.
