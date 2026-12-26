// Settings › Shortcuts › Gestures, the pure half: which gestures Mini hears on its own parts of the window, what each one
// does, and how a sideways swipe is read from a trackpad or a touch. A gesture is one more way to run a command that
// already exists, exactly as a key is (state/shortcutsModel.ts): it adds no command and skips no question a command asks.
//
// Only Mini's own parts hear gestures (the sidebar, the top bar, a pane's name). An app or a web page keeps every gesture
// made over it, so assigning one here can never take a page's back swipe or a map's pinch.
// No DOM and no host here; state/gestures.ts holds the signal, the saving and the running.

import { trackpadName } from "@mini/kit";

export const GESTURES_KEY = "gestures";

/** What a two-way gesture steps through: back with one direction, on with the other. */
export type StepTarget = "workspace" | "space" | "room" | "pane";
export type SwipeGesture = "sidebar.swipe" | "topbar.swipe";
export type PressGesture = "shell.pinch" | "pane.double" | "pane.middle";
export type GestureId = SwipeGesture | PressGesture;

/** Two-way gestures, as the page lists them. */
export const SWIPES: readonly { id: SwipeGesture; title: string; sub: string }[] = [
  { id: "sidebar.swipe", title: "Swipe sideways on the sidebar", get sub() { return `Two fingers on a ${trackpadName()}, one on a touch screen.`; } },
  { id: "topbar.swipe", title: "Swipe sideways on the top bar", get sub() { return `Two fingers on a ${trackpadName()}.`; } },
];
/** One-way gestures: each runs one action. */
export const PRESSES: readonly { id: PressGesture; title: string; sub: string }[] = [
  { id: "pane.double", title: "Double-click a pane's name", sub: "The action works on that pane." },
  { id: "pane.middle", title: "Middle-click a pane's name", sub: "The action works on that pane." },
  { id: "shell.pinch", title: "Pinch on the sidebar or top bar", get sub() { return `In or out, on a ${trackpadName()}.`; } },
];

export const STEP_CHOICES: readonly { value: StepTarget | "none"; label: string }[] = [
  { value: "workspace", label: "Switch workspace" },
  { value: "space", label: "Switch space in the sidebar" },
  { value: "room", label: "Switch room" },
  { value: "pane", label: "Switch pane" },
  { value: "none", label: "Do nothing" },
];

/** The person's gestures. `null` is "do nothing"; a gesture that is absent keeps its default. */
export interface GesturePrefs {
  swipes: Partial<Record<SwipeGesture, StepTarget | null>>;
  presses: Partial<Record<PressGesture, string | null>>;
}
export const EMPTY_GESTURES: GesturePrefs = { swipes: {}, presses: {} };

/** What each gesture does before the person changes it: only the sidebar swipe Mini always had. */
export const GESTURE_DEFAULTS: { swipes: Record<SwipeGesture, StepTarget | null>; presses: Record<PressGesture, string | null> } = {
  swipes: { "sidebar.swipe": "workspace", "topbar.swipe": null },
  presses: { "shell.pinch": null, "pane.double": null, "pane.middle": null },
};

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const STEPS: readonly string[] = ["workspace", "space", "room", "pane"];
/** A command's name as state/shortcutsModel.ts `parsePrefs` keeps them. */
const COMMAND = /^[\w.:/-]{1,120}$/;

/** Read the saved value defensively: an unknown gesture, step or a malformed command name is dropped. */
export function parseGestures(v: unknown): GesturePrefs {
  const out: GesturePrefs = { swipes: {}, presses: {} };
  if (!isObj(v)) return out;
  const swipes = isObj(v.swipes) ? v.swipes : {};
  const presses = isObj(v.presses) ? v.presses : {};
  for (const { id } of SWIPES) {
    const s = swipes[id];
    if (s === null || (typeof s === "string" && STEPS.includes(s))) out.swipes[id] = s as StepTarget | null;
  }
  for (const { id } of PRESSES) {
    const s = presses[id];
    if (s === null || (typeof s === "string" && COMMAND.test(s))) out.presses[id] = s as string | null;
  }
  return out;
}

export const swipeOf = (p: GesturePrefs, id: SwipeGesture): StepTarget | null => {
  const v = p.swipes[id];
  return v !== undefined ? v : GESTURE_DEFAULTS.swipes[id];
};
export const pressOf = (p: GesturePrefs, id: PressGesture): string | null => {
  const v = p.presses[id];
  return v !== undefined ? v : GESTURE_DEFAULTS.presses[id];
};

/** `p` with one gesture set; a value that is the default is not stored, so a later default reaches people who never chose. */
export function setSwipe(p: GesturePrefs, id: SwipeGesture, to: StepTarget | null): GesturePrefs {
  const swipes = { ...p.swipes };
  if (to === GESTURE_DEFAULTS.swipes[id]) delete swipes[id]; else swipes[id] = to;
  return { ...p, swipes };
}
export function setPress(p: GesturePrefs, id: PressGesture, to: string | null): GesturePrefs {
  const presses = { ...p.presses };
  if (to === GESTURE_DEFAULTS.presses[id]) delete presses[id]; else presses[id] = to;
  return { ...p, presses };
}
export const gesturesChanged = (p: GesturePrefs): number => Object.keys(p.swipes).length + Object.keys(p.presses).length;

/** The command a swipe runs: `delta` is 1 for fingers moving left (on, as turning a page) and -1 for back. */
export function stepCommand(to: StepTarget, delta: 1 | -1): string {
  if (to === "workspace") return delta > 0 ? "workspaceNext" : "workspacePrev";
  if (to === "space") return delta > 0 ? "spaces.next" : "spaces.previous";
  if (to === "room") return delta > 0 ? "rooms.next" : "rooms.previous";
  return delta > 0 ? "pane.focusNext" : "pane.focusPrevious";
}

/** The pane `delta` columns from the one in focus, wrapping; null with fewer than two. */
export function stepPane(ids: readonly string[], focused: string | null, delta: 1 | -1): string | null {
  if (ids.length < 2) return null;
  const at = focused ? ids.indexOf(focused) : -1;
  if (at < 0) return ids[delta > 0 ? 0 : ids.length - 1] ?? null;
  return ids[(at + delta + ids.length) % ids.length] ?? null;
}

// ---------------------------------------------------------------- reading a swipe

/** How far a sideways swipe must travel, px. */
export const SWIPE_PX = 48;
/** A pause this long ends a trackpad gesture. Its inertia keeps it alive, so one swipe is one step. */
export const SWIPE_IDLE_MS = 240;

export interface WheelLike { deltaX: number; deltaY: number; deltaMode: number; ctrlKey: boolean }
/** Where a trackpad swipe stands. `blocked`: it started over something that scrolls sideways itself. */
export interface SwipeState { dx: number; at: number; locked: boolean; blocked: boolean; target: unknown }
export const swipeStart = (): SwipeState => ({ dx: 0, at: -Infinity, locked: false, blocked: false, target: null });

/**
 * One wheel event of a sideways swipe. `take`: the event is Mini's (the page must not scroll or go back with it). `step`: the
 * swipe just travelled far enough. A finished swipe stays locked through its inertia. `scrolls` is asked once per gesture:
 * does something under the pointer scroll sideways itself (a wide table, a strip of tabs)? Then the swipe is left to it.
 */
export function swipeWheel(s: SwipeState, e: WheelLike, o: { now: number; target: unknown; width: number; scrolls: () => boolean }): { state: SwipeState; take: boolean; step: 1 | -1 | 0 } {
  // A pinch comes as a wheel with Ctrl held; an up or down scroll is the list's.
  if (e.ctrlKey || Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return { state: s, take: false, step: 0 };
  const live = o.now - s.at <= SWIPE_IDLE_MS;
  if (s.locked && live) return { state: { ...s, at: o.now }, take: true, step: 0 };
  const cur = !live || s.target !== o.target ? { dx: 0, at: s.at, locked: false, blocked: o.scrolls(), target: o.target } : s;
  if (cur.blocked) return { state: { ...cur, at: o.now }, take: false, step: 0 };
  const scale = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? o.width || 252 : 1;
  const dx = cur.dx + e.deltaX * scale;
  if (Math.abs(dx) < SWIPE_PX) return { state: { ...cur, dx, at: o.now }, take: true, step: 0 };
  return { state: { ...cur, dx: 0, at: o.now, locked: true }, take: true, step: dx > 0 ? 1 : -1 };
}

/** What one finger's finished path was: a step on or back, or nothing (too short, or more down than across). */
export function swipeTouch(dx: number, dy: number): 1 | -1 | 0 {
  if (Math.abs(dx) < SWIPE_PX || Math.abs(dx) <= Math.abs(dy) * 1.5) return 0;
  return dx < 0 ? 1 : -1;
}
