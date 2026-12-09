// Pocket Mini: one-thumb ⌘K (Labs: Remote's own setting `labsPocket`, design hub mobile.html#pocket-mini). One button
// under the thumb fans out, on an arc, the things you most likely want next for the app Remote follows (the desktop's
// focused pane), and the last stop always opens a search sheet of every command the bar offers. Pure: which commands,
// where each stop sits on the arc, how the arrow keys move round it, and what the search sheet matches. The fan adds no
// actions of its own: every command here is one the Touch Bar already shows, and it runs through the bar's own launcher
// (inputs and confirmations included).
import type { ActionLayout } from "./model";
import { isObj, isZeroInput, needsConfirm, requiredKeys } from "./model";
import type { RemoteActionSchema } from "./protocol";

/** Stops on the arc, the search stop included. */
export const POCKET_STOPS = 4;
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

export type PocketStop = { kind: "command"; command: PocketCommand } | { kind: "search"; more: number };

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
  return out;
}

/** The fan: up to three of the likeliest commands, then the search stop, always last. */
export function pocketFan(commands: readonly PocketCommand[], stops = POCKET_STOPS): PocketStop[] {
  const n = Math.max(0, stops - 1);
  const shown = commands.slice(0, n);
  return [...shown.map((command): PocketStop => ({ kind: "command", command })), { kind: "search", more: commands.length - shown.length }];
}

export interface ArcPoint { dx: number; dy: number }

/**
 * Where each of `n` stops sits, in px from the button's centre (dy is negative: up). The first stop is nearest the
 * horizontal, the last (search) nearest the vertical. A left thumb mirrors the arc.
 */
export function arcPoints(n: number, hand: Hand, radius = ARC_RADIUS): ArcPoint[] {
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
  if (stop.kind === "search") return stop.more > 0 ? `Every command for ${appName}, ${stop.more} more` : `Every command for ${appName}`;
  const c = stop.command;
  const tail = c.needsInput ? "Asks for details first" : c.asks ? "Asks once before it runs" : "Runs at once";
  return c.description ? `${c.description}. ${tail}` : tail;
}
