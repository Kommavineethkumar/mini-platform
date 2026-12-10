// Pointer tail (Labs: labs.pointertail; command.html#pointer-tail and #island), the model. Pure: what the tail shows and where
// it goes. The store (pointerTailStore.ts) feeds it the island's own list (state/islandPresented.ts), the Agent's live runs
// from the sidebar, the pointer and the caret; the view is frame/PointerTail.tsx.
//
// What it shows: every running thing the island would show, in the island's own order, with the Agent's runs (from the rows
// the Agent publishes to the sidebar, which name each run) in place of the Agent's single island line. A waiting approval
// is a strand of its own: a mark that opens the shell's approval card, never a yes. Ended, stale and resting entries are not
// running and are left out.
//
// Where it goes: a GAP from the pointer (flipped to the other side at the window's edge so it never sits under the pointer);
// below the caret's line while the person types (above it when there is no room), so it never covers the text being typed;
// after PARK_MS of stillness, at the edge of the pane the work is in, nearest the work. A pointer heading for the tail at a
// careful pace is reaching for it, and the tail holds still so it can be caught.
import type { PresentedActivity } from "@mini/sdk/island";
import { compactText } from "@mini/sdk/activities";
import type { SbEntry } from "./sidebarModel";

/** The Agent app (the same id as `AGENT_APP` in state/labs.ts; kept here so this module stays a leaf). */
export const AGENT_APP = "dev.mini.agent";
/** Press and hold the tail this long to unfurl it. */
export const HOLD_MS = 450;
/** Still this long and the tail parks. */
export const PARK_MS = 3000;
/** How far the tail keeps from the pointer. */
export const GAP = 16;
/** Moving more than this while holding is not a hold. */
export const SLOP = 8;
/** The tail's margin inside a pane's (or the window's) edge. */
export const EDGE = 4;
/** Room between the caret's line and the tail. */
export const CARET_GAP = 6;
/** Strands drawn in the braid; more are counted. */
export const BRAID_MAX = 3;
/** A step shorter than this towards the tail is reaching for it; a longer one is a sweep across the window. */
export const REACH_STEP = 24;
/** Reaching only counts this close to the tail. */
export const REACH_NEAR = 240;

export type StrandKind = "agent" | "approval" | "download" | "timer" | "voice" | "work";
export const KIND_LABEL: Record<StrandKind, string> = { agent: "Agent run", approval: "Needs you", download: "Download", timer: "Timer", voice: "Voice", work: "Working" };
/** Each strand's colour, a kit token. */
export const KIND_TINT: Record<StrandKind, string> = { agent: "var(--agent)", approval: "var(--warn)", download: "var(--progress)", timer: "var(--info)", voice: "var(--danger)", work: "var(--sys-accent)" };

/** One live run an app published to the sidebar, with its Stop. */
export interface TailRun { appId: string; runId: string; entry: SbEntry; title: string; waiting: boolean }

export interface TailItem {
  key: string;
  kind: StrandKind;
  label: string;
  line: string;
  appId: string;
  /** A run: Stop (the row's own Stop), and Steer when it is the Agent's. */
  run?: TailRun;
  /** An island entry: its key, for Open and the actions it declared (routed as the island routes them). */
  activity?: string;
  actions?: readonly { id: string; label: string; disabled?: boolean }[];
}

export interface Pt { x: number; y: number }
export interface Box { x: number; y: number; w: number; h: number }
export interface Size { w: number; h: number }

/** The live runs among the sidebar's rows: a `run:` row that is still going and offers Stop. A private row keeps no title. */
export function runsFrom(entries: readonly SbEntry[]): TailRun[] {
  return entries.flatMap((e) => {
    if (e.kind !== "run" || !e.id.startsWith("run:") || e.id.length <= 4 || !e.state?.agent || !e.actions?.some((a) => a.id === "stop")) return [];
    return [{ appId: e.appId, runId: e.id.slice(4), entry: e, title: e.redacted ? "" : (e.subtitle ?? "").trim(), waiting: e.state.loading === false }];
  });
}

const legacyOf = (a: PresentedActivity) => a.legacy?.state ?? "";
/** Running now: not ended, not out of date, and not an old-style "done" or "rest". */
export const isRunning = (a: PresentedActivity) => !a.endedAt && !a.stale && legacyOf(a) !== "done" && legacyOf(a) !== "rest";

export function kindOf(a: PresentedActivity): StrandKind {
  const ls = legacyOf(a);
  if (ls === "needs") return "approval";
  if (ls === "listening" || a.kind === "recording" || a.kind === "call") return "voice";
  if (a.kind === "agent" || a.appId === AGENT_APP) return "agent";
  if (a.kind === "download") return "download";
  if (a.kind === "timer") return "timer";
  return "work";
}

/** The most of an app's own line the tail keeps; the rest is an ellipsis (a screen reader reads the whole line). */
export const LINE_MAX = 120;
const clip = (s: string) => (s.length > LINE_MAX ? `${s.slice(0, LINE_MAX - 1)}…` : s);
const join = (...parts: (string | undefined)[]) => parts.map((p) => clip((p ?? "").trim())).filter(Boolean).join(" · ");

function itemOf(a: PresentedActivity, kind: StrandKind, now: number): TailItem {
  const time = kind === "approval" ? "" : compactText(a as never, now);
  return {
    key: a.key, kind, appId: a.appId, activity: a.key,
    label: kind === "work" ? a.appName || KIND_LABEL.work : KIND_LABEL[kind],
    line: join(a.title, time) || clip(a.appName),
    ...(a.actions?.length ? { actions: a.actions.map((x) => ({ id: x.id, label: x.label, ...(x.disabled ? { disabled: true } : {}) })) } : {}),
  };
}

function runItem(r: TailRun): TailItem {
  return { key: `run:${r.appId}/${r.runId}`, kind: "agent", appId: r.appId, run: r, label: KIND_LABEL.agent, line: join(r.title || "A run", r.waiting ? "waiting for you" : "working") };
}

/**
 * What the tail shows, in the island's order. An app's runs take the place of that app's own agent line (one line for all
 * its runs); runs with no such line come after the approvals. Approvals stay where the island ranks them.
 */
export function tailItems(presented: readonly PresentedActivity[], runs: readonly TailRun[], now: number): TailItem[] {
  const out: TailItem[] = [];
  const placed = new Set<string>();
  for (const a of presented) {
    if (!isRunning(a)) continue;
    const kind = kindOf(a);
    if (kind === "agent" && runs.some((r) => r.appId === a.appId)) {
      if (!placed.has(a.appId)) { placed.add(a.appId); out.push(...runs.filter((r) => r.appId === a.appId).map(runItem)); }
      continue;
    }
    out.push(itemOf(a, kind, now));
  }
  const rest = runs.filter((r) => !placed.has(r.appId)).map(runItem);
  if (rest.length) {
    const at = out.findIndex((x) => x.kind !== "approval");
    out.splice(at < 0 ? out.length : at, 0, ...rest);
  }
  return out;
}

/** The braid: one strand per running thing (the first BRAID_MAX drawn), and how many more there are than the one named. */
export function braid(items: readonly TailItem[]): { tints: string[]; more: number } {
  return { tints: items.slice(0, BRAID_MAX).map((i) => KIND_TINT[i.kind]), more: Math.max(0, items.length - 1) };
}

/**
 * The pane an item belongs to, by its app's name, for the tail to name ("in Browser"), since Open lands in that app's pane. None
 * for Mini's own entries and for an approval (Review opens the shell's own card, not a pane), and none when the label already
 * names the app (an app's own "working" line is labelled with the app's name; an Agent run with "Agent run").
 */
export function whereOf(item: TailItem, name: (appId: string) => string): string {
  if (item.kind === "approval" || item.appId.startsWith("core")) return "";
  const n = name(item.appId).trim();
  return n && !item.label.toLowerCase().includes(n.toLowerCase()) ? n : "";
}

/** What a screen reader would hear for the tail (the island's live region says it; the tail itself is hidden from it until unfurled). */
export function tailSummary(items: readonly TailItem[]): string {
  const top = items[0];
  if (!top) return "Nothing is running";
  return `${top.label}: ${top.line}${items.length > 1 ? `, and ${items.length - 1} more` : ""}`;
}

// ---------------------------------------------------------------- where it goes

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(v, Math.max(lo, hi)));
const keepIn = (p: Pt, s: Size, view: Size): Pt => ({ x: clamp(p.x, EDGE, view.w - s.w - EDGE), y: clamp(p.y, EDGE, view.h - s.h - EDGE) });

/** Beside the pointer, GAP away below and to the right; on the other side where the window's edge would push it under the pointer. */
export function followAt(p: Pt, s: Size, view: Size): Pt {
  const x = p.x + GAP + s.w > view.w - EDGE ? p.x - GAP - s.w : p.x + GAP;
  const y = p.y + GAP + s.h > view.h - EDGE ? p.y - GAP - s.h : p.y + GAP;
  return keepIn({ x, y }, s, view);
}

/** Under the caret's line, from the caret; above the line when there is no room below. Never over the line itself. */
export function caretAt(c: Box, s: Size, view: Size): Pt {
  const below = c.y + c.h + CARET_GAP;
  const y = below + s.h <= view.h - EDGE || c.y - CARET_GAP - s.h < EDGE ? below : c.y - CARET_GAP - s.h;
  return { x: clamp(c.x, EDGE, view.w - s.w - EDGE), y };
}

/** The pane the work is in: the one holding the point, else the nearest, else the window. */
export function paneFor(work: Pt, panes: readonly Box[], view: Size): Box {
  const inside = panes.find((b) => work.x >= b.x && work.x <= b.x + b.w && work.y >= b.y && work.y <= b.y + b.h);
  if (inside) return inside;
  let best: Box | null = null, bestD = Infinity;
  for (const b of panes) {
    const dx = Math.max(b.x - work.x, 0, work.x - (b.x + b.w)), dy = Math.max(b.y - work.y, 0, work.y - (b.y + b.h));
    const d = Math.hypot(dx, dy);
    if (d < bestD) { best = b; bestD = d; }
  }
  return best ?? { x: 0, y: 0, w: view.w, h: view.h };
}

export type Edge = "left" | "right" | "top" | "bottom";
/** The pane's edge nearest the work. */
export function nearestEdge(work: Pt, pane: Box): Edge {
  const d: [Edge, number][] = [["left", work.x - pane.x], ["right", pane.x + pane.w - work.x], ["top", work.y - pane.y], ["bottom", pane.y + pane.h - work.y]];
  return d.reduce((a, b) => (b[1] < a[1] ? b : a))[0];
}

/** Parked: inside the pane's edge nearest the work, level with the work along that edge, and kept within the window. */
export function parkAt(work: Pt, pane: Box, s: Size, view: Size): Pt {
  const e = nearestEdge(work, pane);
  const lo = (a: number) => a + EDGE;
  const alongX = clamp(work.x - s.w / 2, lo(pane.x), pane.x + pane.w - s.w - EDGE);
  const alongY = clamp(work.y - s.h / 2, lo(pane.y), pane.y + pane.h - s.h - EDGE);
  const p = e === "top" ? { x: alongX, y: lo(pane.y) } : e === "bottom" ? { x: alongX, y: pane.y + pane.h - s.h - EDGE }
    : e === "left" ? { x: lo(pane.x), y: alongY } : { x: pane.x + pane.w - s.w - EDGE, y: alongY };
  return keepIn(p, s, view);
}

/** The pointer is over the tail, or heading for it at a careful pace: the person is reaching for it, so it holds still. */
export function reaching(prev: Pt | null, next: Pt, tail: Box): boolean {
  if (next.x >= tail.x - EDGE && next.x <= tail.x + tail.w + EDGE && next.y >= tail.y - EDGE && next.y <= tail.y + tail.h + EDGE) return true;
  if (!prev) return false;
  const dx = next.x - prev.x, dy = next.y - prev.y, step = Math.hypot(dx, dy);
  if (step < 0.5 || step > REACH_STEP) return false;
  const cx = tail.x + tail.w / 2 - prev.x, cy = tail.y + tail.h / 2 - prev.y, far = Math.hypot(cx, cy);
  if (far > REACH_NEAR) return false;
  return (dx * cx + dy * cy) / (step * far) > 0.8;
}

const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
/** For tests and the view: does the tail at `p` cover the caret's line? */
export const coversCaret = (p: Pt, s: Size, c: Box) => overlaps({ x: p.x, y: p.y, w: s.w, h: s.h }, { x: c.x - 1, y: c.y, w: Math.max(2, c.w + 2), h: c.h });
