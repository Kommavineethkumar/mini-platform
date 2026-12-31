// Pointer tail (Labs: labs.pointertail), the store. The model is state/pointerTail.ts, the view frame/PointerTail.tsx.
//
// Where the pointer and the caret are comes from two places: the shell's own window (its band, sidebar, seams and core pages,
// and the text fields there), and app frames, which say `tail.at` only while the lab is on (the SDK's ./tail, asked with
// `tail.watch`; a frame that loads later hears it with its `init`, AppFrame.tsx). Positions only, kept in this window's memory.
//
// What it may do, and nothing else:
//   Stop    a run's own Stop from its sidebar row (`sidebar.action {id, action: "stop"}`, frame/sidebar/commands.ts), exactly
//           what the sidebar's Stop run does
//   Steer   one line to an Agent run through the Agent's own `agent.run.steer.v1`, run as the person like any action the
//           command bar runs, so the usual rules and approvals apply; nothing new is let in
//   Open    an entry lands in the pane that owns it, or splits beside the focused pane (the island card's rule, `landThen`), and
//           is opened there; the actions an entry declared are routed exactly as the island routes them (state/islandActivities.ts)
//   Review  an approval is only a mark: it opens the shell's approval card (or Requests); the tail never answers one
// While the window is not focused, and on touch, the tail is not shown and the island is the status, as before. Mini's own menu bar
// window takes the keyboard too, but the person is still in Mini: the tail keeps its place while it is open. With nothing to say the
// island keeps out of the bar either way (`islandTailed`), so what stands there does not change with the focus.
import { computed, signal } from "@preact/signals";
import type { InvokeResponse } from "@mini/types";
import { dropCaretRoom, readCaret } from "@mini/sdk/tail";
import type { TailAtMessage } from "@mini/types/tail";
import { api } from "../api/client";
import { broadcast, handleCentrally } from "../frame/bridge";
import { frameEl } from "../frame/layoutEdit/pointFrame";
import { sidebarCommand } from "../frame/sidebar/commands";
import { routeEnv } from "../frame/voice/routeEnv";
import { audienceContext } from "./audience";
import { activityNow, activityState, routeAct } from "./islandActivities";
import { landThen } from "./islandControlsStore";
import { presented } from "./islandPresented";
import { menubarHasPerson } from "./desktopBridge";
import { islandSettled } from "./tideSettledIsland";
import { labPointerTail } from "./labSignals";
import {
  AGENT_APP, EDGE, HOLD_MS, PARK_MS, SLOP, caretAt as placeAtCaret, followAt, paneFor, parkAt, reaching, runsFrom, tailItems,
  type Box, type Pt, type Size, type TailItem,
} from "./pointerTail";
import { entries } from "./sidebar";
import type { SbEntry } from "./sidebarModel";
import { coarsePointer, failToast, islandEntries, tabletMode, toast, windowAttended } from "./store";

/** The Agent's steer action (apps/agent/src/worker.ts), the way other apps and the CLI already steer a run. */
export const STEER_ACTION = "agent.run.steer.v1";
/** The most a one-line steer carries. */
export const STEER_MAX = 2000;
/** The pointer left a frame: if no other part of the window says where it went within this, it left the window. */
export const OUT_GRACE_MS = 200;
/** The least time between two reports of one kind from one frame; faster ones are dropped (the SDK says at most every 32 ms). */
export const FRAME_MIN_MS = 16;
/** A frame's Shift+Esc opens the menu at most this often. */
export const FRAME_UNFURL_MS = 300;
/** How long the window may be without the keyboard before the tail gives the status back: the desktop says a moment after the blur
 *  that it was Mini's own menu bar window that took it. */
export const BLUR_GRACE_MS = 150;

export interface TailDeps {
  /** The panes on screen, in the window's coordinates. */
  panes: () => Box[];
  /** Where a frame's viewport starts in the window (and how big it is), or null when it is not on screen. */
  frameAt: (item: string) => (Pt & Partial<Size>) | null;
  /** That frame is what the person sees at `p` (window coordinates): no page, sheet or dialog of the shell lies over it there. */
  frameShows: (item: string, p: Pt) => boolean;
  view: () => Size;
  /** The window is visible and focused (focus inside an app's frame counts). */
  focused: () => boolean;
  stop: (row: SbEntry) => Promise<unknown>;
  steer: (runId: string, text: string, id: string) => Promise<InvokeResponse>;
  route: (op: "open" | "action", key: string, action?: string) => void;
  /** Open a run's chat (its row's own activate). */
  openRun: (row: SbEntry) => Promise<unknown>;
  /** Land in `appId`'s pane (the focused one when it is the app's, else its first), or split beside the focused pane, then `then`. */
  land: (appId: string, then: () => unknown) => Promise<void>;
}

export const tailDeps: TailDeps = {
  panes: () => {
    if (typeof document === "undefined") return [];
    return [...document.querySelectorAll<HTMLElement>("section.pane[data-pane]")].flatMap((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 ? [{ x: r.left, y: r.top, w: r.width, h: r.height }] : [];
    });
  },
  frameAt: (item) => {
    const f = frameEl(item);
    if (!f) return null;
    const r = f.getBoundingClientRect();
    return r.width > 0 && r.height > 0 ? { x: r.left, y: r.top, w: r.width, h: r.height } : null;
  },
  frameShows: (item, p) => {
    const f = frameEl(item);
    if (!f) return false;
    if (typeof document.elementFromPoint !== "function") return true;
    const top = document.elementFromPoint(p.x, p.y);
    // The tail's own pill may be what lies at the point (it sits beside the pointer and under the caret's line).
    return top === f || !!top?.closest(".ptail");
  },
  view: () => (typeof window === "undefined" ? { w: 1200, h: 800 } : { w: window.innerWidth, h: window.innerHeight }),
  focused: windowAttended,
  stop: (row) => sidebarCommand(row, "action", { action: "stop" }),
  steer: (runId, text, id) => api.invoke({ action: STEER_ACTION, input: { task: runId, text, id } }),
  route: (op, key, action) => { routeAct(routeEnv, op, key, action, activityState.peek(), islandEntries.peek(), audienceContext.peek()); },
  openRun: (row) => sidebarCommand(row, "activate"),
  land: (appId, then) => landThen(appId, then),
};
let deps: TailDeps = tailDeps;
/** Test hook: swap the geometry and what the actions call. */
export function setTailDepsForTest(d: Partial<TailDeps> | null): void { deps = d ? { ...tailDeps, ...d } : tailDeps; }

// ---------------------------------------------------------------- state

/** The window is focused: the tail shows; otherwise the island does. */
export const tailFocused = signal(true);
/** Where the tail's top-left corner is, in the window. */
export const tailPos = signal<Pt>({ x: EDGE, y: EDGE });
/** Still for PARK_MS (or the pointer left the window): parked at the edge of the pane the work is in. */
export const tailParked = signal(true);
/** Pressed and held, not yet unfurled. */
export const tailHolding = signal(false);
/** Unfurled into the menu of running things. */
export const tailOpen = signal(false);
/** The item whose Steer box is open in the unfurled tail. */
export const tailSteer = signal<string | null>(null);
/** The folded tail's size, measured by the view. */
export const tailSize = signal<Size>({ w: 150, h: 28 });

/**
 * The tail can be the status in this window: the lab is on, the main pointer is a mouse or pen (not a finger) and the window is
 * not in tablet mode. Only then are app frames asked to say where the pointer is and to pass Shift+Esc on (`tail.watch`); on
 * touch, with a coarse pointer or in tablet mode the island is the status, and Shift+Esc stays the app's.
 */
export const tailWatched = computed(() => labPointerTail.value && !coarsePointer.value && !tabletMode.value);
/** The tail takes the island's place: it can be the status here (`tailWatched`) and the window is focused. */
export const tailShown = computed(() => tailWatched.value && tailFocused.value);
/** The island's pill keeps out of the top bar, which then has Voice alone (frame/Island.tsx, frame/voice/IslandHost.tsx): the tail is
 *  the status, or there is none to give. */
export const islandTailed = computed(() => tailShown.value || (tailWatched.value && presented().length === 0 && islandSettled().length === 0));
/** What it shows: the island's own list, the Agent's runs named. */
export const tailList = computed<TailItem[]>(() => tailItems(presented(), runsFrom(entries.value), activityNow.value));
/** Nothing runs, so there is no tail to place: no frame says where the pointer or the caret is, and none is looked for here. The
 *  caret of a text field is found by laying its words out once more, too much to do at each letter for something not drawn. */
const tailQuiet = computed(() => tailList.value.length === 0);
/** What frames are asked for. With the lab off this follows nothing that runs. */
const tailAsked = computed(() => (!tailWatched.value ? "off" : tailQuiet.value ? "quiet" : "on"));
/** What a frame is told while the tail can show here (`tailWatched`). */
export const tailWatchMessage = () => ({ type: "tail.watch" as const, on: true, ...(tailQuiet.peek() ? { quiet: true as const } : {}) });

let pointer: Pt | null = null;
let lastMove: Pt | null = null;
let caret: Box | null = null;
/** Where the pointer was when the caret took the lead: moving it away from there gives the lead back to the pointer. */
let caretPointer: Pt | null = null;
let parkTimer: ReturnType<typeof setTimeout> | null = null;
let holdTimer: ReturnType<typeof setTimeout> | null = null;
let outTimer: ReturnType<typeof setTimeout> | null = null;
let blurTimer: ReturnType<typeof setTimeout> | null = null;
let holdFrom: Pt | null = null;
/** When each frame last got a report of each kind through (`item:kind`), against a hostile frame's flood. */
const frameSeen = new Map<string, number>();

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
const clear = (t: ReturnType<typeof setTimeout> | null) => { if (t) clearTimeout(t); return null; };
const busy = () => tailOpen.peek() || tailHolding.peek();

/** Where the work is: the caret while typing, else the pointer, else the middle of the window. */
function work(): Pt {
  if (caret) return { x: caret.x + caret.w / 2, y: caret.y + caret.h / 2 };
  if (pointer) return pointer;
  const v = deps.view();
  return { x: v.w / 2, y: v.h / 2 };
}

function place(): void {
  if (busy()) return;
  const s = tailSize.peek(), v = deps.view();
  if (tailParked.peek() || (!caret && !pointer)) { const w = work(); tailPos.value = parkAt(w, paneFor(w, deps.panes(), v), s, v); return; }
  tailPos.value = caret ? placeAtCaret(caret, s, v) : followAt(pointer as Pt, s, v);
}

function parkNow(): void {
  parkTimer = null;
  if (busy()) { parkTimer = setTimeout(parkNow, PARK_MS); return; }
  tailParked.value = true;
  place();
}
function wake(): void {
  parkTimer = clear(parkTimer);
  tailParked.value = false;
  parkTimer = setTimeout(parkNow, PARK_MS);
}

/** The pointer is at `p` (window coordinates). */
export function pointerAt(p: Pt): void {
  if (!labPointerTail.peek()) return;
  outTimer = clear(outTimer);
  const prev = lastMove;
  lastMove = p;
  if (tailOpen.peek()) return;
  if (tailHolding.peek()) { if (holdFrom && dist(p, holdFrom) > SLOP) cancelHold(); return; }
  const at = tailPos.peek(), s = tailSize.peek();
  pointer = p;
  // Reaching for the tail: it holds still (parked stays parked) so it can be pressed.
  if (reaching(prev, p, { x: at.x, y: at.y, w: s.w, h: s.h })) return;
  if (caret && (!caretPointer || dist(p, caretPointer) > SLOP)) { caret = null; caretPointer = null; }
  if (caret) return;
  wake();
  place();
}

/** The person typed with the caret at `c` (window coordinates): the tail goes under the caret's line. */
export function caretAt(c: Box): void {
  if (!labPointerTail.peek() || busy()) return;
  caret = c;
  caretPointer = pointer;
  wake();
  place();
}

/** The pointer left the window: the tail parks at once. */
export function pointerGone(): void {
  outTimer = clear(outTimer);
  if (!labPointerTail.peek() || busy()) return;
  parkTimer = clear(parkTimer);
  tailParked.value = true;
  place();
}
/** The pointer left a frame or the shell's own window; unless another part says where it went soon, it left the window. */
function pointerLeft(): void {
  outTimer = clear(outTimer);
  outTimer = setTimeout(pointerGone, OUT_GRACE_MS);
}

const within = (v: number, max: number | undefined) => (max === undefined ? v : Math.min(Math.max(v, 0), max));

/** A frame's `tail.at` (checked in bridgeMsg.ts), turned into the window's coordinates. Read only with the lab on, and only
 *  from a frame that is on screen: a position is kept inside that frame's own rectangle, a flood is dropped, and a position
 *  where the shell has something over the frame (the Settings page, a sheet, a dialog) is not one the person's pointer or
 *  caret can be at, so it is dropped too. */
export function tailFromFrame(item: string, m: TailAtMessage): void {
  if (!labPointerTail.peek()) return;
  const f = deps.frameAt(item);
  if (!f) return;
  const kind = "unfurl" in m ? "unfurl" : "out" in m ? "out" : "caret" in m ? "caret" : "pointer";
  const key = `${item}:${kind}`, now = Date.now(), last = frameSeen.get(key);
  if (last !== undefined && now - last < (kind === "unfurl" ? FRAME_UNFURL_MS : FRAME_MIN_MS)) return;
  frameSeen.set(key, now);
  if ("unfurl" in m) { if (tailShown.peek()) toggleTail(); return; }
  if ("out" in m) { pointerLeft(); return; }
  // Just inside the frame's far edges, so the frame itself is what is asked about there.
  const seen = (x: number, y: number) =>
    deps.frameShows(item, { x: f.x + (f.w === undefined ? x : Math.min(x, Math.max(f.w - 1, 0))), y: f.y + (f.h === undefined ? y : Math.min(y, Math.max(f.h - 1, 0))) });
  if ("caret" in m) {
    const x = within(m.caret.x, f.w), y = within(m.caret.y, f.h);
    if (!seen(x, y)) return;
    caretAt({ x: f.x + x, y: f.y + y, w: within(m.caret.w, f.w === undefined ? undefined : f.w - x), h: within(m.caret.h, f.h === undefined ? undefined : f.h - y) });
  } else {
    const x = within(m.x, f.w), y = within(m.y, f.h);
    if (seen(x, y)) pointerAt({ x: f.x + x, y: f.y + y });
  }
}

/** The view measured the folded tail. */
export function setTailSize(s: Size): void {
  const was = tailSize.peek();
  if (Math.abs(was.w - s.w) < 0.5 && Math.abs(was.h - s.h) < 0.5) return;
  tailSize.value = s;
  place();
}

// ---------------------------------------------------------------- hold, unfurl, fold

function cancelHold(): void {
  holdTimer = clear(holdTimer);
  holdFrom = null;
  if (tailHolding.peek()) tailHolding.value = false;
}
/** Pressed on the tail at `p`: held still for HOLD_MS, it unfurls. */
export function holdStart(p: Pt): void {
  if (!tailShown.peek() || tailOpen.peek()) return;
  holdTimer = clear(holdTimer);
  holdFrom = p;
  tailHolding.value = true;
  holdTimer = setTimeout(() => { holdTimer = null; openTail(); }, HOLD_MS);
}
/** Moved while pressing: past SLOP it is not a hold. */
export function holdMove(p: Pt): void { if (holdFrom && dist(p, holdFrom) > SLOP) cancelHold(); }
/** Let go before it unfurled. */
export function holdEnd(): void { cancelHold(); }

/** Unfurl the tail into its menu. Only where the tail is the status (focused window, not touch). */
export function openTail(): boolean {
  cancelHold();
  if (!tailShown.peek()) return false;
  tailSteer.value = null;
  tailOpen.value = true;
  return true;
}
/** Fold it back; it follows (or parks) as before. */
export function closeTail(): void {
  cancelHold();
  if (!tailOpen.peek() && tailSteer.peek() === null) return;
  tailOpen.value = false;
  tailSteer.value = null;
  if (!tailParked.peek()) wake();
  place();
}
export function toggleTail(): void { if (tailOpen.peek()) closeTail(); else openTail(); }

// ---------------------------------------------------------------- what the unfurled tail does

/** Stop a run: its sidebar row's own Stop. */
export async function stopItem(item: TailItem): Promise<void> {
  const r = item.run;
  closeTail();
  if (!r) return;
  try { await deps.stop(r.entry); }
  catch (e) { failToast(e); }
}

/** Open the Steer box for an Agent run. */
export function beginSteer(item: TailItem): void {
  if (!tailOpen.peek() || !canSteer(item)) return;
  tailSteer.value = item.key;
}
export const canSteer = (item: TailItem) => !!item.run && item.run.appId === AGENT_APP;

let steerSeq = 0;
/** Send one line to an Agent run, as the person, through the Agent's own steer action. Empty text sends nothing. */
export async function steerItem(item: TailItem, text: string): Promise<boolean> {
  const line = text.replace(/\s+/g, " ").trim().slice(0, STEER_MAX);
  const r = item.run;
  if (!r || !canSteer(item) || !line) return false;
  closeTail();
  try {
    const res = await deps.steer(r.runId, line, `tail-${Date.now().toString(36)}-${++steerSeq}`);
    if (res.status === "pending") toast("This needs your approval. Open Requests to decide.", { icon: "warn" });
    else if (res.status === "denied") toast(res.error.message || "That was not allowed.", { icon: "warn" });
    else if ((res.output as { steered?: unknown } | null)?.steered === false) toast("That run has already ended, so nothing was sent.", { icon: "warn" });
    else toast("Sent to the run. It takes it at its next step.");
    return res.status === "ok";
  } catch (e) {
    failToast(e);
    return false;
  }
}

/**
 * Open an entry where it lives: it lands in the pane that owns it (the focused pane when it is the app's, else the app's first
 * pane) or, with none open, splits beside the focused pane, and only then is it opened there, the rule the island card's Open
 * uses (state/islandControlsStore.ts `landThen`). An approval opens the shell's approval card (or Requests) as before, and Mini's
 * own entries have no pane to land in. Never answers anything.
 */
export function openItem(item: TailItem): void {
  closeTail();
  const key = item.activity, run = item.run;
  const go = key ? () => deps.route("open", key) : run ? () => deps.openRun(run.entry) : null;
  if (!go) return;
  if (item.kind === "approval" || item.appId.startsWith("core")) {
    try { void Promise.resolve(go()).catch(failToast); } catch (e) { failToast(e); }
    return;
  }
  void deps.land(item.appId, go).catch(failToast);
}

/** One of the actions an entry declared, routed exactly as the island routes it. */
export function actItem(item: TailItem, action: string): void {
  closeTail();
  if (item.activity && item.actions?.some((a) => a.id === action && !a.disabled)) deps.route("action", item.activity, action);
}

// ---------------------------------------------------------------- wiring

function syncFocus(): void {
  blurTimer = clear(blurTimer);
  const on = deps.focused();
  if (!on) { cancelHold(); closeTail(); }
  // Mini's own menu bar window has the keyboard: as it was, whether the person came from this window or from another app.
  if (!on && menubarHasPerson.peek()) return;
  tailFocused.value = on;
}
/** The keyboard may have gone: the menu folds at once, and the status is given back when it is gone for good. */
function lostFocus(): void {
  if (deps.focused()) return;
  cancelHold(); closeTail();
  blurTimer = clear(blurTimer);
  blurTimer = setTimeout(syncFocus, BLUR_GRACE_MS);
}

function resetState(): void {
  parkTimer = clear(parkTimer); holdTimer = clear(holdTimer); outTimer = clear(outTimer); blurTimer = clear(blurTimer);
  pointer = null; lastMove = null; caret = null; caretPointer = null; holdFrom = null; frameSeen.clear();
  tailOpen.value = false; tailSteer.value = null; tailHolding.value = false; tailParked.value = true;
}

/** Listen to the shell's own window while the lab is on. Returns a function that stops. */
function listen(win: Window): () => void {
  const move = (e: PointerEvent) => { if (e.pointerType !== "touch") pointerAt({ x: e.clientX, y: e.clientY }); };
  // A `pointerout` that goes to no element of the shell: off the window, or into an app's frame (which then says where it is).
  const out = (e: PointerEvent) => { if (!e.relatedTarget && e.pointerType !== "touch") pointerLeft(); };
  const typed = (e: Event) => {
    if (!e.isTrusted || busy() || tailQuiet.peek()) return;
    try { const c = readCaret(win.document); if (c) caretAt(c); } catch { /* no caret to read */ }
  };
  // The tail's own key. A key the shell already took (a dialog's) is left alone.
  const key = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing || e.repeat || e.key !== "Escape" || !e.shiftKey || e.altKey || e.ctrlKey || e.metaKey || !tailShown.peek()) return;
    e.preventDefault();
    toggleTail();
  };
  const blur = () => { setTimeout(lostFocus, 0); };
  const resize = () => place();
  win.addEventListener("pointermove", move, { capture: true, passive: true });
  win.addEventListener("pointerout", out, { capture: true, passive: true });
  win.addEventListener("input", typed, true);
  win.addEventListener("keyup", typed, true);
  win.addEventListener("keydown", key);
  win.addEventListener("focus", syncFocus);
  win.addEventListener("blur", blur);
  win.document.addEventListener("visibilitychange", syncFocus);
  win.addEventListener("resize", resize);
  // Mini's own menu bar window closed: the keyboard is back here in a moment, or the person went elsewhere.
  let was = menubarHasPerson.peek();
  const unsubPopover = menubarHasPerson.subscribe((open) => { if (was && !open) lostFocus(); was = open; });
  return () => {
    unsubPopover();
    dropCaretRoom(win.document);
    win.removeEventListener("pointermove", move, { capture: true });
    win.removeEventListener("pointerout", out, { capture: true });
    win.removeEventListener("input", typed, true);
    win.removeEventListener("keyup", typed, true);
    win.removeEventListener("keydown", key);
    win.removeEventListener("focus", syncFocus);
    win.removeEventListener("blur", blur);
    win.document.removeEventListener("visibilitychange", syncFocus);
    win.removeEventListener("resize", resize);
  };
}

let stopWire: (() => void) | null = null;
/**
 * Follow the lab: while it is on and the tail can show here (`tailWatched`), every app frame is told to say where the pointer
 * and the caret are, or only to pass Shift+Esc on while nothing runs (`tail.watch`); while it is on, the shell's own window is listened to, and the tail parks until the pointer
 * moves. Off (or in tablet mode, or on touch), frames are told to stop; off, the listeners go and everything is forgotten. With the lab never on nothing is sent and nothing listens. Idempotent; called once at start.
 */
export function wirePointerTail(): void {
  if (stopWire) return;
  handleCentrally("tail.at", (ctx, msg) => tailFromFrame(ctx.itemId, msg));
  // Frames are asked only where the tail can show: with the lab on in tablet mode or on touch they are told to stop, so they
  // neither report positions nor take Shift+Esc (the app keeps it).
  let was = false;
  const unsubWatch = tailAsked.subscribe((asked) => {
    const on = asked !== "off";
    if (on || was) broadcast(on ? tailWatchMessage() : { type: "tail.watch", on });
    was = on;
  });
  let unlisten: (() => void) | null = null;
  const unsub = labPointerTail.subscribe((on) => {
    unlisten?.(); unlisten = null;
    resetState();
    if (on) {
      if (typeof window !== "undefined") unlisten = listen(window);
      syncFocus();
      place();
    }
  });
  stopWire = () => { unsubWatch(); unsub(); unlisten?.(); unlisten = null; };
}

/** Test hook: stop following and forget everything. */
export function resetPointerTailForTest(): void {
  stopWire?.(); stopWire = null;
  resetState();
  tailFocused.value = true;
  tailSize.value = { w: 150, h: 28 };
  tailPos.value = { x: EDGE, y: EDGE };
  deps = tailDeps;
}
