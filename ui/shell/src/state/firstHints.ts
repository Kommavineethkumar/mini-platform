// First-run hints (flow ONB-22), the live half (the rules are in firstHintsModel.ts; frame/FirstHint.tsx draws it).
//
// A control the person used the slow way calls `slowUse` with itself as the anchor; a key or gesture that does the same
// thing calls `fastUse`. One hint shows at a time, by its control; another waits its turn. A hint goes when the person uses
// its key or gesture, presses its close button, or after SHOW_MS (held while the pointer or focus is on it), and it is
// marked seen as it shows, so it never comes back on this device. Locked, presenting or Glance-safe: nothing shows, and
// one on screen goes. Settings › General › Don't show tips turns them all off. Memory is this device's localStorage only.
import { computed, effect, signal } from "@preact/signals";
import { announce } from "./announce";
import { audienceContext, lockedNow } from "./audience";
import {
  EMPTY_MEMORY, HINTS, HINTS_KEY, hintForCommand, hintLine, markSeen, parseMemory, serializeMemory, setOff, verdict,
  type HintId, type HintLine, type HintMemory, type HintVerdict, type Rect,
} from "./firstHintsModel";
import { keyFor, keyRunTaps, shortcutOs } from "./shortcuts";
import type { MomentId } from "./momentsModel";

/** How long a hint stays when nobody touches it. */
export const SHOW_MS = 8_000;
/** How long it stays once the pointer or focus leaves it, if it was held past its time. */
export const AFTER_HOLD_MS = 3_000;

/** Where the control a hint is about is now, or null when it is gone from the screen. */
export type Anchor = () => Rect | null;
/** The anchor for an element: its box while it is in the document. */
export const anchorOf = (el: Element | null | undefined): Anchor => () => {
  if (!el?.isConnected) return null;
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, width: r.width, height: r.height };
};

/** A moment's line (state/momentsModel.ts): words, maybe a key, and the one button that does it. */
export interface MomentLine extends Omit<HintLine, "id"> { id: MomentId; action: string }
export type ShownHint =
  | { line: HintLine; anchor: Anchor; moment?: undefined }
  /** `placed`: it is on screen now, so it counts as shown. `run`: its button. */
  | { line: MomentLine; anchor: Anchor; moment: { placed: () => void; run: () => void } };
/** How long a moment stays: it has a button to reach. */
export const SHOW_MOMENT_MS = 14_000;

const storage = (): Storage | null => { try { return typeof localStorage === "undefined" ? null : localStorage; } catch { return null; } };
const readMemory = (): HintMemory => { try { return parseMemory(storage()?.getItem(HINTS_KEY)); } catch { return EMPTY_MEMORY; } };

/** What this device remembers: which hints are done, and Don't show tips. */
export const hintMemory = signal<HintMemory>(readMemory());
/** The hint on screen, or null. */
export const shownHint = signal<ShownHint | null>(null);
/** Hints whose control was used while another showed, oldest first. */
const waiting = signal<{ id: HintId; anchor: Anchor }[]>([]);
/** The moment on screen that was already placed once (a resize places it again). */
let momentPlaced = false;
/** Nothing may show: locked, presenting, or Glance-safe sees someone. */
export const hintsBlocked = computed(() => lockedNow.value || !!audienceContext.value.presenting);
/** Settings › General › Don't show tips. */
export const tipsOff = computed(() => hintMemory.value.off);

function remember(next: HintMemory): void {
  if (next === hintMemory.peek()) return;
  hintMemory.value = next;
  try { storage()?.setItem(HINTS_KEY, serializeMemory(next)); } catch { /* a full or refused store: the hint still keeps to this session */ }
}

let timer: ReturnType<typeof setTimeout> | undefined;
let held = false;
let late = false;
const stopTimer = () => { clearTimeout(timer); timer = undefined; };
function startTimer(ms: number): void {
  stopTimer();
  late = false;
  timer = setTimeout(() => { timer = undefined; if (held) late = true; else end(); }, ms);
}

/** Why `id` may not show now ("show" when it may). */
export function hintVerdict(id: HintId): HintVerdict {
  return verdict(hintMemory.peek(), id, { locked: lockedNow.peek(), presenting: !!audienceContext.peek().presenting, chord: keyFor(HINTS[id].cmd) });
}

function show(id: HintId, anchor: Anchor): boolean {
  const chord = keyFor(HINTS[id].cmd);
  if (!chord || hintVerdict(id) !== "show" || !anchor()) return false;
  const line = hintLine(id, chord, shortcutOs);
  shownHint.value = { line, anchor };
  held = false;
  startTimer(SHOW_MS);
  return true;
}

/** The chip is on screen beside its control (frame/FirstHint.tsx): now it counts as shown, once, and is said once. */
export function hintPlaced(id: HintId | MomentId): void {
  const now = shownHint.peek();
  if (!now || now.line.id !== id) return;
  if (now.moment) {
    if (momentPlaced) return;
    momentPlaced = true;
    now.moment.placed();
    announce(now.line.spoken, { key: "first-hint" });
    return;
  }
  if (hintMemory.peek().seen.includes(now.line.id)) return;
  remember(markSeen(hintMemory.peek(), now.line.id)); // shown once: never again on this device
  announce(now.line.spoken, { key: "first-hint" }); // polite, and focus stays where it was
}

/** The chip found no control to stand by (it left the screen): it goes without counting as shown. */
export function hintLost(): void { if (shownHint.peek()) end(); }

/** Show a moment (state/moments.ts decides which and when). False while another tip is up, tips are off or nothing may show. */
export function showMoment(line: MomentLine, anchor: Anchor, moment: { placed: () => void; run: () => void }): boolean {
  if (shownHint.peek() || tipsOff.peek() || hintsBlocked.peek() || !anchor()) return false;
  momentPlaced = false;
  shownHint.value = { line, anchor, moment };
  held = false;
  startTimer(SHOW_MOMENT_MS);
  return true;
}
/** A moment's button: the tip goes, and the thing happens. */
export function pressMoment(): void {
  const now = shownHint.peek();
  if (!now?.moment) return;
  end();
  now.moment.run();
}
/** The moment on screen goes (the person did it, or something else opened). With an id, only that one. */
export function endMoment(id?: MomentId): void {
  const now = shownHint.peek();
  if (now?.moment && (!id || now.line.id === id)) end();
}

/** The hint goes; the next one waiting shows, unless `clear`. */
function end(clear = false): void {
  stopTimer();
  held = false;
  late = false;
  shownHint.value = null;
  if (clear) { waiting.value = []; return; }
  while (waiting.peek().length) {
    const [next, ...rest] = waiting.peek();
    waiting.value = rest;
    if (next && show(next.id, next.anchor)) return;
  }
}

/** The person did `id` the slow way, with the control `anchor`: its hint shows now, or after the one on screen. */
export function slowUse(id: HintId, anchor: Anchor): void {
  const now = shownHint.peek();
  if (now) {
    if (now.line.id !== id && !waiting.peek().some((w) => w.id === id) && hintVerdict(id) === "show") waiting.value = [...waiting.peek(), { id, anchor }];
    return;
  }
  show(id, anchor);
}

/** The person did `id` with its key or gesture: its hint is done for good, and goes if it is up. */
export function fastUse(id: HintId): void {
  remember(markSeen(hintMemory.peek(), id));
  if (waiting.peek().some((w) => w.id === id)) waiting.value = waiting.peek().filter((w) => w.id !== id);
  if (shownHint.peek()?.line.id === id) end();
}

/** A command a key ran: if it is a hint's fast way, that hint is done. */
export function keyRan(cmd: string): void {
  const id = hintForCommand(cmd);
  if (id) fastUse(id);
}

/** The close button. */
export function dismissHint(): void { if (shownHint.peek()) end(); }

/** The pointer or focus is on the hint: it stays until they leave. */
export function holdHint(on: boolean): void {
  if (!shownHint.peek() || held === on) return;
  held = on;
  if (!on && late) startTimer(AFTER_HOLD_MS);
}

/** Settings › General › Don't show tips. On: the hint on screen and any waiting go too. */
export function setTipsOff(off: boolean): void {
  remember(setOff(hintMemory.peek(), off));
  if (off) end(true);
}

let wired = false;
/** Hide on lock, presenting and Glance-safe; follow other windows of this device; retire on moved keys and Hyper chords. Idempotent. */
export function wireFirstHints(): void {
  if (wired) return;
  wired = true;
  effect(() => { if (hintsBlocked.value && shownHint.peek()) end(true); });
  keyRunTaps.add(keyRan);
  if (typeof window === "undefined") return;
  window.addEventListener("storage", (e) => {
    if (e.key !== HINTS_KEY) return;
    const next = parseMemory(e.newValue);
    hintMemory.value = next;
    if (next.off) end(true);
  });
}

/** Test hook. */
export function resetFirstHintsForTest(): void {
  stopTimer();
  held = false;
  late = false;
  shownHint.value = null;
  waiting.value = [];
  hintMemory.value = readMemory();
}
