// Pocket Mini: one-thumb ⌘K (Labs: Remote's own setting `labsPocket`, design hub mobile.html#pocket-mini). One button
// under the thumb fans out, on an arc, the things you most likely want next for the app Remote follows (the desktop's
// focused pane), and the last stop always opens a search sheet of every command the bar offers. Pure: which commands,
// where each stop sits on the arc, how the arrow keys move round it, and what the search sheet matches. The fan adds no
// actions of its own: every command here is one the Touch Bar already shows, and it runs through the bar's own launcher
// (inputs and confirmations included).
import type { ActionLayout } from "./model";
import { isObj, isZeroInput, needsConfirm, requiredKeys } from "./model";
import type { RemoteActionSchema, RemoteAgentRun } from "./protocol";

/** Stops on the arc, the search stop included. */
export const POCKET_STOPS = 4;
/** Stops on the arc while a run is live for the followed app: the run's own stops lead, then commands, then search. One
 *  more than usual, so a command still shows beside Pause and Stop; any more and the arc's first pill leaves a 390 px screen. */
export const POCKET_STOPS_LIVE = 5;
/** The arc's radius, in px from the button's centre. */
export const ARC_RADIUS = 190;
/** The arc runs from near the horizontal (first stop) up to near the vertical (the search stop), in degrees, for a
 *  right thumb anchored at the bottom right (180° points left, 90° straight up). A left thumb mirrors it. */
export const ARC_FROM = 168;
export const ARC_TO = 105;
/** The least a full fan's stops rise one above the next: a stop is a 44 px pill, so any less and two would overlap. */
export const ARC_RISE = 48;
/** Where the person's choices on this device are kept (which hand, docked or floating). */
export const POCKET_PREFS_KEY = "mini.remote.pocket";

export type Hand = "right" | "left";
export interface PocketPrefs { hand: Hand; docked: boolean }

export function normalizePocketPrefs(v: unknown): PocketPrefs {
  const o = isObj(v) ? v : {};
  return { hand: o.hand === "left" ? "left" : "right", docked: o.docked === true };
}

export type PocketKind = "pin" | "topbar" | "quick" | "input";

/** One command the bar offers, as the fan and its search sheet show it. */
export interface PocketCommand {
  /** The bar's own feedback key for it (`tb:<id>` or `act:<id>`), so the spinner and check are shared. */
  key: string;
  actionId: string;
  title: string;
  description?: string;
  icon: string;
  kind: PocketKind;
  action?: RemoteActionSchema;
  preset?: Record<string, unknown>;
  confirm?: string;
  /** Pressing it opens the bar's form first. */
  needsInput: boolean;
  /** Pressing it asks once first (destructive, external, or the app says so). */
  asks: boolean;
}

/** The live run's own controls on the fan: the strip's Pause and Stop, exactly (same call, same feedback key). */
export type RunOp = "pause" | "stop";
export type PocketStop =
  | { kind: "command"; command: PocketCommand }
  | { kind: "run"; op: RunOp; run: RemoteAgentRun }
  | { kind: "search"; more: number };

const ICON: Record<PocketKind, string> = { pin: "star", topbar: "zap", quick: "zap", input: "edit" };

function fromAction(a: RemoteActionSchema, kind: PocketKind): PocketCommand {
  return {
    key: `act:${a.id}`, actionId: a.id, title: a.title, ...(a.description ? { description: a.description } : {}),
    icon: kind === "quick" && a.sideEffect === "destructive" ? "trash" : ICON[kind], kind, action: a,
    needsInput: !isZeroInput(a), asks: !!needsConfirm(a),
  };
}

/**
 * Every command the bar offers for this app, most likely first: the person's pins, then the app's shown top-bar
 * actions, then the one-tap actions, then the ones that need input, then the app's hidden top-bar actions. A top-bar
 * action that runs the same action with the same input as an earlier row is left out, so nothing shows twice.
 */
export function pocketCommands(layout: ActionLayout): PocketCommand[] {
  const out: PocketCommand[] = [];
  const seen = new Set<string>();
  const add = (c: PocketCommand) => {
    const sig = `${c.actionId}|${JSON.stringify(c.preset ?? {})}`;
    if (seen.has(sig)) return;
    seen.add(sig);
    out.push(c);
  };
  const topbar = (shown: boolean) => {
    for (const { topbar: t, action } of layout.topbar) {
      if (!!t.hidden === shown) continue;
      const preset = t.input && Object.keys(t.input).length ? t.input : undefined;
      const missing = requiredKeys(action?.input).some((k) => !(preset && k in preset));
      add({
        key: `tb:${t.id}`, actionId: t.action, title: t.title, ...(action?.description ? { description: action.description } : {}),
        icon: t.icon || ICON.topbar, kind: "topbar", ...(action ? { action } : {}), ...(preset ? { preset } : {}), ...(t.confirm ? { confirm: t.confirm } : {}),
        needsInput: missing, asks: !!needsConfirm(action, t.confirm ? { confirm: t.confirm } : undefined),
      });
    }
  };
  for (const a of layout.pinned) add(fromAction(a, "pin"));
  topbar(true);
  for (const a of layout.quick) add(fromAction(a, "quick"));
  for (const a of layout.inputs) add(fromAction(a, "input"));
  topbar(false);
  for (const a of layout.readers) add(fromAction(a, "quick"));
  return out;
}

/**
 * The fan: the live run's stops first (when there are any), then up to three of the likeliest commands (two while a run
 * is live), then the search stop, always last.
 */
export function pocketFan(commands: readonly PocketCommand[], stops = POCKET_STOPS, run: readonly PocketStop[] = []): PocketStop[] {
  const total = run.length ? Math.max(stops, POCKET_STOPS_LIVE) : stops;
  const n = Math.max(0, total - 1 - run.length);
  const shown = commands.slice(0, n);
  return [...run, ...shown.map((command): PocketStop => ({ kind: "command", command })), { kind: "search", more: commands.length - shown.length }];
}

const isPausedRun = (r: RemoteAgentRun) => !!r.paused || r.status === "paused";

/**
 * The live run's stops on the fan: Pause and Stop, as on the strip. They only narrow what the agent is doing, so a run
 * that is already paused offers Stop alone: its Resume stays on the strip, and nothing here resumes or approves.
 */
export function runStops(run: RemoteAgentRun | null | undefined): PocketStop[] {
  if (!run) return [];
  const stop: PocketStop = { kind: "run", op: "stop", run };
  return isPausedRun(run) ? [stop] : [{ kind: "run", op: "pause", run }, stop];
}

/** The strip's own feedback key for a run stop (`run:<id>:pause`, `run:<id>:stop`), so the spinner and check are shared. */
export const runStopKey = (s: { op: RunOp; run: RemoteAgentRun }) => `run:${s.run.id}:${s.op}`;

// ---------------------------------------------------------------- ranking by use (this device only)

/** Where the press counts are kept on this device: counts per app and per bar key, nothing else (no inputs, no times). */
export const POCKET_USE_KEY = "mini.remote.pocket.use";
/** Caps, so the counts stay small: apps kept, commands kept per app, and the most one count may reach. */
export const USE_MAX_APPS = 24;
export const USE_MAX_KEYS = 48;
export const USE_MAX_COUNT = 500;

/** appId -> the bar's feedback key (`tb:<id>`, `act:<id>`) -> how many times this person pressed it on this device. */
export type PocketUse = Record<string, Record<string, number>>;

const KEY_RE = /^(tb|act):[^\s]{1,160}$/;
const total = (m: Record<string, number>) => Object.values(m).reduce((a, b) => a + b, 0);

/** Whatever was stored, as counts: only bar keys with whole positive counts, within the caps. */
export function normalizePocketUse(v: unknown): PocketUse {
  const out: PocketUse = {};
  if (!isObj(v)) return out;
  for (const [appId, m] of Object.entries(v)) {
    if (!appId || appId.length > 160 || !isObj(m)) continue;
    const counts: Record<string, number> = {};
    for (const [k, n] of Object.entries(m)) {
      if (!KEY_RE.test(k) || typeof n !== "number" || !Number.isFinite(n) || n < 1) continue;
      counts[k] = Math.min(USE_MAX_COUNT, Math.floor(n));
    }
    const kept = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, USE_MAX_KEYS);
    if (kept.length) out[appId] = Object.fromEntries(kept);
  }
  const apps = Object.entries(out).sort((a, b) => total(b[1]) - total(a[1])).slice(0, USE_MAX_APPS);
  return Object.fromEntries(apps);
}

/**
 * One press of `key` for `appId`. Counts stay capped: at the top count every count for that app halves (the order holds,
 * old habits fade); past the key cap the least-pressed other key goes; past the app cap the least-used other app goes.
 */
export function recordPocketUse(use: PocketUse, appId: string, key: string): PocketUse {
  if (!appId || appId.length > 160 || !KEY_RE.test(key)) return use;
  let counts: Record<string, number> = { ...(use[appId] ?? {}) };
  counts[key] = (counts[key] ?? 0) + 1;
  if ((counts[key] ?? 0) >= USE_MAX_COUNT) {
    counts = Object.fromEntries(Object.entries(counts).map(([k, n]) => [k, Math.floor(n / 2)] as const).filter(([, n]) => n > 0));
  }
  const others = Object.entries(counts).filter(([k]) => k !== key).sort((a, b) => a[1] - b[1]);
  for (const [k] of others.slice(0, Math.max(0, Object.keys(counts).length - USE_MAX_KEYS))) delete counts[k];
  const next: PocketUse = { ...use, [appId]: counts };
  const apps = Object.keys(next).filter((id) => id !== appId).sort((a, b) => total(next[a] ?? {}) - total(next[b] ?? {}));
  for (const id of apps.slice(0, Math.max(0, Object.keys(next).length - USE_MAX_APPS))) delete next[id];
  return next;
}

/** Whether pressing it reaches past this device or can't be undone (or its side effect is unknown): never put first by use. */
const heldBack = (c: PocketCommand) => !c.action || c.action.sideEffect === "destructive" || c.action.sideEffect === "external" || c.asks;

/**
 * The commands in the order the fan offers them, ranked by what this person pressed on this device. Pins always lead, in
 * the person's own order. The rest go by how often they were pressed, most first; ties, and everything with no count,
 * keep today's order, so with no counts nothing moves. Use never promotes an action that asks first (destructive,
 * external, or the app says so) into the first place: if use alone would put one there, the most used of the others
 * (or the one that was first anyway) takes it. Every command still keeps its own ask, wherever it lands.
 */
export function rankCommands(commands: readonly PocketCommand[], counts: Readonly<Record<string, number>> | undefined): PocketCommand[] {
  const pins = commands.filter((c) => c.kind === "pin");
  const rest = commands.filter((c) => c.kind !== "pin");
  const n = (c: PocketCommand) => counts?.[c.key] ?? 0;
  if (!rest.some((c) => n(c) > 0)) return [...commands];
  const ranked = rest.map((c, i) => ({ c, i })).sort((a, b) => n(b.c) - n(a.c) || a.i - b.i).map((x) => x.c);
  const first = ranked[0];
  if (!pins.length && first && first !== rest[0] && heldBack(first)) {
    const j = ranked.findIndex((c) => c === rest[0] || !heldBack(c));
    if (j > 0) ranked.unshift(...ranked.splice(j, 1));
  }
  return [...pins, ...ranked];
}

export interface ArcPoint { dx: number; dy: number }

/**
 * The arc's radius for `n` stops: the usual radius, or wider when more stops need it so each still rises a pill's
 * height above the one before (a live run's fan has five).
 */
export function arcRadius(n: number): number {
  const span = Math.sin((ARC_TO * Math.PI) / 180) - Math.sin((ARC_FROM * Math.PI) / 180);
  return Math.max(ARC_RADIUS, Math.ceil(((Math.max(1, n) - 1) * ARC_RISE) / span));
}

/**
 * Where each of `n` stops sits, in px from the button's centre (dy is negative: up). The first stop is nearest the
 * horizontal, the last (search) nearest the vertical. A left thumb mirrors the arc.
 */
export function arcPoints(n: number, hand: Hand, radius = arcRadius(n)): ArcPoint[] {
  const out: ArcPoint[] = [];
  const from = Math.sin((ARC_FROM * Math.PI) / 180), to = Math.sin((ARC_TO * Math.PI) / 180);
  for (let i = 0; i < n; i++) {
    // Even steps of height, not of angle: near the vertical an even angle barely rises, and the pills ran into each other.
    const rise = n === 1 ? to : from + ((to - from) * i) / (n - 1);
    const dx = Math.round(-radius * Math.sqrt(Math.max(0, 1 - rise * rise)));
    out.push({ dx: (hand === "left" ? -dx : dx) || 0, dy: Math.round(-radius * rise) || 0 });
  }
  return out;
}

/** Where the fan's two small options (hand, dock) sit: above the arc, towards the far side from the thumb. */
export function optionsPoint(hand: Hand, radius = ARC_RADIUS): ArcPoint {
  const dx = Math.round(radius * 0.55);
  return { dx: hand === "left" ? dx : -dx, dy: -(radius + 56) };
}

/**
 * Arrow keys move round the arc the way it bends. It climbs from the first stop to search: for a right thumb it runs up
 * and to the right (the first stop is far left), so Up and Right go on and Down and Left go back; a left thumb mirrors
 * it, so there Up and Left go on. Both ends wrap. Home and End jump to the first stop and to search. Any other key: null.
 */
export function arcStep(key: string, index: number, n: number, hand: Hand): number | null {
  if (n <= 0) return null;
  const towardEnd = hand === "left" ? "ArrowLeft" : "ArrowRight";
  const towardStart = hand === "left" ? "ArrowRight" : "ArrowLeft";
  if (key === "ArrowUp" || key === towardEnd) return (index + 1) % n;
  if (key === "ArrowDown" || key === towardStart) return (index - 1 + n) % n;
  if (key === "Home") return 0;
  if (key === "End") return n - 1;
  return null;
}

/** The search sheet's filter: every word must appear in the command's title, description or action id. */
export function matchCommands(commands: readonly PocketCommand[], query: string): PocketCommand[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...commands];
  return commands.filter((c) => {
    const hay = `${c.title} ${c.description ?? ""} ${c.actionId}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** What a stop says to a screen reader and in its tooltip. */
export function stopHint(stop: PocketStop, appName: string): string {
  if (stop.kind === "run") {
    return stop.op === "pause" ? "Pauses the agent's run. Runs at once; Resume stays on the bar" : "Stops the agent's run. Runs at once, as on the bar";
  }
  if (stop.kind === "search") return stop.more > 0 ? `Every command for ${appName}, ${stop.more} more` : `Every command for ${appName}`;
  const c = stop.command;
  const tail = c.needsInput ? "Asks for details first" : c.asks ? "Asks once before it runs" : "Runs at once";
  return c.description ? `${c.description}. ${tail}` : tail;
}
