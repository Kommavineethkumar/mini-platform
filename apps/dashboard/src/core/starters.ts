// Ready-made dashboards for "New dashboard": a few widgets that belong together, from the apps that are installed. Pure. They are
// written as the layout presets are (presets.ts), and what is not installed is left out and named, never drawn as a broken tile.
import { DEFAULT_LINKS } from "./builtins";
import { AGENT_APP, FOCUS_APP, RECIPES_APP, TEAMBOARD_APP } from "./briefing";
import { uid } from "./doc";
import type { PageTone } from "./pages";
import { type Want, docOf } from "./presets";
import type { Doc, WidgetDecl } from "./types";

export interface Starter { id: string; title: string; description: string; /** A name from ui/pageIcons.tsx. */ picture: string; tone: PageTone; /** Only where there is a team. */ team?: true; wants: Want[] }
const SCHEDULE = "dev.mini.schedule", NOTES = "dev.mini.notes", COOKBOOK = "dev.mini.cookbook", PORTAL = "dev.mini.portal", PLATFORM = "dev.mini.platform", COUNTDOWNS = "dev.mini.countdowns", BOARD = TEAMBOARD_APP;

export const STARTERS: Starter[] = [
  { id: "work", title: "Work day", description: "Your day, your tasks and what waits for you.", picture: "laptop", tone: "blue", wants: [
    { builtin: "today", size: "xl" },
    { app: SCHEDULE, widget: "next", size: "s", name: "Schedule" },
    { app: FOCUS_APP, widget: "active", size: "s", name: "Focus" },
    { app: BOARD, widget: "today", size: "m", name: "Board" },
    { builtin: "needs-you", size: "l" },
    { app: BOARD, widget: "my-open", size: "l", name: "Board" },
    { app: NOTES, widget: "todos", size: "m", name: "Notes" },
    { app: AGENT_APP, widget: "runs", size: "m", name: "Agent" },
    { app: RECIPES_APP, widget: "next-routines", size: "m", name: "Recipes" },
    { builtin: "links", size: "m", input: { links: DEFAULT_LINKS } },
  ] },
  { id: "home", title: "Home and money", description: "Bills, chores, dinner and what was spent.", picture: "house", tone: "green", wants: [
    { app: "dev.mini.bills", widget: "upcoming", size: "l", name: "Bills" },
    { app: "dev.mini.spending", widget: "month", size: "m", name: "Spending" },
    { app: COOKBOOK, widget: "tonight", size: "s", name: "Cookbook" },
    { app: "dev.mini.sharedcosts", widget: "balances", size: "s", name: "Shared costs" },
    { app: "dev.mini.chores", widget: "due", size: "l", name: "Chores" },
    { app: COOKBOOK, widget: "shopping", size: "m", name: "Cookbook" },
    { app: "dev.mini.vehicles", widget: "next", size: "m", name: "Car and bike" },
    { app: "dev.mini.belongings", widget: "coming", size: "m", name: "Belongings" },
    { app: "dev.mini.keepintouch", widget: "coming", size: "m", name: "Keep in touch" },
  ] },
  { id: "study", title: "Study", description: "Cards to review, notes, reading and the next exam.", picture: "graduation", tone: "violet", wants: [
    { app: COUNTDOWNS, widget: "next", size: "m", name: "Countdowns" },
    { app: "dev.mini.flashcards", widget: "due", size: "s", name: "Flashcards" },
    { app: FOCUS_APP, widget: "active", size: "s", name: "Focus" },
    { app: NOTES, widget: "recent", size: "l", name: "Notes" },
    { app: "dev.mini.reader", widget: "continue", size: "m", name: "Reader" },
    { builtin: "capture", size: "m" },
    { app: BOARD, widget: "due-soon", size: "m", name: "Board" },
    { app: SCHEDULE, widget: "days", size: "m", name: "Schedule" },
  ] },
  { id: "health", title: "Health", description: "Habits, workouts, meals and reminders.", picture: "heart", tone: "pink", wants: [
    { app: "dev.mini.habits", widget: "today", size: "l", name: "Habits" },
    { app: "dev.mini.workouts", widget: "week", size: "l", name: "Workouts" },
    { app: PLATFORM, widget: "reminders", size: "m", name: "Reminders" },
    { app: COOKBOOK, widget: "tonight", size: "s", name: "Cookbook" },
    { builtin: "clock", size: "s" },
    { app: COOKBOOK, widget: "shopping", size: "m", name: "Cookbook" },
    { builtin: "capture", size: "m" },
  ] },
  { id: "free", title: "Free time", description: "What to read and watch, and the next trip.", picture: "book", tone: "amber", wants: [
    { app: "dev.mini.trips", widget: "next", size: "l", name: "Trips" },
    { app: "dev.mini.watchread", widget: "underway", size: "l", name: "Watch and read" },
    { app: "dev.mini.articles", widget: "new", size: "m", name: "Articles" },
    { app: "dev.mini.reader", widget: "continue", size: "m", name: "Reader" },
    { app: COUNTDOWNS, widget: "next", size: "m", name: "Countdowns" },
    { app: "dev.mini.keepintouch", widget: "coming", size: "m", name: "Keep in touch" },
  ] },
  { id: "team", title: "Team", description: "Links, projects, check-ins and what is due.", picture: "users", tone: "teal", team: true, wants: [
    { app: BOARD, widget: "due-soon", size: "l", name: "Board" },
    { app: PORTAL, widget: "projects", size: "l", name: "Portal" },
    { builtin: "team-links", size: "m" },
    { app: "dev.mini.checkin", widget: "latest", size: "m", name: "Check-ins" },
    { app: PORTAL, widget: "approvals", size: "m", name: "Portal" },
    { app: "dev.mini.people", widget: "yours", size: "m", name: "People" },
  ] },
];

/** A starter as it would be here: its dashboard, and the apps that are left out because they are not installed. */
export interface Ready { starter: Starter; doc: Doc; missing: string[] }

/** The starters worth offering: one with nothing of its own left is not. */
export function startersFor(available: WidgetDecl[], team: boolean): Ready[] {
  return STARTERS.filter((s) => team || !s.team).flatMap((starter) => {
    const { doc, missing } = docOf(starter.wants, available), apps = doc.items.filter((i) => i.ref.t === "app").length;
    return apps >= 1 ? [{ starter, doc, missing: [...new Set(missing)] }] : [];
  });
}
const list = (names: readonly string[]): string => names.join(", ").replace(/, ([^,]*)$/, " and $1");
/** "Without Habits and Workouts, which are not installed." */
export const leftOut = (missing: readonly string[]): string => (missing.length ? `Without ${list(missing)}, which ${missing.length === 1 ? "is" : "are"} not installed.` : "");

/** The same widgets with ids of their own, so each dashboard's tiles are its own. */
export function copyOf(doc: Doc): Doc {
  return { v: 1, items: doc.items.map((i) => ({ ...structuredClone(i), id: uid() })), customs: structuredClone(doc.customs), edited: true, seeded: [...doc.seeded] };
}

export type Shape = "hello" | "list" | "number" | "bars" | "text" | "links";
/** What a tile looks like from far away, for the small picture of a layout: from its own sample, never from what it holds. */
export function shapeOf(i: Doc["items"][number], decl: WidgetDecl | undefined): Shape {
  if (i.ref.t === "builtin") return i.ref.id === "greeting" || i.ref.id === "capture" ? "hello" : i.ref.id === "links" || i.ref.id === "team-links" ? "links" : i.ref.id === "clock" || i.ref.id === "countdown" ? "number" : i.ref.id === "note" || i.ref.id === "page" ? "text" : "list";
  if (i.ref.t === "action") return "number";
  const kind = decl?.preview?.kind;
  return i.size === "s" || kind === "metric" || kind === "progress" ? "number" : kind === "chart" ? "bars" : kind === "markdown" ? "text" : "list";
}
