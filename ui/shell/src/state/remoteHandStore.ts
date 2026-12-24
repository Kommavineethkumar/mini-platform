// Phone as a remote hand (Labs, labs.remotehand), the Mac's runtime. The paired phone's pad sends moves and clicks over the existing
// Remote link as a core focus (`remote.command focus_app core/remotehand`, state/remoteSync.ts hands them here). A move places the
// person's own second cursor (frame/RemoteHand.tsx draws it, in their colour, labelled with the phone). A click is checked here,
// in the shell, before anything is pressed:
//  - In the shell's own document, the target under the point is described and judged with `handVerdict` (@mini/types/remoteHand);
//    only a target it lets go is pressed (`pressAt`, which checks the same target is still there and judges it again).
//  - Over an app frame, the shell asks the frame what is there (`hand.at`), judges the answer itself, and only then sends
//    `hand.press` with the target's signature; the frame's SDK presses only if the same target is still there and the same verdict
//    lets it, and answers `hand.done`. A frame that answers nothing is never pressed.
// Refused: every approval verb but Don't allow, and anything that sends, pays, deletes, allows, grants, signs or submits, changes a
// setting, picks a file, leaves Mini or is a page inside a pane. The refusal is said on the phone ("“Allow once” needs your hand on
// the Mac.") and by the cursor. Clicks only ever reach Mini's own window and its panes (synthetic DOM events, nothing native). With
// the lab off, or while Mini is locked, nothing is pressed; a leave (the phone closed the pad or unpaired) takes the cursor away.
import { computed, effect, signal } from "@preact/signals";
import { describeTarget, handSignature, handVerdict, pressAt, type HandTarget } from "@mini/types/remoteHand";
import { parseHandWire, type HandDigest, type HandLast, type HandWire } from "../../../../apps/remote/src/remotehand";
import { frameById, handleCentrally, post, type FrameCtx } from "../frame/bridge";
import { announce } from "./announce";
import { lockedNow } from "./audience";
import { labRemoteHand } from "./labs";
import { LOCKED_SAY, OUTCOME, TIP_MS, faded, lastOf, moved, toViewport, type HandCursor, type HandOutcome } from "./remoteHand";

/** How long the shell waits for a frame's answer before it presses nothing. */
export const FRAME_WAIT_MS = 1500;
/** A cursor with no word from its phone for this long is removed (it faded at FADE_MS; this takes it out of the window). */
export const STALE_MS = 15_000;
/** The least time between two clicks taken from the phone. */
export const CLICK_GAP_MS = 120;

/** The person's second cursor from their phone, or null. */
export const handCursor = signal<HandCursor | null>(null);
/** A refusal said by the cursor until `until`. */
export const handTip = signal<{ text: string; until: number } | null>(null);
/** The newest click's outcome, for the phone. */
export const handLast = signal<HandLast | null>(null);

/** What the Mac publishes to the paired phone while the lab is on (null with it off): the last click's outcome, and a pause while locked. */
export const handDigest = computed<HandDigest | null>(() => {
  if (!labRemoteHand.value) return null;
  return { v: 1, last: handLast.value, ...(lockedNow.value ? { paused: LOCKED_SAY } : {}) };
});

// ---------------------------------------------------------------- frames

type Waiting = { resolve: (v: unknown) => void; timer: ReturnType<typeof setTimeout> };
const waiting = new Map<string, Waiting>();
let seq = 0;
const key = (itemId: string, kind: "target" | "done", n: number) => `${itemId}|${kind}|${n}`;

function ask<T>(ctx: FrameCtx, kind: "target" | "done", msg: { type: string; [k: string]: unknown }, n: number): Promise<T | undefined> {
  return new Promise((resolve) => {
    const k = key(ctx.itemId, kind, n);
    const timer = setTimeout(() => { waiting.delete(k); resolve(undefined); }, FRAME_WAIT_MS);
    waiting.set(k, { resolve: (v) => resolve(v as T), timer });
    post(ctx, msg);
  });
}
function answer(ctx: FrameCtx, kind: "target" | "done", n: number, v: unknown) {
  const k = key(ctx.itemId, kind, n);
  const w = waiting.get(k);
  if (!w) return;
  clearTimeout(w.timer);
  waiting.delete(k);
  w.resolve(v);
}
handleCentrally("hand.target", (ctx, m) => answer(ctx, "target", m.seq, m.target));
handleCentrally("hand.done", (ctx, m) => answer(ctx, "done", m.seq, m));

const refused = (say: string): HandOutcome => ({ state: "refused", say });

/**
 * Why a click already on its way must press nothing after all, or undefined: the lab went off, Mini locked, or the cursor it came
 * from is gone (the phone left, unpaired, or another pad took over) since the tap was taken. Asked again after every wait.
 */
function halted(pad: string | undefined): HandOutcome | undefined {
  if (!labRemoteHand.peek()) return OUTCOME.missed;
  if (lockedNow.peek()) return OUTCOME.locked;
  if (pad !== undefined && handCursor.peek()?.pad !== pad) return OUTCOME.missed;
  return undefined;
}

/** A click over an app frame: ask it what is there, decide here, then let it press (or not). */
async function clickInFrame(frame: HTMLIFrameElement, x: number, y: number, pad?: string): Promise<HandOutcome> {
  const itemId = frame.dataset.item ?? "";
  const ctx = itemId ? frameById(itemId) : undefined;
  if (!ctx?.ready) return OUTCOME.starting;
  const r = frame.getBoundingClientRect();
  const sx = frame.clientWidth > 0 ? r.width / frame.clientWidth : 1;
  const sy = frame.clientHeight > 0 ? r.height / frame.clientHeight : 1;
  const at = { x: (x - r.left) / (sx || 1), y: (y - r.top) / (sy || 1) };
  const n = ++seq;
  const target = await ask<HandTarget | null>(ctx, "target", { type: "hand.at", ...at, seq: n }, n);
  const stop = halted(pad);
  if (stop) return stop;
  if (target === undefined) return OUTCOME.silent;
  if (target === null) return OUTCOME.missed;
  const v = handVerdict(target);
  if (!v.ok) return refused(v.say);
  if (v.act === "none") return OUTCOME.missed;
  const done = await ask<{ done: boolean; act?: string; why?: string; say?: string }>(ctx, "done", { type: "hand.press", ...at, seq: n, expect: handSignature(target) }, n);
  if (!done) return OUTCOME.silent;
  if (done.done) return done.act === "caret" ? { state: "caret", say: "" } : { state: "clicked", say: "" };
  if (done.why === "refused") return refused(done.say || "That needs your hand on your computer.");
  return done.why === "changed" ? OUTCOME.changed : OUTCOME.missed;
}

/**
 * A remote click at (x, y) of `doc`'s window: decided here before anything is pressed. Over an app frame the frame is asked
 * first (`clickInFrame`); in the shell's own document the target is judged, then pressed.
 */
export async function handClickAt(doc: Document, x: number, y: number, pad?: string): Promise<HandOutcome> {
  const hit = typeof doc.elementFromPoint === "function" ? doc.elementFromPoint(x, y) : null;
  if (!hit) return OUTCOME.missed;
  if (hit.tagName.toLowerCase() === "iframe" && (hit as HTMLIFrameElement).dataset.item) return clickInFrame(hit as HTMLIFrameElement, x, y, pad);
  const target = describeTarget(hit);
  const v = handVerdict(target);
  if (!v.ok) return refused(v.say);
  if (v.act === "none") return OUTCOME.missed;
  const r = pressAt(doc, x, y, handSignature(target));
  if (r.done) return r.act === "caret" ? { state: "caret", say: "" } : { state: "clicked", say: "" };
  if (r.why === "refused") return refused(r.say ?? "That needs your hand on your computer.");
  return r.why === "changed" ? OUTCOME.changed : OUTCOME.missed;
}

// ---------------------------------------------------------------- from the phone

const view = () => ({ w: globalThis.innerWidth || 0, h: globalThis.innerHeight || 0 });

function tell(w: HandWire, o: HandOutcome) {
  handLast.value = lastOf(w, o);
  if (o.state === "refused" && o.say) {
    handTip.value = { text: o.say, until: Date.now() + TIP_MS };
    announce(`From your phone: ${o.say}`);
  }
}

const busy = new Set<string>();
let lastClickAt = 0;
async function click(w: HandWire): Promise<void> {
  const k = `${w.pad}|${w.seq}`;
  if (busy.has(k)) return;
  busy.add(k);
  try {
    if (lockedNow.peek()) { tell(w, OUTCOME.locked); return; }
    const { w: vw, h: vh } = view();
    const p = toViewport(w, vw, vh);
    tell(w, await handClickAt(document, p.x, p.y, w.pad));
  } finally {
    busy.delete(k);
  }
}

// ---------------------------------------------------------------- one window

/**
 * Every Mini window on this host hears the same command from the phone, and one hand must not press in two windows at once.
 * The window the person used last (focused, clicked or typed in) is the one with the cursor; the others draw nothing and press
 * nothing. Windows tell each other over a BroadcastChannel, open only while the lab is on.
 */
export const FRONT_CHANNEL = "mini.remotehand.front";
export interface FrontClaim { id: string; at: number }
const me = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
let mine = 0;
let other: FrontClaim | null = null;
let channel: BroadcastChannel | null = null;

export const isFrontClaim = (v: unknown): v is FrontClaim =>
  typeof v === "object" && v !== null && typeof (v as FrontClaim).id === "string" && Number.isFinite((v as FrontClaim).at);

/** Whether this window is the one the phone's hand works in. */
export function isFront(): boolean {
  return !other || mine > other.at || (mine === other.at && me < other.id);
}

/** Another window says when it was last used. A window that is no longer in front gives its cursor up at once. */
export function heardFront(claim: FrontClaim): void {
  if (claim.id === me) return;
  if (!other || claim.at >= other.at || claim.id === other.id) other = claim;
  if (!isFront()) { endHand(); handLast.value = null; }
}

/** The person used this window just now. */
export function claimFront(now = Date.now()): void {
  const was = isFront();
  if (was && now - mine < 1000) return;
  mine = now;
  channel?.postMessage({ id: me, at: mine } satisfies FrontClaim);
}

function watchFront(): () => void {
  mine = typeof document !== "undefined" && document.hasFocus() ? Date.now() : Math.floor(globalThis.performance?.timeOrigin ?? 0);
  other = null;
  const used = () => claimFront();
  // A click into an app pane blurs the window and leaves its iframe as the active element (as state/lock.ts reads it).
  const onBlur = () => { if (document.activeElement?.tagName === "IFRAME") claimFront(); };
  const onVisible = () => { if (document.visibilityState === "visible" && document.hasFocus()) claimFront(); };
  const onMsg = (e: MessageEvent) => {
    if (e.data === "hello") channel?.postMessage({ id: me, at: mine } satisfies FrontClaim);
    else if (isFrontClaim(e.data)) heardFront(e.data);
  };
  if (typeof BroadcastChannel !== "undefined") {
    channel = new BroadcastChannel(FRONT_CHANNEL);
    channel.addEventListener("message", onMsg);
    channel.postMessage({ id: me, at: mine } satisfies FrontClaim);
    channel.postMessage("hello");
  }
  globalThis.addEventListener?.("focus", used);
  globalThis.addEventListener?.("blur", onBlur);
  globalThis.document?.addEventListener("visibilitychange", onVisible);
  globalThis.addEventListener?.("pointerdown", used, { capture: true, passive: true });
  globalThis.addEventListener?.("keydown", used, { capture: true, passive: true });
  return () => {
    globalThis.removeEventListener?.("focus", used);
    globalThis.removeEventListener?.("blur", onBlur);
    globalThis.document?.removeEventListener("visibilitychange", onVisible);
    globalThis.removeEventListener?.("pointerdown", used, { capture: true });
    globalThis.removeEventListener?.("keydown", used, { capture: true });
    channel?.removeEventListener("message", onMsg);
    channel?.close();
    channel = null;
    other = null;
  };
}

/** A move, click or leave from the phone (`focus_app core/remotehand` params). Ignored with the lab off, and in a window that is not in front. */
export function takeHandFromPhone(params: unknown, now = Date.now()): void {
  if (!labRemoteHand.peek()) return;
  if (!isFront()) return;
  const w = parseHandWire(params);
  if (!w) return;
  const prev = handCursor.peek();
  if (w.kind === "leave") {
    if (prev?.pad === w.pad) { handCursor.value = null; handTip.value = null; }
    return;
  }
  if (lockedNow.peek()) {
    handCursor.value = null;
    if (w.kind === "click") tell(w, OUTCOME.locked);
    return;
  }
  // One pad at a time: while a pad's cursor is live (it moved within the fade), another pad cannot take it over.
  if (prev && prev.pad !== w.pad && !faded(prev, now)) return;
  if (w.kind === "click") {
    // Clicks are paced here too, whatever the phone does: one at a time, and not faster than a finger taps.
    if (busy.size > 0 || now - lastClickAt < CLICK_GAP_MS) return;
    lastClickAt = now;
  }
  const next = moved(prev, w, now);
  if (next === prev) return;
  handCursor.value = next;
  armStale();
  if (w.kind === "click") void click(w);
}

/**
 * The paired phone is gone (the host says the pairing ended or the device was revoked): the cursor goes at once, and a click on
 * its way presses nothing (`halted`).
 */
export function endHand(): void {
  clearTimeout(stale);
  stale = undefined;
  handCursor.value = null;
  handTip.value = null;
}

let stale: ReturnType<typeof setTimeout> | undefined;
/** A phone that drops without a word (a closed tab, a lost network) leaves no cursor behind: quiet this long, it is removed. */
function armStale(): void {
  clearTimeout(stale);
  stale = setTimeout(() => {
    stale = undefined;
    const c = handCursor.peek();
    if (c && Date.now() - c.at >= STALE_MS) endHand();
    else if (c) armStale();
  }, STALE_MS);
}

let wired = false;
/** Take the cursor away when the lab goes off or Mini locks. Idempotent. */
export function wireRemoteHand(): void {
  if (wired) return;
  wired = true;
  unwire.push(effect(() => {
    if (labRemoteHand.value && !lockedNow.value) return;
    endHand();
  }));
  // The front-window watch (a channel and three listeners) exists only while the lab is on.
  unwire.push(effect(() => (labRemoteHand.value ? watchFront() : undefined)));
}
const unwire: Array<() => void> = [];

/** Test hook. */
export function __resetRemoteHandForTests(): void {
  for (const off of unwire.splice(0)) off();
  mine = 0;
  other = null;
  wired = false;
  busy.clear();
  lastClickAt = 0;
  clearTimeout(stale);
  stale = undefined;
  for (const w of waiting.values()) clearTimeout(w.timer);
  waiting.clear();
  handCursor.value = null;
  handTip.value = null;
  handLast.value = null;
}
