// What it can touch (Labs: `labs.touch`), round one hundred and nine: a widget stops asking for what was taken back.
//
// Round one hundred and six made System Monitor's views stop asking for `host.metrics` once the person took it back on the
// map, but its System use and Biggest users widgets are drawn by the shell, not by a view of the app, so they never heard the
// word: the host went on running the widget's action every 30 seconds for as long as the widget was on screen (the sidebar's
// System use is there most of the day), each run was refused, and the card said "Could not refresh:" with the host's raw
// words and a Retry that could only be refused again.
//
// Now the shell keeps, in this window's memory, which areas the person's own press took back from which app (the same word
// the app's views hear: `tellAccess` here and `onToldWord` in Mini's other windows). A widget on the sidebar, in the top bar
// or in the menu bar whose declared `needs` name such an area is no longer watched, so the host stops refreshing it, and
// nothing reads it. The card keeps what it last showed and says why it stopped, with Open in Library to the app's page.
//
// It ends once the area is back: the word that the person put it back, or a read of the app's grants after the host says
// its trust, requests or apps changed (a newer yes, a line put back from the Trust ledger). Then the widget is watched again
// and read at once. A record is for the context it was made in, and closing the window forgets it.
//
// It only stops asking and shows. It never grants, revokes, widens or puts anything back. A widget that declares no `needs`
// is not followed (the host lets it reach everything its app does, so Mini cannot tell which area it uses), and the
// Dashboard's own frame watches its widgets itself.
import { computed, signal } from "@preact/signals";
import type { Context, Grant } from "@mini/types";
import { api } from "../api/client";
import { clock, dayHeading } from "../pages/common/format";
import { tileName } from "../pages/common/touchMap";
import { sameContext } from "./contextSwitch";
import { labTouch } from "./labSignals";
import { appById, contexts } from "./store";

/** The most records the window keeps; the oldest go first. */
export const WIDGETS_TAKEN_MAX = 50;

/** One area the person took back from one app: when, and the context it was taken back in. */
export interface WidgetTaken { appId: string; cap: string; at: number; where: Context | null }

/** Every record in this window, newest last. */
export const widgetsTaken = signal<readonly WidgetTaken[]>([]);

const activeNow = (): Context | null => contexts.peek()?.active ?? null;
const sameWhere = (a: Context | null | undefined, b: Context | null | undefined): boolean => (!a && !b) || sameContext(a, b);

/**
 * Hear the word that `appId` lost or got back areas (the person's own press on a map, in this window or another). Lost areas
 * are kept; an area given back ends its record. Nothing is kept with the switch off.
 */
export function noteWidgetAccess(appId: string, change: { lost: readonly string[]; back: readonly string[] }, now = Date.now()): void {
  if (!labTouch.peek() || !appId) return;
  const where = activeNow();
  const touched = new Set([...change.lost, ...change.back]);
  const before = widgetsTaken.peek();
  const kept = before.filter((t) => !(t.appId === appId && touched.has(t.cap) && sameWhere(t.where, where)));
  const lost = [...new Set(change.lost)].filter((cap) => !change.back.includes(cap)).map((cap) => ({ appId, cap, at: now, where }));
  if (!lost.length && kept.length === before.length) return;
  widgetsTaken.value = [...kept, ...lost].slice(-WIDGETS_TAKEN_MAX);
}

/** The capabilities a widget declared it needs (manifest `widgets[].needs`), or none. */
export function widgetNeeds(appId: string, widgetId: string, byId = appById.peek()): string[] {
  const def = byId.get(appId)?.manifest.widgets?.find((x) => x.id === widgetId) as { needs?: unknown } | undefined;
  return Array.isArray(def?.needs) ? def.needs.filter((n): n is string => typeof n === "string") : [];
}

/** The newest record standing for a widget, from these records, in this context: one of its needs was taken back. */
export function takenOf(records: readonly WidgetTaken[], appId: string, needs: readonly string[], where: Context | null): WidgetTaken | undefined {
  if (!needs.length) return undefined;
  let found: WidgetTaken | undefined;
  for (const t of records) if (t.appId === appId && needs.includes(t.cap) && sameWhere(t.where, where)) found = t;
  return found;
}

/** For the shell's own bookkeeping (no redraw): the record standing for this widget now, or undefined. */
export function widgetTakenNow(w: { app: string; widget: string }): WidgetTaken | undefined {
  if (!labTouch.peek()) return undefined;
  const records = widgetsTaken.peek();
  if (!records.length) return undefined;
  return takenOf(records, w.app, widgetNeeds(w.app, w.widget), activeNow());
}

/** For a component: the record standing for this widget, read so the component redraws when it comes or goes. */
export function widgetTakenBy(w: { app: string; widget: string }): WidgetTaken | undefined {
  if (!labTouch.value) return undefined;
  const records = widgetsTaken.value;
  if (!records.length) return undefined;
  return takenOf(records, w.app, widgetNeeds(w.app, w.widget, appById.value), contexts.value?.active ?? null);
}

/** Whether any record stands in this context (a cheap check before reading grants). */
export const anyWidgetTaken = computed(() => labTouch.value && widgetsTaken.value.some((t) => sameWhere(t.where, contexts.value?.active ?? null)));

type HeldGrant = Pick<Grant, "capability" | "decision">;

/**
 * After the host says its trust, requests or apps changed: read the grants of each app with a record in this context and end
 * the records whose area the app holds again (a newer yes, a line put back from the Trust ledger). A record made after the
 * read started is kept, since the read may come from before the press. A failed read ends nothing.
 */
export async function recheckWidgetsTaken(read: (appId: string) => Promise<readonly HeldGrant[]> = (id) => api.grants(id)): Promise<void> {
  const where = activeNow();
  const mine = widgetsTaken.peek().filter((t) => sameWhere(t.where, where));
  if (!mine.length) return;
  const started = Date.now();
  for (const appId of [...new Set(mine.map((t) => t.appId))]) {
    let grants: readonly HeldGrant[];
    try { grants = await read(appId); } catch { continue; }
    if (!sameWhere(activeNow(), where)) return;
    const held = new Set(grants.filter((g) => g.decision !== "deny").map((g) => g.capability));
    const before = widgetsTaken.peek();
    const next = before.filter((t) => !(t.appId === appId && held.has(t.cap) && t.at < started && sameWhere(t.where, where)));
    if (next.length !== before.length) widgetsTaken.value = next;
  }
}

/** "today at 15:32", "yesterday at 09:05", "on Mon 3 Nov at 14:00". */
function whenText(at: number, now: number): string {
  const day = dayHeading(at, now);
  const on = day === "Today" ? "today" : day === "Yesterday" ? "yesterday" : `on ${day}`;
  return `${on} at ${clock(at)}`;
}

/**
 * What the card says while the widget is stopped: "You took back Mini's resource use from System Monitor today at 15:32, so
 * this widget stopped asking. Not updated since 15:31." The last sentence only when it shows something read before.
 */
export function takenWidgetText(t: Pick<WidgetTaken, "cap" | "at">, appName: string, updatedAt: number | null | undefined, now = Date.now()): string {
  const area = tileName(t.cap);
  const first = `You took back ${area} from ${appName} ${whenText(t.at, now)}, so this widget stopped asking.`;
  if (!updatedAt || updatedAt <= 0) return first;
  const since = dayHeading(updatedAt, now) === "Today" ? clock(updatedAt) : whenText(updatedAt, now);
  return `${first} Not updated since ${since}.`;
}

/**
 * Round one hundred and eighteen: what the menu bar's glance says on the widget's row while it is stopped, in place of the value
 * it last showed: "Stopped: you took back Mini's resource use from System Monitor today at 15:32." The row's title names the
 * widget. When a long app name would not fit the glance's line, the time is left out rather than cutting the sentence.
 */
export function takenGlanceText(t: Pick<WidgetTaken, "cap" | "at">, appName: string, max: number, now = Date.now()): string {
  const head = `Stopped: you took back ${tileName(t.cap)} from ${appName}`;
  const full = `${head} ${whenText(t.at, now)}.`;
  return full.length <= max ? full : `${head}.`;
}

/** A top-bar chip's tooltip suffix: " (stopped: Mini's resource use was taken back)". */
export const takenChipNote = (t: Pick<WidgetTaken, "cap">): string => ` (stopped: ${tileName(t.cap)} was taken back)`;

/** Where Open in Library goes: the app's own page in the Library, at what it can reach. It only opens the page. */
export const takenLibraryParams = (appId: string, now = Date.now()) => ({ appId, section: "granted", at: now });

/** Tests: forget every record. */
export function resetWidgetsTakenForTest(): void {
  widgetsTaken.value = [];
}
