// "Copy as call", a pasted line shown on the Dashboard's pinned tiles (Labs: `labs.copycall`, design hub
// frontier.html#copy-as-call: "paste a line into Mini and it performs it with its Visible hands on the real controls"). The
// Dashboard draws its pinned action tiles in its own frame, where the shell cannot look for a button, so for a pasted line's
// confirm step the shell asks the Dashboard's frame on screen which pinned tile runs the same action (`calls.find`), and the
// Dashboard answers with the tile's label, whether it sends exactly that input, and where its button sits in the frame
// (apps/dashboard/src/ui/pastedTile.ts). The confirm step then names the tile, and Mini can ring it after the line ran, or move its
// hand to it on "Run it on the button" (PastedHand.tsx, PastedPerform.tsx).
//
// Nothing here runs anything, and the Dashboard never runs the call either: the run is always the palette's, from the confirm
// step's own press, as the person. The shell only tells the Dashboard which marks to draw on the tile (`calls.mark`), and the
// Dashboard says where that tile is while it is marked (`calls.tile`), or that it went (null), so the note and the hand follow it.
// The Dashboard's answer only names a tile and a place on screen; it is checked here (lengths, numbers, inside the frame).
import { signal } from "@preact/signals";
import { labCopyCall } from "../state/labSignals";
import { appById } from "../state/store";
import { callFrame, framesOf, handleCentrally, post, type FrameCtx } from "./bridge";
import { frameEl, frameShown } from "./callTerminal";
import type { ControlMatch } from "./palette/pastedControl";

/** The Dashboard app. */
export const DASHBOARD = "dev.mini.dashboard";
/** Ask the Dashboard which pinned tile runs a call (the same name as `FIND_COMMAND` in apps/dashboard/src/ui/pastedTile.ts). */
export const FIND_COMMAND = "calls.find";
/** Tell the Dashboard a mark to draw on a tile (the same name as `MARK_COMMAND` there). */
export const MARK_COMMAND = "calls.mark";
/** How long to wait for the Dashboard's answer. */
export const FIND_REPLY_MS = 1500;
/** The longest tile label the shell shows. */
const MAX_TITLE = 80;

/** What a pasted line runs, as the Dashboard is asked about it. */
export interface DashRun { appId: string; actionId: string; input: Record<string, unknown> }

/** A tile the Dashboard named, with where its button is in the frame's viewport (null once it went). */
export interface DashFound { key: string; ctx: FrameCtx; tile: string; title: string; exact: boolean; rect: { x: number; y: number; w: number; h: number } | null }

/** The tile the Dashboard named for the last pasted line asked about, or null. */
export const dashFound = signal<DashFound | null>(null);

/** One key per call: the action and its input, with object keys in order so the same call reads the same. */
export function runKey(run: DashRun): string {
  const canon = (v: unknown): unknown => Array.isArray(v) ? v.map(canon)
    : v && typeof v === "object" ? Object.fromEntries(Object.keys(v as object).sort().filter((k) => (v as Record<string, unknown>)[k] !== undefined).map((k) => [k, canon((v as Record<string, unknown>)[k])]))
    : v;
  return JSON.stringify([run.appId, run.actionId, canon(run.input ?? {})]);
}

/** The Dashboard's answer, checked: a tile id, a label, exact or not, and a box inside the frame. Null for anything else. */
export function readFound(out: unknown, frame: { width: number; height: number }): Omit<DashFound, "key" | "ctx"> | null {
  if (!out || typeof out !== "object") return null;
  const o = out as Record<string, unknown>;
  if (o.found !== true || typeof o.tile !== "string" || !o.tile || o.tile.length > 100 || typeof o.exact !== "boolean") return null;
  const title = typeof o.title === "string" ? o.title.replace(/\s+/g, " ").trim() : "";
  if (!title) return null;
  const rect = readRect(o.rect, frame);
  if (!rect) return null;
  return { tile: o.tile, title: title.length > MAX_TITLE ? `${title.slice(0, MAX_TITLE - 1)}…` : title, exact: o.exact, rect };
}

/** A box in the frame's viewport, kept only when it has a size and lies at least partly inside the frame. */
export function readRect(v: unknown, frame: { width: number; height: number }): DashFound["rect"] {
  if (!v || typeof v !== "object") return null;
  const r = v as Record<string, unknown>;
  const n = (x: unknown) => typeof x === "number" && Number.isFinite(x);
  if (!n(r.x) || !n(r.y) || !n(r.w) || !n(r.h)) return null;
  const x = r.x as number, y = r.y as number, w = r.w as number, h = r.h as number;
  if (w <= 0 || h <= 0 || x + w <= 0 || y + h <= 0 || x >= frame.width || y >= frame.height) return null;
  return { x, y, w, h };
}

let asked = "";

/**
 * Ask the Dashboard frames on screen which pinned tile runs `run`, for a pasted line's confirm step. The answer lands in
 * `dashFound` (the confirm step and the hand read it through `dashControl`). An exact tile beats one with its own values.
 * Nothing is asked with the lab off, the Dashboard off, or no Dashboard on screen. `doc` is a seam for tests.
 */
export async function probeDash(run: DashRun, doc: Document = document): Promise<DashFound | null> {
  const key = runKey(run);
  asked = key;
  if (dashFound.peek() && dashFound.peek()?.key !== key) dashFound.value = null;
  if (!labCopyCall.peek() || !appById.peek().get(DASHBOARD)?.enabled) return null;
  let best: DashFound | null = null;
  for (const ctx of framesOf(DASHBOARD)) {
    if (!ctx.ready) continue;
    const el = frameEl(ctx, doc);
    if (!el || !frameShown(el)) continue;
    const reply = await callFrame(ctx, FIND_COMMAND, { app: run.appId, action: run.actionId, input: run.input ?? {} }, FIND_REPLY_MS);
    if (asked !== key || !labCopyCall.peek()) return null; // a newer line was asked about, or the lab went off
    const box = el.getBoundingClientRect();
    const f = reply.error ? null : readFound(reply.output, { width: box.width || el.clientWidth, height: box.height || el.clientHeight });
    if (f && (!best || (f.exact && !best.exact))) best = { ...f, key, ctx };
    if (best?.exact) break;
  }
  dashFound.value = best;
  return best;
}

/** Forget the tile (the palette closed on another line, a test). */
export function clearDash(): void { asked = ""; if (dashFound.peek()) dashFound.value = null; }

/** A control the pasted line's ring, note and hand can use: where it is now, whether it is still there, and its marks. */
export interface FoundControl {
  match: ControlMatch;
  /** The element on screen: the control itself, or the Dashboard's frame for a pinned tile. */
  el: HTMLElement;
  /** Where the control is now, in the window. */
  box(): DOMRect;
  /** Is it still there to point at? */
  alive(): boolean;
  /** Set (or with null, take off) the mark `name` ("hand", "perform", "press") on the control. */
  mark(name: "hand" | "perform" | "press", value: string | null): void;
}

/** The pinned tile the Dashboard named for `run`, as a control in the window, or null when none is current. Reads the signal. */
export function dashControl(run: DashRun, usable: (el: Element) => boolean): FoundControl | null {
  const f = dashFound.value;
  if (!f || f.key !== runKey(run) || !f.rect || !labCopyCall.peek() || typeof document === "undefined") return null;
  const el = frameEl(f.ctx, document);
  if (!el || !usable(el) || !frameShown(el)) return null;
  const { ctx, tile } = f;
  const startRect = f.rect;
  return {
    match: { where: "dashboard", appId: run.appId, actionId: run.actionId, tile, title: f.title, exact: f.exact },
    el,
    box() {
      // Read the signal, so a note or a hand drawn from it follows the tile when the Dashboard says it moved.
      const now = dashFound.value;
      const r = now && now.key === f.key && now.rect ? now.rect : startRect;
      const fr = el.getBoundingClientRect();
      // Kept inside the frame: the part of the tile that shows.
      const left = Math.max(fr.left, fr.left + r.x), top = Math.max(fr.top, fr.top + r.y);
      const right = Math.min(fr.left + (fr.width || el.clientWidth), fr.left + r.x + r.w), bottom = Math.min(fr.top + (fr.height || el.clientHeight), fr.top + r.y + r.h);
      return new DOMRect(left, top, Math.max(0, right - left), Math.max(0, bottom - top));
    },
    alive() {
      const now = dashFound.peek();
      return labCopyCall.peek() && !!now && now.key === f.key && now.tile === tile && !!now.rect && usable(el) && frameShown(el);
    },
    mark(name, value) { if (ctx.ready) post(ctx, { type: "command", name: MARK_COMMAND, args: { tile, name, value } }); },
  };
}

let wired = false;
/** Hear the Dashboard say where a marked tile is now, or that it went. Only from the frame that named it. Idempotent. */
export function wirePastedDash(): void {
  if (wired) return;
  wired = true;
  handleCentrally("calls.tile", (ctx, msg) => {
    const f = dashFound.peek();
    if (!f || f.ctx !== ctx || f.tile !== msg.tile || !labCopyCall.peek()) return;
    const el = typeof document === "undefined" ? null : frameEl(ctx, document);
    const box = el?.getBoundingClientRect();
    const rect = msg.rect && el ? readRect(msg.rect, { width: box?.width || el.clientWidth, height: box?.height || el.clientHeight }) : null;
    dashFound.value = { ...f, rect };
  });
}
