# Vibe teardown for Mini — 2026-12-11

Vibe ("gx", https://vibe.gives, github.com/govijr/vibe) is a ~20 MB Rust app drawn on the GPU with GPUI 0.2, `alacritty_terminal` and `wry`. This report says what Mini can take from it, why it looks fast and smooth in its demos, and what its UI polish consists of.

**How to read it.** Vibe paths are prefixed `vibe:`. Mini paths are repo-relative. Every idea went through two reviewers (one checked Mini, one checked Vibe). Where they corrected the ideator, this report uses the corrected version. "Unverified" means no reviewer confirmed it. Nothing was built or run, and Vibe was not installed.

---

## 1. Verdict

1. **Speed.** Most of Vibe's speed comes from GPUI and a native single process. Mini cannot copy that and should not promise GPU parity. The demo videos are also edited (zooms, caption overlay, jump cuts, one unexplained 15 Hz stretch), so part of the "instant" feel is editing.
2. **What does transfer** is discipline: do nothing when idle, pace streamed text, bound per-frame work, keep hover instant, use one motion curve, lazy-start backends, and measure. Mini already does several of these (parked frames, snapshot-swap occlusion, `activeInterval`, host `fs.watch`, themed boot skeleton).
3. **Biggest real gap in Mini: nothing is measured on the desktop.** There is no first-paint, workspace-switch or cold-app-open number (docs/PARITY.md:480). Do I05 (startup trace) and I06 (marks) before spending on speed work.
4. **Best small wins:** I29 live key hints on palette rows, I32 modifier-click "open beside", I30 real Arrange chords in the shortcut sheet, I66 a per-turn "N files +a −r · Undo" receipt, I51 a terminal "Ask agent" pill plus a bounded `terminal.run`.
5. **Best medium bets:** I20 block-cached markdown (then paced reveal), I45 fs.watch for Editor and Files, I49 an opt-in compact MCP facade, I38 an agent-authoring skill, I47 foreground-process detection.
6. **Big bets:** I39 a real `mini app dev` loop, I21 auto-worktree on folder collision with "Apply", I46 shells that survive quit.
7. **Distribution blocker, not engineering:** I57. The notarisation pipeline already exists in `release.yml`. It needs an Apple Developer account and a fail-fast preflight.
8. **Many "ideas" were already in Mini** (10 of 70 raw ideas; section 7). Several reviewers found the ideator's "Mini today" was wrong. Read section 7 before proposing any of them again.
9. **Do not copy:** Vibe's trust model for extensions, its unvirtualised transcript, its absence of tooltips and focus rings, and its 340 ms overshoot on everything.

---

## 2. Why Vibe looks fast and smooth

### 2.1 What the videos show (measured by frame differencing; no app was run)

| Video | Format | Measured behaviour |
|---|---|---|
| hero.mp4 | 3344×2160, 60 fps CFR, 80 s, 4800 frames, ~2.63 Mbps, 26.4 MB | 1571 of 2399 frames (65%) in 0–40 s are exact duplicates, so the window is fully idle between events. Typing: each character visible on the next frame (1-frame gaps inside bursts). Sidebar flick scroll (5.85–5.98 s): new offset every 1–2 frames, no blank rows. Storage list scroll: 27/27 consecutive changed frames (15.70–16.13 s). Floating-pane drag: 43/43 frames (22.10–22.80 s), text crisp. Agents registry scroll: 30/30 (28.53–29.02 s). Switcher open (13.05–13.18 s): ≤2 frames. Switcher open at ~48.9 s: one frame (YDIF 6.5, 0.0 before and after). Split pane (19.95–20.08 s): 7 changed frames, final width from the first frame. Model dropdown (27.03–27.15 s): 8 frames, no scale or slide. Overview grid fade-in: 7 frames (~120 ms), dim only, no blur. Files/editor tab swap: 8–11 frames (~130–180 ms), no spinner. |
| multi-agent.mp4 | 3484×2160, 30 fps, 43.23 s | Sidebar open: instant cut, 1 frame (00:08.5). New split pane: "Opening conversation…" ~2 frames, blank 1 frame, then content fades in over ~4–5 frames (~130–170 ms), geometry not animated. Floating-pane drag: ~30 frames, no duplicates. |
| workspace-switcher.mp4 | 3456×2160, 30 fps, 27.16 s | Overview to Settings: hard cut then fade-in over ~3–4 frames (~100–130 ms), fully still in ~170 ms. Seven hard cuts (YDIF 53–60) at 4.97, 5.60, 11.80, 12.77, 18.77, 19.63, 25.87 s. |
| extensions.mp4 | 3464×2160, 30 fps, 39.87 s | Panel open: ~3 frames (~100 ms), neighbour text reflows instantly. "Loading simulators…" ~230 ms. A solid white webview flash ~300 ms (9 frames) when Reels loads. Click-to-open is cut out of the footage. |
| customizations.mp4 | 3444×2160, 30 fps, 33.63 s | Every theme preset change is a single-frame repaint (about one preset per second). Popover/list: ~4 frames (~133 ms). Text size 100–160% scales the whole UI. |

**Is the footage edited? Yes.**
- hero: a zoom-out at 2.95–4.65 s; a fixed overlay caption ("fix the failing tests in these files!") over 33.2–39.7 s; single-frame jump cuts at 5.88–6.03, 9.68, 17.77, 18.37 and 20.95–21.3 s; the agent's 9-step run is time-compressed.
- Cuts also appear in all four other videos (e.g. extensions.mp4 at 21.93 s and 22.23 s, where the click to open the panel is removed).
- hero 24.85–25.95 s updates every 4th frame (~15 Hz). The cause (edit, capture stepping or app) is **unverified**. hero 69.15–71.9 s shows the same cadence in the terminal.
- No cursor is visible in any sampled hero frame.
- Real: typing, scroll, drag, the storage scan and the streamed text show continuous 60 fps change at the capture rate. A 30 fps capture cannot show 60/120 Hz behaviour.

**Conflict to note.** Source code says every open/switch uses a 340 ms eased "swing" (`vibe:src/ui/mod.rs:45-72,107`). Footage shows popovers and switchers appearing in 1–2 frames. The overlay path does animate in code (about 23 call sites). The footage may be edited, or the animation may be short on screen. Do not set Mini's motion budget from either alone.

### 2.2 Techniques found in Vibe's source

| Technique | Evidence |
|---|---|
| **Event-driven UI ticker.** One async loop per view sleeps until `wake::poke()` (a bounded(1) channel, so many pokes coalesce). Tick returns the next due time. 16 ms only while text reveals or a terminal selection is dragged; 8 ms floor; 1 s safety net. | `vibe:src/wake.rs:1-22`; `vibe:src/chat/setup.rs:28-41`; `vibe:src/chat/incoming.rs:169,225-230` |
| **No repeating framework animations.** The "working" dot flips opacity 1.0↔0.3 every 700 ms from the tick; caret blinks 530 ms only for 10 s after the last key. Comment: a repeating GPUI animation would redraw the whole window every frame. | `vibe:src/ui/mod.rs:104-115`; `vibe:src/chat/layout.rs:62` |
| **Paced streaming.** Per tick reveal `clamp(backlog/8, 2, 40)` bytes, char-boundary snapped; last 28 bytes drawn in two fade steps; replay sets `shown = len`. | `vibe:src/chat/incoming.rs:96-113`; `vibe:src/engine/updates.rs:147-166` |
| **One turn per page.** Only the active turn renders; a minimap rail navigates. Transcript is not virtualised. | `vibe:src/chat/view.rs:143-145` |
| **Markdown parse cache** keyed by source, 4 MiB cap, cleared when full. | `vibe:src/md.rs:38-59` |
| **Fixed-height virtual lists** (`uniform_list`) for file tree and changes list. Diff rows are mixed 20/26 px, so diffs are *not* virtualised. Fold code/diff >14 lines to 8; cap expansion at 400 (cap value unverified). | `vibe:src/workbench/view.rs:494,733-736`; `vibe:src/chat/model.rs:23-29` |
| **Off-thread work, single-flight.** Git status on the background executor; cadence 2 s / 8 s / 20 s (the exact cadence was **not** found by one reviewer's grep). Images decode off-thread, 40 MB cap, longest side ≤1600 px, BGRA pre-swizzled. | `vibe:src/workbench/panel.rs:453-489,543-570`; `vibe:src/media.rs:34-36,248-275` |
| **Lazy agents.** Restored panes start dormant (`defer_agent`); closed idle panes release the agent. | `vibe:src/chat/panes.rs:420-421`; `vibe:src/chat/setup.rs:68,238` |
| **Hidden webview costs ~nothing** (`set_visible(false)`, OS throttles it). | `vibe:src/browser/navigation.rs:222-236` |
| **Persistence:** one small JSON of ids and layout, diff-checked every 2 s, flushed on quit. Uses plain `std::fs::write` (not atomic). | `vibe:src/shell/persist.rs:65-100`; `vibe:src/app_state.rs:11-19` |
| **Pane layout tween 280 ms**, only when membership changes; drags and resizes are immediate; overshoot clamped to 1.015. | `vibe:src/shell/motion.rs:6-7,31-69,84-126` |
| **Edge fades, not blur.** Top bar 38 px solid + 22 px gradient; bottom 64 px gradient. No backdrop blur anywhere. | `vibe:src/chat/chrome.rs:420-460`; `vibe:src/chat/view.rs:150-152,182-199` |
| **Size.** `Cargo.toml` has **no** `[profile.release]`. Fat LTO and `strip -x` are added only at macOS packaging time. Dependency features are trimmed and the browser is the OS webview. The ~20 MB figure is a marketing claim and was not measured. | `vibe:Cargo.toml`; `vibe:packaging/package.py:352-354` |
| **No perf instrumentation** (no fps counter, no frame-budget constant). Discipline is by convention. | grep of `vibe:src` |

### 2.3 Split: what transfers

**Comes from GPUI / native single process. Does not transfer to Mini:**
- Immediate-mode redraw economics (why timers beat animations there).
- `uniform_list` / `ListState` APIs; retained element-id state.
- Cross-block text selection machinery (DOM gives Mini this for free).
- CoreGraphics window snapshots for switcher cards.
- No JS runtime, no iframe, no postMessage, no HTTP hop per action.
- Zero-cost "hidden view stops drawing" for in-process views.

Not a GPU effect, but not copyable as-is either: the "instant" feel is partly editing (section 2.1).

**Transferable to Mini's webview architecture:**
- Idle means idle: pause loops when hidden or unfocused; stop caret and animation timers after a quiet period (I17, reduced to its valid half).
- Paced text reveal and block-level markdown caching (I20).
- Bounded per-frame work: fold long output, window long lists, `content-visibility` on Files rows (I03; not on thread rows, see the I03 entry below).
- Instant hover and state changes; a small set of motion tokens (I11).
- Adaptive polling owned by the Rust core with single-flight guards (Mini already has `visibleInterval` and `activeInterval`; C03).
- Lazy start of backends and "hide, don't destroy" (Mini has this; I05 item 4 is unverified).
- Edge fades with gradients, not backdrop blur (I08, I16).
- Counting what you do: a latency budget and startup trace (I05, I06).

### 2.4 Where Mini stands today

| Fact | Value | Source |
|---|---|---|
| Warm return to a retained app | 6–9 ms (callback timing) | docs/PERFORMANCE-2026-11-17.md:126-146 |
| Real-input return to Terminal / open Controls / dismiss / drag | 70.8 / 78.6 / 24.6 / 44.2 ms (5 trials, one run, one machine, no baseline) | same |
| Headless start to first API answer (Linux) | 43 ms | docs/PARITY.md:361 |
| Desktop launch to first paint | **Not measured** | docs/PARITY.md:480 |
| Cold app open, workspace switch time | **Not measured** | I05, I34 reviews |
| Window shown | when the shell URL starts loading, not when it has painted | `crates/mini-desktop/src/app.rs:688-695` |
| Parked frames | LRU 6 default, 24 max, 8 pinned | `ui/shell/src/state/frameLru.ts:11-18` |
| Streaming | 120 ms global notify; active run body redraws per token; markdown re-parses the full reply per token | `apps/agent/src/ui/controller.ts:101-102`; `apps/agent/src/ui/markdown.tsx:257-265` |
| Long lists | Chat windows to the latest 30 items after 40; diffs fold; Changes pane pages at 50; no shared virtual list | `apps/agent/src/ui/Chat.tsx:573-590` |
| Memory | whole workload 929.5–1,075.5 MiB (single samples) | perf doc:69-75 |
| Binary | 30,055,776 B local build vs 26,214,400 B gate vs 19,324,864 B on the homepage vs 26,011,392 B on 2026-12-05. Unreconciled; the local build may be unstripped | I59 reviews |

Mini's shell is a Preact DOM UI with each app in a sandboxed iframe; some apps are native child webviews. Overlays above native pages need a snapshot-swap protocol. This is heavier by construction than a GPU surface.

---

## 3. UI polish catalogue

Values are from Vibe source unless marked "video". "Mini today" is from Mini reviewers' reads. "Adopt?" is advice.

| Area | Vibe | Mini today | Adopt? |
|---|---|---|---|
| **Palette model** | Theme = `{bg, fg, accent}`; dark if luminance(bg) < 0.45; greys placed between bg and fg by lightness. 15 presets. `vibe:src/theme.rs:34-97,289-313` | 9 theme packs with 7 surfaces, 3 inks, accent, contrast checks; derivation stops before `--sheet/--pop/--mat-*/--hair/--sel/--scrim` | Fix derivation gap only (I68). Do not reduce packs to 3 inputs. |
| **Core colours** | INK #1d1d1f, BODY #3a3a3c, MUTED #8a8a8e, FAINT #c7c7cc, HOVER #f2f2f4, DANGER #c0392b. Video: bg ~#080000, row fill ~#130C0B | Kit tokens `--ink/--muted/--faint/--hair/--sel`, `--sys-accent` from OS | No change. |
| **Accent** | One fixed blue in code (0x4a6cf7); yellow-green in video. Accent alphas used for *drop/drag* states: 5%, 10%, 13%, 20%, border 40–60% | `--sys-accent`, clamped; selection is neutral ink alpha (`--sel` .06/.085) | Add drop-state tokens only (I13). Keep neutral selection. |
| **Hairlines** | Black ~5% (0x0d, 23 uses), 1 px; panes split by a 1 px gap showing the shell bg | `--hair` .10/.16/.24 (dark .095/.145/.21); per-pack `hair` supported | Optional fainter tier (I12). Pane seam conflicts with rounded 14 px panes. |
| **Hover** | Flat colour swap, **no transition**; text goes BODY→INK | Mix of `color-mix`, `brightness(1.07)`, inset shadow; shell frames tween .14–.22 s | Instant colour/background hover (I11). |
| **Selected row** | Faint lifted fill, ~12 px radius, no bar, no border (video) | Neutral `--sel` role | Already similar. |
| **Radii** | `rounded_md` ×94 (rows, buttons), `rounded_xl` menus, 10 px cards, `rounded_full` ×29 chips/dots | Literals 14 px pane, 16 px palette (`styles.css:179,456`) | Tokenise the two literals. |
| **Type** | System UI font; sizes 11 ×78, 11.5 ×60, 10.5 ×42, 12 ×40, 12.5 ×35, 13 ×30; chat 1.65 line-height, docs 1.7; one custom wordmark font (73 KB) | Google Sans 13 px body (self-hosted woff2, 88 KB); terminal 13 px / 1.2 | Terminal 1.3 trial only (I50 residual). |
| **Shadows** | Two-layer float shadow: 24 px blur y+8 @33%, plus 6 px @9%; menus `rgba(white, 93%)` | Material tokens; backdrop blur in ~59 declarations | Measure before removing blur (I08). |
| **Scrims** | ~4% top-anchored for pickers; 16% centred for modals | `--scrim-dark` .24 light / .5 dark; `.sl-modal` hard-coded 28% at z-index 10050 | Two named tokens; fix `.sl-modal` (I37). |
| **Status** | Working dot 6 px, pulse 700 ms 1.0↔0.3; amber 0xd99a1e / green 0x2f9e5a; red for failure | `.mini-bot` pause when hidden; infinite loops elsewhere keep running | Generalise pause (I17). |
| **Chips** | 26 px "Add to Chat" pill, ⌘L hint; "reviewed"/"community" chips; "N files +a −r" pill; Stop pill with faint `esc` | No selection pill; no tier chip; Rewind ghost button | I51, I40/I65, I66. |
| **Key hints** | Plain right-aligned 11.5 px FAINT text from the same table as bindings | None on palette rows | I29. |
| **Motion (enter)** | 340 ms swing, c = 1.15, 10 px rise, opacity done by ~45%; quote-in 220 ms; native gestures 260 ms | `--dur-fast 70`, `base 100`, `layout 140`, `enter 170`, `exit 100`, `slow 240`; `--ease-pop` overshoot | Keep Mini's shorter tokens. |
| **Motion (layout)** | 280 ms pane tween, membership changes only | `grid-template-columns` transition with `--dur-layout`, off while resizing and under reduced motion (`styles.css:184-187`) | Already present. |
| **Instant** | Hover, drag, resize, dropdown open, list scroll, workspace swap | Mostly the same | Keep. |
| **Edge fades** | 38 px bar + 22 px gradient; 16 px top / 64 px bottom in chat | `.mini-scroll-fade` and `scrollEdge.ts` exist; not used in the Agent transcript | I16, I08. |
| **Turn rail** | Horizontal dashes 11/15/20/26 px by distance from pointer; 300 px preview card | Timeline tab in the Inspector jumps to turns | I26 (polish). |
| **Terminal** | 12 px, line 1.35, 14 px padding; hand-tuned light/dark ANSI tables; row cache; wide glyphs pinned to cells | Themed ANSI schemes in `apps/terminal/src/theme.ts`; Unicode11 on; smoothScroll off | Already present (I50). |
| **Window chrome** | Transparent titlebar, traffic lights at (12,12); toolbar icons auto-hide (setting) | Top band 48 px; `.tb-center.idle` dim to .66 | Optional, opt-in (I16). |
| **Sidebar** | 240–640 px, default 320/360; rows 32/44/28 px; titles hard-clipped (no ellipsis) | 200–320 px, default 252, rail 68 | Keep ellipsis. |
| **Empty/first run** | Centred line with caret; no input box; 1.8 s wordmark once | Wizard, then three text buttons | I64, I35. |

---

## 4. Top recommendations

Effort and impact are the **corrected** values (impact 1–5). "Mini targets" are the reviewers' corrected targets.

| # | Id | Title | Effort | Impact | Mini targets |
|---|---|---|---|---|---|
| Quick wins (S) |||||
| 1 | I29 | Live key binding on palette rows | S | 3 | `ui/shell/src/frame/Palette.tsx`, `ui/shell/src/state/shortcutsModel.ts` |
| 2 | I32 | Modifier-click "open beside" | S | 3 | `ui/shell/src/frame/sidebar/appButton.tsx`, `AppSurfaceMenu.tsx`, `Palette.tsx`, `ui/shell/src/state/launcher.ts` (reuse) |
| 3 | I30a | Real Arrange chords in the Mod+/ sheet | S | 3 | `ui/shell/src/frame/Overlays.tsx`, `Frame.tsx`, `ui/shell/src/state/shortcutsModel.ts` |
| 4 | I66 | Per-turn "N files +a −r · Undo" receipt | S | 3 | `apps/agent/src/ui/Chat.tsx` (Rewind), `apps/agent/src/core/rewind-files.ts` |
| 5 | I51 | Terminal "Ask agent" pill + bounded `terminal.run` | S (pill) to S-M | 2–3 | `apps/terminal/src/App.tsx`, `crates/mini-host/src/card.rs`, `crates/mini-caps/src/pty.rs` |
| 6 | I17 | Pause kit loops in hidden frames | S | 2 | `ui/kit/src/tokens.css`, `apps/agent/src/ui/agent.css` |
| 7 | I05 | Startup trace first; show-on-paint only if measured | S | 2–3 | `crates/mini-desktop/src/app.rs`, `ui/shell/index.html`, `ui/shell/src/main.tsx`, `docs/PARITY.md` |
| 8 | I57 | Notarised release as a hard gate | S code, gated on a $99 account | 4 for public release | `.github/workflows/release.yml`, `scripts/package-macos.sh`, docs |
| 9 | I16 | Scroll-under-band fade using the kit primitive | S | 2 | `ui/kit/src/tokens.css`, `apps/agent/src/ui/agent.css`, `ui/shell/src/styles.css` |
| 10 | I54 | Hero video on the homepage | S once a clip exists | 3 | `tools/site-web/public/index.html`, `site.css` |
| Medium |||||
| 11 | I20 | Block-cached markdown, then paced reveal | S-M then S | 3 | `apps/agent/src/ui/markdown.tsx`, `parts.tsx` |
| 12 | I45 | fs.watch for Editor and Files | M | 4 | `apps/editor/src/App.tsx`, `apps/files/src/App.tsx`, `apps/agent/src/ui/ChangesPane.tsx` |
| 13 | I49 | Opt-in compact MCP facade | M | 3–4 | `crates/mini-mcp/src/{lib,http,stdio}.rs`, `tests/isolation.rs` |
| 14 | I47 | Foreground-process awareness | M (M+) | 3–4 | `crates/mini-caps/src/pty.rs`, `apps/terminal/src/sessions.ts`, `App.tsx` |
| 15 | I38 | Agent-authoring skill + `mini skill install` | M-L | 4 | new `skills/mini-app/SKILL.md`, `crates/mini/src/main.rs`, `ui/shell/src/state/builderHook.ts` |
| 16 | I34 | Workspace switch: measure, prefetch, warm parking | M | 2–3 | `ui/shell/src/state/store.ts`, `frameLru.ts`, `frame/sidebar/WorkspaceMenu.tsx` |
| 17 | I64 | First five minutes: Quick start by default | S-M | 3 | `ui/shell/src/pages/onboarding/index.tsx`, `frame/FirstRunChoice.tsx`, `README.md` |
| 18 | I22 | Attention toast and sound | S-M | 3 | `apps/agent/src/platform/ui.ts`, `controller.ts`, shell notification settings |
| 19 | I25a | Note to the agent after undo/rewind | S-M | 3 | `apps/agent/src/ui/controller.ts`, `core/rewind-files.ts` |
| Big bets (L/XL) |||||
| 20 | I39 | `mini app dev` with watch and per-view reload | L | 4 | `crates/mini/src/main.rs`, new watch module, `crates/mini-host/src/api.rs`, shell, `tools/dev-host/server.mjs` |
| 21 | I21 | Auto-worktree on collision + "Apply" | L (first slice S) | 4 | `apps/agent/src/ui/controller.ts`, `WorktreeDialog.tsx`, `crates/mini-caps/src/git.rs`, SDK git types |
| 22 | I46 | Shells that survive Mini quitting | L-XL | 4 | `crates/mini-host/src/lib.rs`, `crates/mini-caps/src/pty.rs`, new helper |

### Quick wins (S)

**I29 — Live key binding on every palette row (S, 3).**
- *Vibe:* each command row shows its current binding as plain 11.5 px FAINT text from the same table that registers bindings; a memoised `hint()` is cleared on save (`vibe:src/keymap.rs:180-195`, `vibe:src/panels/palette_view.rs:170-183`).
- *Mini today:* `PaletteItem` (`rank.ts:13-23`) has no key field. The row's right slot already renders `Mod+N` while Mod is held or `↵` on the selected row (`Palette.tsx:1522`). `shortcutsModel.ts` already has `DEFAULT_KEYS`, `bindingOf`, `formatChord`.
- *Change:* only `command:${name}` rows (built from `paletteCommands()`, `frame/commands.ts:331`) have bindings. App rows and app action rows do not, and "Mod+Shift+A" is the `openLauncher` command row. Resolve the hint at render time by reading `shortcutPrefs.value`, so a remap updates rows with no cache. Show it faintly and yield to `↵`/`Mod+N`. Check the `call` and `reel` row variants and the 640 px bar mode.
- *Risk:* only ~20 shell commands have default keys, so most rows get no hint. Add a test that a remap changes the row text.

**I32 — Open beside by modifier-click (S, 3).**
- *Vibe:* any pane can sit beside any other; drop within 28% of an edge splits, the middle swaps (`vibe:src/chat/panes.rs:6-31`). Other claims (`split_evenly`, key bindings, video timestamps) were not re-read.
- *Mini today:* a plain sidebar click calls `openApp` and replaces the focused column (`appButton.tsx:36`). But `arrangeApp(app, "attach-right" | "split")` in `launcher.ts:68-91` already uses `placement: "beside"`, reachable from the launcher arrange bar. `TideLine` has an "Open beside" with a room check. The sidebar context menu offers only "Side by side with…".
- *Change:* add a modifier branch on the sidebar app button calling `arrangeApp(a, "attach-right")`, add a plain "Open beside" item in `AppSurfaceMenu.tsx`, and a modifier on palette app results. Prefer Cmd/Ctrl-click or Shift-click. `Alt` is already used during drags (`Panes.tsx:630,657`) and `beginPaneDrag` runs on pointerdown. `Mod+\` is already Toggle sidebar (`Overlays.tsx:250`), so do not copy Vibe's split chord.
- *Risk:* the narrow-window and 3-column-cap cases are handled by reusing `arrangeApp`'s toast. Pane-header split/close buttons are a separate, larger change because `Panes.tsx` has no header strip.

**I30a — Show the real Arrange chords (S, 3).**
- *Vibe:* one `commands!` table feeds bindings, hints and the shortcut editor (`vibe:src/keymap.rs:40-135`).
- *Mini today:* the sheet's Arrange group (`Overlays.tsx:253`) shows only drag gestures. The Ctrl+Alt chords (focus, move, attach, split, detach, windows) exist only in `arrangeKey` (`Frame.tsx:168-200`) and as non-editable `reservedChords` (`shortcutsModel.ts:337-338`).
- *Change:* add read-only rows, generated from one shared constant that `arrangeKey`, `reservedChords` and the sheet all read. Add a drift test.
- *Do not:* make them remappable or dispatch from the registry. They are a deliberately fixed accessibility spec (AltGr/IME guards; `docs/design/collaborative-sdk-and-accessibility.md` §6.2). Mod+Shift+H and D are already catalogued commands, so drop "missing from the sheet" unless checked.

**I66 — Per-turn receipt with inline undo (S, 3).**
- *Vibe:* each turn that changed files shows "N files +a −r" and a quiet "Undo" that arms into "Undo these changes? Click again" (or "…this and later changes?"), expiring after 4 s (`vibe:src/chat/transcript.rs:627-679`).
- *Mini today:* a per-run **"Rewind files"** button already ships in the default UI (`Chat.tsx:774`, gated only on `v2`, not on `labsReplay`). It opens a dry-run popover listing every file, conflicts and an overwrite opt-in (`Chat.tsx:63-125`). Only message-level "Rewind to here" and the scrubber are lab-gated. `RunCheckpoint` stores snapshots with no +/− counts.
- *Change:* add a compact count line and an inline arm-to-confirm in `Chat.tsx`; compute counts from snapshots (helper near `rewind-files.ts`). Add README and onboarding copy ("file changes are undoable", not "every turn"). `ChangeSetCard` is dry-run review, not turn undo, so do not reuse it.
- *Risk:* undo covers file changes only. Mini's per-file conflict refusal is better than Vibe's blind restore; keep it.

**I51 — Terminal-to-agent loop (S pill, S-M run tool; 2–3).**
- *Vibe:* selection shows a 26 px "Add to Chat" pill with ⌘L (`vibe:src/terminal/selection.rs:28-76`). `terminal_run` waits 30 s (max 55 s because the MCP request gives up at 60 s), `terminal_read` returns 200 lines, 4 finished tabs kept (`vibe:src/terminal/tools.rs:3-62`).
- *Mini today:* selection-to-Agent exists (`apps/terminal/src/App.tsx:469` `askAgent`, toolbar button, "Explain this error", ⌘⇧A in `keys.ts:20`). `terminal.start/sessions/input/output/clear` are in the manifest; `terminal.run.v1` is declared in `crates/mini-host/src/card.rs:1209` with a high-risk policy (`policy.rs:608-614`). OSC 133 is parsed.
- *Change:* (a) a floating "Ask agent ⌘⇧A" pill that reuses `askAgent`, optionally adding cwd and last command to the attachment. (b) A real `terminal.run` with bounded wait, exit code and tail, sized against Mini's own MCP timeout, reusing the existing policy. Drop `controller.ts` from targets.
- *Risk:* selected text can hold secrets. Keep it an explicit click.

**I17 — Pause kit loops in hidden frames (S, 2).**
- *Vibe:* timer-driven pulses and caret; no repeating animation (section 2.2).
- *Mini today (original finding, since fixed):* the mechanism existed. `ui/kit/src/motion.ts:60-100` sets `<html data-frame-hidden>` from the shell's `visibility` messages and `document.visibilityState`, but only `.mini-bot` consumed it, so the other infinite loops (`.mini-spin`, `.mini-sweep`, `.mini-think`, `.mini-breath`, `.mini-shimmer`, agent `ag-blink` at `agent.css:80`) kept running. The bot's own rule is at `tokens.css:1079`; the all-animations rule that now covers the rest is at `tokens.css:1086`.
- *Change (done, see below):* extend the existing rule to the other loops. Drop `ui/kit/src/motion.css` and `frameLru.ts` as targets. Test in a real WebKit view (`getAnimations()` in a hidden frame), not jsdom.
- *Do not:* replace the working dot with a JS timer (worse than a compositor animation), nor stop the caret blink (it is the native caret). *Unverified:* how parked frames are hidden (`display:none` may already halt animations, making the gain ~0 for parked frames). Remaining gain is visible-but-idle loops.
- *Done and verified:* one `:root[data-frame-hidden]` / `[data-frame="hidden"]` rule in `ui/kit/src/tokens.css` pauses every animation (`animation-play-state: paused !important`, so an app's `animation:` shorthand cannot undo it); `ui/kit/src/botAvatar.test.tsx` fails without it. Checked in real WebKit (Playwright webkit-2388) by `ui/kit/test/hiddenFramePause.browser.mjs` (run `pnpm test:browser` in `ui/kit`; it fails with the rule removed): an infinite animation with an inline `animation:` shorthand reported `paused` with an unchanged `currentTime` after 500 ms while hidden, and `running` again once shown. Idle CPU was not measured, so no CPU gain is claimed. Not built: a JS caret timer and a `content-visibility` pause for off-screen items (the reviewers judged them low-gain or risky); loops that already use `animation: none` under reduced motion still stop rather than pause.

**I05 — Measure startup first (S, 2–3).**
- *Vibe:* lazy restore of dormant panes (not "show after paint"; Vibe's evidence says nothing about its window show timing).
- *Mini today:* the window is built hidden (`app.rs:495`) but shown as soon as the shell URL loads (`app.rs:688-695`). `ui/shell/index.html` already has an inline theme boot script and a themed `#boot-shell` skeleton; first-paint browser tests already exist (`firstPaint.browser.mjs`, `appFrameFirstPaint.browser.mjs`). Part of the proposed skeleton work is therefore done.
- *Change, in order:* (1) record launch → window created → shell URL loading → shown → first-paint message → first app painted, and put the numbers in `docs/PARITY.md:480`. (2) Only if a blank or see-through frame shows up, move `set_visible(true)` to a first-paint IPC with a ~1 s fallback. The transparent glass window on macOS is the remaining question and was not verified. (3) Check whether parked frames mount iframes at startup before building lazy mount.
- *Risk:* showing later can feel slower if the bundle is slow. Do not do (2) without the measurement.

**I57 — Make notarisation a hard gate (S code, 4 for a public release).**
- *Vibe:* temp keychain, Developer ID `.p12`, notarytool, stapled DMG, Gatekeeper check (`vibe:.github/workflows/desktop.yml:66-97`; `vibe:packaging/package.py:233-240`). Vibe gates this on tags or a manual `sign` input.
- *Mini today:* already there. `release.yml:98-180` creates a temp keychain, imports a `.p12`, writes notary key, id and issuer; `scripts/package-macos.sh` staples the app and DMG and runs `spctl` (`:198-200,282-283`). Nothing fails when secrets are missing: they are optional and only warn, and `spctl ... || warn` never fails.
- *Change:* (1) decide to buy the Apple Developer Program and add the `MACOS_*` secrets (human task). (2) Add a preflight that fails a tag release when notary secrets are missing. (3) Make `spctl` a hard failure in notarised mode; add the DMG assessment. (4) Rewrite README, `docs/DISTRIBUTION.md`, `docs/RELEASING.md:3,9,113`. (5) Move Minisign steps to an optional "Verify" note only after checking the download repo's Minisign requirement (`release.yml:9-15`). Windows signing is separate follow-up.
- *Gate:* DISTRIBUTION.md says the first public beta is "forthcoming". Do not frame this as engineering work.

**I16 — Scroll-under-band fade (S, 2).**
- *Vibe:* 38 px solid bar plus 22 px gradient (an opaque overlay in the page colour, not a mask).
- *Mini today:* `--band-h: 48px` (`styles.css:16`) and `--sbw` already exist. Remaining literals: `styles.css:107,464`. A kit fade (`.mini-scroll-fade`, `scrollEdge.ts`) exists but is not applied to the Agent transcript.
- *Change:* adopt the kit fade inside app scrollers (cheap). Do not add `--topbar-h`/`--rail-w`. Content does not scroll under the band today (`.main` starts at `top: var(--band-h)`), so a shell-level fade is a layout change, not S. Auto-hiding toolbar icons are optional and opt-in; `.tb-center.idle` already dims.

**I54 — Hero video (S once a recording exists; 3).**
- *Vibe:* `AppPage.tsx:62-121`: clamp(38px,4.2vw,68px) headline, two pills, full-width autoplay muted loop video with poster. ffprobe confirms 3344×2160, 60 fps, 26.4 MB with an unused audio track. The page is not "nearly empty": a demos section and a downloads block follow. The headline is a `<p>`, not an `<h1>`.
- *Mini today:* the homepage hero already has an H1, a "Download the beta" pill, a "Build from source" link and a large visual, a hand-built CSS window mock (`index.html:73-143`). Gaps: a real recording, a GitHub pill, an architecture-led H1.
- *Change:* add a short looping `<video>` with poster, width/height, reduced-motion fallback to the mock. Target ~1–3 MB at 1600 px, `-an`, H.264 + WebM. Keep Trust/Teams sections reachable. Needs the recording first (I55).

### Medium

**I20 — Block-cached markdown, then paced reveal (S-M then S; 3).**
- *Vibe:* `shown` cursor advanced by `clamp(backlog/8, 2, 40)` per 16 ms tick (`vibe:src/chat/incoming.rs:99-113`); parse cache (`vibe:src/md.rs`).
- *Mini today:* `Markdown` is `memo` keyed on the full text, so each token re-splits and re-parses the whole reply (`markdown.tsx:257-265`). `LiveRunBody` redraws per token. Mini is Preact, not React.
- *Change:* ship as two tickets. (1) Memoise per top-level block inside the recursive `blocksOf` (fences, tables, lists are multi-line; do not split on blank lines) with stable keys. Profile a long reply first; the O(n²) cost may be small for typical replies. (2) Only then add a rAF reveal in `LiveRunBody`, last live text group only. Flush on run end, stop, ask cards, `visibilitychange`; skip for replay, finished runs, reduced motion. Without (1), the reveal multiplies parses at ~60/s. `controller.ts` likely needs no edit.

**I45 — fs.watch for Editor and Files (M, 4).**
- *Vibe:* **polling**, not watching: file tree every 2 s, open files by mtime at 1.5 s local / 3 s remote (`vibe:src/workbench/mod.rs:80-81`, `panel.rs:429,472`). Its Changes view is per turn from checkpoints, not live per write.
- *Mini today:* host `fs.watch` exists (`crates/mini-caps/src/fs/watch.rs`, 50 ms debounce, 16 watches/app, 5000 entries) but no app uses it. Editor `checkExternal` (`App.tsx:604-619`) already reloads clean tabs and flags dirty ones, but runs only on focus/visibility (`App.tsx:1146-1149`). Manifests already declare `host.fs`.
- *Change:* watches are **not recursive**. Editor: watch each open text tab's file (≤16) plus the visible folder. Files: watch only the displayed folder and re-point on navigation. Call `checkExternal` from the `fs.changed` handler (the `external` flag exists). Check the `events_allowlist` entry (`crates/mini-contract/src/events_allowlist.rs:196`). For `ChangesPane` (agent manifest `host.fs` is read-only), refresh on the agent's own write/edit/bash tool-result events (~300 ms debounce), not on fs.watch. Defer "Follow agent"; default it off. Update stale `docs/PUNCHLIST.md` PL-5 and PL-49. Recursive watching would be new Rust (L).

**I49 — Compact MCP facade, opt-in (M, 3–4).**
- *Vibe:* two tools, `gx_search_tools` (top 3 schemas) and `gx_use_tool`; the real catalog stays hidden; the old direct names stay callable (`vibe:src/browser_mcp.rs:267-293,413-423`; test at `:825`).
- *Mini today:* every permitted action is its own tool plus four core tools (`crates/mini-mcp/src/lib.rs:336-365,590-650`). Manifests declare ~221 actions (upper bound; `tools/list` is filtered per actor). `mini_list_actions` already exists. Annotations (readOnly/destructive) are per tool.
- *Change:* **opt-in** (`mini mcp --compact` or a query param, or auto above a threshold such as 40 tools), not the default: a single `mini_call` defeats per-tool allowlists in clients like Claude Code. Add a `query` filter to `mini_list_actions` and return annotations; add only `mini_call`. Keep `app__action__v1` names callable. The approval UI must name the real action. Thread the flag through `http.rs`, `stdio.rs` and the CLI entry; add a case to `tests/isolation.rs`. *Unverified:* whether `ActionGateway::invoke` validates arguments against the manifest schema. Measure the real `tools/list` size before committing.

**I47 — Foreground-process awareness (M, 3–4).**
- *Vibe:* `procinfo::front` finds the TTY foreground group and reads exe/argv/cwd; re-poll 250 ms after activity, else 2 s; carriers (ssh, tmux) and digit-leading names fall back to the title (`vibe:src/procinfo.rs`, `vibe:src/terminal/session.rs:318-335`). Verified in source; the hero 01:06–01:12 header and the digit rule were not checked.
- *Mini today:* no foreground detection. The PTY master is moved into the writer task (`pty.rs:653,755,839-842`), so `Session` has no handle.
- *Change:* keep a master handle (or a query message), use portable-pty's `process_group_leader()`, add cfg-gated macOS (`proc_pidpath`, `KERN_PROCARGS2`, `PROC_PIDVNODEPATHINFO`) and Linux `/proc` readers; Windows returns `None`. Poll and cache in Rust, emit change-only events, add `foreground` next to `commandRunning` (`pty.rs:301`). Port the interpreter and script-name heuristics, or Claude/Codex detection fails. Send only `{name, cwd, at_prompt}`, never argv. Update schema, docs, fixtures.

**I38 — Agent-authoring skill (M-L, 4).**
- *Vibe:* `SKILL.md` (58 lines, 5 steps) and a 122-line stdlib server template are compiled into the binary, written to `~/.gx/skill` on click, and the chat is prefilled with "Following …/SKILL.md, put it in …, and make a gx extension that " (`vibe:src/extensions.rs:35-36,316-331,418-430`). The video does not show this flow.
- *Mini today:* the loop `mini app new/check --json/schema/pack/install` exists. Templates are already embedded (`crates/mini/src/appdev.rs:17` `include_dir!`). There is no authoring skill and no `mini skill install`. Builder's agent path never writes code (`apps/builder/src/core/scaffold.ts:1-5`). `ui/shell/src/state/builderHook.ts` already prefills Builder; a cross-app prefill into the Agent composer was not confirmed.
- *Change:* write `skills/mini-app/SKILL.md` and ship it as a `pack.type: skills` package plus an export to `~/.claude/skills` from one source. Add `mini skill install` in `main.rs`. Add a CI check against `mini app --help` and run the template through `mini app check`.
- *Prerequisites and safety:* building needs pnpm and a repo checkout (`developer/cli.md:25`), so either offer a no-build template (see I43) or scope the skill to checkouts, which makes this M-L. The skill must **not** tell the agent to run `mini app install --yes`. The human install review stays the gate.

**I34 — Workspace switch (M, 2–3).**
- *Vibe:* workspaces are long-lived entities; hidden ones stop drawing; one JSON saved every 2 s (`vibe:src/shell/workspaces.rs:286-306`, `persist.rs:70-95`). The "cached snapshot" is a switcher thumbnail, not a hydration cache. "Painted in one frame" (hero @ 00:49.8, 01:05.0) is unverified.
- *Mini today:* `switchContext` runs `api.contexts()`, `flushSave`, `api.setActive`, `refreshContexts`, then `loadActiveContext` (`store.ts:1619-1635`, `:1540-1563`) with a duplicate `contexts()` fetch. Parked frames of the previous workspace are already kept (`frameLru.ts:3-6`) and frame identity includes the context. `contextSwitch.ts` is not a target.
- *Change, in order:* (a) a mark pair around `switchContext`, split local vs portal and API vs first iframe paint. (b) Hover or menu-open prefetch using the existing `prefetchedTree` parameters. (c) Check or tune the parked limit for workspace changes. Drop the paint-before-validate layout cache unless every app request carries an explicit context, because the active context is global host state and painting early could issue requests against the wrong one.

**I64 — First five minutes (S-M, 3).**
- *Vibe:* no setup; "No folder" creates a managed blank workspace (`vibe:src/blank_workspace.rs:33`); the composer placeholder is "What should <Agent> do?" (`vibe:src/chat/controls.rs:332`); onboarding is a 1.8 s wordmark. The hero 0–3 s frame details are unverified.
- *Mini today:* Quick start already exists (`pages/onboarding/logic.ts:22-26` `EXPRESS`; `index.tsx:292-309`). The recovery key is already a non-blocking pill. `api.localPortalStart({seedDemo})` exists but the wizard hardcodes `false` (`index.tsx:945`).
- *Change:* make Quick start the implicit default for "Just me" with a visible "Set up for a team / portal" link; replace `FirstRunChoice` with "open Agent, focused, placeholder 'What should Mini do?'" via `openView` plus focus handoff (the Agent composer is in its own webview); handle the no-model case inline; add an in-app "Try with demo data" action and update the README. Check seeded demo passwords do not leak into real profiles. The time-to-first-prompt metric is optional (telemetry).

**I22 — Attention toast, sound, OS notification (S-M, 3).**
- *Vibe:* on transition into needs-input/failed/stopped/done: 8 s toast, sound via `afplay` at 0.35, native notification only when the window is inactive (`vibe:src/shell/agent_inbox.rs:35-98`). `afplay` is macOS-only.
- *Mini today:* most of the plumbing exists. The agent emits island `working|needs|done|rest` events (`core/loop.ts:1143`, `platform/ui.ts:195`). `crates/mini-host/src/delivery.rs` already makes native notifications for island `needs` and for runs ≥30 s, with focus grace (4 s), DND, rate limits (6/h/app) and coalescing. Native layers exist for macOS/Windows/Linux. Sidebar unread is in `ui/sidebar.ts`.
- *Gaps:* an in-app toast for failed, stopped and short-run done on chats that are not open, with a click deep-link; mapping failed/stopped to an urgent island priority; an optional per-state sound.
- *Change:* small `controller.ts`/`platform/ui.ts` change using `mini.ui.toast`, `viewVisible` from `livesync.ts:35`; put any sound in the host notification settings (off by default), not the agent app. Limit to user-initiated chats. Do not build a parallel module.

**I25a — Tell the agent after an undo (S-M, 3).**
- *Vibe:* `take_checkpoint_note` prepends a note to the next prompt saying files changed under the agent (`vibe:src/chat/turn_checkpoints.rs:154`). The reason: ACP sessions cannot be rewound (`vibe:src/chat/prompt.rs:40-42`). The earlier citation `prompt.rs:48-50` is `retry()`, not the note.
- *Mini today:* no such note found (keyword search of the send path; not a full trace). `rewindFiles` already returns `changed` and `restored` (`rewind-files.ts:89,105`).
- *Change:* build the note in `controller.ts` from those results; cover `restoreCheckpointFiles`, `rewindToMessage` and `undoRewind`; clear after send.
- *Not part of this:* Vibe's two-click confirm text (Mini's preview is stronger); shadow-git for external harness turns (see section 5, unverified, L-XL).

### Big bets

**I39 — A real `mini app dev` (L, 4).** Vibe has no hot reload (restart or new conversation; `vibe:docs/extensions.md:236`), so this is a place to beat Vibe.
- *Mini today:* `mini app dev` is a stub (`crates/mini/src/main.rs:689`; `developer/cli.md:12`). Server half exists: `POST /api/v1/dev/link` needs `--dev` (`api.rs:96,1404-1416`) and grants every declared capability (`apps.rs:1895-1921`). `Client::from_profile` (`main.rs:718`) already finds the host. The shell has **no** per-iframe reload path.
- *Change:* ship first the `tools/dev-host/server.mjs` watch-and-reload slice (no Rust). Then: link once, never re-link per change (it wipes and re-inserts grants; re-link only if `manifest.json` changes and show the capability diff). Add a lightweight host reload event and a shell handler that re-mounts one iframe, keeping layout. A `--json` event stream is cheap. Vite watch mode and worker.js error surfacing are separate scope (a host-to-CLI error channel was not verified). Keep `--dev` gating and the non-first-party marking.

**I21 — Auto-worktree on collision, with Apply (L; first slice S).** Vibe: a second chat in a busy folder gets its own `gx/task-…` worktree, copies `.env`-type files, records the base in git config, and Apply commits and merges back (`vibe:src/shell/projects.rs:93-125`, `vibe:src/shell/git.rs:140-147,257-286`; verified from a rendered image, line numbers approximate).
- *Mini today:* manual "New worktree thread" (`Chat.tsx:469`) and `WorktreeDialog.tsx`; conversations carry `worktree {path, branch, base, baseCommit}`. No collision detection, no merge-back.
- *Change:* first slice (S): on send or new chat, detect another running chat on the same git root with no worktree, then warn and offer the existing dialog. Apply is the expensive part: `crates/mini-caps/src/git.rs` has **no** merge, checkout or rebase op, so add a merge/abort op, a side-effect class, SDK types (`sdk/types/git.ts`, `sdk/js/src/git.ts`), and a wrapper in `platform/ui.ts`/`worker.ts`. Handle dirty base trees and conflicts; require every sharing chat to be idle (reuse the removal rules at `controller.ts:5222-5233`); confirm cleanup. Make the `.env` copy an explicit opt-in allowlist and default to asking. Do not touch `child-worktree.ts` or `worktree.ts` for merge logic.

**I46 — Shells that survive quit (L-XL, 4).** Vibe: a PTY host service with 1 MiB replay and a `QUITTING` flag (`vibe:src/pty_host.rs:1-34`, `vibe:src/main.rs:162-165`). Whether it is a separate OS process or an in-process service was not verified.
- *Mini today:* the layout already persists session ids (`apps/terminal/src/App.tsx:195-199`), and reattach after closing the view already works. Quit kills every PTY (`crates/mini-host/src/lib.rs:643-650` → `pty.rs:546-569`). `SCROLLBACK_BYTES` is 256 KiB (`pty.rs:21`).
- *Change:* raising the ring to 1 MiB is a one-constant tweak (up to ~32 MiB worst case) that does not help quit-survival. The real feature is a detached self-spawned helper. It must keep per-app ownership, `kill_owned_by`, uninstall and profile sweeps and `MAX_RUNNING`, or shells outlive uninstalls and trust revocations. Use a 0700 directory, 0600 per-profile socket, peer-uid check, an orphan TTL and cap, a quit prompt and a tray indicator. Windows ConPTY survival is unverified. Existing background mode (bgrun, tray) may already cover "close the window".

---

## 5. Remaining confirmed ideas, by theme

**Visual polish and motion**
- **I68 — Pack derivation gap (S per Vibe reviewer, M per Mini reviewer).** `themePack.ts` already derives ground/raised/ink etc. and has contrast checks. It stops before `--sheet`, `--pop`, `--pop-shadow`, `--mat-*`, `--mat-rim`, `--hair`, `--sel`, `--scrim` (`visual-bugs.md` row 1, marked "inferred", not run). Add the fallback derivation in `ui/shell/src/state/themePack.ts` (reuse `relativeLuminance` from `ui/kit/src/contrast.ts`), derived values never override pack values, and extend the contrast tests across the nine packs. A 3-field Custom editor and the radius/timing sweep are separate items. Vibe's `themed()` is a colour remap, not a token layer, and its one-frame repaint does not transfer.
- **I11 — Instant hover, tokenised timings (M, 2–3).** Frames have ~110 `transition` declarations and ~140 time literals across 10 files (not ~45); each frame has its own easing. The enforcement vehicle is `tools/lint-style.mjs` (a ratchet with baseline), not stylelint or `kitMotion.test.ts`. Hover transitions sit on base rules: remove `color`/`background` from them or use `--t-swap`, not `transition: none` on `:hover`. Do not cap the .35 s/.5 s/950 ms choreography without design sign-off. Vibe's enters are 220–340 ms, so cite it only for "hover and state changes are instant".
- **I12 — Fainter hairline tier (S token, M with panes).** Per-pack `hair` already exists (`themePack.ts:97,119,138,252-268`). A `--hair-0` token must also be overridden in Increase-contrast (`tokens.css:~853-860`) and the dark block. `--hair` has ~1500 call sites, so migrate by component class. 5% fails on translucent/vibrant surfaces. The 1 px gap seam conflicts with rounded panes and `--canvas-recess`. **Shipped:** `--hair-0` (half of `--hair`, equal to it under More contrast) on table rows and headers, the sheet header divider, the dialog and sheet footer divider (the dialog header has no divider), and the sidebar. `tokens.test.ts` checks the line stays visible (at least 1.04:1) over every opaque surface; `ui/shell/src/state/hairGlass.test.ts` measures the line over the glass floor the app draws (the dense tint floor on the worst backdrop for each scheme, chrome and content, at least 1.04:1); the OS's own vibrancy compositing is not capturable, and is held by the `--vibrant-floor` legibility floor. **Deferred by design:** the 1 px pane gap (kept the existing `--canvas-recess` seam) and the remaining `--hair` sites, which are input and control edges that need a visible line; the card and list outlines in the app packages stay on `--hair`: they are edges of raised surfaces and fields that carry a visible outline in More contrast and on translucent panels, and half-strength would drop them below the 1.04:1 the faint tier is held to only where a divider, not an edge, is meant.
- **I13 — Drop-state tokens (S-M, 2).** Vibe's accent ladder applies to drop/drag states, not row hover or selection (`vibe:src/docks.rs:312-343,370`). Mini's neutral `--hover/--sel/--press` ladder is right. Add `--a-drop` (~20%) and `--a-drop-edge`, built on `--sys-accent`, and consolidate the three hover treatments (`tokens.css:396-412`).
- **I08 — Edge fade and blur audit (S fade, M blur).** Mini already has a Classic opaque material, reduced-transparency fallbacks and `--ns-glass-filter` tokens. The Aurora thread header and composer use backdrop blur (`agent.css:988-1013`). Do the Agent scroll fade first (reuse `useScrollEdges`/`.mini-scroll-fade`). For blur, build a drag/scroll frame-time probe first (the "probe from the perf doc" does not exist), then add a solid material value for large always-visible surfaces.
- **I37 — Two scrim tokens (S, 1–2).** `occlude()` (~17 call sites) is already the single occlusion entry point, so do not touch `occlusion.rs`. Add `--scrim-picker`/`--scrim-modal` beside `--scrim-dark`, point `.pal-scrim`, `.sb-scrim`, `.sl-modal` (`shareLayout.css:2`, z-index 10050 and a hard-coded 28%) and the lightbox (`styles.css:374`) at them, and put toasts above modals on a z-scale. Do not claim Vibe's 4%/16% values as proven (the 16% centring was not confirmed).
- **I26 — Turn rail (S, 2–3).** Dashes are horizontal, 2 px high, 11/15/20/26 px wide. Needs a pointer hover bridge, data from `conv.items` (not the DOM), a CSS variable for the magnify (not per-dash re-render), a bucket or cap for very long chats, ARIA list equivalent, and hiding when narrow or <2 user turns. The Inspector Timeline tab already jumps to turns (`TimelinePane.tsx`), so this is ambient orientation, not a new capability.

**Perceived speed**
- **I03 — Windowing (S/M, 2).** Mini already windows the transcript, folds diffs (`DiffView.tsx:127-136`) and pages Changes. Done: `content-visibility:auto` with a remembered intrinsic size on Files list rows (`apps/files/src/styles.css`, `.file-row`). Not applied to thread rows: the transcript is already windowed and a guessed height for unseen rows would drift the spot restore and scroll-to-item offsets (`apps/agent/test/thread-content-visibility.test.ts`). Deferred until a large-folder case or profiling shows a problem: a hard cap (~400 rows) on expanded diffs and a Files "show more" window. The Files rule is covered only by CSS-text tests (`apps/files/test/list-css.test.ts`); jsdom has no layout, so no rendering gain is measured. Defer a kit virtual list until profiling shows a problem (`docs/research/browser-perf-2026-12-05/02-shell-ui.md:81`). The agent UI is Preact. Vibe does not virtualise diffs.
- **I06 — Latency instrumentation (M for marks, L with a native gate).** Vibe has none, so the "1 frame" figures are not a budget source. Build on the existing native probe and JSON in `docs/performance/2026-11-17/` and `scripts/bench/wk-speedometer.swift`. Add `performance.mark` at the init→ready transition in `AppFrame.tsx:~290-333` and at the open click in `frames.ts`; align iframe clocks with `performance.timeOrigin`. Use relative regression thresholds. Do not set absolute budgets (≤16 ms, ≤150 ms) until a cold-open baseline exists. The native trusted-input gate needs a macOS runner with Screen Recording and Accessibility; keep it manual.

**Agent experience**
- **I25b — Shadow-git checkpoints for external harness turns (L-XL, unverified).** Vibe's shadow repo at `~/.gx/checkpoints/<id>`, refs `refs/gx/s/<session>/<turn>/…`, leaves the user's `.git` alone and is disabled for remote folders (`vibe:src/checkpoints.rs`). First measure whether external-harness or shell edits actually escape Mini's change-set. Add a size cap and timeout for large repos (Vibe shows none).

**Shell**
- **I36 — "Agents" attention list (M, 3).** Mini already has global `pendingRequests`, a synthetic "Needs you" Island entry (`store.ts:398-410`), ApprovalCards (`Island.tsx`), snooze, expiry toasts and native notifications. A Portal team inbox (`frame/Inbox.tsx`, `state/inboxLogic.ts`) already exists, so name this "Agents" or extend it as a tab. Missing: grouped Working/Finished/Idle conversations, filter chips, j/k, a once-per-transition toast. Do **not** add a bare `a` key to approve: it would bypass the 500 ms click guard, the stained flag and the exact What/Where/Cost/Undo cells in `ApprovalCard.tsx`. Allow `d` to deny; approve needs Enter on a focused card. Unverified: whether a cross-workspace agent run-state feed already reaches the shell.
  - *Shipped:* the inbox has an Agents tab (Needs you / Working / Finished, j/k, `d` to decline, no key allows). The command palette has "Agents" (`openAgentsInbox`), which opens the inbox on that tab. Settings > Notifications has "Play a sound when an agent finishes" (core setting `agents.finishedSound`, off by default): a short synthesised chime, played once per run that ends, in Mini's own window.
- **I35 — Typographic empty state (S-M, 2–3).** Build a shared presentational component for `FirstRunChoice` and `EmptySlot`, data-driven (enabled apps; do not hard-code Browser/Editor/Agent), with the live ⌘K binding and a recents list. `EmptySlot` already branches to lab-gated DeskHour/Mise/NextThing/Season cards. Reuse `firstRunOffer`/`firstRunShown`/`resetFirstLookForTest` for a demo force switch. Vibe's only first-run code is the wordmark; the empty look is video only.

**Extensibility**
- **I40 — Catalog card data (S).** Capability sentences, publisher and the inline Update already render (`AppDetail.tsx:100-145`, `library/index.tsx:274`). Keep: per-entry tolerant catalog parsing with a bundled-entries-all-parse test (check `deny_unknown_fields` in `crates/mini-portal/src/model.rs:403,987` first), and a `homepage` link. Defer the reviewed chip (all 26 entries are `publisher.id = mini`) and `needs` until third-party or `host.process` apps exist.
- **I65 — Install trust chip and hash (S-M, 3).** The install review, `CapabilityMap` ("What it can touch", on by default) and the "publisher not verified" warning exist (`InstallFlow.tsx:134,214,245`). Add a tier chip derived from the trust ledger/verifier (catalog provenance only as a hint), the package sha256 in `ReviewDialog`, and a tested id-to-phrase one-line summary. Vibe's model (a chip plus warning text) is a weak precedent. Marketing line later.
- **I41 — Panel recipe (M, 2).** `host.service` already provides the free `${PORT}`, `readyTimeoutMs` (15 s default, 60 s max), `logTail`, `service.exited`, process-group kill and a token-authenticated, CSP-sandboxed proxy (`crates/mini-host/src/service.rs`; `docs/CONTRACT.md` §3.5). Missing: a stock Starting/Failed(logTail)/Restart view, a hello-panel example next to `cap-tour`, optional manifest sugar. Route the pane through the authenticated proxy or add a per-launch token; a raw `http://127.0.0.1:PORT` in `host.webview` bypasses both, and the proxy's `CSP: sandbox` may break pages needing storage.
- **I43 — No-build script app (M-L, 3).** `package_root` (`appdev.rs:94-101`) already zips a folder with only `manifest.json` and an import-free `worker.js`. Missing: a scaffold (`--script` or `--no-build` flag on the existing `app` kind, **not** a new AppKind), docs, and an offline runner. Build the runner as the reserved `mini app test` (`main.rs:59,689`) on the real QuickJS host. Only the 30 s call limit is confirmed (`developer/concepts.md:14`); 64 MB is only the `background.budget` ceiling. Add an eject path to Vite.
- **I44 — Palette contribution (M, 2–3, speculative until plugins exist).** Installed apps' `actions` already appear as palette `action` rows with usage frecency. The real missing piece is host-declared extension points and validation of `contributes` (an unvalidated `Option<Value>` at `crates/mini-contract/src/lib.rs:226`). Contributed titles are untrusted text and must go through normal approval. Vibe has no contribution API; only its icon rules (own-folder SVG, safe path, `currentColor`) and plain-text pin list are worth reusing.

**Tools**
- **I48 — Browser verification (S-M, 2–3).** Already present: DOM/network quiet detection, `settled()` (`pages.ts:2216`), `networkIdle` poll, Take over/Resume/Hand back (`ControlBar.tsx:61-77`). Real differences: `tuning.graceMs` 600 and `quietMs` 800 against Vibe's 150/300 ms (`vibe:src/browser/waits.rs:50-65`). Tune and measure. A DOM quiet detector belongs in `assets/automation/page-agent.js` and the engine, not `page-hooks.js` (console/network only). `browser.screenshot.v1` exists but is blocked until desktop capture exists (`manifest.json:373`, `webview.ts:158`): then switch to JPEG q80 at ≤1600 px and update the schema. `browser.check_url` is a thin composite; justify with observed agent turn counts.
- **I53 — SSH profile (S-M); drop Simulators.** Gap G17 is already tracked (`docs/research/apps/terminal.md:103,124`). An `ssh` profile is expressible today through free-form `program`/`args` in `profiles.ts`. Add a host-profile UI, safe short `ControlPath` in a private dir (macOS limits socket paths to ~104 bytes), and translated errors. For interactive tabs use `accept-new` or a host-key prompt; Vibe's `BatchMode` + `StrictHostKeyChecking=yes` breaks password login and first trust. Verify `pty.rs` can spawn `ssh` under the consent model. The simulator pane needs a new host exec capability, is macOS-only, and is only an example extension in Vibe: defer.

**Landing and distribution**
- **I55 — Scripted demo capture (L, 3).** `tools/shell-shots.mjs` drives headless Chrome over HTTP and cannot control the native WKWebView window; only its seeding is reusable. A native driver, Screen Recording and Accessibility permissions, and a recorder spike are needed (`screencapture -v -l` fps and targeting are unverified). Run as a manual release step. Disclose any trims. Vibe's `clip-path: inset(5px round 50px)` on raw window recordings is real (`vibe:site/src/FeatureVideo.tsx:3-12`); the no-capture-pipeline finding is a partial absence check.
- **I56 — Lazy feature videos (S code).** Vibe: `preload=none`, JPG poster, IntersectionObserver at 0.25 (`FeatureVideo.tsx:14-46`). Needs `media-src 'self'` in `tools/site-web/firebase.json` CSP or video is blocked. Do better than Vibe on reduced motion: show `controls` and a poster, not a dead frame; re-check the media query on change. Budget ~3 MB per clip (Vibe's demos total ~23 MB, not 49). Ship with the first real clip.
- **I59 — One measured size number (M).** Do not call the budget "exceeded" until the stripped release artifact is measured; the local binary may be unstripped (26,011,392 B on 2026-12-05, 99.2% of the gate). `binary-budget.mjs` already has `--json --strict` and `size-budget.json` exists; `Cargo.toml:68-72` already sets LTO, strip, `panic=abort`. Wire it into CI (nothing in `.github` calls it), inject all hard-coded homepage measurements (not only the binary), fix the "25 MB" vs 25 MiB wording (`index.html:503`), and publish shell binary and installed size separately.
- **I62 — Theme button (S).** The 20-line palette logic is real (`vibe:site/src/layout/palette.ts`). Better for Mini: cycle the real packs, copied into `public/` by `scripts/sync-assets.mjs` (the site is "no build, no dependencies"). `site.css` has ~87 hard-coded colours; scope the re-theme to `:root` tokens and leave the `.win` mock. Guard the 250 ms fade with reduced motion; keep the page working without JS.
- **I70 — README and homepage lead (S for copy).** Vibe's candid status footer is commented out (`vibe:site/src/pages/AppPage.tsx:137`), so do not cite it. Mini's homepage already has honest status (`index.html:82`) and a dated, hedged size section (`:502-503`). Real work: a benefit sentence in the README and the homepage lede, a README screenshot, the "Nothing is built" line in `docs/marketing/site-research.md`, and the size contradiction (I59). Decide the buyer (individual vs org/portal) first.

**Cross-cutting**
- **I63 — Scope freeze (M, 3).** Counts hold: ~108 lab flags, 9 `defaultOn`, `Palette.tsx` 1,566 lines (24 result kinds unverified). `DEFAULT_LAYOUT` is already `thread` and `DESIGN.md:34` records the "Dec 3" decision (Thread + Lens), but the Status line (`DESIGN.md:3`) is stale. Only 7 sidebar layouts are core. `labs.ts:718` states a "nothing is removed or hidden on its own" policy, so auto-retiring labs needs an explicit product decision. `usage.ts` has no per-lab counter and counting is opt-out, so use a maintainer review list, not auto-expiry. Do not present this as a speed fix.

---

## 6. Contested ideas

The pipeline marked none as "contested". These four ended as "already in Mini" with a split between the two reviewers. Both positions are given.

- **I24 — Calm tool timeline.** *Mini reviewer:* a smaller delta than claimed. `StepsBlock` (`parts.tsx:548-578`) already has "N actions · families · duration", `groupSteps` batches reads, and live "Thinking…" lines exist. Missing: last-step title and "K failed" in the header, default-closed with auto-open on waiting/failed, a 14×140 detail cap (only a 200-char cut at `parts.tsx:244`). *Vibe reviewer:* effectively already in Mini; collapsing by default conflicts with the deliberate "open from the start" choice and with a correctness-oriented product; no density setting is needed. *Common ground:* a header micro-tweak only. Keep the existing open-by-default behaviour. DiffView's `DIFF_COLLAPSED_LINES` is 24, not an existing 14/8.
- **I31 — MRU Ctrl+Tab cycler.** *Mini reviewer:* no Ctrl+Tab MRU exists; `RuntimeSwitcher` is a windows switcher whose thumbnails are icon glyphs, not screenshots. *Vibe reviewer:* Mini already has it as the **Glide** lab (`Glide.tsx`, `state/glide.ts`, `glideStore.ts` `glideMru`/`glideRelease`, tests in `glide.ui.test.ts`), with live status on cards. *Resolution:* the Vibe reviewer found the code the other missed. Graduate the Glide lab and test it in WKWebView, WebView2 and WebKitGTK. A cross-workspace back/forward history (200 entries in Vibe, `vibe:src/shell/navigation.rs:5-59`) is unverified in Mini and is a separate small item. Skip screenshot thumbnails.
- **I50 — Terminal rendering polish.** *Mini reviewer:* already in Mini (`theme.ts` schemes, `live.ts:301,307-308,420,775-777`, padding at `styles.css:96`). *Vibe reviewer:* confirmed with corrections but agrees the same items exist. *Residue:* line height 1.2→~1.3, a smoothScroll default decision (setting exists; keep off, or on only with WebGL), and checking whether xterm 6.0.0 honours DECSET 2026 (not verified; there is no Mini-side switch).
- **C02 — Storage manager.** *Mini reviewer:* already in Mini. Sysmon Diagnostics has a bounded background disk scan (8 s budget, 400k entries), seven categories, a confirmed "Clear cache…" and a UI (`crates/mini-host/src/metrics.rs`, `apps/sysmon/src/ui/Diagnostics.tsx`). *Vibe reviewer:* real shipped code in Vibe, but a different problem: Vibe's cap of 20,000 applies only to build-output discovery (`vibe:src/storage.rs:264-272`), and `refs/gx/discarded` is a git-only worktree backup, not a general trash. *Residue:* per-app and per-project breakdown, a cancel flag, a deletable agent-snapshot category through the existing confirm pattern, and the already-planned Trash design. Not a new manager.

---

## 7. Already in Mini / where Mini is ahead

| Id | Idea | Where it already is | Remaining delta |
|---|---|---|---|
| I27 | Usage ring | `claude_runtime.rs:80-122` `get_usage` control request (3 s); `provider_quota.rs`; `acp_registration.rs:320`; `ProviderQuotaWindow` (`ui/shell/src/api/client.ts:191-199`); rendered in `pages/settings/Models.tsx:185-193` | A small ring in `Composer.tsx` using `min(100 − usedPercent)` and a shared formatter. No Codex reader found; check the Codex app-server before using any unofficial endpoint. Do not read `~/.codex/auth.json`. |
| I18 | Inject a token set into app iframes | `pack {tokens}`, `accent`, `contrast`, `appearance` messages; SDK writes custom properties (`sdk/js/src/mini.ts`, `protocol.ts:158`); blocking boot script (`sdk/js/src/vite.ts:121`); `::selection` at 26% (`tokens.css:418`) | A documented alias set (font, mono, small, radius, zoom) for apps that do not use the kit. Additive, no version bump. |
| C03 | Pause polling when hidden | `AppFrame.tsx:145-163` posts `visibility` and `lifecycle`; `mini.activeInterval`/`onActive` (`sdk/js/src/mini.ts:925-976`); shell `visibleInterval.ts` | An audit-and-migrate task: raw `setInterval` sites in `apps/agent/src/ui` (Companions, Working, roomData, Shades, Porthole, RunClock, `changeSetActions.ts`, `nightCrewDesk.ts`, `controller.ts:4125`) and `apps/browser/src`. An optional "blurred" cadence. Measure first. Vibe's 2 s/8 s/20 s git cadence is unverified. |
| I15 | Pane add/remove tween | `grid-template-columns` transition, off while resizing and under reduced motion (`styles.css:184-187`); FLIP-style settle (`Panes.tsx:197-215`) | Check whether 1→2 and 2→3 mode changes interpolate; maybe gate the transition on membership changes. No width or `scaleX` tween. |
| C01 | Shortcut editor | `shortcutsModel.ts` (`conflicts`, `assign`, `resetTo`, `reservedChords`, `checkChord`, `chordFromEvent`), `HyperMap.tsx`, palette command `editShortcuts` (`commands.ts:264`), tests | Audit per-row reset and reset-all, and override forwarding into iframe apps. |
| I61 | Per-platform labels and sizes | `tools/site-web/public/index.html` already shows macOS 13+ (Apple silicon/Intel), Linux glibc 2.39 and WebKitGTK 4.1, a beta strip and an unsigned-installer note. A prerelease is published. | Per-asset sizes (static manifest, not a client API call) and an optional OS-detect highlight. The real downloads page (`mini-platform-downloads.web.app`) is not in `tools/site-web`: locate its source first. |
| I24, I31, I50, C02 | see section 6 | | |

**Where Mini is ahead of Vibe (from reviews):**
- *Snapshot-swap occlusion* for overlays above native pages, with ack and lease (`crates/mini-desktop/src/occlusion.rs:1-17`). Vibe only hides the browser view.
- *Approval card* with 500 ms click guard, stain flag and exact What/Where/Cost/Undo cells (`ApprovalCard.tsx`), plus a host delivery channel with DND, rate limits and coalescing (`delivery.rs`).
- *Capability-gated sandbox*, hashed packages, install-time capability review with plain sentences, trust ledger. Vibe's extensions run with user permissions.
- *Fixed accessibility chords* with AltGr/IME guards (`Frame.tsx:168-200`).
- *Shortcut editor with a Hyper layer*, per-pack hairlines and contrast checks, nine theme packs with a three-level motion setting (System/Full/Reduced/Off).
- *Push-based fs.watch* in the host (Vibe polls), and terminal OSC 133 shell integration.
- *Conflict-refusing file rewind* with dry-run preview; richer replay and change-set machinery.
- *Quota reading through the harness's own control protocol* rather than scraping `claude --print /usage`.
- *First-class MCP server* with per-agent tokens and approvals.

---

## 8. Refuted ideas and do-not-copy list

**Refuted**
- **I28 — Cross-harness handoff with a byte-budgeted transcript.** Vibe needs it because each agent CLI keeps its own session. Mini's model is per-message state in one chat (`controller.ts:5652`; picker in `Composer.tsx:150-156`), so history already carries across a model switch. `HandoffPreview.tsx` and `virtual.ts`'s `handoff_to_bot` are Portal/bot task handoffs, not conversation transfer. Only a narrow variant survives: a byte budget (first request if ≤24 KB, newest whole turns up to 48 KB, "[N earlier turns omitted]") for `forkConversation`/`branchFromItem` in `core/branch.ts`, using the existing `prefillText` path. Not worth building without a use case. Not verified: whether any provider keeps session state host-side.

**Do not copy**
- A GPU/GPUI rewrite, or promising "no JS runtime" parity.
- Vibe's trust model for extensions (no sandbox; a bare `reviewed` boolean in a GitHub JSON file; panel URLs with no credential and Origin checks left to authors).
- One turn per page with only a rail; unvirtualised transcript; polling-only file watching; `afplay` sounds; macOS-only real NSEvent injection as the only path.
- Vibe's 340 ms overshoot on every open. Mini's 70–170 ms tokens are already snappier. Adopt "instant by default", not the swing.
- No tooltips, no focus rings, no scrollbar styling, hard-clipped titles with no ellipsis, dim low-contrast text. These hurt accessibility; Mini's org users need them.
- A single fixed accent (neon fails contrast on light themes); a 3-colour theme as the only model.
- A bare-letter `a` approve key; silent auto-created worktrees; reading `~/.codex` or `~/.claude` paths without asking; copying `.env` by default.
- Non-atomic state persistence (`fs::write`); Mini needs atomic, durable writes.
- Cookie import from other browsers (conflicts with per-project identities); public Cloudflare quick tunnels without an explicit grant; denying camera/mic with no prompt UI.
- Bundling a custom font and a 1.8 s animation for first run; an HMAC invite-cookie gate (Vibe's own site dropped it).
- A 26 MB, 4K, 60 fps hero with an audio track and a 1.97 MB PNG poster.
- GPU-rendered proof points and the unmeasured "~20 MB" claim; publish only measured numbers.
- Hand-maintained skill text that drifts from the CLI (Vibe's `SKILL.md` line 8 says panels do not exist while docs and code ship them).
- Using the demo footage's frame counts as a perf budget.

---

## 9. Coverage notes and limits

**Analysed.** Observers: 6/6 video, 7/7 Vibe source, 7/7 Mini, 8/8 ideators (all succeeded). 70 raw ideas, 14 merged as duplicates; each was reviewed by a Mini-side and a Vibe-side reviewer. The "Mini today" and "Vibe" claims in this report come from those reviews. Where reviewers disagreed with the ideator, the report states the corrected version.

**Not done or not verified**
- **Nothing was run or built.** Vibe was not installed. Vibe's ~20 MB and startup times are unmeasured.
- **All timings are from marketing videos.** They are edited. Frame counts at 30 fps cannot resolve <33 ms. Hex colours were sampled from H.264 yuv420 (±3) or estimated visually. Several frame-level checks (1 fps sheets) cannot show 16 ms events.
- **Many reviewers read source and docs through rendered images.** Line numbers are approximate in several places. Items marked "unverified" in the text had no confirming read.
- Not verified in video or source: hero's 15 Hz stretch cause; the "20,000 cap" scope beyond build-output search; Vibe's git-poll cadence (2/8/20 s); whether Vibe's PTY host is a separate OS process; Vibe's 400-line expansion cap; the 16% modal scrim and centring; `hero.mp4` timestamps in I32, I34, I64.
- Not verified in Mini: first-paint behaviour on macOS glass; whether parked frames mount iframes at startup; whether `ActionGateway::invoke` validates arguments; whether `pty.rs` can spawn `ssh` under the consent model; Windows ConPTY survival; the "24 result kinds" and "~118k lines" figures; whether the shell receives a cross-workspace agent run-state feed; where the real downloads site source lives; whether the release workflows call `binary-budget.mjs` indirectly; the "~35 keyframes" count (one reviewer counted 15 `infinite` matches in the kit).
- The Mini working tree has many uncommitted edits (including `apps/agent` ChangesPane, ReplayScrubber, controller and `packages/catalog.json`). Reviews read the tree as it was. `docs/research/BROWSER_ENGINES.md` is under `research/`, not `docs/`. `ui/core`, `ui/themes` and `ui/TOKEN-MAP.md` do not exist; the real files are under `ui/mock/` and `ui/shell/src/themes/`. `docs/PERFORMANCE-2026-11-17.md` evidence files may be in `/tmp` paths that no longer exist.

**Critic notes (carried forward)**
- The Mini check behind C01–C03 was shallow, and **all three turned out to be already in Mini**, because the grep missed `shortcutsModel`, `HyperMap`, `metrics.rs`, `visibleInterval` and `activeInterval`. Treat any "no X exists" statement in this pipeline as unconfirmed until someone has searched by concept.
- Observed in Vibe but **not** turned into an idea or verified against Mini: per-pane float/maximise/minimise-to-chip; docks where each tool remembers its home with named drop zones; dormant restored agent panes released when idle (partly covered by I05 item 4 and I34); diff-checked 2 s persistence; a permission prompt that collapses to a muted receipt; an extension-panel failure view with log tail and Restart (see I41). Several may already exist under Mini's launcher and arrange code.
- Thin evidence on "why it is fast": the ranked causes are GPUI-specific (section 2.2). No idea measures Mini's *idle* cost (CPU and wakeups); I06 covers input-to-paint only. An idle-wakeups-per-app measurement would be the natural next step and feeds C03 and I17.
- Thin evidence on selection and focus expression, opaque per-theme diff colours (`vibe:src/workbench/diff.rs:143-157` mixes tone into the real background; Mini was not checked) and the terminal inverse-video selection.
- Single-source claims: idle-frame duplication and the 15 Hz stepping come from edited footage. Verified motion numbers come from code (340 ms, 280 ms, 16 ms ticks), not from frames.
