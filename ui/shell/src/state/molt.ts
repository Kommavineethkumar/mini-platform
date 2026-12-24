// Molt (lab `labs.molt`, docs/design/molt.md): an open app that gets a new version changes in place. Its panes keep the
// version they are running while the new one is fetched (AppFrame holds the old binding, `moltHeld`), are told to save
// (`lifecycle discarding`, the contract's "save now"), and a veil closes over them from the point that was pressed,
// reaching each pane of that app in turn by its distance from that point. Under the shut veil the frames swap; the veil
// opens again from the same side once each pane's new document has said hello (or after READY_MS), and a short note in
// the first pane says what changed. Other apps' panes are never touched. The same molt covers a rebuilt app that
// `mini app dev` links again (state/appReloads.ts) and, as one window-sized pane, Mini's own Install and restart.
//
// The pure parts (timings, the stagger, how far a ring must reach, the note) are exported for tests; the run takes its
// side effects as `MoltDeps`, so the sequence is tested without a frame, a timer or a host.
import { signal } from "@preact/signals";
import { labMolt } from "./labSignals";

export type MoltKind = "update" | "relink" | "reveal" | "mini";
/** still: waiting for the new version (old one still runs); closing: the veil runs out; shut: covered, swapping; opening. */
export type MoltPhase = "still" | "closing" | "shut" | "opening";
export interface Pt { x: number; y: number }
export interface Box { x: number; y: number; w: number; h: number }
/** One pane under a molt. `itemId` "" is the whole window (Mini's own update). `delay`: ms after its phase starts. */
export interface MoltPane { itemId: string; delay: number }

export interface Molt {
  id: number; appId: string; name: string; kind: MoltKind;
  from?: string; to?: string; whatsNew?: string;
  /** Where the ripple starts, in window px. */
  origin: Pt;
  panes: MoltPane[];
  phase: MoltPhase;
  /** When the phase began (ms, the deps' clock). */
  at: number;
}

export interface MoltNote { id: number; appId: string; itemId: string; title: string; line?: string }

export const molts = signal<readonly Molt[]>([]);
export const moltNotes = signal<readonly MoltNote[]>([]);
/** Apps whose open panes keep their current document until the veil over them is shut. AppFrame reads it. */
export const moltHeld = signal<ReadonlySet<string>>(new Set());

/** How long a pane waits for its new document before the veil opens anyway (an app without the SDK never says hello). */
export const READY_MS = 5000;
/** How long a note stays. */
export const NOTE_MS = 7000;
/** The whole window, as a pane id. */
export const WINDOW = "";

export interface MoltTimes { close: number; open: number; /** px per ms the ripple travels between panes */ speed: number; maxDelay: number }
/** Reduced motion: no travel, a short fade each way. */
export function moltTimes(reduced: boolean): MoltTimes {
  return reduced ? { close: 140, open: 200, speed: Infinity, maxDelay: 0 } : { close: 520, open: 820, speed: 2.6, maxDelay: 640 };
}

/** The shortest distance from `p` to `b` (0 inside it). */
export function distTo(p: Pt, b: Box): number {
  const dx = Math.max(b.x - p.x, 0, p.x - (b.x + b.w));
  const dy = Math.max(b.y - p.y, 0, p.y - (b.y + b.h));
  return Math.hypot(dx, dy);
}

/** The point of `b` nearest to `p`, in `b`'s own coordinates: where the ripple enters a pane that was not pressed. */
export function entryPoint(p: Pt, b: Box): Pt {
  return { x: Math.min(Math.max(p.x, b.x), b.x + b.w) - b.x, y: Math.min(Math.max(p.y, b.y), b.y + b.h) - b.y };
}

/** How far a ring from `local` (pane coordinates) must grow to cover a w×h pane, with room for its uneven edge. */
export function reach(local: Pt, w: number, h: number, edge = 48): number {
  const far = Math.max(Math.hypot(local.x, local.y), Math.hypot(w - local.x, local.y), Math.hypot(local.x, h - local.y), Math.hypot(w - local.x, h - local.y));
  return far + edge;
}

/** Each pane's delay: the ripple leaves the press and reaches farther panes later, never later than `maxDelay`. */
export function stagger(origin: Pt, boxes: readonly { itemId: string; box: Box }[], t: MoltTimes): MoltPane[] {
  return boxes.map(({ itemId, box }) => ({ itemId, delay: Number.isFinite(t.speed) ? Math.min(t.maxDelay, Math.round(distTo(origin, box) / t.speed)) : 0 }));
}

export const easeIn = (k: number) => k * k * k;
export const easeOut = (k: number) => 1 - (1 - k) ** 3;
const clamp01 = (k: number) => Math.min(1, Math.max(0, k));

/** What the overlay draws for one pane at `elapsed` ms into the molt's phase: the ring's radius (0..reach), whether the
 * veil lies inside the ring (closing) or outside it (opening), how much veil shows, and the whole layer's fade. */
export interface Frame { r: number; open: boolean; veil: number; fade: number; k: number }
export function frameAt(phase: MoltPhase, elapsed: number, delay: number, far: number, t: MoltTimes): Frame {
  switch (phase) {
    case "still": return { r: 0, open: false, veil: 0, fade: 1, k: 0 };
    case "closing": { const k = clamp01((elapsed - delay) / t.close); return { r: easeIn(k) * far, open: false, veil: 1, fade: 1, k }; }
    case "shut": return { r: far, open: false, veil: 1, fade: 1, k: 1 };
    case "opening": {
      const k = clamp01((elapsed - delay) / t.open);
      return { r: easeOut(k) * far, open: true, veil: 1, fade: 1 - clamp01((k - 0.8) / 0.2), k };
    }
  }
}

/** The first sentence of an update's "what's new", cut to fit one line of the note. */
export function firstLine(s: string | undefined, max = 96): string | undefined {
  const t = (s ?? "").replace(/^[#*\-\s]+/, "").split(/\n|(?<=[.!?])\s/)[0]?.trim();
  if (!t) return undefined;
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

/** The note a finished molt leaves, or null for one that needs no word (a rebuild while making an app). */
export function noteFor(m: Pick<Molt, "kind" | "name" | "to" | "whatsNew" | "panes">): { title: string; line: string } | null {
  if (m.kind === "relink") return null;
  if (m.kind === "mini") return { title: m.to ? `Mini ${m.to} is in place` : "Mini is updated", line: firstLine(m.whatsNew) ?? "Your panes opened where you left them." };
  const title = m.to ? `${m.name} is now ${m.to}` : `${m.name} is updated`;
  const others = m.panes.length > 1 ? `All ${m.panes.length} of its panes changed in place.` : "Your other panes kept running.";
  return { title, line: firstLine(m.whatsNew) ?? others };
}

/** What the run needs from the shell. */
export interface MoltDeps {
  now(): number;
  wait(ms: number): Promise<void>;
  /** Item ids of this app's panes that are on screen, with their boxes in window px. */
  panesOf(appId: string): { itemId: string; box: Box }[];
  /** The last press, if recent. */
  press(): Pt | undefined;
  reduced(): boolean;
  /** Tell the app's current documents to save now (`lifecycle discarding`). */
  discard(appId: string): void;
  /** Resolves true when this pane's next document says hello, false after `ms`. Subscribes at once. */
  whenReady(itemId: string, ms: number): Promise<boolean>;
  /** Fetch the app list again, so the held panes rebind to the new version when the hold ends. */
  refreshApps(): Promise<void>;
  announce(text: string): void;
}

let seq = 0;
const setMolt = (id: number, patch: Partial<Molt>) => { molts.value = molts.peek().map((m) => (m.id === id ? { ...m, ...patch } : m)); };
const dropMolt = (id: number) => { molts.value = molts.peek().filter((m) => m.id !== id); };
const holdApp = (appId: string, on: boolean) => {
  const s = new Set(moltHeld.peek());
  if (on) s.add(appId); else s.delete(appId);
  moltHeld.value = s;
};
const maxDelay = (m: Molt) => m.panes.reduce((a, p) => Math.max(a, p.delay), 0);

export function leaveNote(m: Molt, d: Pick<MoltDeps, "announce">): void {
  const n = noteFor(m);
  if (!n) return;
  const note: MoltNote = { id: m.id, appId: m.appId, itemId: m.panes[0]?.itemId ?? WINDOW, title: n.title, line: n.line };
  moltNotes.value = [...moltNotes.peek().filter((x) => x.appId !== m.appId), note];
  d.announce(`${n.title}. ${n.line}`);
  setTimeout(() => dismissNote(note.id), NOTE_MS);
}
export function dismissNote(id: number): void { moltNotes.value = moltNotes.peek().filter((n) => n.id !== id); }

/** A molt started and waiting for its swap. */
export interface MoltHandle {
  readonly id: number;
  /** The new version is in: close, run `release` under the shut veil (a relink's reload), swap, open, leave the note. */
  swap(release?: () => void): Promise<void>;
  /** The update did not go through: let go of the panes as they are. */
  cancel(): void;
}

export interface MoltInfo { name: string; kind: MoltKind; from?: string; to?: string; whatsNew?: string }

/** Start a molt over `appId`'s open panes, or null when the lab is off, nothing of it is open, or one already runs. */
export function beginMolt(appId: string, info: MoltInfo, d: MoltDeps): MoltHandle | null {
  if (!labMolt.peek() || molts.peek().some((m) => m.appId === appId)) return null;
  const boxes = d.panesOf(appId);
  if (!boxes.length) return null;
  const first = boxes[0].box;
  const origin = d.press() ?? { x: first.x + first.w / 2, y: first.y + first.h / 2 };
  const m: Molt = { id: ++seq, appId, ...info, origin, panes: stagger(origin, boxes, moltTimes(d.reduced())), phase: "still", at: d.now() };
  if (info.kind === "update") holdApp(appId, true);
  molts.value = [...molts.peek(), m];
  let done = false;
  return {
    id: m.id,
    cancel() { if (done) return; done = true; holdApp(appId, false); dropMolt(m.id); },
    async swap(release) {
      if (done) return;
      done = true;
      await runMolt(m, d, release);
    },
  };
}

async function runMolt(m: Molt, d: MoltDeps, release?: () => void): Promise<void> {
  const t = moltTimes(d.reduced());
  try {
    d.discard(m.appId);
    setMolt(m.id, { phase: "closing", at: d.now() });
    // Ask for the new list while the veil closes, so the panes rebind as soon as they are let go.
    const fresh = m.kind === "update" ? d.refreshApps().catch(() => undefined) : Promise.resolve();
    await d.wait(t.close + maxDelay(m));
    await fresh;
    setMolt(m.id, { phase: "shut", at: d.now() });
    // A pane that was put away meanwhile gets its new document when it is shown again: the others do not wait for it.
    const on = new Set(d.panesOf(m.appId).map((p) => p.itemId));
    const ready = m.panes.filter((p) => on.has(p.itemId)).map((p) => d.whenReady(p.itemId, READY_MS));
    holdApp(m.appId, false);
    release?.();
    await Promise.all(ready);
    setMolt(m.id, { phase: "opening", at: d.now() });
    await d.wait(t.open + maxDelay(m));
  } finally {
    holdApp(m.appId, false);
    dropMolt(m.id);
  }
  leaveNote(m, d);
}

/** A pane that changed version without a molt of ours (an update made elsewhere, or by the host on its own): the frame
 * is already booting, so the veil starts shut and opens once it is ready. Null when the lab is off or one already runs. */
export function revealPane(appId: string, itemId: string, info: Omit<MoltInfo, "kind">, d: MoltDeps): Promise<void> | null {
  if (!labMolt.peek() || molts.peek().some((m) => m.appId === appId)) return null;
  const box = d.panesOf(appId).find((p) => p.itemId === itemId)?.box;
  if (!box) return null;
  const origin = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
  const m: Molt = { id: ++seq, appId, ...info, kind: "reveal", origin, panes: [{ itemId, delay: 0 }], phase: "shut", at: d.now() };
  molts.value = [...molts.peek(), m];
  const ready = d.whenReady(itemId, READY_MS);
  return (async () => {
    try {
      await ready;
      setMolt(m.id, { phase: "opening", at: d.now() });
      await d.wait(moltTimes(d.reduced()).open);
    } finally { dropMolt(m.id); }
    leaveNote(m, d);
  })();
}

// ---- which version each pane last showed, so a version that changed under it is noticed (AppFrame calls this on mount)
const shown = new Map<string, { appId: string; version: string }>();
/** Note the version a pane's document was opened at. Returns the version it showed before, when that was another one of
 * the same app (the caller then reveals); undefined on the first mount, a reload, or another app in the same pane. */
export function noteShown(itemId: string, appId: string, version: string): string | undefined {
  const was = shown.get(itemId);
  shown.set(itemId, { appId, version });
  return was && was.appId === appId && was.version !== version ? was.version : undefined;
}

// ---- Mini's own update: one window-sized pane, closed before the host restarts Mini and opened on the next start
export const MINI_PENDING_LS = "mini.molt.pending";
/** How long after Install and restart the next start still counts as that restart. */
export const MINI_PENDING_MS = 30 * 60_000;
export interface MiniPending { from: string; at: number }
export function readMiniPending(raw: string | null, now: number): MiniPending | null {
  try {
    const v = JSON.parse(raw ?? "null") as Partial<MiniPending> | null;
    return v && typeof v.from === "string" && typeof v.at === "number" && now - v.at >= 0 && now - v.at < MINI_PENDING_MS ? { from: v.from, at: v.at } : null;
  } catch { return null; }
}

/** Close the veil over the whole window before Mini replaces itself. The handle opens it again if the install fails. */
export async function closeWindow(name: string, d: Pick<MoltDeps, "now" | "wait" | "press" | "reduced">, size: { w: number; h: number }): Promise<{ reopen(): Promise<void> } | null> {
  if (!labMolt.peek() || molts.peek().some((m) => m.kind === "mini")) return null;
  const origin = d.press() ?? { x: size.w / 2, y: size.h / 2 };
  const m: Molt = { id: ++seq, appId: "", name, kind: "mini", origin, panes: [{ itemId: WINDOW, delay: 0 }], phase: "closing", at: d.now() };
  molts.value = [...molts.peek(), m];
  const t = moltTimes(d.reduced());
  await d.wait(t.close);
  setMolt(m.id, { phase: "shut", at: d.now() });
  return {
    async reopen() {
      setMolt(m.id, { phase: "opening", at: d.now() });
      try { await d.wait(t.open); } finally { dropMolt(m.id); }
    },
  };
}

/** On the start after Install and restart: the window opens out of the veil, and says so when the version moved. */
export function openWindowAfterRestart(p: MiniPending, version: () => Promise<string | undefined>, d: Pick<MoltDeps, "now" | "wait" | "reduced" | "announce">, size: { w: number; h: number }, whatsNew?: () => string | undefined): Promise<void> {
  const m: Molt = { id: ++seq, appId: "", name: "Mini", kind: "mini", from: p.from, origin: { x: size.w / 2, y: size.h / 2 }, panes: [{ itemId: WINDOW, delay: 0 }], phase: "shut", at: d.now() };
  molts.value = [...molts.peek(), m];
  return (async () => {
    let now: string | undefined;
    try {
      now = await Promise.race([version(), d.wait(READY_MS).then(() => undefined)]);
      setMolt(m.id, { phase: "opening", at: d.now() });
      await d.wait(moltTimes(d.reduced()).open);
    } finally { dropMolt(m.id); }
    if (now && now !== p.from) leaveNote({ ...m, to: now, whatsNew: whatsNew?.() }, d);
  })();
}

/** Test hook: forget every molt, note, hold and shown version. */
export function resetMolt(): void { molts.value = []; moltNotes.value = []; moltHeld.value = new Set(); shown.clear(); }
