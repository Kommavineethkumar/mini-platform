// The runtime of the Look's Auto rules (docs/design/quick-style/DESIGN.md, "Auto rules"; the model is state/autoLook.ts).
//
// - When: at start (once the shell has read the core settings), on a timer set for the next schedule boundary, on a debounced
//   window resize, on a display change, when the focused pane's app or the active workspace changes, when the page becomes visible again (a sleep, a clock or time zone change) and on a
//   coarse one-minute backstop. Timers and listeners exist only while Auto is on and has rules.
// - What: only when the winning rule changes (its id or its Look) is anything applied, and through the same `applyLook` a
//   click on a Look uses, so the panel, Settings and the other windows follow as for a manual pick and nothing flickers.
// - The person wins: a change to the theme or the Look while a rule is applied pauses Auto until the winning rule changes
//   again (or Resume). When no rule wins any more, what was on screen before the first rule is put back, unless the person
//   changed it meanwhile.
// - Where: the main window only. Runtime windows, the palette and the menu bar window never run it, so two windows with
//   different widths cannot fight over the (shared) theme.
import { computed, effect, signal, untracked, type ReadonlySignal } from "@preact/signals";
import type { Look } from "./appearance";
import { autoPref, evaluate, nextBoundary, parseRule, type AutoRule, type Displays, type LookRef } from "./autoLook";
import { allLooks, applyLook, currentLook } from "./looks";
import { activeWorkspaceId, focused } from "./store";

type Fields = Omit<Look, "id" | "name">;
export const RESIZE_DEBOUNCE_MS = 250;
export const BACKSTOP_MS = 60_000;
/** Changes seen this soon after an apply are the apply itself settling, not the person. */
export const APPLY_SETTLE_MS = 1000;
/** A boundary timer is never set further out than this (the backstop and visibilitychange cover the rest). */
const MAX_TIMER_MS = 6 * 3600_000;
const STATE_LS = "mini.autoLook.state";

export interface AutoDeps {
  now: () => Date;
  width: () => number;
  displays: () => Displays | undefined;
  /** The app id of the focused pane (App rules), undefined when none. */
  app: () => string | undefined;
  /** The active workspace's id (Workspace rules), undefined or empty when unknown. */
  workspace: () => string | undefined;
  current: ReadonlySignal<Fields>;
  looks: ReadonlySignal<readonly Look[]>;
  apply: (fields: Fields) => void;
  /** Where window events come from (resize, visibilitychange); null in tests that drive it by hand. */
  win: Window | null;
}

/**
 * The displays, as far as a web page can tell: `screen.isExtended` (Window Management API; Chromium engines) says whether a
 * second display is attached. A page cannot tell built-in from external, so one display counts as built-in. Undefined where
 * the engine does not report it (WebKit today): display rules then never match, and the UI says so.
 */
export function webDisplays(): Displays | undefined {
  let s: (Screen & { isExtended?: unknown }) | undefined;
  try { s = typeof screen === "undefined" ? undefined : screen; } catch { s = undefined; }
  if (!s || typeof s.isExtended !== "boolean") return undefined;
  return { builtin: true, external: s.isExtended ? 1 : 0 };
}

interface RunState { key: string | null; ruleId: string | null; applied: Partial<Fields> | null; base: Fields | null; paused: boolean }
const EMPTY: RunState = { key: null, ruleId: null, applied: null, base: null, paused: false };

export interface AutoStatus { enabled: boolean; rule: AutoRule | null; paused: boolean; displaysKnown: boolean }
const state = signal<RunState>(EMPTY);
const rulesById = computed(() => new Map(autoPref.value.rules.map((r) => [r.id, r])));
const displaysKnown = signal(false);
/** What the panel and Settings show: the rule applied now, and whether the person paused it. */
export const autoStatus = computed<AutoStatus>(() => {
  const s = state.value, a = autoPref.value;
  return { enabled: a.enabled, rule: s.ruleId ? rulesById.value.get(s.ruleId) ?? null : null, paused: s.paused, displaysKnown: displaysKnown.value };
});

const lookKey = (r: AutoRule) => `${r.id}|${typeof r.look === "string" ? r.look : `theme:${r.look.theme}`}`;
function resolve(ref: LookRef, looks: readonly Look[]): Partial<Fields> | null {
  if (typeof ref !== "string") return { theme: ref.theme };
  const l = looks.find((x) => x.id === ref);
  if (!l) return null;
  const { id: _i, name: _n, ...fields } = l;
  return fields;
}
const matches = (cur: Fields, want: Partial<Fields>) => (Object.keys(want) as (keyof Fields)[]).every((k) => cur[k] === want[k]);

function loadState(): RunState {
  try {
    const v = JSON.parse(localStorage.getItem(STATE_LS) ?? "null") as RunState | null;
    if (v && typeof v === "object" && (v.key === null || typeof v.key === "string") && typeof v.paused === "boolean") return { ...EMPTY, ...v };
  } catch { /* private mode, junk */ }
  return EMPTY;
}
function saveState(s: RunState) {
  state.value = s;
  try { if (s.key) localStorage.setItem(STATE_LS, JSON.stringify(s)); else localStorage.removeItem(STATE_LS); } catch { /* private mode */ }
}

let deps: AutoDeps | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
let backstop: ReturnType<typeof setInterval> | undefined;
let resizeT: ReturnType<typeof setTimeout> | undefined;
let lastApplyAt = -Infinity;
let unlisten: (() => void) | null = null;

function apply(target: Partial<Fields>) {
  const d = deps!;
  lastApplyAt = d.now().getTime();
  d.apply({ ...d.current.peek(), ...target });
}

/** Look again now: apply when the winning rule changed, and set the next boundary timer. */
export function reevaluate(): void {
  const d = deps;
  if (!d) return;
  const a = autoPref.peek();
  const live = a.enabled && a.rules.length > 0;
  listen(live);
  if (!live) { clearTimers(); if (state.peek().key) saveState(EMPTY); return; }
  const looks = d.looks.peek();
  const now = d.now();
  const displays = d.displays();
  displaysKnown.value = !!displays;
  const rule = evaluate(a.rules, { now, width: d.width(), displays, app: d.app(), workspace: d.workspace(), hasLook: (id) => looks.some((l) => l.id === id) });
  const key = rule ? lookKey(rule) : null;
  const s = state.peek();
  if (key !== s.key) {
    const cur = d.current.peek();
    if (rule) {
      const target = resolve(rule.look, looks)!;
      const base = s.key === null || s.paused || !s.base ? cur : s.base;
      apply(target);
      saveState({ key, ruleId: rule.id, applied: target, base, paused: false });
    } else {
      if (!s.paused && s.base && s.applied && matches(cur, s.applied)) apply(s.base);
      saveState(EMPTY);
    }
  }
  schedule(now);
}

/** Resume a paused rule: apply it again. */
export function resumeAuto(): boolean {
  const d = deps, s = state.peek();
  if (!d || !s.key || !s.paused || !s.ruleId) return false;
  const rule = rulesById.peek().get(s.ruleId);
  const target = rule && resolve(rule.look, d.looks.peek());
  if (!target) { saveState(EMPTY); reevaluate(); return false; }
  apply(target);
  saveState({ ...s, applied: target, paused: false });
  return true;
}

function clearTimers() {
  clearTimeout(timer); timer = undefined;
  clearInterval(backstop); backstop = undefined;
  clearTimeout(resizeT); resizeT = undefined;
}
function schedule(now: Date) {
  clearTimeout(timer); timer = undefined;
  const rules = autoPref.peek().rules.map(parseRule).filter((r): r is AutoRule => !!r);
  const next = nextBoundary(rules, now);
  if (next) timer = setTimeout(reevaluate, Math.min(MAX_TIMER_MS, Math.max(0, next.getTime() - now.getTime()) + 50));
  if (backstop === undefined) backstop = setInterval(reevaluate, BACKSTOP_MS);
}
const onResize = () => { clearTimeout(resizeT); resizeT = setTimeout(reevaluate, RESIZE_DEBOUNCE_MS); };
const onVisible = () => { if (typeof document === "undefined" || document.visibilityState !== "hidden") reevaluate(); };
function listen(on: boolean) {
  if (!on) { unlisten?.(); unlisten = null; return; }
  if (unlisten || !deps?.win) return;
  const w = deps.win;
  const offs: (() => void)[] = [];
  const add = (t: EventTarget | null | undefined, ev: string, f: () => void) => {
    if (!t || typeof t.addEventListener !== "function") return;
    t.addEventListener(ev, f); offs.push(() => t.removeEventListener(ev, f));
  };
  add(w, "resize", onResize);
  add(w.document, "visibilitychange", onVisible);
  add(w, "focus", onVisible);
  // A display attached or removed (Window Management API), or the window moved to a screen with another pixel ratio.
  try { add(w.screen as unknown as EventTarget, "change", onResize); } catch { /* no screen */ }
  try {
    const mq = w.matchMedia?.(`(resolution: ${w.devicePixelRatio || 1}dppx)`);
    add(mq as unknown as EventTarget, "change", onResize);
  } catch { /* no matchMedia */ }
  unlisten = () => { for (const f of offs) f(); };
}

let stopEffects: (() => void)[] = [];
/** Start the runtime (the main window calls this once the core settings are read). Returns the stop. */
export function startAutoLook(o: Partial<AutoDeps> = {}): () => void {
  stopAutoLook();
  const w = typeof window === "undefined" ? null : window;
  deps = {
    now: () => new Date(), width: () => (w ? w.innerWidth : 0), displays: webDisplays,
    app: () => focused.peek()?.appId, workspace: () => activeWorkspaceId.peek() || undefined,
    current: currentLook, looks: allLooks, apply: applyLook, win: w, ...o,
  };
  state.value = loadState();
  const d = deps;
  // The rules or the Looks changed: look again.
  stopEffects.push(effect(() => { void autoPref.value; void d.looks.value; reevaluate(); }));
  // The focused pane's app or the active workspace changed (App and Workspace rules): look again. Only the app id and the
  // workspace id are read, so a title or a pane resize does not.
  const focusedApp = computed(() => focused.value?.appId);
  stopEffects.push(effect(() => { void focusedApp.value; void activeWorkspaceId.value; untracked(reevaluate); }));
  // The person changed the theme or the Look while a rule holds it: pause until the winning rule changes.
  stopEffects.push(effect(() => {
    const cur = d.current.value;
    const s = state.peek();
    if (!s.key || s.paused || !s.applied || matches(cur, s.applied)) return;
    if (d.now().getTime() - lastApplyAt < APPLY_SETTLE_MS) return;
    saveState({ ...s, paused: true });
  }));
  return stopAutoLook;
}
export function stopAutoLook(): void {
  for (const f of stopEffects) f();
  stopEffects = [];
  clearTimers();
  listen(false);
  deps = null;
}
/** For tests: forget everything, including the device copy. */
export function resetAutoLookForTests(): void {
  stopAutoLook();
  lastApplyAt = -Infinity;
  saveState(EMPTY);
  displaysKnown.value = false;
}
