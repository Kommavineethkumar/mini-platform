// What "About this app" says (docs/design/builder-no-code.md, part 2): the app described in one place from the app itself, so
// it can never say something the package does not do. Pure: no DOM, no Preact.
import { type PlanView, planForPeople, viewsOf } from "./app/planread";
import { jobsOf } from "./app/jobs";
import type { TableSpec } from "./app/records";
import { surfaceNotes, surfacesOf } from "./app/surfaces";
import { AUTO_GRANTED, review } from "./capabilities";
import { appCapabilities } from "./generate";
import type { AppDraft } from "./types";

/** "followUp" and "follow_up" as a person would write them: "follow up". */
export function fieldWords(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/_+/g, " ").trim().toLowerCase();
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** One kind of thing the app keeps: "Leads", with what it knows about each. */
export interface Kept { name: string; fields: string }

/** The lists the app keeps, from the tables it declares. The field that names a record comes first. */
export function keptThings(app: Pick<AppDraft, "html">): Kept[] {
  return (surfacesOf(app.html).tables ?? []).map((t: TableSpec) => {
    const names = [t.title, ...t.fields.map((f) => f.name).filter((n) => n !== t.title)].map(fieldWords);
    return { name: capital(t.many), fields: capital(names.join(", ")) };
  });
}

/** One thing the app could do in Mini and does not yet: pressing it writes the ask in the chat box, never sends it. */
export interface Offer { key: "records" | "widget" | "add" | "reminders" | "jobs"; label: string; ask: string }

const OFFERS: readonly Offer[] = [
  { key: "records", label: "Let the Agent look things up", ask: "Keep what this app stores as records, so Mini's Agent can look them up, add to them and change them." },
  { key: "widget", label: "Show it on the Dashboard", ask: "Add a widget for the Dashboard that shows the most useful number or list from this app." },
  { key: "add", label: "Add to it from anywhere", ask: "Let me add to this app from Mini's search and the Agent, one line at a time." },
  { key: "reminders", label: "Remind me", ask: "Remind me with a notification when something in this app is due." },
  { key: "jobs", label: "Do work by itself", ask: "Every weekday morning at 9, go through what this app keeps and tell me what needs doing that day." },
];

/** What Mini can do with the app now, in sentences, and what it could do if asked. */
export function inMini(app: Pick<AppDraft, "html">): { now: string[]; offers: Offer[] } {
  const uses = surfacesOf(app.html);
  const has: Record<Offer["key"], boolean> = {
    records: Boolean(uses.tables?.length), widget: uses.widget, add: uses.inbox, reminders: uses.reminders, jobs: jobsOf(app.html).length > 0,
  };
  return { now: surfaceNotes(app), offers: OFFERS.filter((o) => !has[o.key]) };
}

/** What the app may reach, in the install review's words. `asks`: Mini asks the person before it is added. */
export interface Reach { id: string; sentence: string; asks: boolean }

export function reachOf(app: AppDraft): Reach[] {
  return appCapabilities(app)
    .map((c) => ({ id: c.id, sentence: review(c).sentence, asks: !AUTO_GRANTED.includes(c.id) }))
    .sort((a, b) => Number(b.asks) - Number(a.asks));
}

/** The app's screens, from the plan it was made from. Empty for an app of one screen, or one made without a plan. */
export const screensOf = (app: Pick<AppDraft, "turns">): PlanView[] => viewsOf(app.turns[0]?.plan);

/** What a person can do in the app, from the plans of the versions that led to the one on screen. Empty without a plan. */
export function whatItDoes(app: Pick<AppDraft, "turns" | "head">): string[] {
  const lines = app.turns.slice(0, app.head + 1)
    .flatMap((t) => planForPeople(t.plan))
    .filter((p) => p.label === "What you can do" || p.label === "The change")
    .flatMap((p) => p.lines);
  return [...new Set(lines)];
}
