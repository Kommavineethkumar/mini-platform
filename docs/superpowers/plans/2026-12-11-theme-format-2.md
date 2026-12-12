# Theme Format 2 and the Mist Theme: Implementation Plan

> **For agentic workers:** use superpowers:subagent-driven-development or superpowers:executing-plans to run this plan phase by phase. Steps use checkbox (`- [ ]`) syntax. Re-read every file before editing it. Each phase touches at most 5 files. Do not start a phase before the "Done when" of everything it depends on is true.

**Goal:** a theme file can describe how controls look (format 2). One pure function compiles it to `--c-*` variables and marks; the kit, the shell's classic chrome and app stylesheets read them with today's literal as the fallback. The first theme to use it is Mist. Every existing theme and the default look draw exactly as before, proven by tests.

**Spec (the contract, read it first):** `docs/superpowers/specs/2026-12-11-theme-format-2-design.md`. This plan says what to build and in what order; the spec says what every slot, selector, value and error is. Section numbers below (`§2.1`) are the spec's.

**Base:** `origin/main` at `a0354c4bd`, branch `feat/theme-mist`. Work in the worktree `/Users/vineeth-14679/.t3/worktrees/mini-platform/theme-mist`. Do not use the main checkout.

**Tech:** TypeScript, Preact, plain CSS with kit tokens, Vitest (`@mini/sdk`, `@mini/kit`, `@mini/shell`), Node scripts for tools, Chrome for browser gates.

**Rules that apply to every phase**

1. No `if (id === "mist")` and no Mist-specific CSS anywhere outside `ui/shell/src/themes/mist/`. Everything about Mist comes from its `theme.json`.
2. Kit hooks and gated rules add **no literals** (use tokens, `var()` fallbacks, or `/* style-ok: <reason> */`). No file's `lint:style` count may rise.
3. New TypeScript, in `.ts`, `.tsx`, `.mjs` and test files alike, must avoid non-null assertions (`!`), string concatenation with `+` (use template literals) and callbacks that return a value where none is wanted (`forEach(x => map.set(...))`, use a block body): all three rules are already over their baseline.
4. A phase is done only when its tests pass, `pnpm --filter <pkg> typecheck` passes for every package it touched, `pnpm lint:biome` shows no count above its baseline, `pnpm lint:style` shows no count above its baseline for a phase that touches `ui/kit`, `ui/shell` or `apps`, and `git diff --stat` shows only the files the phase lists. Every phase's Verify line below is the short form of this rule and the rule wins if they differ.
5. Nothing is committed by the agent. The owner commits.

---

## 0. Baselines to record before phase P0

Run these on the clean worktree and write the outputs in the first pull request description. Only some were measured before this plan was written.

| Check | Known baseline |
|---|---|
| `pnpm typecheck` (the packages below) | passes for `@mini/sdk`, `@mini/kit`, `@mini/shell` (supplied) |
| `pnpm --filter @mini/sdk test` | 1645 tests pass (supplied) |
| `pnpm --filter @mini/kit test` | 1003 tests pass (supplied) |
| `pnpm --filter @mini/shell test` | 8882 tests pass (supplied) |
| `pnpm lint` | **exits 1**: `biome 15708 diagnostics in 82 rules; clippy 79 in 35 lints`. Over baseline: `lint/style/noNonNullAssertion` 10679 (baseline 10628), `lint/style/useTemplate` 605 (602), `lint/suspicious/useIterableCallbackReturn` 243 (242), `clippy::chars_next_cmp` 1 (0), rustc `dead_code` 1 (0) |
| `pnpm lint:style` | **exits 1**, and only because of `apps/agent/src/ui/look.css`, a file that is not in the baseline (color 16, radius 1, spacing 1, shadow 1, zIndex 2 against a budget of zero). Totals: 203 files; color 774, fontSize 656, radius 243, spacing 793, shadow 230, zIndex 198 |
| `pnpm check:case`, `pnpm test:tools`, `pnpm build`, `pnpm test:browser` | **not measured**; run them once now and record pass or fail, so "no new failure" has a meaning for them |

The lint figures came from a separate run, not from the author of this plan.

### What "no new failures" means

- **`pnpm lint`** keeps exiting 1 for the same five reasons, with every count at or below the figure in the table: `noNonNullAssertion` ≤ 10679, `useTemplate` ≤ 605, `useIterableCallbackReturn` ≤ 243, `chars_next_cmp` ≤ 1, rustc `dead_code` ≤ 1, and the totals `biome 15708 … 82 rules; clippy 79 … 35 lints` not higher. Any other rule that rises, or any new rule that appears, is a new failure. This work touches no Rust, so the clippy line must be unchanged. The counts are expected to be unchanged. A fall is **not** free: `pnpm lint` also exits 1 when a count falls below its baseline ("counts fell below the baseline; lock the improvement in"), and `pnpm lint --update` refuses to record while any of the five rules is over its baseline. So a phase that lowers a count says so in its report and the owner does not run `--update` inside this work; `pnpm lint:biome` (`lint-ratchet.mjs --biome-only`) is the per-phase check, and the rule is "no count rises, no new rule appears".
- **`pnpm lint:style`** keeps exiting 1 only for `apps/agent/src/ui/look.css`, with its counts at or below those shown. No other file may be reported. The totals may only fall. Adoption lowers counts, because the tool removes `var(...)` including its fallback before counting, so `var(--c-btn-r, 7px)` removes one literal. A count below its baseline passes. Never use `--allow-raise`.

---

## 1. Phase map

Phase IDs: **P** harness, **S** SDK, **K** kit, **H** shell core, **M** Mist, **C** shell chrome, **X** integration, **A** adoption, **L** lock-in. 25 phases in all. Every phase lists at most 5 files.

| Track | Phases (serial inside a track) | Starts after |
|---|---|---|
| **Harness** (serial, first) | P0, P0b | nothing |
| **SDK** | S1, S2 | P0 |
| **Kit** | K1, K1b, K2, K3, K4 | P0 and P0b |
| **Shell** | H1, H2, H3, M1, M2, M3, C1 | P0 for the start; H1 needs S1; M2 and M3 are one merge unit |
| **Adoption** | A0, B1 to B6, L1 | A0 after P0, S1 and K1b; B1 to B6 after K4 and A0 |
| **Integration** | X1 | S2, K4, H3, M3, C1 |

The SDK, Kit and Shell tracks touch disjoint files and run in parallel with each other once the harness is in. The Adoption track's stylesheets are disjoint from everything else.

```
P0 ─ P0b ─┬─ S1 ─ S2 ───────────────────────────────┐
          │    └──────────┐                          │
          ├─ K1 ─ K1b ─ K2 ─ K3 ─ K4 ──┬─ B1..B6 (parallel) ─ L1
          │                             │                  │
          └─ H1 ─ H2 ─ H3 ─ M1 ─ M2+M3 ─ C1 ─────────────── X1
             (H1 needs S1)   (M2 needs H2, H3, M1; M2 and M3 merge together; C1 needs M3)
A0 (after P0, S1 and K1b, before B1..B6)
```

Dependencies in full:

| Phase | Needs |
|---|---|
| P0, P0b | none (P0b needs Chrome) |
| S1 | P0 |
| S2 | S1 |
| K1 | P0, P0b |
| K1b | K1 |
| K2 | K1b |
| K3 | K2 |
| K4 | K3 |
| H1 | P0, S1 |
| H2 | H1 |
| H3 | H1, S1 |
| M1 | H1 |
| M2 | H2, H3, M1 |
| M3 | M2 |
| C1 | M3 |
| X1 | S2, K4, H3, M3, C1 |
| A0 | P0, S1, K1b |
| B1 to B6 | K4, A0 |
| L1 | B1 to B6 |

**Release rule (not a code dependency):** the pull request that includes M2 (Mist appears in the gallery) must also include M3, S2, K4, H3 and C1, so no one ever sees Mist half drawn. M2 and M3 are **one merge unit**: after M2 alone the `test:browser` run is red (the browser tests that M3 adds are what make the gallery tests pass for a pack with a look), so they are committed and merged together. A0 needs S1 as well as P0 because its `LOOK_SLOTS` cross-check reads `sdk/js/src/themeLook.ts`.

---

## 2. Phase P0: the zero-change harness (before the first kit hook)

**Goal:** tests that fail if any later phase changes the bytes a format 1 theme or the default look produces. They are written and **golden-generated on the unmodified tree**, then committed with the code under test unchanged. (The browser harness in P0b needs no golden.)

**Files (5):**

1. `ui/kit/src/lookZero.test.ts`
2. `ui/kit/src/lookGolden.json`
3. `ui/shell/src/state/lookZero.test.ts`
4. `ui/shell/src/state/lookGolden.json`
5. `sdk/js/test/lookZero.test.ts`

**What to build**

- [ ] **Kit (`lookZero.test.ts`).** Read every `*.css` under `ui/kit/src` (directory walk, sorted by path: `tokens.css`, `controls.css`, `tactile.css`, `parts/*.css`, and any other). For each, normalise: strip comments, collapse whitespace, split into rules. Define `reduce(css)` in the test file: (a) `stripHooks`: replace each `var(--c-NAME, FALLBACK)` with `FALLBACK` using balanced-parenthesis matching (a fallback may itself contain `var(...)` and commas); (b) delete each `@media not ((forced-colors: active) or (prefers-contrast: more)){...}` block that contains `data-look`. (K1b moves `stripHooks` into the shared `ui/kit/src/testing/lookHooks.ts` and this test then imports it; until then it is a local function.) Assert `reduce(normalise(css))` deep-equals the stored golden. Export an `ADDED_RULES` array (empty now): the **exact normalised rule text, including any `@media` wrapper**, of every ungated rule the kit is allowed to have added since the golden (the inline-to-class rules of K1, K1's group forced-colours block, the dark forced-colours thumb rule of K2). **An entry is the reduced text**: the rule as `reduce(normalise(css))` renders it, with each `var(--c-NAME, FALLBACK)` already replaced by `FALLBACK`, because the comparison runs on the reduced CSS; no entry contains `var(--c-` (the test asserts it), and a rule has the same entry whether or not it carries its hooks. The check is an exact multiset difference: a rule that is in the CSS but in neither the golden nor `ADDED_RULES` fails, and an `ADDED_RULES` entry that is not in the CSS fails. Include a unit test of `reduce` itself on three hand-written inputs (nested `var()` in the fallback; a fallback with commas, as in `0 0 0 .5px var(--hair3), inset 0 1px 1px rgba(0,0,0,.03)`; a gated block).
- [ ] **Kit golden.** Generate with `UPDATE_LOOK_GOLDEN=1 pnpm --filter @mini/kit exec vitest run src/lookZero.test.ts` (the test writes the file only when that variable is set, otherwise it compares). Review that the JSON has one entry per kit CSS file.
- [ ] **Shell (`state/lookZero.test.ts`).** For the nine existing themes **listed by id in the test** (`night`, `shapes`, … the ids in `themePack.test.ts:28`; do not iterate `BUILTIN_PACKS`, because Mist will join it) plus the Dusk pack (read `apps/theme-dusk/manifest.json`, take its `pack.theme`, wrap it as `{ kind: "pack", theme }` and parse it with `parseThemePack`, exactly as `readInstalledPacks` does at `themePack.ts:539` and `themePack.test.ts:481` do), and for light and dark and a fixed accent, store the output of `packTokens`, `themePackCss` and `lookMessages(appId, theme, looks, accent, contrast, pack, liquid)` (`ui/shell/src/state/appLooks.ts`) as a golden, and also with `contrast = "more"` and with liquid on. The shell exports no `BASELINE`, so "a format 1 pack sends no `look`" is a behavioural check: the golden of `lookMessages` for each of these packs has no `look` key and the test also asserts that directly. Generate with `UPDATE_LOOK_GOLDEN=1 pnpm --filter @mini/shell exec vitest run src/state/lookZero.test.ts`.
- [ ] **SDK (`sdk/js/test/lookZero.test.ts`).** Build a stub `document.documentElement` (an object with `style.setProperty/removeProperty`, `dataset`, `setAttribute/removeAttribute`). Feed fixed `pack` messages (no `look`), a fixed init bundle, and run the boot script from `sdk/js/src/vite.ts` (`:128-139`) against `mb = {d, t}` with no `c` or `m`. Store the **applied properties and attributes** as the golden (data, not script text, since S2 changes the script text). The SDK test asserts nothing about shell exports (`@mini/sdk` does not import the shell).

**Verify**

```
pnpm --filter @mini/kit exec vitest run src/lookZero.test.ts
pnpm --filter @mini/shell exec vitest run src/state/lookZero.test.ts
pnpm --filter @mini/sdk exec vitest run test/lookZero.test.ts
pnpm --filter @mini/kit typecheck && pnpm --filter @mini/shell typecheck && pnpm --filter @mini/sdk typecheck
pnpm lint:biome
```

**Done when:** all three pass against the untouched source; `git diff --stat` shows only the five files; the golden files are non-empty and were generated before any other phase.

---

## 3. Phase P0b: the browser harness

**Goal:** a computed-style and bounding-box comparison of the kit gallery that proves "the same look" in a real browser, for the default look and the nine themes, light and dark. It needs no stored golden (fonts and rendering differ between machines): the gate builds its reference **in the same Chrome run** from the base commit's CSS, so it is robust everywhere and is fresh by construction.

**Files (2):**

1. `ui/shell/src/lookZero.browser.mjs` (new): modelled on `ui/shell/src/pages/themes/themes.browser.mjs` and run through the same harness (`node ../../apps/editor/test/run-browser.mjs`). The reference is the merge-base **kit as a whole, components and CSS together**, because K1 changes the components' markup as well as the CSS, so comparing new components against old CSS would be meaningless.
   - **Two trees.** The gate runs `git worktree add --detach <tmpdir> $(git merge-base HEAD origin/main)`, links the main tree's `node_modules` into it (symlinks for the root and each package it needs), and removes the worktree and the links in a `finally`. It starts a second Vite server rooted at the detached worktree's `ui/shell`, next to the harness's own server on the working tree.
   - **One gallery spec, rendered twice.** The gate holds one gallery spec: an array of `{ key, component, props }` rows (for example `{ key: "btn.primary.sm", component: "Button", props: { variant: "primary", size: "sm" } }`). Each side gets a small entry file written into its own `ui/shell` (a temporary `.look-gallery/` directory removed in `finally`) that imports `@mini/kit` from **its own tree**, renders every row inside `div[data-gallery-key="<key>"]`, and loads the kit CSS from its own tree. The gate compares the **first element child** of each wrapper. Only keys that exist at the merge-base are compared (the spec marks the few cells a phase adds, such as the new classes, as `since: "new"`, and those are checked for presence only); a key that exists at the merge-base and is missing on the new side fails.
   - **What is covered.** The default look and each of the nine themes (by id, as the shell does) in light and dark, and for every row (button, primary, ghost, danger, sm, lg, field with its `::placeholder`, textarea, checkbox checked and unchecked, radio, segmented with the dark thumb and with the fallback (no wrapper) markup, tabs, list row rest, selected and disabled, chip and its tones and pressed, tile, badge, group, card, selected card, table header, caption, section title) records `getComputedStyle` for `background-color`, `border-radius`, `box-shadow`, `color`, `font-weight`, `text-transform`, `letter-spacing`, `border-top-width`, `outline`, and the `getBoundingClientRect` width and height. Hover and focus states are forced with CDP `CSS.forcePseudoState`, transitions are disabled by an injected `* { transition: none !important }`, and the liquid material is a state of its own. It repeats the dumps under `Emulation.setEmulatedMedia` for `forced-colors: active` and `prefers-contrast: more`, with `data-contrast="more"` on the root, and under a coarse pointer (`pointer: coarse`).
   - **Output and limits.** It asserts the two dumps are deep-equal and prints the first difference (cell key, property, both values). It uses one page per CSS set, and the gate's elapsed time must stay under 45 seconds (the runner kills a file after 90); if it does not, split the themes into groups run as separate files rather than raising the limit.
   - **It must be able to fail.** Three mutation checks run in the gate itself, each on a temporary copy of the new side, and each must make it report a difference: an inline `style="border:1px solid red"` added to a Checkbox, a changed `.btn:hover` `box-shadow`, and a changed `#26262b` dark thumb colour.
2. `ui/shell/package.json`: add `src/lookZero.browser.mjs` to the `test:browser` list.

**Verify:** `pnpm --filter @mini/shell test:browser` (needs Chrome) on the untouched tree passes (with the new and the base side identical). Then temporarily change one literal in `ui/kit/src/tokens.css` (`.btn` radius `7px` to `8px`), confirm the gate fails naming that cell and property, and revert. `pnpm lint:biome`.

**Done when:** the gate passes on the unmodified tree, fails on the deliberate change and on each of the three mutation checks, and leaves no worktree behind (`git worktree list` is unchanged).

---

## 4. SDK track

### S1: `compileLook`, its export, and `parseLook`

**Depends on:** P0. **Files (5):**

1. `sdk/js/src/themeLook.ts` (new)
2. `sdk/js/package.json`
3. `sdk/js/src/protocol.ts`
4. `sdk/js/test/themeLook.test.ts` (new)
5. `sdk/js/test/parseLook.test.ts` (new)

**Changes**

- [ ] `themeLook.ts`: implement §3 exactly: the types, `LOOK_SLOTS` (the 42 rows of §2.1 in table order), and `compileLook(source, tokens, { target, accent })`. It imports nothing; it has its own hex parse and composite. **Write `LOOK_SLOTS` so each row has `variable: "name"` or `variable: null` on one line** (the adoption checker in A0 reads the names by regular expression, with no TypeScript loader). Also export `LOOK_LIMITS` (64 variables, a defensive bound the name list already guarantees; 12 marks, 79 characters, scale caps, name regexes), `compositeOver` (§1.5: `a = round(N/100×255)/255`, each channel `round(fg*a + bg*(1−a))`, lowercase `#rrggbb`) and `LOOK_PROPS` (a frozen array of every `--c-<variable>` the table can emit, 37 names, derived from `LOOK_SLOTS`). Lookups in the source and the tokens use own properties only (`Object.hasOwn`, §1.3), tokens must be lowercase `#rrggbb` or `#rrggbbaa` (`#rgb` is refused: the shell expands it before compiling), `scales` is validated before the "no components" early return (§3), and the checks C1 to C5 run on `compileLook`'s own output strings, so the tests and the parser cannot disagree about compositing.
- [ ] `package.json`: add `"./theme-look": { "types": "./src/themeLook.ts", "default": "./src/themeLook.ts" }` to `exports`, in the pattern of the `./island` and `./link` entries.
- [ ] `protocol.ts`: add `parseLook` (§4.2) beside `parsePackTokens`, and export it, with the `WireLook` type; `parseLook` imports `LOOK_PROPS` from `./themeLook` and keeps only keys that are in it (a well-formed name outside the list, such as `foo-c`, is dropped). Add the optional field `packLook?: unknown` (raw; `applyPack` validates it with `parseLook`) to the `InitBundle` interface (`:19`), with a doc comment in the pattern of `packTokens`. The `pack` message has no named type in this file (it travels as an `Envelope` and `applyPack` reads its fields), so `look` needs no type edit. Do not change any existing parser. (These type edits are S1's, so H3, which depends on S1 only, can use them; S2 adds none.)

**Tests to add**

- `themeLook.test.ts`: every worked example in §3.3 (inputs and exact outputs); `{}`/`undefined` gives `{ c: {}, m: [] }` (Z5); key order in the source does not change output; each error text in §1.3 to §1.5 (one case each); `LOOK_SLOTS` has 14 components, 42 slots, 37 variables, 10 marks (§2.1 totals) and every variable name ends in `-c`, `-r`, `-sh` or `-wt`; every `target: "app"` colour is an opaque `#rrggbb` (A6); **Z6**: compile the full Mist look (embed the Mist source as a fixture copied from §8) for both targets and assert the outputs differ in exactly `tilea-c`, `tilea-sh`, `field-sh`, `field-hov-sh`; every `app` value passes the `parseLook` grammar (so compile and parse can never drift); and each output value stays within 79 characters. **Added by the review:** `compositeOver` against the §1.5 vectors (including `#c0392b@8` over white is `#faefee`, `#f4f4f4@10` is `#fefefe`, `#2f6bd0@8` is `#eff3fb`, and the `#eef3fb` negative case); an ink that uses `$accent` or `$on-accent` is refused with the §1.5 text; an accent in the ring layer of a field shadow is refused (C3); a bare `$accent` fill and `$accent@N` fill are checked against `#000000` and `#ffffff` (C1 carve-out: faint 3, the rest 4.5), and a plain fill needs faint 4.5; `#rgb` is refused; `scales` without `components` is validated and compiles to `{ c: {}, m: [] }`; a source or token key named `constructor`, `__proto__` or `toString` is not found (own-property lookup); compiled output is lowercase (pin: no uppercase hex digit in any value); `LOOK_PROPS` has 37 entries and equals the set of names `compileLook` emits over a source that sets every variable slot.
- `parseLook.test.ts`: every row of §4.2 (valid and invalid value for each suffix; cap of 12 on marks (the 64 cap on `c` is a defensive bound the 37-name list already guarantees, so only `LOOK_LIMITS` holding it is asserted); a bad entry drops alone; a non-object returns `null`; `url(`, `;`, `}` and quotes are refused); **names:** each of the 37 `LOOK_PROPS` names without its prefix, with a valid value for its suffix, is kept; a well-formed name outside the list (`foo-c`, `row-x-r`, `a-sh`, `thumb-wt`) is dropped alone and the rest survive; a 15-character name that is not in the list is dropped. `InitBundle` accepts `packLook` (a type-level check in the same file).

**Verify**

```
pnpm --filter @mini/sdk exec vitest run test/themeLook.test.ts test/parseLook.test.ts test/lookZero.test.ts
pnpm --filter @mini/sdk typecheck
pnpm --filter @mini/sdk test
```

**Done when:** the three commands pass; the SDK's full suite still passes (1645 plus the new tests); `lookZero` still passes.

### S2: applying the look in a frame, and first paint

**Depends on:** S1. **Files (5):**

1. `sdk/js/src/mini.ts`
2. `sdk/js/src/vite.ts`
3. `sdk/js/test/applyLook.test.ts` (new)
4. `sdk/js/test/bootLook.test.ts` (new)
5. `sdk/js/test/initBundle.test.ts` (update)

**Changes**

- [ ] `mini.ts`: add `applyLook` exactly as §4.3 steps 0 to 4. Step 0: only `applyPack` and `applyInitBundle` set `lastLook = parseLook(raw)` (stored even when `null`); a re-run does not parse and does not touch it. Step 1: clear the names in `LOOK_PROPS` (imported from `./themeLook`; the style object is **not** scanned, so an app's own `--c-foo` survives) and remove `data-look`. Step 2: stop under `root.dataset.contrast === "more"` or the media query. Steps 3 and 4: use `lastLook`, set `--c-<name>` and `data-look` (present whenever `c` or `m` is non-empty; the empty string for variables with no marks, §4.3 step 4). `applyPack` calls it with `message.look`; absent means clear. Re-apply (steps 1 to 4) on a `contrast` message (after `dataset.contrast` is updated) and on a `(prefers-contrast: more)` change. `applyInitBundle` passes `look: m.packLook`. (The optional `packLook` field of `InitBundle` is S1's, in `protocol.ts`; `mini.ts` only reads `m.packLook`.)
- [ ] `vite.ts` (the boot script text, `:128-139`): read `b.c` and `b.m` under the rules in §4.5 (no apply when `prefers-contrast: more`; the key must be one of the names of `LOOK_PROPS` without `--c-`, which `vite.ts` imports from `./themeLook` and writes into the script text as an array tested with `indexOf` (no key regex, no suffix rule, so the boot script and `parseLook` cannot disagree on a name); `v.length < 80`, at most 12 marks, `data-look` set from the marks whenever `b.c` or `b.m` is applied, the empty string when there are none). The boot script guards `typeof matchMedia`, `document.documentElement.dataset` and `setAttribute`, and `c` values use the **new narrower whitelist `/^[#a-zA-Z0-9%\s,-]+$/`** (no parentheses, `.` or `/`, so no `url(` and no `var(`); `t` keeps its existing check.

**Tests to add or update**

- `applyLook.test.ts`: sets variables and `data-look`; **a look with variables and no marks sets `data-look` to the empty string (the attribute is present), and the `bootLook` equivalent does the same**; a second message without `look` clears both; stale `--c-*` set by a boot script are removed; **an app's own `--c-foo` set on the root before the first `pack` message survives every clear**; a `contrast` message or a media-query change re-runs steps 1 to 4 without parsing again; under `data-contrast="more"` nothing is set and a later `contrast` message that ends it applies the stored look; same for the media query change; invalid entries dropped individually (A2).
- `bootLook.test.ts`: applies `c` and `m`; refuses a key that is not in `LOOK_PROPS` (a well-formed `foo-c` and a name with a valid suffix but not in the table are each refused), a value of 80 or more characters, a value with a character outside the narrower whitelist (`url(x)`, `var(--a)` and `1.5px` are each refused), 13 marks. **High contrast, three cases:** (a) `matchMedia("(prefers-contrast: more)")` matches: nothing is applied; (b) the media query does not match but `dataset.contrast === "more"`: nothing is applied; (c) neither: `c` and `m` are applied. **Guards:** the script is run with `matchMedia` as an explicit third parameter of the `Function` that evaluates it (so the test can pass a stub, or pass nothing), and with `matchMedia` undefined, `dataset` undefined and `setAttribute` missing, each with a look present (no throw, the applicable parts still apply) and with no look (`b = {d, t}`, identical to the P0 golden). With no `c` and `m` it does exactly what it did before (re-uses the P0 golden data).
- `initBundle.test.ts`: `packLook` reaches `applyPack`; a bundle without it behaves as before.
- `LOOK_PROPS` check (in `applyLook.test.ts`): `LOOK_PROPS` equals the set of `--c-` names `compileLook` can emit; **nothing the clear would miss can be set**: for a list of well-formed names that includes every name in `LOOK_PROPS`, `foo-c`, a 15-character and a 39-character name, the names that `parseLook` keeps and the names the boot script sets are each exactly the ones in `LOOK_PROPS`, and after `applyLook(null)` no `--c-` property written by either remains (an app's own `--c-foo`, set by the test itself, does).

**Verify**

```
pnpm --filter @mini/sdk exec vitest run test/applyLook.test.ts test/bootLook.test.ts test/bootScript.test.ts test/initBundle.test.ts test/lookZero.test.ts
pnpm --filter @mini/sdk typecheck && pnpm --filter @mini/sdk test
pnpm lint:biome
```

**Done when:** all pass, and `lookZero` (Z4) is still green without regenerating its golden.

---

## 5. Kit track (serial; every phase touches `ui/kit/src/tokens.css`)

Line numbers are as of `a0354c4bd`; match the rule text in §2.1. Do not regenerate `lookGolden.json`, ever. If `lookZero.test.ts` fails, the change is wrong, or the rule is a new ungated one and must be added to `ADDED_RULES`. Only K1 (the class rules and the group forced-colours block) and K2 (the dark forced-colours thumb rule) may add to `ADDED_RULES`; K3, K4 and every later phase add nothing to it. Each entry is the **reduced** text (hooks already replaced by their fallbacks, as P0 defines `reduce`), never the hooked text.

### K1: inline styles become classes, and the new `Group` and `tone`

**Depends on:** P0, P0b. **Files (4):**

1. `ui/kit/src/components.tsx`
2. `ui/kit/src/tokens.css`
3. `ui/kit/src/lookZero.test.ts` (fill `ADDED_RULES`)
4. `ui/kit/src/components.look.test.tsx` (new)

**Changes (identical values; this phase must not change a single pixel)**

- [ ] `Checkbox` (`components.tsx:90-104`, §2.3): the component renders `data-checked` on `<span class="box">` from its **`checked` prop** (not from the input's `:checked`: a refused change must not disagree with the prop). Remove the inline `borderRadius`, `boxShadow`, `background`, `color` and transition. `.mini-check > .box` carries the base geometry, `border-radius: var(--r-xs)`, the transition and the unchecked ring `box-shadow: inset 0 0 0 1.5px var(--hair3)`; `.mini-check > .box[data-checked]` sets `background: var(--accent); color: var(--on-accent); box-shadow: none`. No new rule keys on `:checked`, and the forced-colours rule at `tokens.css:838` is left alone. The component renders **no** inline `border`, `boxShadow`, `outline` or `borderRadius` (A5).
- [ ] `Badge` (`:77-80`): `class="num mini-badge"` (the `num` class stays), `data-kind` **only when `kind` is given and is not `"neutral"`**; the neutral `borderRadius`, `background` and `color` move to CSS; `fontSize`, `lineHeight`, `padding`, `flex` and the non-neutral kinds' inline colours stay. An explicit `kind="neutral"` draws exactly like no kind.
- [ ] `Tile` (`:350-355`): `color`, `bg` and `radius` have no defaults in the component and are inline only when passed; class `mini-tile` carries `color: var(--ink)`, `background: var(--c-tile-c, var(--raised))`, `border-radius: var(--c-tile-r, 8px)`, `box-shadow: var(--c-tile-sh, var(--pill-shadow))` and the `inline-flex` centring the component sets inline today; `.mini-tile[data-tone="accent"] { color: var(--accent-text); background: var(--c-tilea-c, var(--fill2)); box-shadow: var(--c-tilea-sh, none) }` (K1 owns the fill and elevation hooks of rows 17 and 18; no later phase writes them); new optional `tone?: "accent"` sets `data-tone="accent"`. These are **new rules written with their hooks already in place** (nothing in the golden to replace), listed in `ADDED_RULES` and in rows 14 to 18 of §2.1; `data-tone` is inert for a plain element with no class (§10 item 16).
- [ ] `Segmented` pre-measure fallback (`:155`): `data-fallback` attribute and the rule `.mini-seg [data-fallback] { background: var(--c-thumb-c, var(--raised)); box-shadow: var(--c-thumb-sh, var(--pill-shadow)) }` with no dark override (written with its hooks; listed in `ADDED_RULES` and in §2.1 rows 5 and 7).
- [ ] New `Group` component (exported by the existing `export * from "./components"` in `index.ts`, so no index change) and `.mini-group { background: var(--c-group-c, var(--fill)); border-radius: var(--c-group-r, var(--r-xl)); box-shadow: var(--c-group-sh, none) }` (explicit `box-shadow`, so row 40 has a declaration to replace). **Do not edit the forced-colours list at `tokens.css:829`** (it is in the golden); add a separate new block `@media (forced-colors: active) { .mini-group { border: 1px solid ButtonText; } }` after it.
- [ ] `ADDED_RULES` in `lookZero.test.ts` lists the **exact normalised text of every added rule including any `@media` wrapper**, in **reduced form**: the text after `stripHooks`, so `.mini-tile { background: var(--c-tile-c, var(--raised)) }` is listed as `.mini-tile{…background:var(--raised)…}` with every `var(--c-NAME, FALLBACK)` replaced by `FALLBACK`. The entries are: the checkbox base and `[data-checked]` rules, the badge rule, the tile rules, the segmented fallback rule, the group rule and the group forced-colours block (`@media (forced-colors: active){.mini-group{border:1px solid ButtonText}}`). The easiest way to write an entry is to print `reduce(normalise(rule))` for the finished CSS and paste it; the test fails if an entry contains `var(--c-`.

**Tests**

- `components.look.test.tsx` (A5, Z3): `Checkbox` renders with no inline `border`, `boxShadow`, `outline` or `borderRadius`, checked and unchecked, and shows `data-checked` from the prop; **a checked `Checkbox` given no `onChange` and clicked twice still shows `data-checked`** (the refused change cannot disagree); `Badge` renders `num mini-badge`, has no `data-kind` with no kind and with an explicit `kind="neutral"` (and the two render identical markup), and has `data-kind` for a non-neutral kind; `Tile`, `Group` and the segmented fallback render the new class and attribute; `Tile` with `bg`, `radius` or `color` keeps that inline style, and `Tile tone="accent" color="red"` draws the caller's colour (§2.3: no caller combines them today, because `tone` is new); the group forced-colours block exists; the accent-tone tile rule declares `color: var(--accent-text)`, `background: var(--c-tilea-c, var(--fill2))` and `box-shadow: var(--c-tilea-sh, none)` exactly (rows 17 and 18), and `Tile tone="accent"` sets `data-tone="accent"`. **Inert default fixture:** the kit's own `mini-tile` and `mini-group` classes carry no value other than today's when no `--c-*` is set (this is what X1's plain-element fixture contrasts with).
- `lookZero.test.ts`: `ADDED_RULES` equals the multiset of rules added to the reduced CSS, and nothing else differs.
- Existing tests that assert the old inline values: a grep of `ui/kit/src` for `boxShadow`, `inset 0 0 0 1.5px` and `pill-shadow` in `*.test.*` found none that would fail (the ones that read `tokens.css` read it as text and match rules this phase does not edit); run the full kit suite and, if one does fail on this phase's change, fix it in K1 itself (K1 has 4 of 5 files, so one more test file fits; K1b is full at five). If more than one fails, stop and report: the owner amends the plan before K1b starts.

**Verify**

```
pnpm --filter @mini/kit exec vitest run src/lookZero.test.ts src/components.look.test.tsx
pnpm --filter @mini/kit typecheck && pnpm --filter @mini/kit test
pnpm --filter @mini/shell test:browser   # P0b gate (needs Chrome)
pnpm lint:style                          # same failure as the baseline, no new file listed
pnpm lint:biome
```

**Done when:** the browser gate shows no computed-style or box difference; kit tests pass; `lint:style` unchanged.

### K1b: kit test hardening (no CSS or component change)

**Depends on:** K1. **Files (5):**

1. `ui/kit/src/testing/lookHooks.ts` (new)
2. `ui/kit/src/lookZero.test.ts` (import `stripHooks` instead of the local copy)
3. `ui/kit/src/parts/chip.test.tsx`
4. `ui/kit/src/parts/listRow.test.tsx`
5. `ui/kit/src/tokens.test.ts`

**Why:** K2 to K4 wrap literals in `var(--c-x, <literal>)`. Several existing tests read kit CSS as text and match the literal or the declaration shape, and would fail the moment a hook is added. They are fixed first, so each later phase stays green and no phase has to touch many test files.

**Changes**

- [ ] `testing/lookHooks.ts`: export `stripHooks(css)` (replace each `var(--c-NAME, FALLBACK)` with `FALLBACK`, balanced-parenthesis aware: the fallback may contain `var(...)` and commas) and `LOOK_VARIABLES` (the 37 variable names of §2.1, in table order, written out by hand: **the kit never imports `@mini/sdk`**, no phase touches `ui/kit/package.json` or the lockfile, and A0 asserts this list equals the `variable` column of `LOOK_SLOTS`). It is not exported from `index.ts` and is not part of the package.
- [ ] `lookZero.test.ts`: import `stripHooks` from `./testing/lookHooks`; its unit test of the reduction moves with it.
- [ ] `parts/chip.test.tsx`, `parts/listRow.test.tsx`: tests that match a declaration's shape run `stripHooks` first. `listRow.test.tsx:313` onward reads `listRow.css`: its "only literals remain" scan already removes `var(...)` with its fallback, so it needs no change; its token check at `:359` (every `var(--name)` must be declared in `tokens.css`) must skip names that start `--c-`, which are the look's own variables and are declared nowhere in the kit.
- [ ] `tokens.test.ts:409` (`.card{background:var(--raised);…box-shadow:var(--card-shadow)`): match `stripHooks(code)` so it still holds once `.card` reads `var(--c-card-sh, var(--card-shadow))`.
- [ ] Run the full kit suite. Any other test that reads kit CSS and fails once a hook is present is found by the grep `readFileSync` over `ui/kit/src/**/*.test.*` (today: `scales`, `tactile`, `controls`, `density`, `textFont`, `contrastMatrix`, `contrast`, `popover` and the three above); fix it here only if it would fail on hooked CSS. This phase is full at five files, and there is no K1c in this plan: if more than five files would need a change, stop and report, and the owner amends the plan (adding a phase and its row in the dependency table) before K2 starts.

**Tests:** the unit tests of `stripHooks` (nested `var()` in the fallback; commas, as in `0 0 0 .5px var(--hair3), inset 0 1px 1px rgba(0,0,0,.03)`; two hooks in one value; no hook is the identity). Every changed test also passes on today's unhooked CSS (so the phase is green before K2).

**Verify**

```
pnpm --filter @mini/kit exec vitest run src/lookZero.test.ts src/parts/chip.test.tsx src/parts/listRow.test.tsx src/tokens.test.ts
pnpm --filter @mini/kit typecheck && pnpm --filter @mini/kit test
pnpm lint:biome
```

**Done when:** the kit suite is green and `git diff --stat` shows only the five files.

### K2: hooks that replace a property the kit already declares (batch A)

**Depends on:** K1b. **Files (5):**

1. `ui/kit/src/tokens.css`
2. `ui/kit/src/controls.css`
3. `ui/kit/src/parts/chip.css`
4. `ui/kit/src/lookHooks.test.ts` (new)
5. `ui/kit/src/lookZero.test.ts` (`ADDED_RULES` gains the dark forced-colours thumb rule)

**Changes:** in each rule, replace the property value with `var(--c-x, <today's literal>)`, in place, with no gate and no new selector. The rows and their exact selectors, properties and fallbacks are §2.1 rows **3, 4, 5, 6, 7** (segmented and thumb, `tokens.css:610-619`, including the `.dark` thumb hook with `#26262b` and the button radius at `:611`), **19 to 22** (badge and chip: the `.mini-badge` rule K1 wrote with its literals, `tokens.css:369`, `parts/chip.css:6`), **25 to 28** (button: `:362` with `.sm` at `:366` and `.lg` at `:367` each with their own fallback, hover at `:401`), **31 to 33** (field: `.inp` radius only, `:372`; `:373`; `controls.css:31`; row 31 hooks **only `.inp`**, and K2 does not touch `textarea.inp`: the clamp is a gated additive rule written in K4), **35 to 37** (card, `:377`), **41** (label weight: `.cap` `:289`, `.sec` `:359`, `.tbl th` `:386`). The primary, ghost, danger buttons and the chip tone and pressed rules are not touched, so they keep winning. **Rows K1 already wrote with their hooks in place are not edited here**: 14 to 18 (tile and tile-accent), 38 to 40 (group) and the segmented fallback rule of rows 5 and 7. K2 owns the *assertions* for every hooked row, including those, in `lookHooks.test.ts` (below), because K1's own test file checks classes and attributes, not hook text; for those rows `lookHooks.test.ts` is the first test that pins the hook, and it passes against K1's CSS unchanged.

**The one rule K2 adds (§4.4).** Directly after the hooked `.dark .mini-seg .thumb` rule (`tokens.css:618`) add `@media (forced-colors: active) { .dark .mini-seg .thumb { background: #26262b; } }`. It has no `var(--c-`, restores today's literal under forced colours (the hooked rule would otherwise let a look's colour beat the system's), and is one of the two ungated forced-colours rules the look's tests accept (the other is K1's group border block); add it to `ADDED_RULES` as its exact normalised text with the media wrapper (it has no hook, so its reduced and written texts are the same). K1b's `stripHooks` does not remove it, so it must be in `ADDED_RULES`.

**Tests**

- `lookHooks.test.ts`: for each hooked row of §2.1 (the rows K2 edits and the rows K1 wrote, 14 to 18, 38 to 40 and the segmented fallback), parse the CSS and assert the named selector declares the named property as exactly `var(--c-NAME, <fallback>)` with the fallback in §2.1; assert every `--c-*` the kit reads is in `LOOK_VARIABLES` from `testing/lookHooks.ts` (the kit does not import `@mini/sdk`; A0 ties that list to `LOOK_SLOTS`); assert no focus rule contains `--c-` (A7); assert the dark thumb hook is `var(--c-thumb-c, #26262b)`; assert the forced-colours dark thumb rule exists, has no `--c-`, and sets `#26262b`.
- `lookZero.test.ts` must stay green: the reduction restores every literal, and the one rule K2 adds is in `ADDED_RULES`.

**Verify**

```
pnpm --filter @mini/kit exec vitest run src/lookHooks.test.ts src/lookZero.test.ts
pnpm --filter @mini/kit typecheck && pnpm --filter @mini/kit test
pnpm --filter @mini/shell test:browser
pnpm lint:style
pnpm lint:biome
```

**Done when:** as above; and `lint:style` shows no file's count above its baseline (a hook adds no literal; the added forced-colours rule repeats `#26262b`, so it carries `/* style-ok: restores the dark thumb under forced colours */` and the count must not rise).

### K3: list row hooks and gated row rules

**Depends on:** K2. **Files (3):**

1. `ui/kit/src/parts/listRow.css`
2. `ui/kit/src/lookHooks.test.ts`
3. `ui/kit/src/lookGated.test.ts` (new)

**Changes**

- [ ] §2.1 rows **8, 9, 10**: radius in **both** `.mini-lr` (`listRow.css:13`) and `.mini-lr-main` (`:34`), each `var(--c-row-r, var(--r-sm))`, hover (`:55`), selected (`:57`), selected hover (`:58`), liquid selected (`:59`), liquid selected hover (`:61`), each `var(--c-…, <today>)` with its own fallback.
- [ ] §2.1 rows **11, 12, 13**: the additive row rules, each inside `@media not ((forced-colors: active) or (prefers-contrast: more)){ … }` with the selector prefix `:root[data-look~="row-sel-ink"]:not([data-contrast="more"])` (and `row-sel-tile`, `row-sel-badge`). The ink rule carries `:not([data-danger])` so it does not override a danger row's lead colour. The block also holds row 11's second rule, `.mini-lr[data-selected] .mini-lr-title { font-weight: 550 }`. Place the gated block **before** the file's trailing `@media (forced-colors: active)` block (about `:75`), not after it: nothing the look adds may come later in the file than the rules that restore system colours. Rows 12 and 13 style the kit's own `ListRow` only (§10 item 15).

**Tests:** `lookHooks.test.ts` gains rows 8 to 10 (and asserts **both** `.mini-lr` and `.mini-lr-main` carry the `--c-row-r` hook). `lookGated.test.ts` (A4, A12): parse every kit CSS file; every rule whose selector contains `data-look` is inside the `@media not (…)` block and has `:not([data-contrast="more"])`; the **only** rules allowed to sit in a forced-colours block without that wrapper are K1's group border block (`.mini-group { border: 1px solid ButtonText }`) and K2's dark thumb rule (no `var(--c-`, no `data-look`; the test asserts they are exactly those two rules, and that a third such rule fails); no rule inside the added blocks contains `transition`, `animation` or `@keyframes`; the rules for rows 11 to 13 exist with the selectors in §2.1, including the `font-weight: 550` title rule, and the gated block precedes the file's forced-colours block.

**Verify:** the K2 command list, plus `pnpm --filter @mini/kit exec vitest run src/lookGated.test.ts` (and `pnpm lint:biome`).

**Done when:** all green and the browser gate unchanged.

### K4: the remaining gated rules

**Depends on:** K3. **Files (4):**

1. `ui/kit/src/tokens.css`
2. `ui/kit/src/controls.css`
3. `ui/kit/src/parts/chip.css`
4. `ui/kit/src/lookGated.test.ts`

**Changes:** the additive, gated rules for §2.1 rows **1, 2** (tab pill; the selected pill fill `tab-sel-c`, with `font-weight: 600` on the selected tab), **23, 24** (chip shadow and glyph, for chips with no tone that are **not pressed**, where "pressed" is `:is([aria-pressed="true"], [data-pressed])`, the same test as `chip.css:40`), **29** (round check: the base rule `.mini-check > .box { border-radius: var(--r-xs) }` already exists from K1, and the gated `check-circle` rule is written after it), **30** (dashed edge with `.box:not([data-checked])` and `.box[data-checked]`, `box-sizing: border-box` and the transparent border when checked, A9), **31's textarea clamp** (specificity (0,4,1); `:root[data-look]:not([data-contrast="more"]) textarea.inp { border-radius: min(var(--c-field-r, var(--r-md)), 16px) }` inside the gated block in `tokens.css`, with a `/* style-ok: clamp for a tall box */` comment; it is gated, so it has no `ADDED_RULES` entry), **34** (placeholder in `--accent-text`, `controls.css`, A11), **42** (plain labels). Same wrapper and selector pattern as K3 (`@media not ((forced-colors: active) or (prefers-contrast: more))` with `:root[data-look~="<mark>"]:not([data-contrast="more"])`), each in the file the rule belongs to (§2.2). **The chip gated block goes before the trailing `@media (forced-colors: active)` block of `chip.css` (`:86`)**, as K3's goes before `listRow.css`'s. Tab rule note: the `tab-pill` rules hide the 2px bar and remove the container's inset line, so selected state is carried by `tab-sel-c` and the weight; do not touch the existing slide transition.

**Tests:** `lookGated.test.ts` asserts each of the ten marks in §2.2 has at least one gated rule that reads it and that no rule reads a mark not in the table; the placeholder rule uses `--accent-text`; `check-dashed` rules declare `box-sizing: border-box` and key on `[data-checked]` (no `:checked`); the `check-circle` rule comes after the base `.mini-check > .box` rule in source order; the `tab-pill` selected rule declares `font-weight: 600`; the chip rules carry `:not(:is([aria-pressed="true"], [data-pressed]))` and the chip gated block precedes the forced-colours block; the textarea clamp rule exists with the exact text above, and its specificity (0,4,1) is higher than the one-class consumer rule used in a fixture selector `.consumer { border-radius: 4px }` and than `.inp`; the clamp selector matches a root whose `data-look` is the empty string (`<html data-look="">`, a look with variables and no marks) and does not match a root with no `data-look`. Chip tests (in `lookGated.test.ts`, with a rendered `Chip`): a chip with `data-pressed` is not matched by the `chip-sh` or `chip-glyph` selectors, and in a removable chip (`onRemove`) the remove button's own icon is not matched by the glyph selector (only the chip's own leading `svg` is); X1 repeats the textarea case in a real browser.

**Verify:** the K2 commands (and `pnpm lint:biome`). **Done when:** green, plus the P0b gate unchanged.

---

## 6. Shell track

### H1: parse, validate, persist

**Depends on:** P0, S1. **Files (3):**

1. `ui/shell/src/state/themePack.ts`
2. `ui/shell/src/state/themePack.look.test.ts` (new)
3. `ui/shell/src/state/themePack.test.ts`

**Changes (§1, §5.1)**

- [ ] Closed key list (`:172`) gains `format`, `scales`, `components`; every error text in §1.2 to §1.5 exactly as written.
- [ ] After `checkContrast`, per mode: build the token map (a three-digit `#rgb` value, and the pack accent, are expanded to `#rrggbb` here, because `compileLook` accepts only long forms; `readPalette` is not changed), call `compileLook(..., { target: "app", accent: pack accent })`, convert a thrown `Error` into a parse error, then run the checks C1 to C5 (§1.6) with `parseColor`, `blendOver`, `contrastRatio` from `@mini/kit`. Messages in the `${mode}: fg X on bg Y is N:1, and it needs M:1` style.
- [ ] `ThemePack` gains `format` and `look?`; add `packLook(pack, mode, accent)`.
- [ ] `packFile` carries `format`, `scales`, `components` for a format 2 pack and nothing new for format 1; `extendPack` deep-merges as in §5.1, **building new objects** and never assigning by a theme-supplied key into an existing one. Every lookup keyed by a name that comes from the file (a scale name, a component, a state, a slot, a `$token`) uses own properties only (`Object.hasOwn`, §1.3), so `constructor`, `__proto__` and `toString` are not found. `scales` is validated even when `components` is absent (§1.2).
- [ ] Do **not** register Mist (that is M2).

**Tests**

- `themePack.look.test.ts`: every error text in §1; format 1 pack has no `look` and `packFile` is byte-identical (Z5); a format 2 file with a failing fill is refused with the exact contrast message (A1); C2, C3, C4 cases (each with a passing and a failing fixture); round trip `packFile` then `parseThemePack` deep-equal; `extendPack` merge cases (name collision in `scales`, state and slot override); `$name` not a token; `@N` on an 8-digit token refused; a pack using `$accent` without `accent` and `on-accent` refused. **Added by the review:** an ink slot that uses `$accent` or `$on-accent` is refused with the §1.5 text; an accent in the ring layer of a field shadow is refused (C3); a plain fill needs faint at 4.5 (C1) while an accent fill is checked against `#000000` and `#ffffff` with faint at 3 (a bare `$accent` too); a format 2 file with `scales` and no `components` parses (and a bad `scales` entry in it is refused); a `#rgb` token or accent is expanded and compiles; a `$constructor` reference to a scale the theme does not define is refused with the "is not a scale" error, never read from `Object.prototype` (a scale the theme does define under that name works, since `constructor` matches the name pattern; `toString` and `hasOwnProperty` as scale names fail it); a slot named `constructor` is refused as an unknown slot; an own `x-` token over the cap of `PACK_OWN_MAX` (24) or not matching `PACK_OWN` is refused; `extendPack` of a child over a parent does not mutate the parent object (deep-freeze the parent in the test).
- `themePack.test.ts`: update only if an existing assertion on the closed key list or error list breaks.

**Verify:** `pnpm --filter @mini/shell exec vitest run src/state/themePack.look.test.ts src/state/themePack.test.ts src/state/lookZero.test.ts`; `pnpm --filter @mini/shell typecheck`; `pnpm lint:biome`; `pnpm lint:style`.

**Done when:** these pass and `lookZero` still passes without a regenerated golden.

### H2: the stylesheet, `data-look`, boot memory

**Depends on:** H1. **Files (2):**

1. `ui/shell/src/state/themePack.ts`
2. `ui/shell/src/state/themePack.look.css.test.ts` (new)

**Changes (§5.3, §5.4)**

- [ ] `lookCss(pack)` appended by `themePackCss` using `compileLook(…, { target: "css" })`: per-mode base rules **without** `:not`, then the shared reset pair (`:root[data-theme-pack="id"][data-contrast="more"]{--c-x:initial;…}` and the `@media (prefers-contrast: more){…:not([data-contrast="more"])…}` rule), in that order.
- [ ] `paintPack` writes `data-look` (marks joined by a space; the empty string for variables with no marks) whenever the compiled look has any variable or mark, and removes it when the look is empty; `rememberBoot`'s attribute list and `applyThemePack(null)`'s removal list each gain `"data-look"`.
- [ ] Nothing in `ui/shell/bootPacks.ts` or `index.html` changes (verify that by test).

**Tests (`themePack.look.css.test.ts`, A3):** for a fixture format 2 pack: the base rules carry no `:not`; the two reset rules come after both mode rules and have specificity (0,3,0) equal to the base rules'; every emitted variable is reset; `$accent` values use `var(--sys-accent)` and `color-mix`; a format 1 pack's CSS is byte-identical (re-assert Z2); `paintPack` sets and removes `data-look` (a fixture format 2 pack with `field.radius` and no mark sets `data-look=""`, and a format 1 pack sets nothing); the boot-memory attribute list includes `data-look`; `bootPacks` for a format 2 pack includes `data-look` in its `attrs` (derived, not edited).

**Verify:** `pnpm --filter @mini/shell exec vitest run src/state/themePack.look.css.test.ts src/state/lookZero.test.ts`, then `pnpm --filter @mini/shell test` (the full suite, 8882 plus new), typecheck, `pnpm lint:biome` and `pnpm lint:style`.

**Done when:** green with the Z2 golden untouched.

### H3: send the look to apps

**Depends on:** H1, S1. **Files (5):**

1. `ui/shell/src/state/appLooks.ts`
2. `ui/shell/src/frame/initBundle.ts`
3. `ui/shell/src/frame/AppFrame.tsx`
4. `ui/shell/src/state/appLooks.test.ts`
5. `ui/shell/src/frame/initBundle.test.ts`

**Changes (§4.1, §4.5)**

- [ ] `lookMessages` (`appLooks.ts`, about `:147`) computes `eff = own.accent === null && pack ? (packAccent(pack, theme) ?? own) : own` once, uses it for the `accent` message as today, and adds `look` to the `pack` message **only when** `packLook(...)` is non-empty and the effective contrast is not "more", passing `eff.accent` as `options.accent` (omitted when it is `null`). It **never** reads `--sys-accent`: that is the shell page's CSS value, not the app's effective accent.
- [ ] `initBundle.ts`: `LookPayloads.pack` is joined by `look`; the bundle gets `packLook` under the same rules.
- [ ] `AppFrame.tsx` `withBoot` (`:72-76`): `mb` becomes `{ d, t, c, m }`, with `c` and `m` only when non-empty and the effective contrast is not "more".

**Tests**

- `appLooks.test.ts`: a format 1 pack's message has no `look` key; a format 2 pack's has `look: { c, m }`; under contrast-more neither `look` nor `c`/`m` is sent; the `$accent` values follow the accent passed in; **two accent tests:** with a chosen accent (`own.accent` not null) the look's `$accent` values use the person's accent, not the pack's; with the system accent the look uses the pack's own accent (and with no pack accent, `tokens.accent`); **budget:** for every built-in pack and both modes, `encodeURIComponent(JSON.stringify(mb)).length <= 4096` (§4.5).
- `initBundle.test.ts`: `packLook` present only when non-empty.

**Verify:** `pnpm --filter @mini/shell exec vitest run src/state/appLooks.test.ts src/frame/initBundle.test.ts src/state/lookZero.test.ts`, typecheck, `pnpm lint:biome`, `pnpm lint:style`.

**Done when:** green and Z2 unchanged.

### M1: the Mist file (unregistered)

**Depends on:** H1. **Files (5):**

1. `ui/shell/src/themes/mist/theme.json` (new): copy §8 exactly (six own `x-` tokens: `x-fill`, `x-soft`, `x-pick`, `x-lift`, `x-chip`, `x-shade`; `tab.selected.fill` and `row.selected.fill` are `$x-pick`).
2. `ui/shell/src/themes/mist/mist.look.test.ts` (new)
3. `ui/shell/src/themes/themeFormatDoc.test.ts` (new)
4. `ui/shell/src/pages/themes/themesModel.ts`
5. `ui/mock/THEME-FORMAT.md`

**Changes**

- [ ] `theme.json` byte-for-byte as in §8.
- [ ] `themesModel.ts`: `PACK_IDEAS.mist = "A pale page where grey is the only grouping. Colour is kept for tiny marks and one gentle blue."`
- [ ] `THEME-FORMAT.md` ("What is built (ui/shell)" at about `:114`, field table about `:123`): document `format`, `scales`, `components`, the marks, the contrast rules and the old-shell refusal, and include **the author-facing slot table** (one row per slot: component, state, slot, kind, one-line meaning; the 42 rows of §2.1, with the kit-rows-only and inert-on-a-plain-element notes of §10 items 15 and 16).

**Tests (`mist.look.test.ts`):** parse `theme.json` directly with `parseThemePack` (not through the registry): no errors, `format === 2`, `frame === "classic"`, `layout.sidebar === "full"`, `material === "solid"`; recompute the §8.1 numbers and assert **thresholds**, not two-decimal literals: every plain fill keeps ink, ink2, muted and faint at 4.5 or more; every accent fill's worst case keeps ink, ink2 and muted at 4.5 and faint at 3; the field ring is 3 or more at rest and on hover; hover differs from the sidebar plane (`row.hover.fill` against `side` is at least 1.05) in both modes; one explicit snapshot test holds the §8.1 table as data, so a change to Mist's values shows as one reviewable diff; assert the compiled output equals the §3 block (35 variables, 9 marks, both modes; Mist sets no `chip.rest.glyph`, and its chip fill is `$x-chip`); compile for both targets and assert the Z6 difference; assert the encoded `mb` for Mist is below 4,096 (the only bound: the byte counts of §4.5 are 2,544 light and 2,543 dark, a guide, not an assertion).
- `themeFormatDoc.test.ts`: read `ui/mock/THEME-FORMAT.md`, parse the rows of its slot table, and assert they equal `LOOK_SLOTS` on component, state, slot and kind, in order (a missing, extra or renamed row fails). It lives in the shell because the shell can import `@mini/sdk/theme-look`.
- If a computed number differs from §8.1 (the contingency): change `theme.json` and, **in the same commit**, spec §8, §8.1, the §3.3 compiled block and S1's Z6 fixture. Never relax a threshold to make a number pass.

**Verify:** `pnpm --filter @mini/shell exec vitest run src/themes/mist/mist.look.test.ts src/themes/themeFormatDoc.test.ts`; typecheck; `pnpm lint:biome`.

**Done when:** green, and Mist is **not** in `BUILTIN_PACKS` yet (the existing count tests still pass).

### M2: register Mist (atomic for the vitest suites; one merge unit with M3)

**Depends on:** H2, H3, M1. **Files (5):**

1. `ui/shell/src/state/themePack.ts`: an explicit JSON import of Mist and a `BUILTIN_FILES` entry, **appended at the end**.
2. `ui/shell/src/state/themePack.test.ts`: the id list at `:28`.
3. `ui/shell/src/state/themePackLazy.test.ts`: `:22-25` (`toHaveLength(9)` becomes 10; `[0]` is still `night`, `[1]` still `shapes`).
4. `ui/shell/src/pages/themes/themes.ui.test.ts`: `:54-55` (10 becomes 11).
5. `ui/shell/src/state/packLayout.test.ts`: `:74-77` (add `mist: "full"` to the exact map).

**Do not change** `settings.live.test.ts:165-175` (Mist does not go in its "no" list). Check, without editing, that the tests that cover every built-in pack pass on Mist unchanged: `backdrop.test.ts`, `packStyle.test.ts:134`, `packTextContrast.test.ts`, `controlsContrast.test.ts`, `glassScrim.test.ts`, `ui/shell/src/state/accentText.test.ts`, `ui/shell/src/state/accentMark.test.ts`, `themePack.test.ts:316-327` (the contrast-more computation), and `apps/terminal/test/pack-ground.test.ts:36-50` (ground bounds). If one fails on Mist, change `theme.json` (M1's file) and, **in the same commit**, spec §8, §8.1, the §3.3 compiled block and S1's Z6 fixture, then re-run M1's test. Never relax an existing test.

**Verify:** `pnpm --filter @mini/shell test` (whole suite), `pnpm --filter @mini/shell typecheck`, `pnpm --filter @mini/terminal test` if the package name exists (otherwise run that test file by path), and `pnpm --filter @mini/shell exec vitest run src/state/lookZero.test.ts`.

**Done when:** the whole shell **vitest** suite is green and the Z2 golden is unchanged (the nine themes and Dusk are exactly as before). `pnpm --filter @mini/shell test:browser` is **red** after M2 alone, because `themes.browser.mjs` still expects ten packs; that is why M3 follows at once and M2 and M3 are committed and merged together. `pnpm lint:biome` and `pnpm lint:style` show no count above baseline.

### M3: the browser gate counts eleven

**One merge unit with M2** (never merged alone). **Depends on:** M2. **Files (1):** `ui/shell/src/pages/themes/themes.browser.mjs`: `:142` `packs.length === 10` becomes `=== 11`, and the comment at `:85`.

**Verify:** `pnpm --filter @mini/shell test:browser`. **Done when:** green.

### C1: the classic sidebar and top bar read the look

**Depends on:** M3 (so `test:browser` is green again before this phase starts). **Files (4):**

1. `ui/shell/src/sidebar.css`
2. `ui/shell/src/styles.css`
3. `ui/shell/src/sidebarLook.test.ts` (new)
4. `ui/shell/src/frame/continuity.ui.test.ts` (existing): its `sidebar selection pills` test reads `.sb-item.sel` as text and asserts `background: var(--sb-sel)` (`:62-63`), which the hook below changes to `var(--c-row-sel-c, var(--sb-sel))`. Change that one assertion to `expect(rowSel).toContain("background: var(--c-row-sel-c, var(--sb-sel))")`. Leave the `box-shadow: var(--sb-selshadow)` assertion and the whole `.app-btn.sb-pin[aria-pressed="true"]` block (`:65-67`) as they are: neither rule is hooked. No other change to that file. (Checked against the tree: this is the only shell test that reads the text of a rule C1 changes. `density.ui.test.ts` reads only the `min-height` of `.sb-item` and `.search-pill`, and `shellLive.ui.test.ts:352` reads only `.tb-layouts { display: none; }`. The engineer greps `ui/shell/src` and `tools` for the selectors named below before finishing and reports any further hit.)

**Changes:** the rows of §6, hooking **the rules, not the variables** (`--sb-fill` and `--sb-sel` also colour the pinned apps, app buttons, piles and the rail, which are not list rows). Verify the line numbers by the rule text:
- `.sb-item` radius (`sidebar.css:117`): `var(--c-row-r, 7px)`.
- `.sb-item:hover` (`:118`): `background: var(--c-row-hov-c, var(--sb-fill))`.
- `.sb-item.sel` (`:119`): `background: var(--c-row-sel-c, var(--sb-sel))`.
- The inactive-window rule (`:549`): take `.sb-item.sel` out of the shared selector list and add straight after it `html.mini-inactive .sidebar .sb-item.sel { background: color-mix(in srgb, var(--c-row-sel-c, var(--sb-sel)) var(--inactive-sel, 55%), transparent) }`, the same specificity (0,4,1); the shared rule keeps its other selectors and declarations.
- `.search-pill` radius (`:91`): `var(--c-field-r, 9px)`.
- `styles.css:59`: `.tb-layouts .ib[data-on="1"], .tb-layouts .lp-btn[aria-expanded="true"]` background `var(--c-tab-sel-c, var(--sel))`, and the hover rule at `:61`, which keeps its own `background`, the same.
Do not edit `--sb-fill` or `--sb-sel` in the light and dark blocks (`:14`, `:19`, `:49`, `:55`).

**Tests (`sidebarLook.test.ts`):** each hook has the fallback in §6; the file contains no other `--c-` read; the removed-fallback CSS equals the CSS at HEAD **except** the split of `:549`, which the test handles explicitly: after restoring fallbacks, merging the split rule's selector back into the shared list must reproduce the original rule text (so the two rules are asserted to reduce to the original), and the existing sidebar browser gates (`row-tab`, `rail-fit`) keep passing; `--sb-fill` and `--sb-sel` declarations are unchanged and the pinned-app, app-button, pile and rail rules contain no `--c-`; `lint:style` counts for the two files do not rise.

**Verify:** `pnpm --filter @mini/shell exec vitest run src/sidebarLook.test.ts src/frame/continuity.ui.test.ts`, `pnpm --filter @mini/shell test:browser`, `pnpm lint:style`, `pnpm lint:biome`.

**Done when:** green; the `sidebar` and `topband` browser gates pass unchanged.

---

## 7. Integration

### X1: end to end

**Depends on:** S2, K4, H3, M3, C1. **Files (4):**

1. `ui/shell/src/lookEndToEnd.test.ts` (new): the shell compiles Mist with `lookMessages` and the SDK's `applyPack` and `applyLook` consume the result in a stub root; the variables and `data-look` on the root equal `compileLook` of Mist for the same accent; changing the accent changes exactly the four `$accent` variables; contrast-more clears everything; leaving it restores.
2. `ui/shell/src/lookGallery.browser.mjs` (new; the name is neutral on purpose, so that neither the path nor the `package.json` entry carries the Mist literal that Z7 scans for; the file itself is skipped by Z7 as a `*.browser.mjs` test): in Chrome, apply Mist (light and dark) on the kit gallery and assert computed styles: segmented track and thumb radius `999px`, thumb background white (light), tab pill radius, check box radius `50%` and dashed border, field radius `34px` and a box-shadow containing the ring, selected row background `#eeeeee` (light; `#282828` in dark) and its tile white, hover row background `#f2f2f2` (light; `#222222` dark), chip box-shadow non-`none`; with `data-contrast="more"` every one of those equals the default look's value; with forced colours emulated (`Emulation.setEmulatedMedia forced-colors: active`) no additive rule applies (`border-radius` of the check is the default, and the hooked radius slots still apply, §4.4). **Boxes:** the check and radio `.box` keep their size (default 16×16, coarse pointer 20×20) checked and unchecked, light and dark, fine and coarse pointer, under forced colours and under contrast-more (A9). **Inert fixtures:** a plain `div` with `data-tone="accent"` and a plain element styled like a group, with Mist on, are unthemed (§10 item 16), while a kit `Tile tone="accent"` and `Group` are themed. **Textarea:** a `textarea.inp` with a one-class consumer rule setting its radius draws the clamp (`min(34px, 16px)` = 16px) while a single-line `.inp` draws the field radius; with a look that sets `field.radius` and no mark (so `data-look=""`) the textarea is still clamped to 16px.
3. `ui/shell/package.json`: add `src/lookGallery.browser.mjs` to `test:browser`.
4. `docs/CONTRACT.md` (§5, the `pack {tokens, layout?}` paragraph at about `:1127`): the wire contract is documented once the code that sends and reads it exists. The heading becomes `pack {tokens, layout?, look?}`; add that `look` is `{c, m}` (`c` maps a look variable name without the `--c-` prefix to a value, `m` is the mark list), is sent only when the compiled look is not empty and the app's effective contrast is not "more", and rides the 1-shot `init` as `packLook`, like the other `init` fields; that the SDK (`parseLook`) keeps only the 37 names in `LOOK_PROPS` and values of the exact grammar of the spec's §4.2, writes them as `--c-<name>` on the document root with `data-look` (the marks joined by a space, present with an empty value when there are variables and no marks), and removes both under contrast-more and when a `pack` message carries no `look`; that older SDKs ignore the key; and that `mb` (the boot parameter) carries `c` and `m` beside `d` and `t`. No other paragraph changes. (S1 and S2 add the types and code; no earlier phase has room for this file, and X1 has 3 of 5.)

**Verify:** `pnpm --filter @mini/shell exec vitest run src/lookEndToEnd.test.ts`; `pnpm --filter @mini/shell test:browser`; `pnpm lint:biome`.

**Done when:** green.

---

## 8. Adoption track

### A0: the adoption checker

**Depends on:** P0, S1 and K1b (K1b creates `ui/kit/src/testing/lookHooks.ts`, which A0's test reads; the checker reads the slot names from `sdk/js/src/themeLook.ts` by regular expression, with no TypeScript loader, so S1 must have written it with `variable: "name"` or `variable: null` on one line per row). **Files (4):**

1. `tools/check-look-adoption.mjs` (new)
2. `tools/look-adoption-fills.mjs` (new): data and helpers shared by the checker and its tests: `FILL_FALLBACKS`, the kit token each fill variable falls back to (`seg-c` `var(--fill2)`, `thumb-c` `var(--raised)`, `row-hov-c` `var(--hover)`, `row-sel-c` `var(--sel)`, `tile-c` `var(--raised)`, `badge-c` `var(--fill2)`, `chip-c` `var(--fill2)`, `btn-c` `var(--pill)`, `card-c` `var(--raised)`, `group-c` `var(--fill)`, the "Today" column of §2.1), and the property family each suffix may appear in.
3. `tools/check-look-adoption.test.mjs` (new)
4. `package.json` (root): `"check:look-adoption": "node tools/check-look-adoption.mjs"`

**Behaviour.** `node tools/check-look-adoption.mjs <file> …`: for each file, read the merge-base version with `git show $(git merge-base HEAD origin/main):<file>`; reduce the current file (`var(--c-NAME, FALLBACK)` becomes `FALLBACK`, balanced parentheses) and normalise both (comments out, whitespace collapsed); require equality (the zero-change proof for that file); require every `--c-NAME` to be a `variable` of `LOOK_SLOTS` (read by regular expression from `sdk/js/src/themeLook.ts`, no TypeScript loader); require the suffix to match the property (`-r` only in `border-radius`-family properties, `-sh` only in `box-shadow`, `-c` only in `background`, `-wt` only in `font-weight`). It also enforces the decision procedure of spec §7.1 and §7.2 where a machine can: **radius**, the hooked fallback is exactly one literal length (a multi-value radius such as `0 14px 14px 0` fails, and so does `50%`); **fill**, a `-c` hook's fallback must be exactly the `FILL_FALLBACKS` token for that variable; **exclusion**, no hook inside a rule whose selector contains `:focus` or `:focus-visible`, inside `@keyframes`, or inside a `@media (forced-colors` block, and no `-sh` fallback containing `currentcolor`, `canvas`, `canvastext` or a focus-ring token; **shadow**, a `-sh` fallback may not mix a hairline ring layer (`… 1px var(--hair…)`) with a second layer (left whole). **Twins:** if a rule's `:hover`, `.dark` or `[data-theme]` twin (same selector stem) is in the file and one twin is hooked, all twins of the same property must be. Exit 1 with the file, the rule and the first differing declaration on failure. Without arguments it checks every `apps/*` stylesheet.

**As built (read this over the paragraph above where they differ).** The checker has three modes: full (every rule), `--structure` (every rule except the merge-base proof; needs no history; the browser gate and CI run it) and `--report` (for each stylesheet the radius, shadow and fill declarations an app could still hook, upper bounds, plus a **half** column that counts controls reading a fill but not the radius or shadow that goes with it). `LOOK_ADOPTION_BASE` overrides the base commit. Its rules are: 1 slots (a `--c-NAME` must be a `variable` of `LOOK_SLOTS` and its suffix must match the property); 2 exclusions (focus, `@keyframes`, forced colours, `currentcolor` and focus-ring shadows); 3 twins (same-stem `:hover`, `.dark`, `[data-theme]` rules hook together; a rest `background` of `transparent`, `none` or `inherit` is a reset and exempt); 4 zero change against the merge-base, for each hooked declaration and per selector part so a split rule proves (not in `--structure`); 5 chip edge (a rule hooking `--c-chip-c` writes `box-shadow: var(--c-chip-sh, none)`, its own shadow, or `box-shadow: none` on a toned or pressed variant); 6 pairs (`--c-row-sel-c` and `--c-row-hov-c` need `--c-row-r` on the same element, **strict**, as is every other pair of the table (card, tile, group, button, segmented, thumb, badge, chip radius); the "half" column of `--report` counts only pairs marked `strict: false`, none today). A radius fallback is one literal length or one kit radius token (`--r-2xs` to `--r-3xl`) or a token the same stylesheet declares from those (a chip may also use `var(--r-pill)`), and a field on a growable box takes the clamp form `min(var(--c-field-r, X), 16px)`. Not "exactly one literal length" as the paragraph above says.

**Tests (`tools/check-look-adoption.test.mjs`, run by `pnpm test:tools`):** an unchanged file passes; a correctly adopted file passes; a changed fallback fails; an unknown `--c-foo-r` fails; `-r` used in `box-shadow` fails; a file that changed some other declaration fails; each new check has a **failing fixture** (an inline CSS string) and a passing one: multi-value radius, `50%`, a fill with the wrong token, a hook in a `:focus-visible` rule, a ring-plus-layer shadow, an un-hooked twin; **cross-checks (these need S1 and K1b):** `FILL_FALLBACKS` keys are a subset of the `variable` column of `LOOK_SLOTS`, and the 37 names in `ui/kit/src/testing/lookHooks.ts` (`LOOK_VARIABLES`, read by regular expression) equal the `variable` column of `LOOK_SLOTS` exactly (the kit cannot import the SDK, so this is where the two are tied). **Z7** (same test file): scan `git ls-files ui sdk apps tools`, limited to `.ts .tsx .css .mjs .js .json`, skipping `*.test.*`, `*.browser.mjs` and `ui/shell/src/themes/mist/`, for `\bmist\b` case-insensitively; allow-list exactly two files by path **and** line pattern, `ui/shell/src/pages/themes/themesModel.ts` (the `PACK_IDEAS.mist` entry) and `ui/shell/src/state/themePack.ts` (the Mist import and its `BUILTIN_FILES` entry); a line in an allow-listed file that mentions Mist and does not match that file's line pattern fails; **a stale entry fails**: an allow-listed file with no matching line fails the test, but only from the phase that writes the line (the `themesModel.ts` entry is required once `ui/shell/src/themes/mist/theme.json` exists, from M1; the `themePack.ts` entry once `themePack.ts` imports it, from M2), so A0 is green before Mist exists; unit cases: `mistake` passes, `id === "mist"` fails, an unlisted file containing `Mist` fails, the same text in a `*.browser.mjs` file is skipped, and in a `.json` file (such as a `package.json` entry) it fails.

**Verify:** `node --test tools/check-look-adoption.test.mjs` and `pnpm test:tools`; `pnpm lint:biome` (`.mjs` files are linted).

### B1 to B6: convert the stylesheets (parallel after K4 and A0)

**Count.** At `a0354c4bd` there were **35** top-level stylesheets under `apps/*`, **30** with a literal radius or shadow, converted in six batches of five. The checker now reads **39** stylesheets (sectional and nested ones included), all of which pass; `node tools/check-look-adoption.mjs --report` on this branch lists 369 radius, 315 shadow and 293 fill declarations an app could still hook, in 34 of the 39, as upper bounds. The earlier claim that five stylesheets have nothing to convert is withdrawn: only `apps/builder/src/stage.css` and `apps/portal/src/stage.css` carry no hook and have nothing left in `--report`; the other three listed there (`moldable/src/styles.css`, `moldable/src/ui/surfaces.css`, `portal/src/sections/messages.css`) were converted in part. Each batch is one phase of five files, disjoint from the others, so all six may run at once.

| Batch | Files |
|---|---|
| **B1** | `apps/agent/src/ui/agent.css`, `apps/agent/src/ui/bots/bot-studio.css`, `apps/agent/src/ui/look.css`, `apps/agent/src/ui/stream/stream.css`, `apps/browser/src/ui/styles.css` |
| **B2** | `apps/dashboard/src/styles.css`, `apps/teamboard/src/styles.css`, `apps/portal/src/portal.css`, `apps/portal/src/sections/floor.css`, `apps/reader/src/styles.css` |
| **B3** | `apps/remote/src/styles.css`, `apps/vault/src/styles.css`, `apps/builder/src/styles.css`, `apps/builder/src/studio.css`, `apps/island/src/styles.css` |
| **B4** | `apps/recipes/src/ui/styles.css`, `apps/voice/src/styles.css`, `apps/capital/src/styles.css`, `apps/notes/src/styles.css`, `apps/sysmon/src/styles.css` |
| **B5** | `apps/terminal/src/styles.css`, `apps/files/src/styles.css`, `apps/focus/src/styles.css`, `apps/browser-chromium/src/runtime.css`, `apps/browser-chromium/src/styles.css` |
| **B6** | `apps/checkin/src/styles.css`, `apps/editor/src/styles.css`, `apps/schedule/src/styles.css`, `apps/canvas/src/styles.css`, `apps/creative/src/styles.css` |

**Procedure for each file in a batch**

- [ ] List every candidate declaration: `grep -nE 'border-radius|box-shadow|background' <file>` (fills too, because a fill is adopted when it is exactly a kit token of the §2.1 "Today" column).
- [ ] For each, apply the **decision procedure of spec §7.1** (six steps, including "all or none" for twins) and leave alone what §7.2 lists. Keep the literal as the fallback. Change nothing else in the file.
- [ ] Write the batch **ledger** in the pull request description: one line per file with the number of declarations converted, and one line per declaration left whole with the step or §7.2 bullet that excluded it (multi-value radius, mixed list, focus ring, swatch, twin held back, not one of the 14 components). A file with no line is not done.
- [ ] Run `node tools/check-look-adoption.mjs <the five files>` (must pass), then `pnpm lint:style` (the only failure is still `look.css`'s baseline absence; no other file listed; counts for the five files at or below baseline) and `pnpm lint:biome`.
- [ ] Run the app's own tests if the package has any: `pnpm --filter <package> test` for each package a batch touches (`@mini/agent`, `@mini/browser`, …; the package name is the `name` in the app's `package.json`). Note: a stylesheet change that restores to its old literal cannot change a unit test, so a failure means a mistake in the edit.

**B1 note:** `apps/agent/src/ui/look.css` is the file that makes `lint:style` fail on base (not in the baseline). Converting it lowers its counts; it still fails (budget zero). That is the baseline failure and is not new.

**Done when (per batch):** the checker passes for all five files; the ledger covers every file in the batch and every excluded declaration has a reason; `pnpm lint:style` is no worse than baseline; the touched packages' tests and typecheck pass. (Adoption is partial by design, spec §10 item 13: a short ledger line is a valid result.)

### L1: lock the gain in

**Depends on:** B1 to B6. **Files (1):** `tools/lint-style-baseline.json`.

- [ ] Run `pnpm lint:style --update`. It rewrites the baseline from the current scan and refuses when any count is above its budget. Because `apps/agent/src/ui/look.css` is not in the baseline it is a "raise" and the tool will refuse. **If it refuses only for that file, do nothing and report it: do not use `--allow-raise`.** The gains stay unlocked, and a count below its baseline still passes. Only if the owner has already added `look.css` to the baseline (on main) will `--update` succeed; then commit the one-file diff and read it to confirm every number only fell.

---

## 9. Full final verification

Run in this order from the worktree root. Every line must match its stated result.

| # | Command | Must be true |
|---|---|---|
| 1 | `pnpm check:case` | same result as the baseline recorded in §0 |
| 2 | `pnpm typecheck` | passes in every package |
| 3 | `pnpm --filter @mini/sdk test` | all pass; at least the baseline count recorded in §0 (1645 were supplied) plus the new tests |
| 4 | `pnpm --filter @mini/kit test` | all pass; at least the recorded baseline (1003 were supplied) plus the new tests |
| 5 | `pnpm --filter @mini/shell test` | all pass; at least the recorded baseline (8882 were supplied) plus the new tests |
| 6 | `pnpm lint:style` | exits 1 only for `apps/agent/src/ui/look.css` (counts at or below the baseline's figures); no other file listed; totals only fell or stayed |
| 7 | `pnpm test:tools` | same result as recorded in §0, plus the new `check-look-adoption` tests pass |
| 8 | `pnpm test` | same pass/fail set as base, plus the new tests |
| 9 | `pnpm build` | same result as recorded in §0 |
| 10 | `pnpm lint` | exits 1 with exactly the five over-baseline rules and no figure higher than in §0. A count **below** baseline also exits 1 ("lock the improvement in"); report it and do not run `--update` (it refuses while a rule is over baseline). The test is "nothing rises, nothing new appears" |
| 10b | `pnpm lint:biome` | no count above its §0 baseline (`lint-ratchet.mjs --biome-only`); this is the per-phase check |
| 11 | `pnpm test:browser` (Chrome) | passes: includes `lookZero.browser.mjs` (no difference from the merge-base kit for the default look and the nine themes, and its three mutation checks fail as they must), `themes.browser.mjs` (11 packs: the nine, Dusk and Mist), `lookGallery.browser.mjs` |
| 12 | `node tools/check-look-adoption.mjs` | exits 0 for all 30 converted stylesheets |
| 13 | `git diff --stat origin/main` | only files named in this plan; `lookGolden.json` files unchanged since P0 |

Items 6, 10 and 10b are compared against the **base** tree's output, not against zero. The author of this plan ran none of these commands.

---

## 10. Spec cross-check list for the final review

- [ ] Every row of §2.1 has a hook or gated rule in the kit and a test naming it (K1, K2, K3, K4: `components.look.test.tsx`, `lookHooks.test.ts`, `lookGated.test.ts`); the 37 names in `ui/kit/src/testing/lookHooks.ts` (K1b) equal the `variable` column of `LOOK_SLOTS` (A0).
- [ ] The author-facing slot table in `ui/mock/THEME-FORMAT.md` equals `LOOK_SLOTS` (`themeFormatDoc.test.ts`, M1).
- [ ] Every error text in §1 appears in `themePack.look.test.ts`.
- [ ] Every rule Z1 to Z7 and A1 to A12 in §9 of the spec has its named test and the test exists.
- [ ] The Mist file in the repo is byte-identical to §8 of the spec.
- [ ] Z7, word for word as in the spec: `git ls-files ui sdk apps tools`, limited to `.ts .tsx .css .mjs .js .json`, skipping `*.test.*`, `*.browser.mjs` and `ui/shell/src/themes/mist/`, has no case-insensitive `\bmist\b` match except the two allow-listed lines (`themesModel.ts` `PACK_IDEAS.mist`; `themePack.ts` import and `BUILTIN_FILES` entry); `tools/check-look-adoption.test.mjs` holds the test.
- [ ] `docs/CONTRACT.md` §5 documents `look` and `packLook` (X1, file 4).
- [ ] The browser gate (`pnpm test:browser`) includes `lookZero.browser.mjs` and `lookGallery.browser.mjs`, and M2 and M3 were merged as one unit.
