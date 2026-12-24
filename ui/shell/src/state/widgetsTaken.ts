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
//
// Round one hundred and twenty-one: access taken back with no word (in another window, by a policy) still reached the card as
// the host's raw refusal. Now a refusal for want of a grant that names an area the widget declared in its `needs` makes the
// shell read the app's grants once; when the app no longer holds that area, the same record is kept, marked as heard with no
// word (so it says "earlier" in place of a time), and the widget stops asking exactly as above. Still granted, or an area the
// widget did not declare: the ordinary error stays.
//
// Round one hundred and thirty-nine: a refusal for want of a grant whose words name no area at all ("This app is not allowed to
// do that.", or a refused read with only its code). The shell falls back on the widget's own declared `needs`: it reads the
// app's grants once and, when exactly one declared area is no longer held, keeps the same record heard with no word. When none
// or more than one could be it (or the grants cannot be read), the error stays, in plain words with no codes or ids.
//
// Round one hundred and forty-two: when more than one declared area is no longer held, Mini cannot tell which one it was, so a
// record heard with no word is kept for each of them, all marked with the same `among`: the widget stops asking, and its card
// names every one of them in plain names ("This widget stopped: Mini no longer has access to Calendar or Files for it."), at
// most three and "and 2 more". Putting back any one of them ends every record of that `among`, so the widget is read at once;
// if its reads are still refused, the areas still not held are found again.
import { computed, signal } from "@preact/signals";
import type { Context, Grant } from "@mini/types";
import { api } from "../api/client";
import { clock, dayHeading } from "../pages/common/format";
import { inSentence, tileName } from "../pages/common/touchMap";
import { sameContext } from "./contextSwitch";
import { labTouch } from "./labSignals";
import { appById, contexts } from "./store";

/** The most records the window keeps; the oldest go first. */
export const WIDGETS_TAKEN_MAX = 50;

/**
 * One area the person took back from one app: when, and the context it was taken back in. `noWord` (round one hundred and
 * twenty-one): found from a refusal and the app's grants, with no word of when it was taken, so `at` is only when Mini noticed.
 * `among` (round one hundred and forty-two): every declared area found not held with it when Mini could not tell which one the
 * refusal was for; putting back any one of them ends the record.
 */
export interface WidgetTaken { appId: string; cap: string; at: number; where: Context | null; noWord?: true; among?: readonly string[] }

/** Round one hundred and forty-two: whether a record ends when these areas come back (its own area, or one of its `among`). */
const endsWith = (t: WidgetTaken, back: ReadonlySet<string>): boolean => back.has(t.cap) || (t.among?.some((c) => back.has(c)) ?? false);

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
  const back = new Set(change.back);
  const before = widgetsTaken.peek();
  const kept = before.filter((t) => !(t.appId === appId && (touched.has(t.cap) || endsWith(t, back)) && sameWhere(t.where, where)));
  const lost = [...new Set(change.lost)].filter((cap) => !change.back.includes(cap)).map((cap) => ({ appId, cap, at: now, where }));
  if (!lost.length && kept.length === before.length) return;
  widgetsTaken.value = [...kept, ...lost].slice(-WIDGETS_TAKEN_MAX);
}

/** The capabilities a widget declared it needs (manifest `widgets[].needs`), or none. */
export function widgetNeeds(appId: string, widgetId: string, byId = appById.peek()): string[] {
  const def = byId.get(appId)?.manifest.widgets?.find((x) => x.id === widgetId) as { needs?: unknown } | undefined;
  return Array.isArray(def?.needs) ? def.needs.filter((n): n is string => typeof n === "string") : [];
}

/**
 * The newest record standing for a widget, from these records, in this context: one of its needs was taken back. Round one
 * hundred and forty-two: its `among` is cut to the areas this widget declared, and left off when one or none is left.
 */
export function takenOf(records: readonly WidgetTaken[], appId: string, needs: readonly string[], where: Context | null): WidgetTaken | undefined {
  if (!needs.length) return undefined;
  let found: WidgetTaken | undefined;
  for (const t of records) if (t.appId === appId && needs.includes(t.cap) && sameWhere(t.where, where)) found = t;
  if (!found?.among) return found;
  const among = found.among.filter((c) => needs.includes(c));
  if (among.length === found.among.length) return found;
  const rest: WidgetTaken = { appId: found.appId, cap: found.cap, at: found.at, where: found.where, ...(found.noWord ? { noWord: true as const } : {}) };
  return among.length > 1 ? { ...rest, among } : rest;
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
    const next = before.filter((t) => !(t.appId === appId && endsWith(t, held) && t.at < started && sameWhere(t.where, where)));
    if (next.length !== before.length) widgetsTaken.value = next;
  }
}

/** A refusal the host sent for a widget: its words, and its code and detail when the read itself was refused. */
export interface WidgetRefusal { text?: string | null; code?: string; detail?: unknown }

const REFUSED_WORDS = /capability_not_granted|\bnot (?:been )?(?:allowed|granted)\b/i;

/**
 * Round one hundred and twenty-one: the area of `needs` a refusal for want of a grant names, or undefined (another error, an
 * area the widget did not declare, or a refusal that names none). An older host's run says "System Monitor has not been allowed to
 * use host.metrics."; a refused read carries the code and, sometimes, the capability in its detail.
 */
export function refusedNeed(needs: readonly string[], r: WidgetRefusal): string | undefined {
  if (!needs.length) return undefined;
  const text = typeof r.text === "string" ? r.text : "";
  if (r.code !== "capability_not_granted" && !REFUSED_WORDS.test(text)) return undefined;
  const named = (r.detail as { capability?: unknown } | null | undefined)?.capability;
  if (typeof named === "string") return needs.includes(named) ? named : undefined;
  const words = text.split(/[^\w.-]+/).map((t) => t.replace(/\.+$/, ""));
  return needs.find((n) => words.includes(n));
}

/**
 * Keep a record heard with no word: `cap` was found not held by `appId` after a refusal. A record already standing for it in
 * this context (with its time) is left as it is. Nothing is kept with the switch off.
 */
export function noteWidgetRefused(appId: string, cap: string, now = Date.now()): void {
  if (!labTouch.peek() || !appId || !cap) return;
  const where = activeNow();
  const before = widgetsTaken.peek();
  if (before.some((t) => t.appId === appId && t.cap === cap && sameWhere(t.where, where))) return;
  widgetsTaken.value = [...before, { appId, cap, at: now, where, noWord: true as const }].slice(-WIDGETS_TAKEN_MAX);
}

/**
 * Round one hundred and forty-two: keep a record heard with no word for each of `caps`, the declared areas `appId` was found
 * not to hold after a refusal that named none, each marked with all of them. An area with a record already standing in this
 * context is left as it is. Nothing is kept with the switch off.
 */
export function noteWidgetsRefused(appId: string, caps: readonly string[], now = Date.now()): void {
  if (!labTouch.peek() || !appId) return;
  const among = [...new Set(caps.filter(Boolean))];
  if (among.length < 2) { if (among.length) noteWidgetRefused(appId, among[0] ?? "", now); return; }
  const where = activeNow();
  const before = widgetsTaken.peek();
  const fresh = among
    .filter((cap) => !before.some((t) => t.appId === appId && t.cap === cap && sameWhere(t.where, where)))
    .map((cap) => ({ appId, cap, at: now, where, noWord: true as const, among }));
  if (fresh.length) widgetsTaken.value = [...before, ...fresh].slice(-WIDGETS_TAKEN_MAX);
}

/**
 * Round one hundred and thirty-nine: what a widget's card says in place of a refusal for want of a grant that names no area,
 * when Mini cannot tell which area it was. No codes and no ids.
 */
export const WIDGET_REFUSED_PLAIN = "Mini can't read this widget's data right now.";

/** Areas the host grants every app without asking (`AUTO_GRANTED` in mini-contract): never taken back, so never the one missing. */
const ALWAYS_HELD: readonly string[] = ["storage.kv", "storage.docs", "notify", "shell.sidebar"];

/** A word that reads as an area's id: `host.metrics`, `actions.invoke`. */
const AREA_ID = /^[a-z][a-z0-9_-]*(?:\.[a-z0-9_-]+)+$/;

/**
 * Round one hundred and thirty-nine: whether a refusal is for want of a grant and names no area at all (in its detail or its
 * words). A refusal that names an area, declared or not, is round one hundred and twenty-one's and is left to it.
 */
export function refusedWithoutArea(r: WidgetRefusal): boolean {
  const text = typeof r.text === "string" ? r.text : "";
  if (r.code !== "capability_not_granted" && !REFUSED_WORDS.test(text)) return false;
  const named = (r.detail as { capability?: unknown } | null | undefined)?.capability;
  if (typeof named === "string" && named) return false;
  // An older host's words name the area by its id right there; today's say it in plain words, with the id in `detail` only.
  if (/\bbeen allowed to use\s+\S/i.test(text)) return false;
  return !text.split(/[^\w.-]+/).map((t) => t.replace(/\.+$/, "")).some((t) => AREA_ID.test(t));
}

/**
 * Round one hundred and thirty-nine: the area a refusal naming no area must have been, from the widget's declared `needs` and
 * the app's grants: the one declared area the app no longer holds, or undefined when none or more than one could be it.
 */
export function missingNeed(needs: readonly string[], grants: readonly HeldGrant[]): string | undefined {
  const missing = missingNeeds(needs, grants);
  return missing.length === 1 ? missing[0] : undefined;
}

/**
 * Round one hundred and forty-two: every declared area the app no longer holds, in the order declared, leaving out the areas
 * every app holds without asking.
 */
export function missingNeeds(needs: readonly string[], grants: readonly HeldGrant[]): string[] {
  const held = new Set(grants.filter((g) => g.decision !== "deny").map((g) => g.capability));
  return [...new Set(needs)].filter((n) => !ALWAYS_HELD.includes(n) && !held.has(n));
}

/**
 * Round one hundred and thirty-nine: the plain words a card shows for a refusal that names no area, or undefined for any other
 * error (or with the switch off, where the error stays as it was).
 */
export function plainRefusal(r: WidgetRefusal): string | undefined {
  // The host's own refusal already says it plainly, and where to allow it.
  if (typeof r.text === "string" && /\byou can allow it on\b/i.test(r.text)) return undefined;
  return labTouch.peek() && refusedWithoutArea(r) ? WIDGET_REFUSED_PLAIN : undefined;
}

const checking = new Map<string, Promise<boolean>>();
/** Round one hundred and thirty-nine: one read of an app's grants at a time for refusals that name no area. */
const readingGrants = new Map<string, Promise<readonly HeldGrant[]>>();
const whereKey = (c: Context | null): string => (c ? JSON.stringify([c.workspace, c.account ?? "", c.org ?? "", c.project ?? ""]) : "");

/**
 * Round one hundred and twenty-one: a widget's read was refused. When the refusal is for want of a grant for an area the widget
 * declared, read the app's grants once (one read at a time for an app and area, however many of its widgets were refused) and,
 * when the app no longer holds the area, keep the record so the widget stops asking. Resolves true when a record stands for the
 * widget after it. A failed read, a context switch meanwhile or the area still held keep the ordinary error.
 */
export function checkWidgetRefusal(
  w: { app: string; widget: string }, r: WidgetRefusal,
  read: (appId: string) => Promise<readonly HeldGrant[]> = (id) => api.grants(id),
): Promise<boolean> {
  if (!labTouch.peek()) return Promise.resolve(false);
  const needs = widgetNeeds(w.app, w.widget);
  const cap = refusedNeed(needs, r);
  if (!cap) return needs.length && refusedWithoutArea(r) ? checkNoArea(w.app, needs, read) : Promise.resolve(false);
  const where = activeNow();
  const key = `${whereKey(where)}|${w.app}|${cap}`;
  const running = checking.get(key);
  if (running) return running;
  const started = Date.now();
  const p = (async () => {
    try {
      const grants = await read(w.app);
      if (!labTouch.peek() || !sameWhere(activeNow(), where)) return false;
      if (grants.some((g) => g.capability === cap && g.decision !== "deny")) return false;
      noteWidgetRefused(w.app, cap, started);
      return true;
    } catch { return false; } finally { checking.delete(key); }
  })();
  checking.set(key, p);
  return p;
}

/**
 * Round one hundred and thirty-nine: a refusal named no area. Read the app's grants once (one read at a time for an app, however
 * many of its widgets were refused) and, when exactly one of the widget's declared areas is no longer held, keep the record as
 * round one hundred and twenty-one does. Round one hundred and forty-two: when more than one is no longer held, keep a record
 * for each of them, marked with all of them. None, a failed read or a context switch meanwhile: the error stays.
 */
async function checkNoArea(appId: string, needs: readonly string[], read: (appId: string) => Promise<readonly HeldGrant[]>): Promise<boolean> {
  const where = activeNow();
  const key = `${whereKey(where)}|${appId}`;
  const started = Date.now();
  let p = readingGrants.get(key);
  if (!p) {
    const fresh = read(appId).finally(() => { if (readingGrants.get(key) === fresh) readingGrants.delete(key); });
    readingGrants.set(key, fresh);
    p = fresh;
  }
  let grants: readonly HeldGrant[];
  try { grants = await p; } catch { return false; }
  if (!labTouch.peek() || !sameWhere(activeNow(), where)) return false;
  const missing = missingNeeds(needs, grants);
  if (!missing.length) return false;
  noteWidgetsRefused(appId, missing, started);
  return true;
}

/** The most area names a stopped widget's line lists; the rest are counted ("and 2 more"). */
export const TAKEN_NAMES_MAX = 3;

/**
 * Round one hundred and forty-two: the areas of a record marked with several, in plain names: "Calendar or Files", "Calendar,
 * Files or Mail", "Calendar, Files, Mail and 2 more". Undefined when the record stands for one area.
 */
function amongNames(t: Pick<WidgetTaken, "among">): string | undefined {
  if (!t.among || t.among.length < 2) return undefined;
  const names = [...new Set(t.among.map((c) => inSentence(tileName(c))))];
  if (names.length < 2) return undefined;
  if (names.length > TAKEN_NAMES_MAX) return `${names.slice(0, TAKEN_NAMES_MAX).join(", ")} and ${names.length - TAKEN_NAMES_MAX} more`;
  return `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}`;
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
export function takenWidgetText(t: Pick<WidgetTaken, "cap" | "at" | "noWord" | "among">, appName: string, updatedAt: number | null | undefined, now = Date.now()): string {
  const area = tileName(t.cap);
  const several = amongNames(t);
  // Round one hundred and twenty-one: heard with no word, Mini does not know when, nor that the person's own press took it.
  // Round one hundred and forty-two: nor, with several not held, which of them it was.
  const first = several
    ? `This widget stopped: Mini no longer has access to ${several} for it.`
    : t.noWord
    ? `${area} was taken back from ${appName} earlier, so this widget stopped asking.`
    : `You took back ${area} from ${appName} ${whenText(t.at, now)}, so this widget stopped asking.`;
  if (!updatedAt || updatedAt <= 0) return first;
  const since = dayHeading(updatedAt, now) === "Today" ? clock(updatedAt) : whenText(updatedAt, now);
  return `${first} Not updated since ${since}.`;
}

/**
 * Round one hundred and eighteen: what the menu bar's glance says on the widget's row while it is stopped, in place of the value
 * it last showed: "Stopped: you took back Mini's resource use from System Monitor today at 15:32." The row's title names the
 * widget. When a long app name would not fit the glance's line, the time is left out rather than cutting the sentence.
 */
export function takenGlanceText(t: Pick<WidgetTaken, "cap" | "at" | "noWord" | "among">, appName: string, max: number, now = Date.now()): string {
  const several = amongNames(t);
  if (several) { // round one hundred and forty-two: the app's name is left out first when the line would not fit
    const head = `Stopped: Mini no longer has access to ${several}`;
    const full = `${head} for ${appName}.`;
    return full.length <= max ? full : `${head}.`;
  }
  if (t.noWord) { // round one hundred and twenty-one: no time to leave out
    const head = `Stopped: ${tileName(t.cap)} was taken back from ${appName}`;
    const full = `${head} earlier.`;
    return full.length <= max ? full : `${head}.`;
  }
  const head = `Stopped: you took back ${tileName(t.cap)} from ${appName}`;
  const full = `${head} ${whenText(t.at, now)}.`;
  return full.length <= max ? full : `${head}.`;
}

/** A top-bar chip's tooltip suffix: " (stopped: Mini's resource use was taken back)". */
export const takenChipNote = (t: Pick<WidgetTaken, "cap" | "among">): string => {
  const several = amongNames(t);
  return several ? ` (stopped: Mini no longer has access to ${several})` : ` (stopped: ${tileName(t.cap)} was taken back)`;
};

/**
 * Round one hundred and forty-five: the areas a record stands for, in the order declared: its `among` when Mini could not tell
 * which of several it was, else its own area. Ids, for Open in Library to find those areas' rows; never shown as labels.
 */
export const takenAreas = (t: Pick<WidgetTaken, "cap" | "among">): string[] =>
  t.among && t.among.length > 1 ? [...new Set(t.among)] : t.cap ? [t.cap] : [];

/**
 * Where Open in Library goes: the app's own page in the Library, at what it can reach. It only opens the page. Round one hundred
 * and forty-five: with `areas` (ids, from `takenAreas`), the page brings the first of those areas into view and lights them;
 * one the page does not show is passed by, and with none found it opens as before.
 */
export const takenLibraryParams = (appId: string, areas?: readonly string[], now = Date.now()) => {
  const ids = areas ? [...new Set(areas.filter((a) => typeof a === "string" && a.length > 0))] : [];
  return { appId, section: "granted", at: now, ...(ids.length ? { areas: ids } : {}) };
};

/** Tests: forget every record. */
export function resetWidgetsTakenForTest(): void {
  widgetsTaken.value = [];
  checking.clear();
  readingGrants.clear();
}
