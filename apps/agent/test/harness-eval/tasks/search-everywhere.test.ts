/**
 * One question, asked of the apps' real workers: each app that holds something the person wrote has to bring it. Invoices, Vehicles,
 * Workouts, Countdowns, Watch and read, QR codes and Capital's planned hours were never asked.
 */
import { expect, it } from "vitest";
import { askedApps, searchApps } from "../../../src/core/search-apps";
import type { ActionInfo } from "../../../src/core/types";
import { WholeMini } from "./whole";

type Step = [action: string, input: Record<string, unknown>];
/** What makes one thing with "zebra" in it, by the name that the search gives its place. */
const MADE: Record<string, Step> = {
  Notes: ["notes.create.v1", { text: "Zebra note" }], Files: ["files.write.v1", { path: "zebra.md", content: "Stripes" }], Board: ["teamboard.task.create.v1", { title: "Zebra task" }],
  Reminders: ["platform.reminder.set.v1", { text: "Zebra call", at: "2026-04-01T09:00Z" }], Schedule: ["schedule.event.create.v1", { title: "Zebra visit", date: "2026-03-20", time: "09:00" }],
  Bills: ["bills.add.v1", { name: "Zebra net", amount: 20, howOften: "monthly", next: "2026-03-20" }], Spending: ["spending.add.v1", { amount: 12, what: "Zebra toy" }],
  "Shared costs": ["sharedcosts.group.add.v1", { name: "Zebra flat", people: ["Asha"] }], Trips: ["trips.add.v1", { name: "Zebra park", from: "2026-05-01", to: "2026-05-04" }],
  Belongings: ["belongings.add.v1", { name: "Zebra lamp" }], "Keep in touch": ["keepintouch.person.add.v1", { name: "Zebra Khan" }], Cookbook: ["cookbook.dish.add.v1", { name: "Zebra cake", serves: 2, ingredients: ["2 eggs"] }],
  Flashcards: ["flashcards.cards.add.v1", { deck: "Animals", cards: [{ front: "Zebra", back: "Stripes" }] }], Chores: ["chores.add.v1", { name: "Zebra brush", rhythm: "every week" }], Habits: ["habits.add.v1", { name: "Zebra stretch" }],
  Capital: ["capital.backlog.add.v1", { title: "Zebra post", category: "Learning", energy: "Low", minutes: 30 }],
  "Planned hours": ["capital.hour.plan.v1", { intention: "Zebra reading", category: "Learning", workMode: "human", date: "2026-03-13", startTime: "09:00" }],
  "Capital projects": ["capital.project.add.v1", { name: "Zebra site" }], "Usual days": ["capital.usualday.save.v1", { name: "Zebra day", hours: [{ startTime: "09:00", intention: "Feed" }] }],
  "Week reviews": ["capital.review.save.v1", { from: "2026-03-09", well: "Zebra stories" }],
  Invoices: ["invoices.create.v1", { client: "Zebra Design", lines: [{ what: "Logo", price: 50 }] }], Countdowns: ["countdowns.add.v1", { name: "Zebra launch", date: "2026-04-10" }], "Watch and read": ["watchread.add.v1", { name: "Zebra stories", kind: "book" }],
  Workouts: ["workouts.log.v1", { name: "Monday", text: "Zebra walk 3x5" }], "Workout plans": ["workouts.plan.save.v1", { name: "Zebra plan", exercises: [{ name: "Squat" }] }], "QR codes": ["qrcodes.save.v1", { name: "Zebra site", text: "https://example.com" }],
  Creative: ["creative.session.start.v1", { title: "Zebra brainstorm", kind: "brainstorm", cards: [{ text: "Zebra idea" }] }],
  Canvas: ["canvas.notes.add.v1", { frame: "Zebra frame", notes: ["Zebra sketch"] }],
};

it("a search across apps finds what is in every one of them", async () => {
  // The person let Chat read their own events, sessions and boards; by default they stay closed.
  const w = new WholeMini({ settings: { schedule: { chatReadsPrivate: true }, creative: { agentSessions: true }, canvas: { agentBoards: true } } }), close = await w.open();
  try {
    for (const step of Object.values(MADE)) await w.asAgent(...step);
    await w.asAgent("vehicles.vehicle.v1", { name: "Swift", kind: "car" });
    await w.asAgent("vehicles.work.v1", { what: "Zebra tyres", cost: 100 });
    const actions = w.actions as unknown as ActionInfo[], place = new Map<string, string[]>();
    for (const app of [...Object.keys(MADE), "Vehicles"]) {
      const asked = askedApps({ question: "zebra", apps: [app], limit: 20 });
      if (!asked) throw new Error("nothing asked");
      const ask = async (a: ActionInfo, input: Record<string, unknown>) => { try { return { is: "ok" as const, output: await w.asAgent(a.id, input) }; } catch { return { is: "failed" as const }; } };
      const r = await searchApps(asked, { offered: actions, installed: actions, now: Date.UTC(2026, 2, 12, 9), ask });
      place.set(app, r.unknown.length ? [`no such app: ${app}`] : r.things.map((t) => t.title));
    }
    expect([...place].filter(([, found]) => !found.some((t) => /zebra|^Week review/i.test(t) || t === "Monday"))).toEqual([]);
    // An app that is searched by nobody and is not said to be left out: a new app has to be put in one of the lists in search-apps.ts.
    const all = askedApps({ question: "zebra" });
    if (!all) throw new Error("nothing asked");
    const names = new Set(w.actions.map((a) => a.appName)), left = (await searchApps(all, { offered: actions, installed: actions, now: Date.UTC(2026, 2, 12, 9), ask: async () => ({ is: "absent" }) })).notReached;
    expect(left.filter((n) => names.has(n))).toEqual([]);
  } finally { close(); }
}, 60_000);

// The list of an app that gives all it has was cut at 400 before anything was looked for in it, only the first 200 workouts were read,
// and only the first five trips, groups and vehicles were looked into.
const rows = <T,>(n: number, make: (i: number) => T): T[] => Array.from({ length: n }, (_, i) => make(i));
it.each([
  ["Countdowns", "countdowns.list.v1", () => ({ countdowns: [...rows(499, (i) => ({ name: `River ${i}`, day: "2026-04-10" })), { name: "Zebra launch", day: "2026-05-10" }] })],
  ["Workouts", "workouts.recent.v1", (input) => { const from = Number(input.before ?? 0), all = [...rows(450, (i) => ({ id: `w${i}`, title: `Run ${i}`, date: "2026-03-01" })), { id: "z", title: "Zebra walk", date: "2024-03-01" }];
    return { workouts: all.slice(from, from + 200), ...(from + 200 < all.length ? { next: String(from + 200) } : {}) }; }],
  ["Trips", "trips.get.v1", (input) => ({ trip: { id: input.trip, name: "Trip" }, outside: [{ text: input.trip === "t19" ? "Zebra park" : "Museum" }] })],
] as [string, string, (input: Record<string, unknown>) => unknown][])("finds the one after hundreds of others in %s", async (app, action, answer) => {
  const w = new WholeMini({}), close = await w.open();
  try {
    const actions = w.actions as unknown as ActionInfo[], asked = askedApps({ question: "zebra", apps: [app] });
    if (!asked) throw new Error("nothing asked");
    const ask = async (a: ActionInfo, input: Record<string, unknown>) => ({ is: "ok" as const, output: a.id === action ? answer(input) : a.id === "trips.list.v1" ? { trips: rows(20, (i) => ({ id: `t${i}`, name: `Trip ${i}` })) } : {} });
    const r = await searchApps(asked, { offered: actions, installed: actions, now: Date.UTC(2026, 2, 12, 9), ask });
    expect(r.things[0]).toMatchObject({ title: expect.stringContaining("Zebra") });
  } finally { close(); }
});
