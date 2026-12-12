# Guardrails survey: style lint and screenshot baselines

Research only, 2026-12-08, branch `main` (working tree: `packages/catalog.json` modified, plus untracked `prompts/`, `scratchpad/`, and sibling research docs; none touched).
This file is the only file created in the repo. Temporary output (measure script, screenshots, logs) went to the session scratchpad.

Convention: **[V]** verified (read at the cited line, or run and observed). **[I]** inference. **[?]** could not determine.
Paths are relative to the repo root.

## 0. Findings that change the brief

1. **A lint ratchet already exists and is already in the merge gate.** `pnpm lint` is `node tools/lint-ratchet.mjs` (`package.json:13`). It counts Biome and clippy diagnostics per rule against `tools/lint-baseline.json` and fails if any count rises (`tools/lint-ratchet.mjs:2`, `:29`, `:173-175`). `tools/gate.sh:123` runs it, and the macOS CI job runs `tools/gate.sh --e2e` (`.github/workflows/build.yml:251-300`). So "no style lint" is true only for style *literals*: there is a ratchet to extend, not a lint pipeline to invent. [V]
2. **Biome is configured, but not for style literals.** `biome.json:17-19`: formatter and assist off, linter `recommended`. `biome.json:11-14` excludes `packages`, `spikes`, `ui/mock`, `docs/design`. [V]
3. **Today's tree is already over the Biome baseline.** Biome now reports 11,980 diagnostics; the baseline sums to 11,956. Eight rules rose by 1 to 18 each (`useTemplate` 522 vs 519, `noNonNullAssertion` 7445 vs 7427, `noExplicitAny` 1603 vs 1601, `useAriaPropsSupportedByRole` 81 vs 79, and four more). I compared the counts myself. I did not run `pnpm lint`, because it also runs `cargo clippy` and writes `target/`. I did not find the cause of the +24. [V for the numbers, ? for the cause]
4. **The existing screenshot harness is not deterministic.** I ran `tools/shell-shots.mjs` twice back to back: 51 of 52 PNGs differ byte for byte (section 4.2). It needs the Rust binary. [V]
5. **"Theme" means theme packs, which exist.** `ui/mock` is the prototype. The shipped mechanism is `data-theme-pack` plus `mini.themePack` (section 4.3). Sibling doc `theme-format-today.md` lists 7 built-in packs: `shapes spine pearl dial pencil night poster`. [V for the key, I for "7 built in" taken from that doc]
6. **There is no shared host mock for apps in a browser.** Each browser test hand-rolls its own SDK stub (`apps/notes/test/ui.browser.cjs:5-15`). Host-free rendering exists as *lab pages* (section 5). [V]

## 1. What is configured today

### 1.1 Package manager and layout [V]

- pnpm 10.28.0 (`package.json:5`); Node v24.16.0 on this machine; no other lockfile type found.
- `pnpm-workspace.yaml` globs: `sdk/*`, `ui/*`, `apps/*`. So `ui/shell`, `ui/kit`, `ui/mock`, `sdk/js`, `sdk/types` and the 26 apps are workspace packages. `tools/site-web` and `tools/relay-web` have their own `package.json` but are **not** in the workspace, so `pnpm -r` skips them.
- Root devDependencies (`package.json:16-23`): `@biomejs/biome 2.6.8`, `@preact/preset-vite 2.10.6`, `playwright-core ^1.55.0` (lockfile resolves 1.65.0), `typescript 5.9.3`, `vite 7.3.7`, `vitest 3.2.7`.
- Not installed: eslint, stylelint, prettier, `@playwright/test`, pixelmatch, pngjs, Storybook. No config files for any of them; `find` for `eslint.config.*`, `.stylelintrc*`, `.prettierrc*`, `playwright.config.*` returns nothing outside `.claude/worktrees/`. Only `postcss@8.5.32` exists, as a transitive dependency of vite. [V]
- Rust: Cargo workspace with `rust-toolchain.toml`; crates include `crates/mini-desktop` (the native wrapper). `cargo clippy` runs inside the ratchet (`tools/lint-ratchet.mjs:196`). I did not run cargo. [V for existence]

### 1.2 Commands

| Purpose | Command (from repo root) | Run? |
|---|---|---|
| Type-check everything | `pnpm typecheck` (= `pnpm -r typecheck`, `package.json:10`) | Read only |
| Type-check kit | `cd ui/kit && pnpm typecheck` (`tsc -p tsconfig.json --noEmit`) | **Ran: clean** |
| Type-check shell | `cd ui/shell && pnpm typecheck` | **Ran: clean** |
| Type-check an app | `cd apps/<name> && pnpm typecheck` | Read only |
| Lint (Biome + clippy ratchet) | `pnpm lint`; update with `node tools/lint-ratchet.mjs --update` (macOS only, `tools/lint-ratchet.mjs:236`) | Read only (clippy); Biome half re-run by hand, see 0.3 |
| Biome raw | `node_modules/.bin/biome lint --reporter=json --max-diagnostics=none .` | **Ran** |
| Unit tests, kit | `cd ui/kit && pnpm test` (`vitest run`, no vitest config file; happy-dom chosen per file by a `// @vitest-environment happy-dom` header) | **Ran: 22 files, 372 tests, 1.5 s, all pass** |
| Unit tests, shell | `cd ui/shell && pnpm test`; config at `ui/shell/vite.config.ts:123-131`, `include: ["src/**/*.test.ts"]` (so `.test.tsx` is not picked up [I]) | **Ran: 257 files passed, 2 skipped; 2885 tests passed, 10 skipped; 13.8 s** |
| Unit tests, all | `pnpm test` (= `pnpm -r test`, `package.json:11`) | Read only |
| Browser tests (apps + shell) | `pnpm test:browser` (`pnpm -r --workspace-concurrency=1 --if-present test:browser`, `package.json:14`). 9 apps define it: capital, dashboard, editor, island, notes, reader, teamboard, terminal, voice; plus `ui/shell` (`ui/shell/package.json` script `test:browser`). It runs `apps/editor/test/run-browser.mjs`, which starts a Vite server and spawns each `*.browser.cjs`/`.mjs` with `TEST_BASE_URL` (`apps/editor/test/run-browser.mjs:16-29`) | Read only |
| e2e | `tools/gate.sh --e2e --binary <path-to-mini>`; the list is `tools/e2e/gate-list.txt` (134 lines), each run as `node tools/e2e/<line>` with `MINI_E2E_BINARY` and `CHROME` set (`tools/gate.sh:4-15`). One e2e alone: `MINI_E2E_BINARY=target/debug/mini node tools/e2e/<name>.e2e.mjs` | Read only (not run) |
| Full local gate | `tools/gate.sh [--fast] [--e2e --binary <path>]`: check-case, typecheck, lint, JS tests, cargo test; without `--fast` also browser tests, build, cargo build, cargo-deny (`tools/gate.sh:118-132`) | Read only |
| Case check | `pnpm check:case` | Read only |
| Shell screenshots | `node tools/shell-shots.mjs target/release/mini` (default binary `target/debug/mini`, which does not exist here; only `target/release/mini` does) | **Ran twice** |

Counts: 72 files match `tools/e2e/*.e2e.mjs`; 39 source files mention `.screenshot(`, `MINI_SHOTS` or `toHaveScreenshot` (outside `node_modules`, `dist`, `target`, `.claude`). The brief's "about 15" is low. 77 `.png` files are tracked or present in the tree; none are comparison baselines. No script compares images. [V]

### 1.3 CI [V]

- `.github/workflows/build.yml`: Linux jobs (`runs-on: ubuntu-24.04`, lines 34, 331, 358, 471) run `pnpm install --frozen-lockfile`, `pnpm build` (`:145`) and `pnpm test` (`:150`), plus cargo and licence checks. **They do not run typecheck, lint or browser tests.**
- The merge gate job is "Gate (macOS)" (`:251-252`, `runs-on: macos-15`): builds `cargo build -p mini --locked` then `tools/gate.sh --e2e --binary "$PWD/target/debug/mini"` (`:297-300`), with `MINI_SHOTS` set (`:257`) and screenshots uploaded **only on failure** (`:302-312`). Lint, typecheck and browser tests therefore only run there.
- `.github/workflows/release.yml` exists; I grepped it for lint/playwright/chrome/e2e and found nothing relevant.
- Nothing in `gate.sh`, `build.yml` or `package.json` runs `tools/*.test.mjs` (for example `tools/lint-ratchet.test.mjs`) as far as grep shows [V by absence; `tools/gate.test.sh` was not read, so ?].

### 1.4 Chrome for captures [V]

`playwright-core` drives an installed Chrome: no browsers downloaded (`~/.cache/ms-playwright` absent). `tools/chrome-path.mjs` prefers a Chrome for Testing build on macOS (because company-managed Chrome kills headless sessions), then the system Chrome. Here: Google Chrome 158.0.8127.89 at `/Applications/Google Chrome.app`.

## 2. Violation counts per proposed rule (ratchet baseline)

### 2.1 How measured

Script: `measure-style-violations.mjs`, reproduced in Appendix A (copy it to any path; no dependencies; read-only). Run: `node measure-style-violations.mjs . --files --json out.json`. It scanned 1,557 files in about 190 ms.

Scope: `.css .html .ts .tsx .js .jsx`, excluding `node_modules dist target .git .claude vendor docs packages spikes spike mock test tests e2e lab listing fixtures`, test/spec/browser/d.ts files, and `ui/kit/src/tokens.css` (the file where literals are allowed). `.svg`, `.mjs`, `.cjs` and Rust are not scanned. Rust strings under `crates/` that embed HTML/CSS *are* scanned only where they live in `.html`/`.css`/`.ts` files.

Rules (a counted unit is one declaration, except colour, which is one literal):

| Rule | What counts |
|---|---|
| `color` | each hex literal (`#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`) or `rgb( rgba( hsl( hsla( hwb( lab( lch( oklab( oklch(` call whose first argument is not `from` or `var(`, anywhere outside comments (CSS, HTML, TS, TSX); plus a named colour (`white`, `red`, ...) in a colour property |
| `fontSize` | `font-size` / `fontSize` whose value, after removing `var(...)`, still has a length or a bare number |
| `radius` | any `border-*radius` with a non-zero literal length or percentage after removing `var()` |
| `spacing` | `padding*`, `margin*`, `gap`, `row-gap`, `column-gap` with a px/rem/em literal after removing `var()` |
| `shadow` | `box-shadow` / `text-shadow` that is not `none` and contains a length or colour literal after removing `var()` |

Overlap: a shadow with an `rgba()` counts in both `color` and `shadow`. React `style={{ fontSize: 12 }}` is read as px. [V by construction]

Cross-check: `ui/kit/src/widgets.css` has 35 `font-size` declarations and none uses `var()`; the script reports 35 for kit... as part of the 36 kit total, with 1 more elsewhere in the kit. Direct regex count on that file gave 35 non-`var` values. [V for that file; other files not cross-checked]

### 2.2 Result (working tree, 2026-12-08)

| package | files hit | color | fontSize | radius | spacing | shadow |
|---|---:|---:|---:|---:|---:|---:|
| ui/shell | 108 | 253 | 116 | 294 | 1814 | 124 |
| apps/agent | 27 | 76 | 144 | 165 | 1312 | 58 |
| apps/portal | 68 | 44 | 215 | 55 | 765 | 18 |
| tools/site-web | 2 | 163 | 108 | 59 | 379 | 50 |
| apps/teamboard | 8 | 10 | 72 | 47 | 397 | 40 |
| apps/dashboard | 1 | 8 | 86 | 60 | 353 | 27 |
| apps/browser | 17 | 48 | 77 | 52 | 278 | 34 |
| apps/reader | 1 | 65 | 39 | 36 | 213 | 19 |
| apps/builder | 7 | 26 | 11 | 11 | 282 | 7 |
| ui/kit (outside tokens.css) | 7 | 23 | 36 | 38 | 211 | 19 |
| apps/remote | 4 | 13 | 5 | 29 | 234 | 12 |
| apps/terminal | 6 | 82 | 30 | 21 | 109 | 4 |
| crates (embedded html/css) | 2 | 88 | 25 | 17 | 100 | 6 |
| apps/vault | 1 | 1 | 36 | 25 | 144 | 21 |
| apps/notes | 2 | 0 | 43 | 17 | 160 | 6 |
| apps/editor | 5 | 1 | 40 | 18 | 130 | 2 |
| apps/moldable | 3 | 0 | 1 | 1 | 189 | 0 |
| apps/files | 1 | 1 | 25 | 12 | 105 | 8 |
| apps/recipes | 6 | 0 | 20 | 1 | 110 | 12 |
| apps/island | 4 | 45 | 24 | 9 | 53 | 8 |
| apps/schedule | 1 | 0 | 0 | 3 | 117 | 1 |
| apps/voice | 1 | 14 | 23 | 3 | 64 | 12 |
| apps/browser-chromium | 2 | 0 | 20 | 14 | 63 | 6 |
| tools/relay-web | 2 | 3 | 8 | 8 | 74 | 6 |
| apps/sysmon | 1 | 12 | 6 | 6 | 66 | 6 |
| apps/canvas | 3 | 0 | 0 | 1 | 92 | 0 |
| apps/creative | 1 | 0 | 0 | 1 | 89 | 1 |
| apps/capital | 1 | 0 | 19 | 0 | 63 | 7 |
| apps/focus | 1 | 0 | 19 | 9 | 51 | 7 |
| sdk/js | 4 | 36 | 1 | 12 | 10 | 7 |
| apps/checkin | 1 | 0 | 5 | 0 | 36 | 5 |
| sdk/types | 1 | 23 | 0 | 0 | 0 | 0 |
| `assets/` (repo root) | 1 | 11 | 0 | 3 | 5 | 2 |
| tools/dev-host | 1 | 6 | 0 | 1 | 7 | 1 |
| `developer/` (repo root) | 3 | 0 | 2 | 0 | 9 | 0 |
| tools/templates | 2 | 2 | 0 | 1 | 4 | 0 |
| **TOTAL** | 306 | **1054** | **1256** | **1029** | **8088** | **536** |

Aggregates: `apps/*` (26) = 446 / 960 / 596 / 5475 / 321. Of the colour total, 62 sit inside `var(--x, #fff)` fallbacks. Of the radius total, 207 are pill or circle values (>= 99px or >= 50%), which belong on an allowlist or on a `--r-pill` token. By file type: CSS 72 files (595 / 940 / 880 / 6476 / 508), TS/TSX/JS 231 files (388 / 300 / 138 / 1558 / 21), HTML 3 files (71 / 16 / 11 / 54 / 7). 15 files hold half of all violations. 2,567 `style={{` occurrences exist across 520 TSX files; only those with literal values are counted above. [V as measured; false positives and misses are listed in section 7]

Token availability, which decides which rules are enforceable now (`ui/kit/src/tokens.css` defines 203 custom properties [V]): `--fs-*` (7: micro, meta, sm, body, title, lead, head), `--r-*` (6: xs to 2xl), `--sp-*` (9: 1,2,3,4,5,6,8,10,12), shadows (`--card-shadow`, `--menu-shadow`, `--pop-shadow`, `--pill-shadow`, `--hover-shadow`), colour families. Spacing literals number 8,088 against a 9-step scale; whether they map onto it is not measured [?].

`tokens.css` itself still holds raw literals outside the two theme blocks (for example `.dark .mini-seg .thumb { background: #26262b }` at `ui/kit/src/tokens.css:451`, `.dark .inp{box-shadow:...rgba...}` at `:304`), so the allowlist for that file has to be the whole file, not "inside `:root`/`.dark`". [V]

Biome's own `style/noHexColors` (exists in 2.6.8; I ran it as `biome lint --only=style/noHexColors`) gives 540 diagnostics repo-wide, 143 in `ui/kit` (mostly `tokens.css`), 98 `ui/shell`, 83 `tools/site-web`. It finds hex only, and in this run it also reported on `.html`, `.yaml` and `.json` files, so it is not comparable to the table. [V]

## 3. Lint options

| Option | Catches in this repo | Cannot catch | New dependency | Ratchet |
|---|---|---|---|---|
| **A. Stylelint** core rules `color-no-hex`, `function-disallowed-list`, `declaration-property-value-disallowed-list`; or plugin `stylelint-declaration-strict-value` | CSS files: hex, rgb(), font-size, radius, spacing, shadow, with proper parsing (no regex false positives); good editor integration [I] | TSX inline styles (2,567 `style={{`), CSS inside template strings, CSS in the 3 `.html` files unless `postcss-html` is added, Rust-embedded CSS. `declaration-strict-value` is a third-party plugin, not core [I] | `stylelint` (+ `postcss-html`, plugin): 3 packages, none installed. Not installed here, so none of this was run | No native ratchet; would be fed through `--formatter json` into counts-per-rule, which the existing ratchet shape suits |
| **B. Biome `style/noHexColors`** (already in the installed 2.6.8) | Hex in CSS, free; plugs into `tools/lint-ratchet.mjs` automatically because it counts per rule | rgb()/hsl(), font-size, radius, spacing, shadow, TSX inline | none | Free: the ratchet already counts per-rule; needs `tokens.css` excluded via a Biome `overrides` entry. Per-rule only, not per-file |
| **C. Small custom node script** (`tools/lint-style.mjs`) | Everything in section 2 across CSS, HTML, TS/TSX (camelCase `style` props and CSS template strings), in about 190 ms for the whole repo (measured with the Appendix A scanner) | Anything needing real parsing: values assembled at runtime (`` `${n}px` ``), shorthand `font:`, `padding` values split across lines, colours in SVG files (not scanned), canvas `fillStyle` strings are only caught if hex/rgb literal | none (regex). Optional later: `postcss` (already transitive; would have to be declared) | Per-file budgets are natural, see below |
| **D. ESLint** for inline styles in TSX | JSX `style` objects with literal values, with an AST | CSS files; template strings | eslint + typescript parser + a custom or `eslint-plugin-react` rule: 3 or more packages and a new config in a repo with none | Per-rule counts only unless scripted |

**Recommendation: C**, with **B** as an optional zero-cost first step. Reasons: the biggest pile is 6,476 CSS spacing and 940 font-size declarations, but 388 colours and 1,558 spacing literals live in TS/TSX, which only C covers; there is zero dependency cost; the repo already has the ratchet pattern and its tests (`tools/lint-ratchet.mjs`, `tools/lint-ratchet.test.mjs`) to copy. Move to postcss only if false positives hurt. Do not pick D: it adds an ecosystem (eslint) the repo deliberately does not have, to cover what a 20-line regex already covers.

**How to ratchet (design):**

1. `tools/lint-style.mjs` computes `{file: {color, fontSize, radius, shadow, spacing}}` using the Appendix A logic.
2. Baseline `tools/lint-style-baseline.json` stores only files with a non-zero count, plus a format version: about 306 entries (roughly 40 KB).
3. Check mode fails if (a) a file's count for any rule exceeds its budget, (b) a file absent from the baseline has any violation, or (c) a baseline file has vanished (forces cleanup of the entry, so budgets cannot be reused by a new file). Counts, not line numbers, so unrelated edits do not shift anything.
4. `--update` may only lower budgets and drop zeroed files; raising needs `--allow-raise` plus a reason string stored in the baseline (reviewable in the diff). This mirrors the "may fall, never rise" rule in `tools/lint-ratchet.mjs:2`.
5. Allowlist, two mechanisms: path globs with a mandatory reason in `tools/lint-style-allow.json` (first entries: `ui/kit/src/tokens.css`, the accent table in `ui/shell/src/state/appearance.ts:42-50`, `ui/kit/src/contrast*.ts` fixtures, pill radii via a rule option); and an inline `/* style-ok: color reason */` comment exempting one line. Reason text required, so the exemption list is greppable.
6. Phase the rules: enforce `color`, `fontSize`, `radius`, `shadow` first; keep `spacing` report-only until someone decides how 8,088 literals map to the 9 `--sp-*` steps.
7. Run it from the gate: add `add lint-style "node tools/lint-style.mjs"` after `tools/gate.sh:123`. Since the Linux `test` job does not run lint (section 1.3), it will only run in the macOS gate unless a cheap Linux step is added. [I: adding a Linux step is a judgement call]

## 4. Screenshot baselines

### 4.1 What a capture can set (verified)

| Axis | Mechanism | Evidence |
|---|---|---|
| Scheme | `localStorage["mini.theme"] = "\"dark\""` (JSON string; `"light"`, `"dark"`, `"system"`); `index.html` adds class `dark` before paint; at runtime `resolvedTheme` toggles `html.dark` and `color-scheme`. Also Playwright `colorScheme` | `ui/shell/index.html:15-17`; `ui/shell/src/state/store.ts:189-197`, `:1696-1697`; `tools/shell-shots.mjs:103` |
| Accent | `mini.accent` = blue, violet, pink, red, orange, green, graphite, or system; attribute `data-accent` | `ui/shell/index.html:21-22`; `ui/shell/src/state/appearance.ts:39-50` |
| Density | `mini.density` = `"compact"` sets `data-density="compact"`; comfortable removes it | `ui/shell/index.html:23`; `appearance.ts:99` |
| Contrast / transparency | `mini.contrast` = `"more"` -> `data-contrast`; `mini.transparency` = `"reduced"` -> `data-transparency` | `ui/shell/index.html:24-25` |
| Motion | `mini.motion` = system/full/reduced -> `html[data-motion]`; tokens shorten durations and stop loops | `ui/kit/src/motion.ts:4-6`; `ui/kit/src/tokens.css:265`, `:529-543` |
| Text size | `mini.textSize` (90/100/115/130 %) | `ui/kit/src/textScale.ts:17` |
| Look (classic/liquid) | core setting `appearance.look`, or `html[data-material="liquid"]`; the harness fakes the host's glass state with `window.__MINI_SHELL__.glass(...)` | `ui/kit/src/tokens.css:146`; `tools/shell-shots.mjs:118-128` |
| Theme pack | `localStorage["mini.themePack"]` (and `mini.themePacks`, `mini.themePacks.installed`); root gets `data-theme-pack="<id>"`; layout switches `data-pack-switcher`, `data-pack-working`, `data-pack-lists` | `ui/shell/src/state/themePack.ts:324-326`, `:360`, `:201`, `:233-268` (read from an image-rendered listing; ids and line numbers there are [I]) |
| Pointer | `html[data-pointer="coarse"]` | `ui/kit/src/tokens.css:220` |
| Layout (panes, mode 1/2/3) | `GET/PUT /api/v1/layout?workspace=` with `{panes:[{id, appId, viewId, slot, size}], dock?, sidebarPanel?, mode:"1"|"2"|"3"}`; `POST /api/v1/views/open` | `docs/HOST_API.md:60-62` |
| Shape by viewport | media queries at 800, 720, 640, 600 px etc. in `ui/shell/src/*.css`; sibling design docs describe rail below 1100 px and hidden sidebar below 800 px (`ui/mock/GAPS.md:20`-ish) | [V for the CSS widths; I for which are the main sidebar modes] |
| Settings in the real host | `PUT /api/v1/settings` with `appearance.*` keys (the shell syncs them) | `tools/shell-shots.mjs:119` |

URL parameters: none for the real shell. Only lab pages read them: `?dark=1` (`ui/shell/lab/widgets/main.tsx:16-17`), and `?dark ?edit ?pin ?states ?transparency` on the dashboard lab (`apps/dashboard/lab/main.tsx:3`). So for the real shell, theme state is set through `localStorage` (via `page.addInitScript`) plus `colorScheme`. [V]

### 4.2 How the shell and apps boot in a plain browser

- **Shell served by the real host without the native wrapper**: `mini serve --port N --profile DIR --dev` (the Rust HTTP server) and, for the seeded demo, `mini portal ... --seed-demo` (`tools/shell-shots.mjs:55-62`). Chrome then opens `http://127.0.0.1:N/`. State is set through the public host API (`/api/v1/dev/shell-token`, install, `actions/invoke`). This is not the Tauri/wry wrapper in `crates/mini-desktop`, so a browser run is possible. Needs a built binary: `target/release/mini` exists here (built today); CI builds `target/debug/mini`. [V]
- **Vite dev of the shell** proxies to a running `mini serve --dev` (default 7410) (`ui/shell/vite.config.ts:7`, `:29-33`). So the shell is not host-free there. [V]
- **Apps** run standalone with `vite` (24 of 26 have a `dev` script) but need `@mini/sdk`'s bridge. Browser tests replace the SDK by intercepting the module request `**/sdk/js/src/index.ts` with a stub (`apps/notes/test/ui.browser.cjs:11-15`). Each app's stub is hand-written; there is no shared mock. `apps/*/test/fake-ctx.ts` (e.g. `apps/notes/test/fake-ctx.ts`) is the vitest equivalent. [V]
- **`tools/dev-host/server.mjs`** (447 lines) is a "stand-in Mini host for developing and testing apps without the Rust host": serves unpacked `.minipkg` files, tokens, `storage.kv`, `host.fs`, `host.pty`, an events WebSocket and a tiny `/shell` page that does the bridge handshake (`tools/dev-host/server.mjs:2-8`). It is explicitly "NOT the product", has no real shell UI, and is not wired to any screenshot script. [V]
- **Mock data**: the real-binary harness seeds three notes and five installed apps (`tools/shell-shots.mjs:80-87`). Lab pages seed in-memory stores. Nothing seeds all 26 apps. [V]

### 4.3 The existing harnesses [V unless noted]

| Harness | Boots | Shots | Compares? | Notes |
|---|---|---|---|---|
| `tools/shell-shots.mjs` (931 lines) | real binary + portal | 52 PNGs per run (47 `snap(` call sites), 1440x900, `THEME=light\|dark`, `LOOK=classic\|liquid` | No; also asserts DOM (`check()`) | **Ran 2x with the release binary, about 92 s each, light theme.** Each run: 145 checks ok, 3 FAIL: "a private row shows a neutral placeholder instead", "switching Presenting off shows the pinned note again", "no console errors in the shell or apps" (401 on `/api/v1/widgets/watch`). These failures are in the unchanged tree, so the harness is not green today. The harness's own `page closed` line appears at +91.6 s |
| `ui/shell/lab/widgets/shots.mjs` | Vite page `http://localhost:5192/lab/widgets/index.html?dark=0\|1` (`:11`; you must start the shell dev server on 5192 yourself) | 4 | No | Real `SidebarWidgets`/`TopbarWidgets` with stubbed stores and a fake `api` (`ui/shell/lab/widgets/main.tsx`) |
| `apps/dashboard/lab/shots.mjs` | Vite page `127.0.0.1:5191/lab/index.html` | ~11 | No | Dashboard with no host |
| `ui/shell/lab/band` | `Frame` with fake stores (`ui/shell/lab/band/main.tsx:1-22`) | used by `ui/shell/src/frame/browserBand.browser.mjs` | No | Page comment: "not part of the shipped bundle" |
| `tools/e2e/*` | real binary | ~20 files take shots, mostly for diagnosis (`MINI_SHOTS` in `tools/e2e/lib.mjs:12`) | No | Uploaded only when the gate fails |

**Determinism, measured:** two consecutive runs of `shell-shots.mjs` (same binary, light theme) produced 52 PNGs each; **51 had different SHA-1; 1 was identical**. The log shows why such pixels move: a live clock in the sidebar ("2:19", "2 AM"), a live system monitor widget ("Mini: 2.6% CPU · 35.3 MB memory"), random free ports and temp profile paths. How large the pixel differences are I did not measure (no pixel-diff tool installed). The 51/52 figure is the verified fact; the causes are inference from the logged text. The harness does not freeze time or disable animations beyond what the shell does itself. The pass was 7.7 MB for 52 images at 1440x900, so about 150 KB per full-window shot.

Fonts: bundled, so no network and no system-font drift. `GoogleSans-Variable-Latin.woff2` and `GoogleSansCode-Variable-Latin.woff2` live in `ui/kit/src/fonts/` and load through `@font-face` with `font-display: swap` (`ui/kit/src/tokens.css:11-20`). The host also serves them at `/shared/v1/fonts/` (`crates/mini-host/src/assets.rs:104-110`) and `ui/shell/index.html:11` preloads them. `font-display: swap` means a capture must wait on `document.fonts.ready`. Text anti-aliasing still differs per OS and per Chrome build, so baselines are only comparable on the same platform and browser version. [V for the font files; I for the AA claim]

Animations: tokens honour `html[data-motion="reduced"]` and `prefers-reduced-motion` (`ui/kit/src/tokens.css:265-266`, `:529-543`), which collapses durations and stops loops (spinner, skeleton, shimmer, breath). Playwright's `animations: "disabled"` on `screenshot()` adds a guarantee for CSS animations and transitions. Spinners and JS-driven motion (FLIP in `ui/kit/src/flip.ts`, canvas) are not covered by either. [V for the tokens; I for the rest]

### 4.4 Options

| Option | Fits this repo? | Cost | Verdict |
|---|---|---|---|
| **1. Playwright `toHaveScreenshot`** against the browser-run shell (real binary) | Needs `@playwright/test` (a new dep; `playwright-core 1.65.0` is already locked, so versions can match) and a `playwright.config`. Gives thresholds, masks, `animations`, `--update-snapshots`, per-platform snapshot names | New dep + new runner next to vitest; binary needed; data is live (clock, sysmon, ports), so every shot needs masks | Not as the base. Fine later for the gallery if the runner is wanted anyway |
| **2. Extend `tools/shell-shots.mjs` / lab shots** | Already boots things, but compares nothing, and its output differs 51/52 run to run, with 3 failing checks | Add a clock freeze, fixture data, and a comparator; plus every extra matrix point repeats a ~90 s boot flow | No: the instability is structural |
| **3. Host-free lab pages + tiny capture script** (extend the `ui/shell/lab/*` and `apps/dashboard/lab` pattern; script uses `playwright-core`, already a dep) | Real `Frame`/components with fixed fixtures and a fixed `Date`; no binary, no portal; state set with `localStorage` + `colorScheme` exactly as in section 4.1 | New lab entries and one capture script (section 6). Fixtures must be written, as the lab stores are hand-built | **Recommended** |
| **4. Kit gallery page** (a lab page of kit components) | Stable by construction: no data, no clock | One lab page of several hundred lines (section 5) | Recommended as part of 3 |

**Comparison method (recommendation):** capture the same matrix **twice on the same runner**: at the merge-base (a `git worktree` build) and at HEAD, then compare. Same machine and same Chrome removes OS/AA drift and removes the need to commit images. "Visually neutral" = every PNG byte-identical; otherwise the script lists changed images and writes both versions. Pixel-diff overlays are optional later with `pixelmatch` + `pngjs` (2 small deps) or `@playwright/test`. If a committed baseline is wanted instead, commit `tools/visual/baseline.json` (a SHA-256, dimensions and the Chrome version per image: a few KB) and **refuse to compare when the Chrome version or platform differs**; keep PNGs out of git (about 150 KB each, 100 images is about 15 MB per baseline refresh) and upload them as a CI artifact. Git LFS is the other option if PNGs must live in the repo. [I for all of this section]

### 4.5 Proposed capture matrix

Axes: theme pack x scheme x density x shape.

- **Packs (8):** none (default) + the 7 built-in (`shapes spine pearl dial pencil night poster`).
- **Scheme (2):** light, dark.
- **Density (2):** comfortable, compact.
- **Shapes (3):** (S1) wide 1440x900, sidebar plus one pane; (S2) wide, two panes (layout `mode: "2"`); (S3) narrow 760x900 (below the 800 px breakpoint).

Full product: 8 x 2 x 2 x 3 = **96** shell images.

Per-PR set: 8 packs x 2 schemes x comfortable x 3 shapes = 48, plus compact for the default pack only (2 x 3) = 6, so **54 shell images**. Kit gallery: about 12 sections x 2 schemes x 2 densities = **48**. Per-PR total **102**. A nightly run adds the remaining 42 shell images (full 96) and gallery accents (default + one other accent, 2 more x 24 = 48 extra) for about 190. Apps in a browser (26 apps x light/dark = 52) are deferred: no host-free fixtures exist (section 4.2), and the real-binary path is not deterministic. [I for all counts beyond the 96 product]

Axes I left out: Look (classic/liquid; needs the faked glass bridge), accent, contrast, transparency, text size, pointer. Each doubles or more; add per section as the clean-up touches them.

### 4.6 Making it deterministic

1. Chrome: same binary every time, `deviceScaleFactor: 1`, fixed viewport, flags `--force-color-profile=srgb --font-render-hinting=none --disable-lcd-text --hide-scrollbars`. Record `browser.version()` and platform in the manifest. [I]
2. State before first paint with `page.addInitScript`: `mini.theme`, `mini.density`, `mini.accent`, `mini.motion="reduced"`, `mini.themePack`, `mini.textSize` (section 4.1), and `colorScheme` + `reducedMotion: "reduce"` on the context.
3. Time: `page.clock.install({ time: <fixed> })` (Playwright >= 1.45 [I]) and seed `Math.random` in an init script. Lab fixtures contain no live widgets (no sysmon).
4. Wait: `await page.evaluate(() => document.fonts.ready)`, then two `requestAnimationFrame`s, then screenshot with `animations: "disabled"` and `caret: "hide"`.
5. Block the network (`page.route('**/*', ...)` as in `apps/notes/test/ui.browser.cjs:7-10`).
6. Count console errors and fail on any, as the existing harnesses do (`tools/shell-shots.mjs:104-107`).

Expected run time (inference, from one measurement): the real-binary harness took about 92 s for 52 shots including boot and clicking, so roughly 1.8 s per shot. A host-free capture is page-load + settle, about 0.6-1.5 s each: 102 images take about 1-2.5 min on one worker, under a minute with 4 browser contexts. Base-vs-head doubles that, and building the base adds one `pnpm --filter @mini/shell build` or Vite start. Not measured, because the lab entries do not exist yet and starting Vite writes `node_modules/.vite`.

## 5. Kit component gallery

**Can it be built on what exists? Yes, as a new lab page; nothing today does it.**

- **Verified base:** the repo has no gallery, Storybook or kit demo page. `ui/kit/package.json` has no `dev` script and no Vite config; the kit has no HTML entry. `ui/mock/index.html` and `ui/mock/concepts.html` are static design mock-ups for the theme designs, excluded from Biome, not a component gallery.
- **The pattern to reuse:** `ui/shell/lab/band/main.tsx` and `ui/shell/lab/widgets/main.tsx` import `@mini/kit` plus real shell CSS and render into `#root` under the shell's Vite config. `ui/shell` already depends on `@mini/kit` (`ui/shell/package.json:17`). A `ui/shell/lab/kit/{index.html,main.tsx}` fits with no new dependency and is outside the shipped bundle (the band page says index.html is the only shipped entry, `ui/shell/lab/band/main.tsx:2`).
- **Inventory:** `ui/kit/src/components.tsx` exports 48 names (Icon, Button, IconButton, Pill, Badge, Kbd, Toggle, Checkbox, Radio, Segmented, Tabs, Field, TextArea, Select, Listbox, Avatar, Tile, Spinner, Dot, Stat, Bars, Card, Section, SettingRow, Table, Empty, Skeleton, Dialog, Sheet, Popover, Toast ...). Other files add `widgets.tsx` (WidgetCard, Ring, bodies), `presence.tsx` (Thinking, Breath, Shimmer, NeedsRing, ProgressLine, AgentStatus), `collab.tsx`, `tactile.tsx`, `live.tsx`, `connection.tsx`, `toasts.tsx`, `stepper.tsx`, `codeInput.tsx`, `botAvatar.tsx`, `statePanel.tsx`. My regex counted 97 exported capitalised names including some constants, so roughly 80 components. Many primitives are CSS classes, not components (336 distinct class names in kit CSS, noisy), so the gallery must show class-based markup (`.btn`, `.ib`, `.inp`, `.mini-seg`) too. [V for counts of exports; I for "about 80"]
- **What it would take (about 2-4 days by my estimate [I]):**
  1. A manifest (TS object) listing each component with a list of named variants/states (props), written by hand; there are no prop tables to auto-generate from. About 80 entries.
  2. Overlays (Dialog, Sheet, Popover, Toast, Scrim) are portalled: render them open, in a fixed-size frame, with `Portal` pointed at the section container.
  3. Pseudo-states (hover, focus-visible, active): either force with Playwright (`hover()`, `focus()`) in the capture script or add a `data-force-state` class. The kit has no such class today [?].
  4. A control bar writing the same `localStorage` keys as section 4.1 and reloading, plus `?pack= &dark= &density=` URL params read at boot (the real shell has none).
  5. Section anchors (`#buttons`, `#forms` ...) so the capture takes per-section element screenshots instead of one tall page.
- **Limits:** the kit under a theme pack. Packs recolour 22 kit tokens and the stylesheet tier reaches shell parts only (sibling doc `theme-format-today.md` section 0), so a gallery shows pack-driven token changes but not pack effects inside app frames. The gallery page must load the pack the way the shell does (`themePack.ts`); whether that module can be imported without the store is not checked [?].

## 6. Files a first implementation would add or change

**Style lint (5 files):**
1. `tools/lint-style.mjs`: add. Scanner from Appendix A plus check/`--update`/`--allow-raise`.
2. `tools/lint-style-baseline.json`: add. Per-file budgets, about 306 entries.
3. `tools/lint-style-allow.json`: add. Path globs with reasons (`tokens.css` first).
4. `tools/lint-style.test.mjs`: add. Unit tests modelled on `tools/lint-ratchet.test.mjs` (it must be wired to run somewhere; see 1.3).
5. `tools/gate.sh`: change. One `add lint-style ...` line after `:123`. `package.json` gets `"lint:style"` as a sixth, optional touch (or fold it into `lint`: `package.json:13`). Optional Biome step: `biome.json` + `tools/lint-baseline.json` for `style/noHexColors`.

**Screenshot baselines (5 files):**
1. `ui/shell/lab/frame/{index.html,main.tsx}`: add. Host-free `Frame` page with fixture apps/layout, reading `?pack ?dark ?density ?shape` (the existing `lab/band/main.tsx` is the template; counts as one change unit).
2. `ui/shell/lab/kit/{index.html,main.tsx}`: add. Kit gallery with a manifest, same params.
3. `tools/visual-capture.mjs`: add. Starts Vite for the shell, loops the matrix with `playwright-core` and `chrome-path.mjs`, writes PNGs and `manifest.json`.
4. `tools/visual-compare.mjs`: add. Compares two manifests/dirs, lists changed images, exits non-zero on difference; or merge into 3 as a mode.
5. `.github/workflows/build.yml` (or a new workflow) + `tools/visual/README.md`: add/change. Job that builds base and head, runs both captures, uploads PNGs as artifacts.

If you accept the committed-manifest variant, add `tools/visual/baseline.json` as file 6.

## 7. Risks and unknowns

- **Regex measurement has false positives and misses [V that the limits exist].** Hex-like words in non-style strings, data tables such as the accent list (`ui/shell/src/state/appearance.ts:42-49` holds 14 hex values that should be allowlisted), colours in `.svg`/`.mjs`/Rust, and `fontSize: size` values computed at runtime are not or wrongly counted. Excluded directories (`test`, `lab`, `mock`, `listing`) hide some real CSS. I cross-checked one file only (`widgets.css` font-size, 35 = 35).
- **Spacing is a policy question, not a lint question.** 8,088 literals against 9 tokens; enforcing it before deciding the mapping creates noise.
- **Biome baseline drift:** the tree is +24 over `tools/lint-baseline.json` today, so the existing gate may already fail on lint [V on the numbers; cause ?]. Fix or re-baseline before adding another section, or the new ratchet inherits an untrusted neighbour.
- **Shell tests:** `ui/shell` vitest includes only `src/**/*.test.ts` (`vite.config.ts:125`); whether `.test.tsx` shell tests exist and are skipped was not checked [?].
- **Clippy and the full `pnpm lint`, the app unit tests, `pnpm test:browser`, and every `tools/e2e` script were not run.** App-level health is unknown.
- **`tools/*.test.mjs` are not run by the gate** as far as grep shows, so a new `lint-style.test.mjs` would need its own hook.
- **Determinism of a lab-based capture is unproven.** I could not boot a lab page without writing `node_modules/.vite`. All determinism steps in 4.6 are standard practice but unconfirmed here.
- **Base-vs-head capture needs the base to build.** Old commits that fail to build give no baseline. The committed manifest avoids that at the cost of a platform lock.
- **Chrome pinning:** a managed system Chrome auto-updates; `tools/chrome-path.mjs` prefers Chrome for Testing on macOS for this reason. A pinned build in CI is required for committed hashes.
- **Theme packs are not all inside app frames:** apps only receive `theme`, `accent`, `contrast` messages from the shell (`ui/mock/GAPS.md`, item A.1), so a pack changes shell chrome and kit tokens, not app internals. App baselines therefore test dark/light/density, not packs.
- **Apps in a plain browser:** no shared SDK mock exists for 26 apps; building one (or taking the dev-host, `tools/dev-host/server.mjs`, further) is the largest unscoped piece.
- **A parallel research dir exists** (`docs/design/design-system/research/`: kit inventory, theme docs). I did not reconcile counts with it; its bypass audit counts `.tsx` only (507 files), so its numbers will differ from section 2.

## Appendix A: `measure-style-violations.mjs`

```js
#!/usr/bin/env node
// Counts style-literal violations per package. Read-only. Usage: node measure-style-violations.mjs <repoRoot> [--json out.json] [--files]
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(process.argv[2] ?? '.');
const jsonOut = process.argv.includes('--json') ? process.argv[process.argv.indexOf('--json') + 1] : null;
const perFile = process.argv.includes('--files');

const SKIP_DIR = new Set(['node_modules', 'dist', 'target', '.git', '.claude', 'vendor', 'docs', 'packages', 'spikes', 'spike', 'mock', 'test', 'tests', 'e2e', 'lab', '__snapshots__', 'listing', 'fixtures']);
const EXT = /\.(css|html|ts|tsx|js|jsx)$/;
const TEST_FILE = /\.(test|spec|browser|e2e|stories)\.[a-z]+$|\.d\.ts$/;
const TOKEN_FILES = new Set(['ui/kit/src/tokens.css']);

function walk(d, out = []) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (SKIP_DIR.has(e.name)) continue;
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (EXT.test(e.name) && !TEST_FILE.test(e.name)) out.push(p);
  }
  return out;
}
const pkgOf = (rel) => {
  const s = rel.split('/');
  if (['ui', 'apps', 'sdk'].includes(s[0])) return s.slice(0, 2).join('/');
  if (s[0] === 'tools') return s.slice(0, 2).join('/');
  return s[0];
};

const stripComments = (t, isCss) => {
  t = t.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
  if (!isCss) t = t.replace(/(^|[^:'"`\\])\/\/[^\n]*/g, (m, a) => a);
  return t;
};
const stripVar = (v) => {
  let prev;
  do { prev = v; v = v.replace(/var\((?:[^()]|\([^()]*\))*\)/g, ' '); } while (v !== prev);
  return v;
};
const NAMED = /\b(white|black|red|green|blue|yellow|orange|purple|pink|gray|grey|silver|gold|navy|teal|cyan|magenta|brown|lime|maroon|olive|aqua|fuchsia|tomato|crimson|salmon|coral|indigo|violet)\b/i;
const COLOR_PROPS = /^(color|background|background-color|border|border-(top|right|bottom|left)(-color)?|border-color|outline|outline-color|fill|stroke|caret-color|accent-color|text-decoration-color|column-rule-color|stop-color|flood-color)$/;
const HEX = /(?<![\w&%#])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})(?![\w-])/g;
const FUNC = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(\s*(?!from\b|var\()/g;
const LEN = /(?<![\w.#-])-?(?:\d*\.\d+|[1-9]\d*)(?:px|rem|em|pt|vw|vh|vmin|vmax|ch)\b/;
const toKebab = (s) => s.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());

const FAMILIES = {
  fontSize: /^font-size$/,
  radius: /^border(-(top|bottom|start|end)-(left|right|start|end))?-radius$/,
  spacing: /^(padding|margin)(-(top|right|bottom|left|inline|block)(-(start|end))?)?$|^(gap|row-gap|column-gap)$/,
  shadow: /^(box-shadow|text-shadow)$/,
};

const DECL_KEBAB = /(?<![\w-])([a-z][a-z-]*)\s*:\s*([^;{}\n]+?)\s*(?=[;}\n]|$)/g;
const DECL_CAMEL = /(?<![\w.$-])(fontSize|borderRadius|border(?:Top|Bottom)(?:Left|Right)Radius|boxShadow|textShadow|padding(?:Top|Right|Bottom|Left|Inline|Block)?|margin(?:Top|Right|Bottom|Left|Inline|Block)?|gap|rowGap|columnGap)\s*:\s*("[^"\n]*"|'[^'\n]*'|`[^`\n]*`|-?\d+(?:\.\d+)?)/g;

function scan(rel, text) {
  const isCss = /\.css$/.test(rel);
  const t = stripComments(text, isCss);
  const c = { color: 0, colorInVarFallback: 0, fontSize: 0, radius: 0, radiusPillOrCircle: 0, spacing: 0, shadow: 0 };

  for (const m of t.matchAll(HEX)) { c.color++; if (/var\([^)]*,\s*$/.test(t.slice(Math.max(0, m.index - 60), m.index))) c.colorInVarFallback++; }
  for (const m of t.matchAll(FUNC)) c.color++;

  const handle = (prop, value) => {
    const v = stripVar(value.replace(/url\([^)]*\)/g, ' ')).trim();
    if (FAMILIES.fontSize.test(prop)) { if (LEN.test(v) || /^\d/.test(v)) c.fontSize++; }
    else if (FAMILIES.radius.test(prop)) {
      if (LEN.test(v) || /\d%/.test(v)) {
        const nums = [...v.matchAll(/-?\d*\.?\d+(px|rem|em|%)?/g)].map((x) => parseFloat(x[0]));
        const pill = nums.length && nums.every((n) => n === 0 || n >= 99 || (/%/.test(v) && n >= 50));
        if (nums.some((n) => n !== 0)) { c.radius++; if (pill) c.radiusPillOrCircle++; }
      }
    } else if (FAMILIES.spacing.test(prop)) { if (LEN.test(v)) c.spacing++; }
    else if (FAMILIES.shadow.test(prop)) { if (v && !/^(none|inherit|initial|unset)$/.test(v) && (LEN.test(v) || /#|rgb|hsl|oklch/.test(v))) c.shadow++; }
    else if (COLOR_PROPS.test(prop)) { if (NAMED.test(v)) c.color++; }
  };
  for (const m of t.matchAll(DECL_KEBAB)) handle(m[1], m[2]);
  for (const m of t.matchAll(DECL_CAMEL)) {
    const prop = toKebab(m[1]);
    let v = m[2];
    if (/^-?\d/.test(v)) v = v + 'px';
    else v = v.slice(1, -1);
    handle(prop, v);
  }
  return c;
}

const rows = {};
const files = {};
let nFiles = 0;
const t0 = Date.now();
for (const abs of walk(root)) {
  const rel = path.relative(root, abs).split(path.sep).join('/');
  if (TOKEN_FILES.has(rel)) continue;
  let text;
  try { text = fs.readFileSync(abs, 'utf8'); } catch { continue; }
  nFiles++;
  const c = scan(rel, text);
  const tot = Object.values(c).reduce((a, b) => a + b, 0);
  if (!tot) continue;
  const p = pkgOf(rel);
  rows[p] ??= { files: 0, color: 0, colorInVarFallback: 0, fontSize: 0, radius: 0, radiusPillOrCircle: 0, spacing: 0, shadow: 0 };
  rows[p].files++;
  for (const k of Object.keys(c)) rows[p][k] += c[k];
  files[rel] = c;
}
const keys = ['color', 'fontSize', 'radius', 'spacing', 'shadow'];
const sum = Object.fromEntries([...keys, 'colorInVarFallback', 'radiusPillOrCircle'].map((k) => [k, Object.values(rows).reduce((a, r) => a + r[k], 0)]));
console.log(`scanned ${nFiles} files in ${Date.now() - t0} ms`);
console.log(['package'.padEnd(26), 'files', ...keys.map((k) => k.padStart(8))].join(' '));
for (const [p, r] of Object.entries(rows).sort((a, b) => keys.reduce((s, k) => s + b[1][k], 0) - keys.reduce((s, k) => s + a[1][k], 0)))
  console.log([p.padEnd(26), String(r.files).padStart(5), ...keys.map((k) => String(r[k]).padStart(8))].join(' '));
console.log(['TOTAL'.padEnd(26), '     ', ...keys.map((k) => String(sum[k]).padStart(8))].join(' '));
console.log('of which: colour literals inside var() fallbacks =', sum.colorInVarFallback, '; radius pill/circle (>=99px or >=50%) =', sum.radiusPillOrCircle);
if (perFile) for (const [f, c] of Object.entries(files).sort((a, b) => Object.values(b[1]).reduce((x, y) => x + y) - Object.values(a[1]).reduce((x, y) => x + y)).slice(0, 15)) console.log(f, JSON.stringify(c));
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify({ packages: rows, files }, null, 1));
```
