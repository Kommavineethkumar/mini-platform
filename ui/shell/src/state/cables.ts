// Patch cables (docs/design/mini-vision/frontier.html#patch-cables, the Wild form of Living seams), the pure model. The
// person plugs a cable from one pane's output to another pane's input; while it stays plugged in, the shell carries what
// the output gives into the input, on this device, and lists each crossing so it can be undone, and the cable unplugged.
//
// A small, honest set of ports, each one something the apps already expose:
//   outputs  "selection"   the text the person selects in a pane (every app frame reports it, CONTRACT § 5 `selection`;
//                          a private tab's selection is never reported, so it never crosses)
//            "next-event"  Schedule's next event (its read-only widget action `schedule.widget.next.v1`)
//            "block"       one paragraph of the note in a Notes pane, as it changes (Notes follows it, `ink.follow`). Only
//                          an arrow drawn with a pen plugs one (Circle it); the ports in a pane's header do not offer it
//   inputs   "note-line"   a new line at the end of the note open in a Notes pane (Notes answers `cable.in`)
//            "agent-draft" the Agent's message box, as a draft it never sends (the Agent answers `cable.in`)
// Nothing here talks to the network, runs anything in the Agent or writes into a web page. The store is cablesStore.ts.

export const CORE_APP = "core";
export const NOTES_APP = "dev.mini.notes";
export const SCHEDULE_APP = "dev.mini.schedule";
export const AGENT_APP = "dev.mini.agent";

export type OutputPort = "selection" | "next-event" | "block";
export type InputPort = "note-line" | "agent-draft";
export type Port = OutputPort | InputPort;

export interface PortDef { id: Port; dir: "out" | "in"; label: string; /** Said to screen readers and in the cable's list. */ long: string }

export const PORTS: Record<Port, PortDef> = {
  "selection": { id: "selection", dir: "out", label: "Selected text", long: "the text you select" },
  "next-event": { id: "next-event", dir: "out", label: "Next event", long: "the next event on your schedule" },
  "block": { id: "block", dir: "out", label: "Paragraph", long: "one paragraph of the note, as it changes" },
  "note-line": { id: "note-line", dir: "in", label: "New line", long: "a new line in the open note" },
  "agent-draft": { id: "agent-draft", dir: "in", label: "Message draft", long: "a draft in the message box, never sent" },
};

/** The outputs a pane of `app` offers. Mini's own pages report no selection, so they have none. */
export function outputsOf(app: string): OutputPort[] {
  if (!app || app === CORE_APP) return [];
  return app === SCHEDULE_APP ? ["next-event", "selection"] : ["selection"];
}

/** The inputs a pane of `app` takes. */
export function inputsOf(app: string): InputPort[] {
  return app === NOTES_APP ? ["note-line"] : app === AGENT_APP ? ["agent-draft"] : [];
}

export interface CableEnd { app: string; item: string }
export interface CableFrom extends CableEnd {
  port: OutputPort;
  /** With port "block": the token Notes gave for the paragraph it follows (`ink.follow`). */
  block?: string;
}
export interface CableTo extends CableEnd { port: InputPort }

export interface Cable {
  id: string;
  from: CableFrom;
  to: CableTo;
  /** When it was plugged in (ms since the epoch). */
  at: number;
  /** Held: by the person, or by Mini because too much crossed too fast. Nothing crosses while held. */
  paused?: "you" | "busy";
}

export type CrossingState = "landed" | "undone" | "refused";

/** One crossing. The text stays in this window's memory while the cable is plugged in, so it can be shown and undone. */
export interface Crossing {
  id: string;
  cable: string;
  at: number;
  text: string;
  state: CrossingState;
  /** Why it did not land, or why it could not be undone, in the app's or Mini's words. */
  note?: string;
}

/** The most cables at once: past this the desk is spaghetti. */
export const MAX_CABLES = 6;
/** The longest text a cable carries; the rest is cut. */
export const MAX_TEXT = 2000;
/** Crossings listed per cable; the oldest go first. */
export const CROSSINGS_KEPT = 30;
/** Rate limits per cable: at least this long between two crossings… */
export const MIN_GAP_MS = 1500;
/** …and no more than this many in the window below, or the cable is held until the person lets it go on. */
export const BURST_MAX = 20;
export const BURST_WINDOW_MS = 5 * 60_000;
/** A selection crosses once it has stayed the same this long (no line per letter while the person drags). */
export const SETTLE_MS = 900;
/** How often Schedule's next event is looked at while a cable is plugged into it. */
export const SCHEDULE_POLL_MS = 60_000;
/** How often a followed paragraph is looked at while a cable is plugged into it. A change crosses once two looks agree. */
export const BLOCK_POLL_MS = 2000;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const idOk = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 200;

export const portLabel = (p: Port): string => PORTS[p].label;

const BLOCK_TOKEN = /^[A-Za-z0-9._-]{1,64}$/;

/** A clean output end, or null. A "block" end is a Notes paragraph that Notes follows, named by its token. */
export function cableFrom(raw: unknown): CableFrom | null {
  if (!isRecord(raw) || !idOk(raw.app) || !idOk(raw.item) || typeof raw.port !== "string") return null;
  if (raw.port === "block") return raw.app === NOTES_APP && typeof raw.block === "string" && BLOCK_TOKEN.test(raw.block) ? { app: raw.app, item: raw.item, port: "block", block: raw.block } : null;
  return outputsOf(raw.app).includes(raw.port as OutputPort) ? { app: raw.app, item: raw.item, port: raw.port as OutputPort } : null;
}

/** The port a cable is drawn from in the pane's header: a followed paragraph has no port of its own, so its pane's Selected text. */
export const portAnchor = (p: Port): Port => (p === "block" ? "selection" : p);

/** A clean input end, or null. */
export function cableTo(raw: unknown): CableTo | null {
  if (!isRecord(raw) || !idOk(raw.app) || !idOk(raw.item) || typeof raw.port !== "string") return null;
  return inputsOf(raw.app).includes(raw.port as InputPort) ? { app: raw.app, item: raw.item, port: raw.port as InputPort } : null;
}

export type PlugRefusal = "bad" | "same" | "twice" | "full" | "locked";

/** Words for a refused plug. */
export const PLUG_WORDS: Record<PlugRefusal, string> = {
  bad: "That input does not take what this output gives.",
  same: "A connection goes from one pane to another, not back into itself.",
  twice: "Those two are already connected.",
  full: `At most ${MAX_CABLES} connections at once. Disconnect one first.`,
  locked: "That pane is lent to you view only, so nothing can be connected to it.",
};

/** Whether `from` can be plugged into `to`. `locked` are panes that take no input (a view-only lend, Passing paper). */
export function canPlug(cables: readonly Cable[], from: unknown, to: unknown, locked: ReadonlySet<string> = new Set()): { ok: true; from: CableFrom; to: CableTo } | { ok: false; reason: PlugRefusal } {
  const f = cableFrom(from), t = cableTo(to);
  if (!f || !t) return { ok: false, reason: "bad" };
  if (f.item === t.item) return { ok: false, reason: "same" };
  if (locked.has(t.item)) return { ok: false, reason: "locked" };
  if (cables.some((c) => c.from.item === f.item && c.from.port === f.port && c.from.block === f.block && c.to.item === t.item && c.to.port === t.port)) return { ok: false, reason: "twice" };
  if (cables.length >= MAX_CABLES) return { ok: false, reason: "full" };
  return { ok: true, from: f, to: t };
}

// Invisible and direction-changing characters a page could use to hide what crosses (bidi overrides, isolates, marks).
const HIDDEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F​-‏‪-‮⁠-⁤⁦-⁩﻿]/g;

/** What a cable carries: hidden characters dropped, spaces within lines collapsed, blank lines squeezed, trimmed, cut to `max`. */
export function cleanText(raw: unknown, max = MAX_TEXT): string {
  if (typeof raw !== "string") return "";
  const t = raw.normalize("NFC").replace(HIDDEN, "").replace(/\r\n?/g, "\n").replace(/[ \t\f\v ]+/g, " ")
    .split("\n").map((l) => l.trim()).join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

/** One line of at most `n` characters, for the list and the cable's label. */
export function previewOf(text: string, n = 80): string {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length > n ? `${one.slice(0, n - 1).trimEnd()}…` : one;
}

export type GateAnswer = "ok" | "soon" | "busy";

/** Whether a cable that last crossed at `times` (ms, oldest first) may cross at `now`. Pure. */
export function gate(times: readonly number[], now: number): GateAnswer {
  const last = times[times.length - 1];
  if (last !== undefined && now >= last && now - last < MIN_GAP_MS) return "soon";
  const recent = times.filter((t) => t <= now && now - t < BURST_WINDOW_MS).length;
  return recent >= BURST_MAX ? "busy" : "ok";
}

/** `times` with `now` added, keeping only the burst window. */
export function passed(times: readonly number[], now: number): number[] {
  return [...times.filter((t) => t <= now && now - t < BURST_WINDOW_MS), now];
}

/** `log` with `c` added, keeping the latest CROSSINGS_KEPT per cable. Never changes `log`. */
export function addCrossing(log: readonly Crossing[], c: Crossing, kept = CROSSINGS_KEPT): Crossing[] {
  const mine = log.filter((x) => x.cable === c.cable);
  const drop = new Set(mine.slice(0, Math.max(0, mine.length + 1 - kept)).map((x) => x.id));
  return [...log.filter((x) => !drop.has(x.id)), c];
}

/** `log` with the crossing `id` changed to `state` (and `note`). */
export function markCrossing(log: readonly Crossing[], id: string, state: CrossingState, note?: string): Crossing[] {
  return log.map((x) => (x.id === id ? { ...x, state, ...(note ? { note } : {}) } : x));
}

/**
 * Schedule's next event from its widget's answer (`schedule.widget.next.v1`), as `{key, text}`: `key` changes when the
 * next event changes (another event, a moved start, a new title), `text` is what crosses. Null when nothing is coming up.
 */
export function nextEventOf(output: unknown, when: (ms: number) => string): { key: string; text: string } | null {
  if (!isRecord(output) || output.kind !== "timeline" || !Array.isArray(output.items)) return null;
  const first = output.items[0];
  if (!isRecord(first) || typeof first.title !== "string" || typeof first.time !== "number" || !Number.isFinite(first.time)) return null;
  const title = cleanText(first.title, 200);
  if (!title) return null;
  const sub = typeof first.subtitle === "string" ? cleanText(first.subtitle, 120) : "";
  const text = [title, when(first.time), sub].filter(Boolean).join(" · ");
  return { key: `${typeof first.id === "string" ? first.id : ""}@${first.time}|${title}`, text };
}

/** "Browser · Selected text → Notes · New line". */
export function cableLine(c: Pick<Cable, "from" | "to">, nameOf: (app: string) => string): string {
  return `${nameOf(c.from.app)} · ${portLabel(c.from.port)} → ${nameOf(c.to.app)} · ${portLabel(c.to.port)}`;
}

/** What a reply to `cable.in` / `cable.undo` says: landed (or undone), or not, with the app's reason when it gave one. */
export function replyOutcome(reply: { output?: unknown; error?: { code?: string; message?: string } }, appName: string, undo = false): { ok: true } | { ok: false; note: string } {
  if (reply.error) {
    const code = reply.error.code;
    if (code === "not_found") return { ok: false, note: undo ? `${appName} in this pane can't take it back.` : `${appName} in this pane can't be connected yet.` };
    if (code === "timeout") return { ok: false, note: `${appName} did not answer in time.` };
    return { ok: false, note: previewOf(reply.error.message || `${appName} could not take it.`, 140) };
  }
  const o = reply.output;
  if (isRecord(o) && o.ok === true) return { ok: true };
  const reason = isRecord(o) && typeof o.reason === "string" ? previewOf(o.reason, 140) : "";
  return { ok: false, note: reason || (undo ? `${appName} could not take it back.` : `${appName} could not take it.`) };
}

/** A cable's anchor points, from its two ports' boxes, in the layer's coordinates: right edge of the output to left edge of the input, or the facing edges. */
export function cablePath(a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }): { d: string; mid: { x: number; y: number } } {
  const ax = a.x + a.w / 2, ay = a.y + a.h / 2, bx = b.x + b.w / 2, by = b.y + b.h / 2;
  // A soft sag below the straight line: the cable hangs, it does not cut across what sits between the two headers.
  const dx = Math.abs(bx - ax), sag = Math.min(60, 18 + dx * 0.08);
  const c1x = ax + (bx - ax) * 0.3, c2x = ax + (bx - ax) * 0.7;
  const c1y = Math.max(ay, by) + sag, c2y = c1y;
  const d = `M ${r(ax)} ${r(ay)} C ${r(c1x)} ${r(c1y)}, ${r(c2x)} ${r(c2y)}, ${r(bx)} ${r(by)}`;
  // The curve's point at t = 0.5.
  const mid = { x: r((ax + 3 * c1x + 3 * c2x + bx) / 8), y: r((ay + 3 * c1y + 3 * c2y + by) / 8) };
  return { d, mid };
}
const r = (n: number) => Math.round(n * 10) / 10;
