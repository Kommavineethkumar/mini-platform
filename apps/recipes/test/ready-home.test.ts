// The ready-made recipes of src/ready/home.ts, run against what the everyday apps answer: what each note says, that a quiet week
// leaves nothing behind, and that the ones that put several apps together do with the apps that are here. That every one of them
// is sound, and asks its apps only for what they have, is ready.test.ts's.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ICONS } from "../../../ui/kit/src/icons";
import { type Recipe, type RunOutput, OWN_ACTIONS, resolveInputs } from "../src/core";
import { GROUPS, groupOf, missingApps, searchRecipes, startWith } from "../src/gallery";
import { practise, practiceRight } from "../src/practice";
import { previewLine } from "../src/previewWords";
import { HOME } from "../src/ready/home";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

interface Listed { id: string; appId: string; sideEffect: "none" | "local" | "external" | "destructive"; input: object }
const APPS = join(__dirname, "../..");
const ALL: Listed[] = readdirSync(APPS).flatMap((d) => {
  const f = join(APPS, d, "manifest.json");
  if (!existsSync(f)) return [];
  const m = JSON.parse(readFileSync(f, "utf8")) as { id: string; actions?: Omit<Listed, "appId">[] };
  return (m.actions ?? []).map((a) => ({ ...a, appId: m.id }));
});
const by = (id: string): Recipe => { const r = HOME.find((x) => x.id === id); if (!r) throw new Error(id); return r; };
const day = (n: number): string => { const d = new Date(Date.now() + n * 86_400_000); return d.toISOString().slice(0, 10); };

const chore = (name: string, status: string, when: string, due?: string) => ({ name, status, when, ...(due ? { due } : {}) });
const FULL: Record<string, unknown> = {
  "chores.list.v1": { chores: [chore("Clean the filter", "due", "not done yet"), chore("Bins", "due", "due today", day(0)), chore("Windows", "later", "in 5 weeks", day(35)), chore("Boiler", "paused", "paused")] },
  "bills.upcoming.v1": { count: 1, text: "- Electricity: about $62, in 3 days, 27 Dec" },
  "bills.list.v1": { summary: "$84.99 still to come in December. On average $90 a month, $1,080 a year.", toCome: { count: 2 } },
  "cookbook.week.needs.v1": { meals: [{ name: "Dal", when: "tomorrow" }], leftOut: [] },
  "cookbook.shopping.needed.v1": { count: 2, text: "### Vegetables and fruit\n\n- [ ] Onions, 4\n- [ ] Spinach, 400 g" },
  "keepintouch.coming.v1": { coming: [{ text: "Ravi's birthday, tomorrow, turns 40" }], hello: [{ name: "Leena", lastText: "last talked 5 weeks ago" }, { name: "Omar" }] },
  "belongings.coming.v1": { coming: [{ name: "Lamp", text: "Return by 30 Dec", kind: "return" }, { name: "Kettle", text: "Warranty ends 12 Feb", kind: "warranty" }] },
  "trips.next.v1": { count: 1, trip: { name: "Tuscany", from: "2027-05-14", to: "2027-05-21" }, daysLeft: 16, text: "Tuscany, in 9 days, 14 to 21 May.", plan: "### Fri 14 May\n\n- 09:30 Train to Pisa", packing: "### Clothes\n\n- [ ] 3 Socks", toPack: 1 },
  "schedule.events.list.v1": { events: [{ title: "Dentist", start: "2027-05-15T10:00", yours: true }, { title: "Theirs", start: "2027-05-15T11:00", yours: false }] },
  "spending.month.v1": { count: 23, text: "$420 in December, in 23 entries.\n\n- Food: $300" },
  "sharedcosts.owed.v1": { count: 1, text: "### Goa\n\n- Ben pays you ₹40" },
  "habits.list.v1": { habits: [{ name: "Read", status: "active", week: { done: 3, of: 7 } }, { name: "Run", status: "paused", week: { done: 0, of: 3 } }] },
};
const NONE: Record<string, unknown> = {
  "chores.list.v1": { chores: [chore("Windows", "later", "in 5 weeks", day(35))] }, "bills.upcoming.v1": { count: 0, text: "" }, "bills.list.v1": { summary: "Nothing more to pay in December.", toCome: { count: 0 } },
  "cookbook.week.needs.v1": { meals: [], leftOut: [] }, "cookbook.shopping.needed.v1": { count: 0, text: "" }, "keepintouch.coming.v1": { coming: [], hello: [] }, "belongings.coming.v1": { coming: [] },
  "trips.next.v1": { count: 0, text: "", plan: "", packing: "", toPack: 0 }, "schedule.events.list.v1": { events: [] }, "spending.month.v1": { count: 0, text: "" }, "sharedcosts.owed.v1": { count: 0, text: "" }, "habits.list.v1": { habits: [] },
};
/** A chores app asked for what is due or soon leaves the rest out itself. */
const answer = (from: Record<string, unknown>) => (action: string, input: Record<string, unknown>): unknown => {
  const v = from[action];
  if (action !== "chores.list.v1" || input?.filter !== "soon") return v ?? { id: "n1", created: true };
  return { chores: (v as { chores: { status: string }[] }).chores.filter((c) => c.status === "due" || c.status === "soon") };
};
const run = async (id: string, from = FULL, gone: string[] = [], inputs = {}) => {
  const c = fakeCtx({ actions: ALL.filter((a) => !gone.includes(a.appId)), invoke: ((a: string, i: Record<string, unknown>) => answer(from)(a, i)) as never });
  const out = (await worker["recipes.run.v1"]({ id, inputs }, c.ctx)) as RunOutput;
  return { out, sent: c.invoked, note: c.invoked.find((i) => i.action.startsWith("notes."))?.input as { title?: string; text: string; heading?: string; replace?: boolean } | undefined };
};

describe.each(HOME.map((r) => [r.id, r] as const))("%s", (id, r) => {
  it("reads and writes one note, in plain words, and nothing else", () => {
    const kinds = r.steps.map((s) => ALL.find((a) => a.id === s.action));
    expect(kinds.filter((a) => a?.sideEffect !== "none").map((a) => a?.appId)).toEqual(["dev.mini.notes"]);
    for (const a of kinds) if (a?.sideEffect === "none") expect(practiceRight(a.id, { side: "none", app: a.appId }), a.id).toBe("read");
    expect(r.prompt).toBe("");
    expect(r.description.length).toBeLessThanOrEqual(130);
    expect(`${r.title} ${r.description} ${r.steps.map((s) => s.label)}`).not.toMatch(/[!–—]|\bID\b|\bAI\b/);
    expect(Object.keys(ICONS)).toContain(r.icon);
    expect(groupOf(r)).toBe("home");
    // Contact details and booking codes are only given when asked for: nobody asks here.
    expect(JSON.stringify(r.steps)).not.toMatch(/"(?:contact|bookings)"/);
  });
  it("writes its note, and on a quiet week none", async () => {
    const full = await run(id);
    expect(full.out.status, full.out.summary).toBe("ok");
    expect(full.note?.text).toBeTruthy();
    expect(full.note?.text).not.toMatch(/\{\{|undefined|null|\[object/);
    const none = await run(id, NONE);
    expect(none.out).toMatchObject({ status: "ok", summary: expect.stringMatching(/^Nothing to do: /) });
    expect(none.note).toBeUndefined();
  });
  it("shows what it would write in a preview, and changes nothing", async () => {
    const asked: string[] = [];
    const p = await practise(r, resolveInputs(r, {}), { now: Date.now(), tz: 0, signal: new AbortController().signal, explain: String, list: async () => ALL, call: async (a, input) => {
      asked.push(a);
      return OWN_ACTIONS.some((o) => o.id === a) ? (worker as unknown as Record<string, (i: unknown, c: unknown) => unknown>)[a]?.(input, fakeCtx().ctx) : answer(FULL)(a, input as Record<string, unknown>);
    } });
    for (const a of asked) expect(ALL.find((x) => x.id === a)?.sideEffect, a).toBe("none");
    expect(previewLine(p.steps, p.agent, p.stopped, ALL)).toBe(`Would ${r.steps.at(-1)?.action === "notes.create.v1" ? "write" : "update"} 1 note. Nothing has changed yet.`);
  });
});

describe("what they write", () => {
  it("the week has a part for each app, and leaves out what is not for this week", async () => {
    const text = (await run("week-at-home")).note?.text ?? "";
    expect(text.replace(/^.*\n\n/, "")).toBe([
      "## Chores\n\n- Clean the filter, not done yet\n- Bins, due today", "## Bills\n\n- Electricity: about $62, in 3 days, 27 Dec", "## Dinners\n\n- Dal, tomorrow",
      "## Birthdays and dates\n\n- Ravi's birthday, tomorrow, turns 40", "## To return or get back\n\n- Lamp: Return by 30 Dec",
    ].join("\n\n"));
  });
  it("chores come in what is due and what comes before Monday", async () => {
    const chores = [chore("Clean the filter", "due", "not done yet"), chore("Bins", "soon", "due today", day(0)), chore("Windows", "later", "in 5 weeks", day(35)), chore("Boiler", "paused", "paused", day(0))];
    const { note } = await run("chores-this-week", { ...FULL, "chores.list.v1": { chores } });
    expect(note).toMatchObject({ title: "Chores this week", replace: true });
    expect(note?.text).toMatch(/\n\n### Due now\n\n- Clean the filter, not done yet\n\n### Later this week\n\n- Bins, due today$/);
  });
  it("a person never talked to stands apart from those it has been a while with", async () => {
    expect((await run("people-to-greet")).note?.text).toMatch(/### Time to say hello\n\n- Leena, last talked 5 weeks ago\n\n### Not talked to yet\n\n- Omar\n\n### Birthdays and dates\n\n- Ravi's birthday, tomorrow, turns 40$/);
  });
  it("the trip asks each app about its own days, and does without days it does not have", async () => {
    const { note, sent } = await run("before-my-trip");
    expect(sent.find((s) => s.action === "schedule.events.list.v1")?.input).toMatchObject({ from: "2027-05-14", to: "2027-05-21" });
    expect(sent.find((s) => s.action === "bills.upcoming.v1")?.input).toEqual({ days: 16 });
    expect(note?.text).toMatch(/^Tuscany, get ready\n\nTuscany, in 9 days, 14 to 21 May\.\n\n## Still to pack\n\n### Clothes\n\n- \[ \] 3 Socks\n\n## Plan\n\n[\s\S]*## On your schedule in those days\n\n- 15 May(?: 2027)? 10:00: Dentist\n\n## Bills until you are back\n\n[\s\S]*## Chores to think of/);
    expect(note?.text).not.toContain("Theirs");
    const open = await run("before-my-trip", { ...FULL, "trips.next.v1": { count: 1, trip: { name: "Grandma" }, text: "Grandma, some time in May.", plan: "", packing: "", toPack: 0 } });
    expect(open.out.status).toBe("ok");
    expect(open.sent.map((s) => s.action)).not.toContain("schedule.events.list.v1");
    expect(open.sent.map((s) => s.action)).not.toContain("bills.upcoming.v1");
    // Nothing else to say: the note still says which trip.
    const bare = await run("before-my-trip", { ...NONE, "trips.next.v1": { count: 1, trip: { name: "Grandma" }, text: "Grandma, some time in May.", plan: "", packing: "", toPack: 0 } });
    expect(bare.note?.text.trim()).toBe("Grandma, get ready\n\nGrandma, some time in May.");
  });
  it("numbers reach the apps as numbers, and habits are told week by week", async () => {
    expect((await run("shopping-for-week", FULL, [], { days: "3" })).sent[0]?.input).toEqual({ days: 3 });
    expect((await run("habits-this-week")).note).toMatchObject({ title: "My habits", heading: expect.stringMatching(/^Week up to \d{1,2} [A-Z][a-z]+ \d{4}$/), text: "- Read: 3 of 7" });
  });
});

describe("with an app that is not here", () => {
  const app = (n: string) => `dev.mini.${n}`;
  it("the ones that put several together leave its part out", async () => {
    const week = await run("week-at-home", FULL, ["bills", "cookbook", "keepintouch", "belongings"].map(app));
    expect(week.out.status).toBe("ok");
    expect(week.note?.text).toMatch(/\n\n## Chores\n\n- Clean the filter, not done yet\n- Bins, due today$/);
    const money = await run("money-this-month", FULL, [app("spending"), app("sharedcosts")]);
    expect(money.note?.text).toMatch(/\n\n## Bills\n\n\$84\.99 still to come/);
    const trip = await run("before-my-trip", FULL, ["schedule", "bills", "chores"].map(app));
    expect(trip.out.status).toBe("ok");
    expect(trip.note?.text).toMatch(/## Plan\n\n### Fri 14 May\n\n- 09:30 Train to Pisa$/);
  });
  it("the gallery says what is needed, and one of several is enough", () => {
    const here = (...n: string[]) => new Set(n.map(app));
    expect(missingApps(by("week-at-home"), here("notes"))).toEqual(["Chores, Bills or 3 others"]);
    expect(missingApps(by("week-at-home"), here("notes", "cookbook"))).toEqual([]);
    expect(missingApps(by("money-this-month"), here("bills"))).toEqual(["Notes"]);
    expect(missingApps(by("money-this-month"), here("notes"))).toEqual(["Spending, Bills or Shared costs"]);
    expect(missingApps(by("people-to-greet"), here("notes"))).toEqual(["Keep in touch"]);
    // A trip has something to say by itself.
    expect(missingApps(by("before-my-trip"), here("notes"))).toEqual(["Trips"]);
    expect(missingApps(by("before-my-trip"), here("notes", "trips"))).toEqual([]);
  });
  it("only what can do something here is offered first", () => {
    const offer = (...apps: string[]) => startWith({ recipes: HOME, routines: [], actions: ALL.filter((a) => apps.map(app).includes(a.appId)) }, new Set(), Date.now()).map((r) => r.id).sort();
    expect(offer("notes")).toEqual([]);
    expect(offer("notes", "chores")).toEqual(["chores-this-week", "week-at-home"]);
  });
});

it("has a group with a plain name, and is found by the words people use", () => {
  expect(GROUPS.find((g) => g.id === "home")?.label).toBe("Home and life");
  const first = (q: string) => searchRecipes(HOME, q)[0]?.id;
  expect(["groceries", "birthday", "who owes whom", "warranty", "packing", "subscription", "housework", "budget", "habits"].map(first))
    .toEqual(["shopping-for-week", "people-to-greet", "money-this-month", "return-or-claim", "before-my-trip", "bills-next-week", "chores-this-week", "money-this-month", "habits-this-week"]);
});
