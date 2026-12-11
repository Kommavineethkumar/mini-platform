# Main theme, Project 1: Controls Respond — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every kit control eases between rest, hover, press, selected and disabled; controls of one kind share one radius, one disabled opacity and one press scale; icon-only controls get a kit tooltip.

**Architecture:** State styling that lives in inline styles or in `background-image` / `filter` swaps moves into class rules that use `background-color` mixes, which the browser can interpolate on the existing duration tokens. Literal radii, opacities and press scales become tokens. A source-reading test per rule family pins the result, and the reduced-motion guard is widened first so nothing new can skip its reduced form.

**Tech Stack:** Preact + TypeScript (`@mini/kit` in `ui/kit`, `@mini/shell` in `ui/shell`), plain CSS with custom properties, Vitest, the Rust host (`mini serve --dev`) for the live look, `tools/visual-gate`.

**Spec:** `docs/superpowers/specs/2026-12-11-main-theme-refinement-design.md` (sections 6, 7 and 9). Read it before any task.

## Global Constraints

- Durations stay on the ladder: `--dur-fast` 70 ms, `--dur-base` 100 ms, `--dur-layout` 140 ms, `--dur-enter` 170 ms, `--dur-slow` 240 ms; press `--t-press` 90 ms, release `--t-release`. No new duration token, no literal duration.
- Animate `transform`, `opacity` and colours only. No blur, no `height`/`width` transition, no `background-image` or `filter` for a hover or press state.
- No change to colours at rest, layout, control sizes, hit areas or focus rings.
- Every rule whose transition moves something has both reduced forms: `:root[data-motion="reduced"] <sel>` and `:root:not([data-motion="full"]) <sel>`.
- Reach (spec D9): `ui/kit/src` and `ui/shell/src`, CSS and kit inline styles. Do not edit `apps/*` or `packages/*`; count their literals and list them in Task 11.
- At most 5 files per commit. Node commands are scoped: `pnpm --filter @mini/kit <script>`, `pnpm --filter @mini/shell <script>`.
- Rust is not edited. `cargo` is used only to build the host for looking at the result.
- An existing test that pins old behaviour is changed only in the task that changes that behaviour, and the commit message says which assertion changed and why.

## Phase Gate (run at the end of every task from Task 2 on)

1. `pnpm --filter @mini/kit test && pnpm --filter @mini/shell test` — all pass.
2. `pnpm typecheck && pnpm lint && pnpm lint:style` — no failure that is not in the Task 1 baseline list.
3. Visual gate and browser suites with the commands recorded in Task 1; changed baselines are listed in the task's notes file with before/after images, then regenerated.
4. Kit gallery (`/lab/kit/index.html?theme=light` and `?theme=dark`) screenshots of the changed control, forced into hover, press, selected and disabled, before and after.
5. Motion lab (`/lab/motion/index.html?motion=reduced` and `?motion=off`): the changed control does not travel.
6. Host look (spec V4): rebuild the UI, run the host from this branch, exercise the changed control in the real shell in light and dark, save screenshots (and a recording where the change is motion) under `docs/superpowers/specs/shots/main-theme-p1/<task>/`. If the host cannot be run, the notes say "not confirmed in host" and why.
7. Append a section to `docs/superpowers/plans/2026-12-11-main-theme-p1-notes.md`: what changed, gate results, baselines changed, host look result, anything left.
8. Commit.

## Review Focus

- **Touch and coarse pointers.** A tap must not leave a control looking hovered, and must not open a tooltip. (Test in Task 10; hover rules in Tasks 3 to 6 are checked on the phone shell lab in the gate.)
- **Forced colours and Increase Contrast.** With author background colours removed, a switch that is on must still differ from one that is off, and a checked box from an unchecked one. (Tests in Tasks 3 and 4.)
- **Disabled controls.** No hover, no press, no kit tooltip; the OS `title` stays so the person can still learn what the control is. (Tests in Tasks 3, 4 and 10.)
- **Keyboard.** Space and Enter show the press; focus-visible opens the tooltip at once; Escape closes the tooltip and still reaches whatever is behind it. (Test in Task 10.)
- **Fast pointer travel and unmount.** Crossing a row of icon buttons shows one tooltip at a time and leaves none behind when a control unmounts while its tooltip is open. (Test in Task 10.)

---

### Task 1: Baseline, research files and a running host

**Files:**
- Create: `docs/superpowers/plans/2026-12-11-main-theme-p1-notes.md`
- Create: `docs/design/design-system/research/main-theme/` (copies of `synthesis.md`, `mini-controls.md`, `mini-tokens.md`, `mini-motion.md`, `mini-chrome.md`, `mini-guardrails.md`, `mini-live.md` from the session scratchpad `out/` folder)

**Produces:** the notes file with (a) the baseline failure list, (b) the exact visual-gate and browser-suite commands, (c) the host URL and the lab URL later tasks use.

- [ ] **Step 1:** `pnpm install` at the worktree root. Expected: exits 0.
- [ ] **Step 2:** Run `pnpm typecheck`, `pnpm lint`, `pnpm lint:style`, `pnpm --filter @mini/kit test`, `pnpm --filter @mini/shell test`, each to a file under the scratchpad. Record every failure, verbatim first line, under "Baseline failures" in the notes. The research reported `pnpm lint:style` failing for `apps/agent/src/ui/look.css`; confirm or strike it.
- [ ] **Step 3:** Copy the seven research files into `docs/design/design-system/research/main-theme/`.
- [ ] **Step 4:** Build and start the host on its own port and profile so it cannot collide with another running Mini:

```sh
scripts/build.sh --debug
target/debug/mini serve --dev --port 7431 --profile "$SCRATCH/p1-profile"
```

Expected: the shell loads at `http://127.0.0.1:7431`. Take one light and one dark screenshot of the frame with panes whose apps start (not "could not start") and save them under `docs/superpowers/specs/shots/main-theme-p1/task-01/`. If the build or the host fails, record the error and the missing prerequisite in the notes; later tasks then mark the host look "not confirmed in host".
- [ ] **Step 5:** Start the lab: in `ui/shell`, `node node_modules/vite/bin/vite.js --port 5183 --strictPort --host 127.0.0.1`. Expected: `http://127.0.0.1:5183/lab/kit/index.html?theme=light` renders the gallery.
- [ ] **Step 6:** Read `tools/visual-gate/README.md` and the `test:browser` script in `ui/shell/package.json`. Write into the notes the exact commands to run the gate's `default-grid` pass against the host from Step 4, to list changed states, and to regenerate baselines. Run the gate once on unchanged code and record its result as the baseline.
- [ ] **Step 7:** Commit the notes and the research copies: `docs: main theme P1 — baseline, research files, gate commands`.

---

### Task 2: Reduced-motion guard covers kit parts and shell CSS

**Files:**
- Create: `ui/kit/src/kitMotion.scan.ts`
- Modify: `ui/kit/src/kitMotion.test.ts`
- Create: `ui/shell/src/shellMotion.test.ts`

**Interfaces — Produces:**

```ts
// ui/kit/src/kitMotion.scan.ts (test support; not exported from the kit's index)
export interface CssFile { f: string; text: string }            // f = path relative to the scanned root, comments stripped
export function readCssTree(root: string): CssFile[]            // every *.css under root, recursive, skipping node_modules
export function movingSelectors(files: CssFile[]): { f: string; sel: string }[]
export function missingReduced(files: CssFile[], form: "own" | "system"): string[]   // "<f>: <sel>", sorted
```

`movingSelectors` and `missingReduced` carry today's logic from `kitMotion.test.ts` lines 15 to 49 unchanged (the `MOVES` set, `FORM_A`, `FORM_B`, `:is()` expansion); `"own"` is `FORM_A`, `"system"` is `FORM_B`.

- [ ] **Step 1:** Write the failing tests. In `kitMotion.test.ts`, replace the top-level-only read with `readCssTree(dir)` and assert against an allowlist:

```ts
const KNOWN_GAPS: string[] = [];   // "<file>: <selector>" — may only shrink
for (const form of ["own", "system"] as const)
  it(`every moving rule in the kit, parts included, has a reduced entry (${form})`, () => {
    expect(missingReduced(files, form)).toEqual(KNOWN_GAPS);
  });
it("the scan reaches parts/", () => {
  expect(files.some((x) => x.f.startsWith("parts/"))).toBe(true);
});
```

`shellMotion.test.ts` does the same over `ui/shell/src` with its own `KNOWN_GAPS`, plus `expect(movingSelectors(files).length).toBeGreaterThan(10)`. The four existing `it` blocks in `kitMotion.test.ts` keep their assertions.
- [ ] **Step 2:** Run `pnpm --filter @mini/kit test kitMotion` and `pnpm --filter @mini/shell test shellMotion`. Expected: FAIL (module not found).
- [ ] **Step 3:** Implement `kitMotion.scan.ts`. The shell test imports it by relative path, as `popups.audit.test.ts` reaches kit sources; if the shell's typecheck rejects that, expose it through a kit subpath export instead.
- [ ] **Step 4:** Run both tests. Whatever each newly reports goes into that test's `KNOWN_GAPS`, sorted, each entry followed by a comment naming the task that will fix it (a file edited in Tasks 3 to 10) or `follow-up`. Expected after that: PASS, and the allowlist equality means a fixed or a new gap both fail the test.
- [ ] **Step 5:** Phase Gate steps 1, 2, 7, 8. Commit: `test: reduced-motion guard reads kit parts and shell CSS`.

---

### Task 3: Switch states are class rules that ease

**Files:**
- Modify: `ui/kit/src/components.tsx:84-91` (`Toggle`)
- Modify: `ui/kit/src/tokens.css` (rules at 514, 520-532, and the forced-colours and increased-contrast switch rules)
- Create: `ui/kit/src/switch.test.tsx`

**Interfaces — Produces:** `Toggle` keeps its signature. Markup: `<button role="switch" class="mini-switch" aria-checked>` with a child `<span class="thumb">`, no `style` attribute on either.

- [ ] **Step 1:** Write the failing test `switch.test.tsx`:

```tsx
it("Toggle carries no inline styles; its look is the .mini-switch rules", () => {
  const { container } = mount(<Toggle on label="Wi-Fi" />);
  const b = container.querySelector('[role="switch"]')!;
  expect(b.getAttribute("style")).toBeNull();
  expect(b.querySelector(".thumb")!.getAttribute("style")).toBeNull();
  expect(b.getAttribute("aria-checked")).toBe("true");
});
it("a disabled Toggle is disabled on the element, not by opacity inline", () => {
  const b = mount(<Toggle on={false} label="x" disabled />).container.querySelector("button")!;
  expect(b.disabled).toBe(true);
});
describe("switch rules in tokens.css", () => {
  const rules = switchRules();   // every rule whose selector contains .mini-switch, comments stripped
  it("no state is a background-image, a filter or !important", () => {
    for (const r of rules) { expect(r.body).not.toMatch(/background-image|filter\s*:|!important/); }
  });
  it("the track eases its colour and the thumb its position", () => {
    expect(body(".mini-switch")).toMatch(/transition:[^;]*background-color var\(--dur-base\) var\(--ease\)/);
    expect(body(".mini-switch .thumb")).toMatch(/transition:[^;]*transform var\(--dur-base\) var\(--ease\)/);
  });
  it("hover and press exist for off and on, and not when disabled", () => {
    for (const s of [".mini-switch:not(:disabled):hover", ".mini-switch:not(:disabled):active",
      '.mini-switch[aria-checked="true"]:not(:disabled):hover', '.mini-switch[aria-checked="true"]:not(:disabled):active'])
      expect(body(s)).toMatch(/background-color\s*:/);
  });
  it("disabled uses the token and the track is a pill", () => {
    expect(body(".mini-switch:disabled")).toMatch(/opacity:\s*var\(--op-disabled\)/);
    expect(body(".mini-switch")).toMatch(/border-radius:\s*var\(--r-pill\)/);
  });
  it("on and off still differ under forced colours", () => {
    expect(forcedColorsBlock()).toMatch(/\.mini-switch\[aria-checked="true"\]/);
  });
});
```

- [ ] **Step 2:** Run `pnpm --filter @mini/kit test switch`. Expected: FAIL on the inline `style`.
- [ ] **Step 3:** Move the look into `tokens.css`. Fixed values: track 30 by 18 px, `content-box`, inset 1 px `--hair` ring, thumb 14 px at 2 px inset, `translateX(12px)` when on, `outline-offset: 2px`. Fills: off `var(--fill2)`, on `var(--ok)`. Off hover `color-mix(in srgb, var(--fill2), var(--ink) 8%)`, off press `… 14%`; on hover `color-mix(in srgb, var(--ok), #000 10%)`, on press `… 20%`. The `.mini-switch` transition must win over the shared `[role="switch"]` transition at line 514. Delete the four `!important` rules and their `biome-ignore` comments. Keep the existing forced-colours and increased-contrast switch rules, pointing at the class.
- [ ] **Step 4:** Run `pnpm --filter @mini/kit test`. Expected: PASS, including `tokens.test.ts`, `contrastMatrix.test.ts` and the Task 2 guard (the thumb's transform transition now needs, and gets, its two reduced entries).
- [ ] **Step 5:** Phase Gate. The before/after gallery shots must show the same rest colours for off and on in light and dark. Commit: `kit: switch states ease (class rules replace inline styles and image swaps)`.

---

### Task 4: Checkbox and radio get hover and press

**Files:**
- Modify: `ui/kit/src/components.tsx:93-116` (`Checkbox`, `Radio`)
- Modify: `ui/kit/src/tokens.css` (new `.mini-check` / `.mini-radio` state rules next to the switch rules), `ui/kit/src/motion.css` only if the tick pop at lines 25-30 selects on inline state
- Create: `ui/kit/src/checkRadio.test.tsx`

**Interfaces — Produces:** signatures unchanged. `.box` carries `data-checked` when checked; the label carries class `disabled` when disabled. The `.box` keeps inline size and layout only; fill and ring are class rules.

- [ ] **Step 1:** Write the failing test:

```tsx
it("the box's fill and ring are not inline", () => {
  const box = mount(<Checkbox checked label="a" />).container.querySelector(".box") as HTMLElement;
  expect(box.style.background).toBe(""); expect(box.style.boxShadow).toBe("");
  expect(box.hasAttribute("data-checked")).toBe(true);
});
it("a disabled checkbox marks its label and uses the token", () => {
  const l = mount(<Checkbox checked={false} label="a" disabled />).container.querySelector("label")!;
  expect(l.classList.contains("disabled")).toBe(true); expect((l as HTMLElement).style.opacity).toBe("");
  expect(body(".mini-check.disabled")).toMatch(/opacity:\s*var\(--op-disabled\)/);
});
it.each([".mini-check", ".mini-radio"])("%s has hover and press for unchecked and checked, off when disabled", (c) => {
  for (const s of [`${c}:not(.disabled):hover .box`, `${c}:not(.disabled):active .box`,
    `${c}:not(.disabled):hover .box[data-checked]`, `${c}:not(.disabled):active .box[data-checked]`])
    expect(body(s)).toMatch(/box-shadow|background-color/);
});
it("checked and unchecked still differ under forced colours", () => {
  expect(forcedColorsBlock()).toMatch(/\.mini-check \.box\[data-checked\]/);
});
```

- [ ] **Step 2:** Run `pnpm --filter @mini/kit test checkRadio`. Expected: FAIL.
- [ ] **Step 3:** Implement. Values: unchecked ring `inset 0 0 0 1.5px var(--hair3)`, hover ring colour `var(--muted)`, press adds `background-color: var(--press)`; checked fill `var(--accent)` with `var(--on-accent)` tick, hover `color-mix(in srgb, var(--accent), #000 8%)`, press `… 16%`. Radio: checked ring `inset 0 0 0 5px var(--accent)`, hover and press mix the ring colour by the same 8% and 16%. Transitions stay `--dur-fast` for the box, `--dur-base` for the radio ring. Add a forced-colours rule if none exists for the box.
- [ ] **Step 4:** Run `pnpm --filter @mini/kit test`. Expected: PASS (the tick pop in `motion.test.ts` / `tick.test.tsx` unchanged).
- [ ] **Step 5:** Phase Gate. Commit: `kit: checkbox and radio hover and press`.

---

### Task 5: Chip and icon-button washes become colours

**Files:**
- Modify: `ui/kit/src/parts/chip.css:35-36`, `ui/kit/src/tokens.css:413` and `:522-523`
- Modify: `ui/kit/src/parts/chip.test.tsx` (the assertions that pin `background-image`, around lines 334-336, in the same commit)
- Create: `ui/kit/src/washes.test.ts`

- [ ] **Step 1:** Write the failing test `washes.test.ts`: over `parts/chip.css` and `tokens.css` with comments stripped, no rule whose selector contains `:hover` or `:active` together with `chip` or `.ib` declares `background-image`; each such rule declares `background-color`; the rest rule of `.mini-chip`, `.chip` and `.ib` lists `background-color` in its `transition`.
- [ ] **Step 2:** Run it. Expected: FAIL naming the five rules.
- [ ] **Step 3:** Implement with `color-mix` on each variant's own fill: hover 8% toward `var(--ink)`, press 14%; for an ink-filled (selected) chip mix toward `var(--ground)` instead so the step is visible. The contrast floor in the comment above `chip.css:35` (hover at least 1.12:1 against rest in every pack, light and dark; press a step further) still holds; keep that comment true and keep the contrast assertions in `chip.test.tsx` passing unchanged. Only the assertions that name `background-image` are rewritten, to the equivalent `background-color` statement.
- [ ] **Step 4:** Run `pnpm --filter @mini/kit test`. Expected: PASS.
- [ ] **Step 5:** Phase Gate, with gallery shots of every chip variant. Commit: `kit: chip and icon-button hover and press ease`.

---

### Task 6: Segments, tabs and rows respond

**Files (5):** `ui/kit/src/tokens.css`, `ui/kit/src/widgets.css`, `ui/kit/src/controls.css`, `ui/kit/src/flow.css`, `ui/kit/src/zoom.css`
- Create: `ui/kit/src/rowStates.test.ts`

- [ ] **Step 1:** Write the failing test. Two tables, each row asserted against the CSS with comments stripped:

```ts
// must declare a transition that includes this property
const EASES: [file: string, selector: string, prop: "background-color" | "color" | "border-color" | "text-decoration-color"][] = [
  ["tokens.css", ".tbl tbody tr td", "background-color"],
  ["tokens.css", "select chevron rule at lines 22-24", "color"],
  ["widgets.css", "button.wv-row", "background-color"],
  ["widgets.css", "the rules at lines 110 and 187", "background-color"],
  ["controls.css", "NumberField step buttons (82-83)", "background-color"],
  ["controls.css", "picker icon (125)", "color"],
  ["flow.css", "ConnectionPill (13-21)", "background-color"],
  ["flow.css", "CodeInput cell (32-33)", "border-color"],
  ["flow.css", "Stepper step (57-63)", "background-color"],
  ["zoom.css", "link (15)", "text-decoration-color"],
];
// must have an :active rule that sets background-color: var(--press)
const PRESSES = [".row", ".tbl tbody tr", "button.wv-row", ".wv-act", ".mini-seg > button", '.mini-tabs [role="tab"]'];
```

The implementer replaces each descriptive selector with the real selector found at that line. A third assertion: the `.mi:hover` rule declares no transition (native menus highlight at once).
- [ ] **Step 2:** Run `pnpm --filter @mini/kit test rowStates`. Expected: FAIL.
- [ ] **Step 3:** Implement. Every added transition is `<prop> var(--dur-fast) var(--ease)`, the form `.row` has at `tokens.css:533`. Segment and tab press is a colour (`var(--press)` on the button under the pointer, not on a selected one); the thumb and bar transforms are untouched. A clickable `Card` and the range thumb get the same colour press where they have a hover today; if they have none, list them in the notes instead.
- [ ] **Step 4:** Run `pnpm --filter @mini/kit test`. Expected: PASS (`flip.test.tsx`, `states.test.ts` unchanged).
- [ ] **Step 5:** Phase Gate; record the motion lab's segmented and tabs in the host look. Commit: `kit: rows, segments and tabs ease on hover and show a press`.

---

### Task 7: One press scale

**Files:** `ui/kit/src/tokens.css` (token beside `--t-press` at line 320; use at 405), `ui/kit/src/tactile.css:13,32,54`, `ui/shell/src/sidebar.css:100`, `ui/kit/src/scales.test.ts` (register the token if the test lists tokens exhaustively)
- Create: `ui/shell/src/pressScale.test.ts`

**Interfaces — Produces:** `--press-scale: .97` on `:root`.

- [ ] **Step 1:** Failing test: across `ui/kit/src` and `ui/shell/src` CSS, every rule whose selector contains `:active` and whose body has `transform: scale(` uses `scale(var(--press-scale))`, except the allowlist `[".sidebar .sb-site:active .sb-site-icon"]` (an icon inside a row, not a control). Keyframes are not scanned. Also `--press-scale` resolves to `.97` in `tokens.css`.
- [ ] **Step 2:** Run. Expected: FAIL listing `tokens.css:405`, `tactile.css:13, 32, 54`, `sidebar.css:100`.
- [ ] **Step 3:** Add the token and use it at those five sites.
- [ ] **Step 4:** Run both packages' tests. Expected: PASS.
- [ ] **Step 5:** Phase Gate. The host look includes a 2x zoom screenshot of a pressed 13 px label button (spec D3). Commit: `kit: one press scale token`.

---

### Task 8: One disabled opacity

**Files:** found by the test; edited in commits of at most 5 files. Includes `ui/kit/src/tokens.css:414` (`.ib.mini-ib:disabled`).
- Create: `ui/shell/src/disabledOpacity.test.ts`

- [ ] **Step 1:** Failing test: across `ui/kit/src` and `ui/shell/src` CSS, every rule whose selector contains `:disabled`, `[disabled]` or `[aria-disabled` and declares `opacity` declares `opacity: var(--op-disabled)`. Across `ui/kit/src/*.tsx`, no `opacity: disabled ?` or `opacity: <ident>Disabled ?` inline expression remains. An allowlist `KEEPS: string[]` holds rules where the dimmed thing is not a control (each with a comment saying what it is); it starts empty.
- [ ] **Step 2:** Run. Expected: FAIL with the full list; paste the list into the notes.
- [ ] **Step 3:** Replace each literal (.35, .4, .45, .5, .55, .7) with `var(--op-disabled)`; inline cases move to a class or `"var(--op-disabled)"`.
- [ ] **Step 4:** Run both packages' tests, then `contrastMatrix` and `packTextContrast` specifically. Expected: PASS. A contrast failure caused by a control going from .5 or .7 down to .4 is not "fixed" by an exception: stop, record it in the notes as an open question, and leave that rule in `KEEPS` with the reason.
- [ ] **Step 5:** Phase Gate. Commit(s): `kit: disabled controls use --op-disabled`.

---

### Task 9: Radius grammar

**Files:** `ui/kit/src/tokens.css:362` (`.btn`), `ui/kit/src/widgets.css:92` (`.wv-row`), `ui/shell/src/sidebar.css:91,117,285`, `ui/shell/src/styles.css` (search pill, palette row), the settings nav stylesheet. Exact selectors: `docs/design/design-system/research/main-theme/mini-chrome.md`, "Inconsistencies" items 1, 8 and 9.
- Create: `ui/shell/src/radiusGrammar.test.ts`

- [ ] **Step 1:** Failing test, one row per kind (spec D6):

```ts
const GRAMMAR: [file: string, selector: string, token: string][] = [
  ["kit/tokens.css", ".btn", "--r-md"],
  ["shell/styles.css", "<search field>", "--r-md"],
  ["shell/sidebar.css", "<sidebar item>", "--r-md"],
  ["shell/…", "<settings nav row>", "--r-md"],
  ["shell/styles.css", "<palette row>", "--r-md"],
  ["kit/widgets.css", ".wv-row", "--r-md"],
  ["shell/sidebar.css", ".sb-pin", "--r-lg"],
  ["shell/sidebar.css", "<app button>", "--r-lg"],
  ["kit/tokens.css", ".mi", "--r-xs"],
];
// each: the rule's border-radius is exactly var(<token>)
```

The implementer fills the bracketed selectors from `mini-chrome.md`. A second assertion: `components.tsx` has no `borderRadius: <number>` left on `Toggle`.
- [ ] **Step 2:** Run. Expected: FAIL for every row except `.mi` if it is already on the token.
- [ ] **Step 3:** Replace the literals. Nothing already on a token changes.
- [ ] **Step 4:** Run both packages' tests (`scales.test.ts`, `density.test.ts`). Expected: PASS.
- [ ] **Step 5:** Phase Gate. Every pack's baselines move here (a pack's radius scale now reaches these rules): list them per pack, check Pearl and Dial by eye in the host, then regenerate. Commit: `kit, shell: buttons, rows and tiles take their radius from the scale`.

---

### Task 10: Kit tooltip

**Files:**
- Create: `ui/kit/src/tooltip.tsx`, `ui/kit/src/tooltip.css`, `ui/kit/src/tooltip.test.tsx`
- Modify: `ui/kit/src/components.tsx:57-60` (`IconButton`), the kit's index export, `ui/shell/src/frame/popups.audit.test.ts`, `ui/shell/lab/kit/main.tsx` (a `[data-shot="tooltip"]` section)

**Interfaces — Produces:**

```ts
export type TooltipMode = "kit" | "native";
export function setTooltipMode(mode: TooltipMode): void;      // default "kit"
export const TOOLTIP_REST_MS = 500;                           // hover rest before it opens
export const TOOLTIP_SKIP_MS = 300;                           // after one closes, the next opens at once
export function useTooltip(opts: { label: string; shortcut?: string; disabled?: boolean }): {
  anchor: { onPointerEnter(e: PointerEvent): void; onPointerLeave(): void; onPointerDown(): void;
            onFocus(e: FocusEvent): void; onBlur(): void; onKeyDown(e: KeyboardEvent): void;
            "aria-describedby"?: string; title?: string };
  tip: ComponentChildren;                                      // render next to the anchor; portals itself
};
```

`IconButton` gains `shortcut?: string` and uses `useTooltip({ label: title ?? label, shortcut, disabled })`. `anchor.title` is the plain label (with the shortcut via `shortcutTitle`) only when the mode is `"native"` or the control is disabled; otherwise absent, so two tooltips never show.

Behaviour decided here:
- Opens `TOOLTIP_REST_MS` after `pointerenter` with `pointerType === "mouse"` or `"pen"`; never for `"touch"`. Opens at once on focus when the element matches `:focus-visible`. Within `TOOLTIP_SKIP_MS` of another tooltip closing, opens at once.
- Closes on pointer leave, pointer down, blur, scroll or resize of the window, and Escape. Escape is not stopped; it continues to whatever is behind.
- One tooltip at a time, module-wide. Unmounting the anchor removes its tooltip.
- Placement: centred below the anchor with a 6 px gap; above when it would leave the viewport; clamped 8 px from the edges. `position: fixed` in the kit's overlay host.
- Look: `--raised` surface, `--hair` ring, `--r-sm`, `--fs-sm`, `--pop-shadow` if it exists else the menu's shadow token; shortcut rendered with the kit's keycap style after the label.
- Motion: `opacity` 0 to 1 over `--dur-fast`; removed without a fade. No transform. No fade at motion levels reduced and off.
- Native pages: while visible it holds occlusion through `useOverlayHold("tooltip")` and stays hidden until `useOverlayReady()`. That is cheap where the desktop lifts overlays (macOS, Linux on X11) and costly where it swaps pages for pictures, so the shell calls `setTooltipMode("native")` on Windows and Linux desktop builds in this project, and `"kit"` on macOS and in the browser. The one call site for that decision is where the shell already reads its platform at start-up.

- [ ] **Step 1:** Write the failing tests in `tooltip.test.tsx` (fake timers):

```tsx
it("opens after the rest, with the label and the shortcut as keycaps");          // 499 ms: absent; 500 ms: role="tooltip", text has label, a kbd holds the formatted shortcut
it("links by aria-describedby and leaves aria-label as the name");
it("opens at once on keyboard focus, not on pointer focus");
it("does not open for a touch pointer");
it("a second control within 300 ms of the first closing opens at once; after that it waits again");
it("closes on pointer leave, pointer down, blur, scroll and Escape; Escape still bubbles");
it("shows one at a time when the pointer crosses three buttons");
it("is removed when its control unmounts while open");
it("a disabled IconButton has a title and never a kit tooltip");
it("native mode: IconButton has title and no kit tooltip; kit mode: no title attribute");
it("has no fade at motion reduced or off");                                      // tooltip.css reduced entries set transition: none
```

Plus, in `popups.audit.test.ts`, the entry for `tooltip.css` in `FIXED` with `holder: kit tooltip.tsx, matches: /useOverlayHold\("tooltip"\)/`.
- [ ] **Step 2:** Run `pnpm --filter @mini/kit test tooltip`. Expected: FAIL (module not found).
- [ ] **Step 3:** Implement `tooltip.tsx` and `tooltip.css`, wire `IconButton`, export from the kit index, add the gallery section, set the mode in the shell.
- [ ] **Step 4:** Run both packages' tests. Existing tests that assert `title` on an `IconButton` are updated in this commit to assert the described-by tooltip instead; `a11y.test.tsx` must pass unchanged.
- [ ] **Step 5:** Phase Gate. Host look: a recording of the pointer crossing the top band's icon buttons and the sidebar's, in light and dark, and one over a pane showing a web page. Whether the tooltip shows correctly above a native page can only be seen in the desktop window; if that window cannot be captured here, the notes say so and name it as the one thing for Vinny to check by hand. Commit: `kit: tooltip for icon-only controls`.

---

### Task 11: Docs, follow-ups and the whole-branch look

**Files:** `docs/design/design-system/motion.md` (line 167 and a tooltip row), `ui/kit/src/tokens.css:308-310` (stale duration comment), `docs/design/design-system/SPEC.md` (radius grammar, disabled and press rules), the notes file.

- [ ] **Step 1:** `motion.md` line 167 now says press scales to `.97` through `--press-scale` on controls that scale, and is a colour on rows, segments, tabs, boxes and switches. Add the tooltip to the building-blocks table with its timings. Correct the duration comment in `tokens.css` to 70/100/140/170/240.
- [ ] **Step 2:** Add the radius grammar table (spec D6), the single disabled opacity and the press rule to `SPEC.md` where its token sections are.
- [ ] **Step 3:** Count literals left outside the reach: `border-radius: <n>px`, disabled `opacity` literals and `scale(.9x)` on `:active` under `apps/` and `packages/`, and remaining `KNOWN_GAPS` / `KEEPS` entries. Write them into the notes under "Follow-up".
- [ ] **Step 4:** Full gate on the branch tip: steps 1 to 3 of the Phase Gate, then a host walk in light and dark covering every control changed in Tasks 3 to 10, with a 60 fps recording of the motion lab at full, reduced and off.
- [ ] **Step 5:** Commit: `docs: press, radius, disabled and tooltip rules; P1 follow-ups`.
