// Ready-made sets of widgets for the Widget Gallery: a few groups named after what a person does, each a handful of widgets that are
// useful together in the sidebar. No signals, no DOM (widgetSets.test.ts). A set only ever adds: what the person has stays.
import * as MINI from "@mini/types/appIds";
import { SIDEBAR_WIDGETS_MAX, type GalleryWidget, type SidebarWidget } from "./widgetsModel";
import { searchWords, wordHit } from "./widgetsFind";

export interface WidgetSet { id: string; title: string; sub: string; /** `appId/widgetId`, the most useful first: the sidebar shows them in this order. */ widgets: string[]; }

/** At most this many are shown before "More sets". */
export const SETS_FIRST = 3;

export const WIDGET_SETS: readonly WidgetSet[] = [
  { id: "day", title: "Plan my day", sub: "What is next, what is left to do, and a timer to do it with.",
    widgets: [`${MINI.schedule}/next`, `${MINI.teamboard}/my-open`, `${MINI.notes}/todos`, `${MINI.focus}/active`] },
  { id: "team", title: "Work with a team", sub: "What is due, how it is going, what waits for a yes.",
    widgets: [`${MINI.teamboard}/due-soon`, `${MINI.checkin}/latest`, `${MINI.portal}/approvals`, `${MINI.schedule}/next`] },
  { id: "home", title: "Home and habits", sub: "Tonight's dinner, chores, bills and the habits you keep.",
    widgets: [`${MINI.habits}/today`, `${MINI.chores}/due`, `${MINI.cookbook}/tonight`, `${MINI.bills}/upcoming`] },
  { id: "reading", title: "Reading and research", sub: "Pick up where you stopped, and keep what you find.",
    widgets: [`${MINI.reader}/continue`, `${MINI.browser}/recent`, `${MINI.notes}/recent`, `${MINI.flashcards}/due`] },
  { id: "coding", title: "Coding", sub: "Your project, your terminals and the agent's work.",
    widgets: [`${MINI.editor}/project`, `${MINI.terminal}/sessions`, `${MINI.agent}/runs`, `${MINI.files}/checkpoints`] },
  { id: "people", title: "Friends and family", sub: "Who it is a good time to call, a reminder to do it, and the days to look forward to.",
    widgets: [`${MINI.people}/yours`, `${MINI.keepintouch}/coming`, `${MINI.platform}/reminders`, `${MINI.schedule}/days`] },
  { id: "money", title: "Money", sub: "This month's spending, the next bills and shared costs.",
    widgets: [`${MINI.spending}/month`, `${MINI.bills}/upcoming`, `${MINI.sharedcosts}/balances`] },
];

/** One set as it stands for this person now. */
export interface SetState {
  set: WidgetSet;
  /** The set's widgets this Mini knows, in order. */
  widgets: GalleryWidget[];
  /** In the sidebar already. */
  there: GalleryWidget[];
  /** What one press adds: not there yet, the app is on, and there is room. */
  add: GalleryWidget[];
  /** Ready to add, but the sidebar has no room left for them. */
  noRoom: GalleryWidget[];
  /** Their app is not installed, or is switched off. */
  missing: GalleryWidget[];
  /** Everything the set holds is in the sidebar. */
  done: boolean;
  /** Places left in the sidebar. */
  room: number;
}

const inList = (side: readonly SidebarWidget[], w: GalleryWidget) => side.some((x) => x.app === w.appId && x.widget === w.widget && !x.input);

/** Where a set stands. `null` when this Mini knows fewer than two of its widgets: one widget is not a set. */
export function setState(set: WidgetSet, all: readonly GalleryWidget[], side: readonly SidebarWidget[], max = SIDEBAR_WIDGETS_MAX): SetState | null {
  const widgets = set.widgets.flatMap((key) => all.filter((w) => w.key === key && w.placements.includes("sidebar") && !w.needsInput).slice(0, 1));
  if (widgets.length < 2) return null;
  const room = Math.max(0, max - side.length);
  const there = widgets.filter((w) => inList(side, w));
  const missing = widgets.filter((w) => !inList(side, w) && w.availability !== "installed");
  const ready = widgets.filter((w) => !inList(side, w) && w.availability === "installed");
  return { set, widgets, there, add: ready.slice(0, room), noRoom: ready.slice(room), missing, done: there.length === widgets.length, room };
}

/**
 * The order the sets are offered in: the ones with something to add now, then the ones that need an app first, then the ones already
 * there. Otherwise as written. The page asks once, when it opens, so a press never moves the card under the pointer.
 */
export function setOrder(all: readonly GalleryWidget[], side: readonly SidebarWidget[]): string[] {
  const rank = (s: SetState) => (s.done ? 2 : s.add.length + s.noRoom.length + s.there.length === 0 ? 1 : 0);
  return WIDGET_SETS.flatMap((x) => { const s = setState(x, all, side); return s ? [s] : []; }).sort((a, b) => rank(a) - rank(b)).map((s) => s.set.id);
}

/** A set as one press adds it to an empty sidebar. */
export interface OfferedSet { id: string; title: string; widgets: { app: string; widget: string; title: string; size: "s" | "m" }[] }
/**
 * The set for somebody who has no widgets yet: the one with the most apps they open, then the most opens, then the order above. `has`
 * holds the sidebar widgets of the apps that are on, `opens` how often each app was opened. A set of fewer than two is not offered.
 */
export function setForApps(has: ReadonlyMap<string, { id: string; title: string; defaultSize?: string }>, opens: ReadonlyMap<string, number>): OfferedSet | null {
  const all = WIDGET_SETS.flatMap((set) => {
    const widgets = set.widgets.flatMap((key) => { const w = has.get(key), app = key.split("/")[0]; return w && app ? [{ app, widget: w.id, title: w.title, size: w.defaultSize === "s" ? "s" as const : "m" as const }] : []; });
    if (widgets.length < 2) return [];
    const used = [...new Set(widgets.map((w) => w.app))].map((a) => opens.get(a) ?? 0).filter((n) => n > 0);
    return [{ offer: { id: set.id, title: set.title, widgets }, apps: used.length, opens: used.reduce((a, b) => a + b, 0) }];
  });
  return all.sort((a, b) => b.apps - a.apps || b.opens - a.opens)[0]?.offer ?? null;
}

/** Whether a search names this set ("coding", "my day"). Its widgets are found by their own words, so only the name counts here. */
export function setMatches(set: WidgetSet, q: string): boolean {
  const words = searchWords(q);
  return words.length > 0 && words.every((w) => wordHit(set.title.toLowerCase(), w));
}

/** Whether a search finds at least one set this Mini can offer. */
export const setsFound = (all: readonly GalleryWidget[], q: string): number => WIDGET_SETS.filter((s) => setMatches(s, q) && setState(s, all, [])).length;

const plural = (n: number) => `${n} ${n === 1 ? "widget" : "widgets"}`;
/** "Chores", "Chores and Bills", "Habits, Chores and Bills". */
export const andList = (names: string[]): string => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);
const appNames = (ws: GalleryWidget[]) => [...new Set(ws.map((w) => w.appName))];

export const setAddLabel = (s: SetState): string => `Add ${plural(s.add.length)}`;

/** Where the set goes and what this press will not do, in one or two short sentences. */
export function setNote(s: SetState): string {
  if (s.done) return `All ${s.widgets.length} are in your sidebar.`;
  if (s.room === 0) return "Your sidebar is full. Remove a widget from it to make room.";
  const out: string[] = [];
  if (s.there.length) out.push(`${s.there.length} of ${s.widgets.length} ${s.there.length === 1 ? "is" : "are"} in your sidebar already.`);
  else out.push("Goes to your sidebar.");
  if (s.noRoom.length) out.push(`There is room for ${s.room} more, so ${andList(s.noRoom.map((w) => w.title))} will not fit.`);
  return out.join(" ");
}

/** Which apps the set still needs: "Chores and Bills are not installed." Empty when none. */
export function missingNote(s: SetState): string {
  const say = (names: string[], what: string) => (names.length ? `${andList(names)} ${names.length === 1 ? "is" : "are"} ${what}.` : "");
  return [say(appNames(s.missing.filter((w) => w.availability === "catalog")), "not installed"), say(appNames(s.missing.filter((w) => w.availability === "disabled")), "turned off")].filter(Boolean).join(" ");
}
