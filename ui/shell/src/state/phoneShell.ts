// The shell at phone widths (Labs, `labs.phoneshell`; mobile.html#phone-shell "a Room is the unit", with Pocket Mini's
// one-thumb fan brought into the shell). The pure part. When the lab is on and the window is narrower than a phone:
//
// - one pane at a time, full width, in the room's order (its columns, then the dock), with a strip that says where you
//   are ("Notes · 1 of 2"); arrows beside it, ← → on the strip, or a swipe step to the next or previous pane, and the
//   film stops at either end (as the mock's strip does);
// - Rooms and the sidebar open as sheets (the Rooms sheet is Rooms on a tablet's own, frame/TabletRooms.tsx);
// - a round button under the thumb (bottom right, or bottom left for a left hand) fans out the focused pane's own
//   commands and then the bar, on an arc the thumb already sweeps.
//
// Nothing here touches the DOM or a signal. state/phoneShellStore.ts is the live part, frame/PhoneShell.tsx the views,
// store.ts reads `phoneModeFor` for `phoneMode`. The fan's commands run through frame/paneRun.ts, as the palette's do.

/** The widest window that is a phone: below this many CSS px the shell is one pane at a time. Rooms on a tablet starts at
 *  640, so the two modes never meet; between them the shell is as it always was (one pane at a time when the columns do
 *  not fit). */
export const PHONE_BREAKPOINT = 520;
/** The smallest hit target in the mode, px (the tablet mode's, and the kit's finger density). */
export const PHONE_HIT = 44;

export interface PhoneEnv {
  /** The lab's switch. */
  on: boolean;
  /** The window's inner width, CSS px. */
  width: number;
}

/** Is the window in the phone mode? Never with the lab off, and only below PHONE_BREAKPOINT (0: not measured yet). */
export function phoneModeFor(e: PhoneEnv): boolean {
  return e.on && e.width > 0 && e.width < PHONE_BREAKPOINT;
}

// ---------------------------------------------------------------- one pane at a time

/** What the strip and the steps need of a view. */
export interface StepItem { id: string }

/** The room's panes in order: its columns left to right, then the dock. Empty slots are skipped. */
export function phoneSteps<T extends StepItem>(cols: readonly (T | null | undefined)[], dock: T | null | undefined): T[] {
  const out = cols.filter((c): c is T => !!c);
  if (dock && !out.some((c) => c.id === dock.id)) out.push(dock);
  return out;
}

/**
 * The room's panes as the mode steps through them (`steps`, as `phoneSteps`), less those whose app needs a computer (a large
 * screen and a keyboard: the manifest's `needsComputer`, read by the caller), which are left out (`away`) with a line saying so
 * (`awayLine`). With nothing that needs a computer, `steps` is exactly `phoneSteps` and `away` is empty.
 */
export function phoneStepsFor<T extends StepItem>(cols: readonly (T | null | undefined)[], dock: T | null | undefined, needsComputer: (item: T) => boolean = () => false): { steps: T[]; away: T[] } {
  const all = phoneSteps(cols, dock);
  const away = all.filter((s) => needsComputer(s));
  return { steps: away.length ? all.filter((s) => !away.includes(s)) : all, away };
}

/** "Lathe", "Lathe and Loom", "Lathe, Loom and Kiln". */
const andList = (names: readonly string[]): string => (names.length < 2 ? names[0] ?? "" : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

/**
 * The line under the strip when panes were left out: which, why, and how to see them. Empty when none were. The names are the
 * apps' own (as the strip draws them), so a pane listed twice is named once.
 */
export function awayLine(names: readonly string[]): string {
  const uniq = [...new Set(names.filter((n) => n))];
  if (!uniq.length) return "";
  const one = uniq.length === 1 && names.length === 1;
  return `${andList(uniq)} ${uniq.length === 1 ? "needs" : "need"} a computer (a large screen and a keyboard), so ${one ? "it is" : "they are"} left out here. Make the window wider, or open this room on a computer, to see ${one ? "it" : "them"}.`;
}

/**
 * At phone widths the command bar and the sidebar leave out what belongs to an app that needs a computer (SYN-17, the manifest's
 * `needsComputer`, read by `needs`): nothing is greyed, it is just not offered here. Off the mode, or for a row with no app,
 * everything is kept, so this changes nothing unless the phone shell is on.
 */
export function offeredHere<T>(items: readonly T[], appIdOf: (item: T) => string | null | undefined, needs: (appId: string) => boolean, phone: boolean): T[] {
  if (!phone) return items as T[];
  return items.filter((it) => { const id = appIdOf(it); return !id || !needs(id); });
}

/** The command bar's line at phone widths when it left out the commands of apps that need a computer. Empty when none were. */
export function leftOutLine(names: readonly string[]): string {
  const uniq = [...new Set(names.filter((n) => n))];
  if (!uniq.length) return "";
  const one = uniq.length === 1;
  return `${andList(uniq)} ${one ? "needs" : "need"} a computer, so ${one ? "its" : "their"} commands are left out here. Make the window wider, or open Mini on a computer, to use ${one ? "it" : "them"}.`;
}

/** A room card's name for a pane that is left out here: "Lathe (on a computer)". */
export const awayName = (name: string): string => `${name} (on a computer)`;

/** The pane on screen: the focused one if it is in the room, else the first. */
export function shownStep<T extends StepItem>(steps: readonly T[], focusId: string | null | undefined): T | null {
  return steps.find((s) => s.id === focusId) ?? steps[0] ?? null;
}

/** Where a step from `shownId` lands: the neighbour, or the end it ran into (the film does not wrap). */
export type StepResult<T> = { kind: "to"; item: T; index: number } | { kind: "edge"; edge: "first" | "last" } | { kind: "none" };

export function stepFrom<T extends StepItem>(steps: readonly T[], shownId: string | null | undefined, dir: 1 | -1): StepResult<T> {
  if (!steps.length) return { kind: "none" };
  const at = Math.max(0, steps.findIndex((s) => s.id === shownId));
  const to = at + dir;
  if (to < 0) return { kind: "edge", edge: "first" };
  const item = steps[to];
  if (to >= steps.length || !item) return { kind: "edge", edge: "last" };
  return { kind: "to", item, index: to };
}

/** The strip's own line: "Notes · 1 of 2". */
export const positionLine = (name: string, index: number, count: number): string => `${name} · ${index + 1} of ${count}`;
/** What a step says to a screen reader: "Notes, pane 2 of 3". */
export const positionWords = (name: string, index: number, count: number): string => `${name}, pane ${index + 1} of ${count}`;
/** What running into an end says. */
export const edgeWords = (edge: "first" | "last"): string => (edge === "first" ? "First pane of the room." : "Last pane of the room. Nothing comes after it.");

/** A key on the strip: a step, or null when the key is not one. */
export function stripKey(key: string): 1 | -1 | null {
  if (key === "ArrowRight") return 1;
  if (key === "ArrowLeft") return -1;
  return null;
}

// ---------------------------------------------------------------- the fan

/** Stops on the arc: up to three of the pane's commands, then the bar, always last (Pocket Mini's four). */
export const FAN_STOPS = 4;
/** The arc's radius, px from the button's centre (Pocket Mini's, a thumb's sweep on a phone; wide enough that a 44 px
 *  pill at the top of the arc stays inside a 360 px screen). */
export const FAN_RADIUS = 190;
/** The arc climbs from near the horizontal (the first stop) to near the vertical (the bar), in degrees, for a right
 *  thumb (180° points left, 90° straight up). A left thumb mirrors it. */
export const FAN_FROM = 168;
export const FAN_TO = 105;
/** Where the person's hand is kept, on this device only. */
export const PHONE_HAND_KEY = "mini.phoneshell.hand";

export type Hand = "right" | "left";
export const normalizeHand = (v: unknown): Hand => (v === "left" ? "left" : "right");

/** What the fan needs to know of a command. */
export interface FanCommand {
  id: string;
  title: string;
  description?: string;
  /** It has a required field, so pressing it opens its form first. */
  needsInput: boolean;
  /** It sends data out or deletes, so it asks once more before it runs. */
  asks: boolean;
}

export type FanStop<C extends FanCommand = FanCommand> = { kind: "command"; command: C } | { kind: "bar"; more: number };

/** The fan: up to `stops - 1` of the pane's commands in the order given, then the bar, always last. */
export function fanStops<C extends FanCommand>(commands: readonly C[], stops = FAN_STOPS): FanStop<C>[] {
  const shown = commands.slice(0, Math.max(0, stops - 1));
  return [...shown.map((command): FanStop<C> => ({ kind: "command", command })), { kind: "bar", more: commands.length - shown.length }];
}

export interface ArcPoint { dx: number; dy: number }

/**
 * Where each of `n` stops sits, px from the button's centre (dy negative: up). The first stop is nearest the horizontal,
 * the last (the bar) nearest the vertical; even steps of height, so the 44 px stops never run into each other. A left
 * thumb mirrors the arc.
 */
export function arcPoints(n: number, hand: Hand, radius = FAN_RADIUS): ArcPoint[] {
  const out: ArcPoint[] = [];
  const from = Math.sin((FAN_FROM * Math.PI) / 180), to = Math.sin((FAN_TO * Math.PI) / 180);
  for (let i = 0; i < n; i++) {
    const rise = n === 1 ? to : from + ((to - from) * i) / (n - 1);
    const dx = Math.round(-radius * Math.sqrt(Math.max(0, 1 - rise * rise)));
    out.push({ dx: (hand === "left" ? -dx : dx) || 0, dy: Math.round(-radius * rise) || 0 });
  }
  return out;
}

/** Where the fan's one option (which hand) sits: above the arc, towards the far side from the thumb. */
export function optionsPoint(hand: Hand, radius = FAN_RADIUS): ArcPoint {
  const dx = Math.round(radius * 0.55);
  return { dx: hand === "left" ? dx : -dx, dy: -(radius + 56) };
}

/**
 * Arrow keys move round the arc the way it bends: it climbs from the first stop to the bar, up and towards the thumb's
 * side, so Up and that side's arrow go on and Down and the other go back. Both ends wrap; Home and End jump. Else null.
 */
export function arcStep(key: string, index: number, n: number, hand: Hand): number | null {
  if (n <= 0) return null;
  const on = hand === "left" ? "ArrowLeft" : "ArrowRight";
  const back = hand === "left" ? "ArrowRight" : "ArrowLeft";
  if (key === "ArrowUp" || key === on) return (index + 1) % n;
  if (key === "ArrowDown" || key === back) return (index - 1 + n) % n;
  if (key === "Home") return 0;
  if (key === "End") return n - 1;
  return null;
}

/** What a stop says to a screen reader and in its tooltip: what pressing it does. */
export function stopHint(stop: FanStop, appName: string): string {
  if (stop.kind === "bar") return stop.more > 0 ? `Opens the bar for ${appName}, with ${stop.more} more of its commands` : `Opens the bar for ${appName}`;
  const c = stop.command;
  const tail = c.needsInput ? "Asks for details first" : c.asks ? "Asks once before it runs" : "Runs at once";
  return c.description ? `${c.description}. ${tail}` : tail;
}

/** The button's name: whose commands it fans out. */
export const fanButtonLabel = (appName: string | null): string => (appName ? `Commands for ${appName}` : "Commands and the bar");

// ---------------------------------------------------------------- the home screen (the Rooms miniature)

/** What a room card needs of one of its panes: which app and view, its name, and the addresses the room remembers there. */
export interface HomePane { appId: string; viewId: string; name: string; urls: readonly string[] }
/** What a card needs of a Cairn stone (state/cairn.ts `Stone`). */
export interface StoneLike { appId: string; viewId: string; state: string; where: { url?: string } }

/** Stones drawn on a card at most; the rest are counted. */
export const MAX_CARD_STONES = 2;

/**
 * The stones that belong on a room's card: drafted from a pane of the same app and view as one of the room's, and, when the
 * stone has an address and the room remembers addresses for that pane, one of those addresses. In the order given.
 */
export function stonesInRoom<S extends StoneLike>(panes: readonly HomePane[], stones: readonly S[]): S[] {
  return stones.filter((s) => panes.some((p) => p.appId === s.appId && p.viewId === s.viewId && (!s.where.url || !p.urls.length || p.urls.includes(s.where.url))));
}

/** The panes a card names, in the order the room is stepped through: "Notes · Browser · Terminal". */
export const homePaneLine = (names: readonly string[]): string => (names.length ? names.join(" · ") : "Empty");

/** A room card's accessible name: the room, its panes in order, its stones, and whether you are in it. */
export function homeCardLabel(o: { name: string; panes: readonly string[]; current: boolean; stones: number; drafts: number }): string {
  const what = o.panes.length ? `${o.panes.length === 1 ? "1 pane" : `${o.panes.length} panes`}, ${o.panes.join(", ")}` : "empty";
  const kept = o.stones ? `, ${o.stones} ${o.stones === 1 ? "pane note" : "pane notes"}${o.drafts ? ` (${o.drafts} ${o.drafts === 1 ? "draft" : "drafts"})` : ""}` : "";
  return `${o.name}: ${what}${kept}${o.current ? ", you are here" : ""}`;
}

/** The home screen's line under its title. */
export function homeLine(o: { rooms: number; panes: number }): string {
  if (o.rooms) return "Open a room to go through its panes one at a time, starting with the first.";
  if (o.panes) return "No rooms yet. Save the panes you have open as a room to come back to it in one tap.";
  return "No rooms yet. Open an app from the sidebar, then save it as a room.";
}
