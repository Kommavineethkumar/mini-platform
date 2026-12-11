// Patch cables, the store (the pure model is cables.ts). This window's cables and what crossed them, in memory only: a
// reload or turning the lab (`labs.cables`) off unplugs every cable and forgets every crossing. Only the person plugs a
// cable (plugCable is called from the ports in a pane's header, frame/CablePorts.tsx); nothing an app or the Agent sends
// can plug one.
//
// A cable is live while both its panes are on screen. Otherwise it is parked: nothing crosses, it stays listed (Settings ›
// Labs) until the person unplugs it, and it plugs back in when both panes show again. While live:
//   - "selection": a selection the person makes in the output pane (AppFrame.tsx hands every selection report of the
//     focused, visible frame to cableSelection) crosses once it has stayed the same for SETTLE_MS. Private selections are
//     never reported, and an empty one cancels.
//   - "next-event": Schedule's read-only widget action is asked at plugging and every SCHEDULE_POLL_MS; when the next
//     event changes, it crosses.
//   - "block" (only an arrow drawn with a pen plugs one, Circle it): Notes is asked for the paragraph it follows every
//     BLOCK_POLL_MS (`ink.follow.read`, read only); a change crosses once two looks agree, and what the cable carried last
//     is taken back first, so the input holds the paragraph as it is now. A deleted paragraph unplugs its cable.
// Crossing means the shell posts `cable.in {text, from, port}` to the input pane's frame and the app answers whether it
// took it (Notes adds a line to the open note, the Agent puts a draft in its message box and never sends it). Undo posts
// `cable.undo {text}`. With Living seams on, each crossing that lands is also on the seam's ledger, as kind "cable" with its
// crossing id (never the words), and the ledger's Undo for it is this store's undoCrossing.
import { batch, computed, effect, signal } from "@preact/signals";
import { api } from "../api/client";
import { callFrame, frameById } from "../frame/bridge";
import type { FrameCommandReply } from "./bridgeMsg";
import { announce } from "./announce";
import { visibleFrames } from "./frames";
import { labCables } from "./labs";
import { lockedPanes } from "./paneLocks";
import { markCableUndone, recordSeam } from "./seamsSession";
import { appById } from "./store";
import {
  BLOCK_POLL_MS, SCHEDULE_APP, SCHEDULE_POLL_MS, SETTLE_MS, addCrossing, cableLine, canPlug, cleanText, gate, markCrossing, nextEventOf, passed, PLUG_WORDS, previewOf, replyOutcome,
  type Cable, type CableEnd, type CableFrom, type Crossing, type OutputPort,
} from "./cables";

/** The cables plugged in this window, oldest first. */
export const cables = signal<readonly Cable[]>([]);
/** What crossed them, oldest first, at most CROSSINGS_KEPT per cable. */
export const crossings = signal<readonly Crossing[]>([]);
/** An output the person picked up and is carrying to an input (a press on an output port, or a drag under way). */
export const cablePick = signal<CableFrom | null>(null);
/** Per cable, how many crossings landed: the drawn cable runs one bead along itself each time this grows. */
export const cableBeads = signal<Readonly<Record<string, number>>>({});

/** Cables whose two panes are both on screen now. */
export const liveCables = computed(() => {
  const shown = visibleFrames.value;
  return cables.value.filter((c) => shown.has(c.from.item) && shown.has(c.to.item));
});

export interface CableDeps {
  call: (item: string, name: string, args: unknown) => Promise<FrameCommandReply>;
  invoke: (action: string, input: unknown) => Promise<unknown>;
  now: () => number;
  nameOf: (app: string) => string;
  /** When an event starts, in the person's words ("Tue 14:00"). */
  when: (ms: number) => string;
}

export const cableDeps: CableDeps = {
  call: (item, name, args) => {
    const ctx = frameById(item);
    return ctx ? callFrame(ctx, name, args, 5000) : Promise.resolve({ error: { code: "not_found", message: "That pane is not open." } });
  },
  invoke: async (action, input) => {
    const r = await api.invoke({ action, input });
    return r.status === "ok" ? r.output : undefined;
  },
  now: () => Date.now(),
  nameOf: (app) => appById.peek().get(app)?.manifest.name ?? app,
  when: (ms) => new Date(ms).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" }),
};

let deps: CableDeps = cableDeps;
/** Test hook: swap the frame call, the action call and the clock. */
export function setCableDepsForTest(d: Partial<CableDeps> | null): void { deps = d ? { ...cableDeps, ...d } : cableDeps; }

let seq = 0;
const newId = (p: string) => `${p}${++seq}_${deps.now().toString(36)}`;

/** Per cable: when it last crossed (for the rate gate), the last text or event it carried. */
const times = new Map<string, number[]>();
const lastText = new Map<string, string>();
const lastEvent = new Map<string, string>();
/** Crossings being taken back right now. */
const undoing = new Set<string>();
/** Per output pane: the selection waiting to settle. */
const settling = new Map<string, { text: string; timer: ReturnType<typeof setTimeout> }>();
/** Per "block" cable: a changed paragraph seen at the last look, which crosses when the next look agrees. */
const seenBlock = new Map<string, string>();

// ---------------------------------------------------------------- plugging

/** Plug `from` into `to`. Called only from the person's press or drop on a port. Returns the refusal in words, or null. */
export function plugCable(from: unknown, to: unknown): string | null {
  if (!labCables.peek()) return "Patch cables is off.";
  const v = canPlug(cables.peek(), from, to, lockedPanes.peek());
  cablePick.value = null;
  if (!v.ok) { announce(PLUG_WORDS[v.reason]); return PLUG_WORDS[v.reason]; }
  const c: Cable = { id: newId("cable"), from: v.from, to: v.to, at: deps.now() };
  cables.value = [...cables.peek(), c];
  announce(`Plugged in: ${cableLine(c, deps.nameOf)}.`);
  if (c.from.port === "next-event") void pollSchedule([c]);
  return null;
}

function forget(id: string): void {
  times.delete(id); lastText.delete(id); lastEvent.delete(id); seenBlock.delete(id);
}

/** Unplug a cable: nothing more crosses, and its list is forgotten (what already crossed stays where it landed). */
export function unplugCable(id: string): void {
  const c = cables.peek().find((x) => x.id === id);
  if (!c) return;
  batch(() => {
    cables.value = cables.peek().filter((x) => x.id !== id);
    crossings.value = crossings.peek().filter((x) => x.cable !== id);
    const { [id]: _gone, ...rest } = cableBeads.peek();
    cableBeads.value = rest;
  });
  forget(id);
  announce(`Unplugged: ${cableLine(c, deps.nameOf)}.`);
}

/** Hold a cable (nothing crosses) or let it go on. Letting a cable Mini held go on starts its count afresh. */
export function pauseCable(id: string, paused: boolean): void {
  cables.value = cables.peek().map((c) => (c.id === id ? (paused ? { ...c, paused: "you" as const } : (({ paused: _p, ...rest }) => rest)(c)) : c));
  if (!paused) times.delete(id);
}

/** Unplug every cable and forget everything. */
export function clearCables(): void {
  for (const s of settling.values()) clearTimeout(s.timer);
  settling.clear(); times.clear(); lastText.clear(); lastEvent.clear(); undoing.clear(); seenBlock.clear();
  batch(() => { cables.value = []; crossings.value = []; cablePick.value = null; cableBeads.value = {}; });
}

// ---------------------------------------------------------------- crossing

/** Carry `text` along cable `c`. Resolves to the crossing listed, or null when nothing was sent (held, too soon, empty, gone). */
export async function cross(c: Cable, raw: string): Promise<Crossing | null> {
  if (!labCables.peek()) return null;
  const now = deps.now();
  const cur = cables.peek().find((x) => x.id === c.id);
  if (!cur || cur.paused) return null;
  const shown = visibleFrames.peek();
  if (!shown.has(cur.from.item) || !shown.has(cur.to.item)) return null;
  if (lockedPanes.peek().has(cur.to.item)) return null;
  const text = cleanText(raw);
  if (!text) return null;
  const g = gate(times.get(cur.id) ?? [], now);
  if (g === "soon") return null;
  if (g === "busy") {
    cables.value = cables.peek().map((x) => (x.id === cur.id ? { ...x, paused: "busy" as const } : x));
    announce(`Held: ${cableLine(cur, deps.nameOf)}. Too much crossed too fast.`);
    return null;
  }
  times.set(cur.id, passed(times.get(cur.id) ?? [], now));
  const reply = await deps.call(cur.to.item, "cable.in", { text, from: deps.nameOf(cur.from.app), port: cur.to.port });
  // Unplugged (or the lab went off) while the app answered: the crossing still happened, but there is no list to put it in.
  if (!labCables.peek() || !cables.peek().some((x) => x.id === cur.id)) return null;
  const out = replyOutcome(reply, deps.nameOf(cur.to.app));
  const x: Crossing = { id: newId("x"), cable: cur.id, at: now, text, state: out.ok ? "landed" : "refused", ...(out.ok ? {} : { note: out.note }) };
  crossings.value = addCrossing(crossings.peek(), x);
  if (out.ok) {
    cableBeads.value = { ...cableBeads.peek(), [cur.id]: (cableBeads.peek()[cur.id] ?? 0) + 1 };
    // Living seams (if on) keeps the ledger: kind, content type and this crossing's id (so the seam can offer its Undo), never the words.
    recordSeam({ from: { app: cur.from.app, item: cur.from.item }, to: { app: cur.to.app, item: cur.to.item }, kind: "cable", content: "text", cable: x.id }, now);
  }
  return x;
}

/** Take a crossing back: the input app removes what it added, if it is still there. True when it did. `quiet` says nothing. */
export async function undoCrossing(id: string, quiet = false): Promise<boolean> {
  const x = crossings.peek().find((c) => c.id === id);
  const c = x && cables.peek().find((k) => k.id === x.cable);
  // One ask at a time: a second press while the app is still answering would be told "no longer there" and put the
  // crossing back to landed, though the first press took it back.
  if (!x || !c || x.state !== "landed" || undoing.has(id)) return false;
  undoing.add(id);
  let reply: FrameCommandReply;
  try { reply = await deps.call(c.to.item, "cable.undo", { text: x.text, port: c.to.port }); }
  finally { undoing.delete(id); }
  const out = replyOutcome(reply, deps.nameOf(c.to.app), true);
  // The seam's ledger (Living seams) lists the same crossing: it says it was taken back out, wherever the Undo was pressed.
  if (out.ok) markCableUndone(id);
  if (!crossings.peek().some((k) => k.id === id)) return out.ok;
  crossings.value = out.ok ? markCrossing(crossings.peek(), id, "undone") : markCrossing(crossings.peek(), id, "landed", out.note);
  if (!quiet) announce(out.ok ? `Taken back from ${deps.nameOf(c.to.app)}.` : out.note);
  return out.ok;
}

// ---------------------------------------------------------------- outputs

const fromSelection = (item: string) => cables.peek().filter((c) => c.from.item === item && c.from.port === ("selection" satisfies OutputPort));

/**
 * A selection report from a visible, focused app frame (AppFrame.tsx). Empty text or a private selection cancels what was
 * settling. A new selection crosses once it has stayed the same for SETTLE_MS, along every live cable from that pane,
 * unless that cable just carried the same text.
 */
export function cableSelection(from: CableEnd, msg: { text: string; private?: boolean }): void {
  if (!labCables.peek()) return;
  const was = settling.get(from.item);
  const text = msg.private ? "" : msg.text;
  if (was && was.text === text) return;
  if (was) { clearTimeout(was.timer); settling.delete(from.item); }
  if (!text.trim() || !fromSelection(from.item).length) return;
  const timer = setTimeout(() => {
    settling.delete(from.item);
    const clean = cleanText(text);
    for (const c of fromSelection(from.item)) {
      if (lastText.get(c.id) === clean) continue;
      // Only text that was carried counts as carried: one that was held back can cross when it is selected again.
      void cross(c, clean).then((x) => { if (x) lastText.set(c.id, clean); });
    }
  }, SETTLE_MS);
  settling.set(from.item, { text, timer });
}

/** Ask Schedule for its next event, and carry it along each of `list` (default: every live cable from Schedule) whose next event changed. */
export async function pollSchedule(list: readonly Cable[] = liveCables.peek().filter((c) => c.from.port === "next-event")): Promise<void> {
  const mine = list.filter((c) => c.from.port === "next-event" && c.from.app === SCHEDULE_APP && !c.paused);
  if (!mine.length || !labCables.peek()) return;
  let out: unknown;
  try { out = await deps.invoke("schedule.widget.next.v1", {}); } catch { return; }
  const next = nextEventOf(out, deps.when);
  if (!next) return;
  for (const c of mine) {
    if (lastEvent.get(c.id) === next.key) continue;
    const x = await cross(c, next.text);
    // Only an event that was carried counts as carried; a crossing that was held or too soon is tried again next time.
    if (x) lastEvent.set(c.id, next.key);
  }
}

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Carry a followed paragraph's text along "block" cable `c`. What the cable carried last is taken back first (when it is
 * still there as it landed), so the input holds the paragraph as it is now; if the person changed it there, it stays and
 * the new text lands after it. Nothing is taken back when nothing could cross now (held, too soon, a pane off screen).
 */
export async function carryBlock(c: Cable, raw: string): Promise<Crossing | null> {
  const text = cleanText(raw);
  const cur = cables.peek().find((x) => x.id === c.id);
  if (!text || !cur || !labCables.peek()) return null;
  const shown = visibleFrames.peek();
  const free = !cur.paused && shown.has(cur.from.item) && shown.has(cur.to.item) && !lockedPanes.peek().has(cur.to.item) && gate(times.get(cur.id) ?? [], deps.now()) === "ok";
  if (free) {
    const prev = [...crossings.peek()].reverse().find((x) => x.cable === cur.id && x.state === "landed");
    if (prev) await undoCrossing(prev.id, true);
  }
  const x = await cross(cur, text);
  if (x) lastText.set(cur.id, text);
  return x;
}

let blockPolling = false;
/**
 * Look at the paragraph each of `list` (default: every live "block" cable) follows, and carry it when it changed and two
 * looks agree. A cable plugged back in (Undo of an unplug) starts from what the paragraph says now. A paragraph Notes says
 * is gone unplugs its cable; one in a note that is not open now is waited for.
 */
export async function pollBlocks(list: readonly Cable[] = liveCables.peek().filter((c) => c.from.port === "block")): Promise<void> {
  if (blockPolling || !labCables.peek()) return;
  blockPolling = true;
  try {
    for (const c of list) {
      if (c.from.port !== "block" || !c.from.block || c.paused || !cables.peek().some((k) => k.id === c.id)) continue;
      const reply = await deps.call(c.from.item, "ink.follow.read", { token: c.from.block });
      if (!labCables.peek() || !cables.peek().some((k) => k.id === c.id)) continue;
      const o = reply.output;
      if (isRec(o) && o.ok === false && o.gone === true) {
        unplugCable(c.id);
        announce("The paragraph that cable followed is gone, so it is unplugged. What it carried stays where it landed.");
        continue;
      }
      if (!isRec(o) || o.ok !== true || typeof o.text !== "string") continue;
      const text = cleanText(o.text);
      if (!text) continue;
      const last = lastText.get(c.id);
      if (last === undefined) { lastText.set(c.id, text); continue; }
      if (text === last) { seenBlock.delete(c.id); continue; }
      if (seenBlock.get(c.id) !== text) { seenBlock.set(c.id, text); continue; }
      seenBlock.delete(c.id);
      await carryBlock(c, text);
    }
  } finally { blockPolling = false; }
}

// ---------------------------------------------------------------- wiring

let pollTimer: ReturnType<typeof setInterval> | null = null;
let blockTimer: ReturnType<typeof setInterval> | null = null;
let stopEffects: (() => void) | null = null;

/** Follow the lab, the layout and the panes on screen. Idempotent; called once at start. */
export function wireCables(): void {
  if (stopEffects) return;
  const stops = [
    // Off means nothing is kept.
    labCables.subscribe((on) => { if (!on) clearCables(); }),
    // Schedule is asked only while a live cable is plugged into it.
    effect(() => {
      const want = labCables.value && liveCables.value.some((c) => c.from.port === "next-event" && !c.paused);
      if (want && !pollTimer) pollTimer = setInterval(() => void pollSchedule(), SCHEDULE_POLL_MS);
      else if (!want && pollTimer) { clearInterval(pollTimer); pollTimer = null; }
    }),
    // A followed paragraph is asked about only while a live cable follows it.
    effect(() => {
      const want = labCables.value && liveCables.value.some((c) => c.from.port === "block" && !c.paused);
      if (want && !blockTimer) blockTimer = setInterval(() => void pollBlocks(), BLOCK_POLL_MS);
      else if (!want && blockTimer) { clearInterval(blockTimer); blockTimer = null; }
    }),
  ];
  stopEffects = () => {
    for (const s of stops) s();
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
    if (blockTimer) { clearInterval(blockTimer); blockTimer = null; }
  };
}

/** Test hook: stop following and forget everything. */
export function resetCablesForTest(): void {
  stopEffects?.(); stopEffects = null;
  clearCables();
  seq = 0; blockPolling = false;
}

/** One line for the list: what crossed, and where it stands. */
export function crossingLine(x: Crossing): string {
  const what = `“${previewOf(x.text, 70)}”`;
  return x.state === "undone" ? `${what}, taken back` : x.state === "refused" ? `${what} did not land: ${x.note ?? ""}` : what;
}
