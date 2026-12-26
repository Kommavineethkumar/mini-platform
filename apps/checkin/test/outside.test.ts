// Check-ins outside its own page: the Goals widget, new thanks in the Check-ins widget, and the launcher's rows.
import { describe, expect, it } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import { checkWidgetData } from "@mini/sdk";
import { launcherCommandsOf } from "@mini/types/launcher";
import manifest from "../manifest.json";
import { goalId, saidId, type GoalsValue } from "../src/goals";
import { goalsWidget } from "../src/goalWidget";
import type { GoalRow } from "../src/ownGoals";
import { thanksId } from "../src/highlights";
import { PLACES, placeAsked } from "../src/places";
import worker from "../src/worker";

const NOW = Date.now(), DAY = 86_400_000, day = (n: number) => { const d = new Date(NOW + n * DAY); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const row = (id: string, more: Partial<GoalRow> = {}): GoalRow => ({ id, title: `Goal ${id}`, lookedAfterBy: "Asha", from: day(-10), to: day(10), now: "55% of 60%", percent: 75, lastSaid: "", state: "", inTheWay: [], changes: [{ day: "", who: "Ben", at: "", sure: "", lines: [] }], ...more });
const draw = (goals: GoalRow[], known = true, shared = true) => { const w = goalsWidget({ known, goals }, { shared, today: day(0), now: NOW }); expect(checkWidgetData(w)).toBeNull(); return w; };

describe("the Goals widget", () => {
  it("puts what needs a look first, leads to each goal, and names nobody", () => {
    const w = draw([row("a", { sure: "Likely" }), row("b", { sure: "Unlikely", inTheWay: ["No keys"] }), row("c"), row("d", { to: day(-1), sure: "Not sure" }), row("e", { from: day(5) })]);
    expect(w.items?.map(i => [i.id, i.subtitle, i.tint])).toEqual([["d", "55% of 60% · its time is over", "warn"], ["b", "55% of 60% · unlikely in time · 1 in its way", "danger"], ["a", "55% of 60% · likely in time", "ok"], ["c", "55% of 60% · nothing said yet", undefined]]);
    expect([w.value, w.glance?.text, w.items?.[0]?.open.params]).toEqual([4, "1 to finish", { place: "goals", goal: "d" }]);
    expect(JSON.stringify(w)).not.toMatch(/Asha|Ben/);
    expect(draw(Array.from({ length: 9 }, (_, i) => row(`g${i}`, { title: "x".repeat(400) })))).toMatchObject({ value: 9, footer: { text: "See all goals" }, glance: { text: "9 on the way" } });
  });
  it("tells no goals from goals it has not seen", () => {
    expect(draw([], false).empty?.text).toBe("Open Check-ins once to see this project’s goals here.");
    expect(draw([]).empty?.text).toBe("This project has no goals yet.");
    expect(draw([], true, false).empty?.text).toBe("No goals yet. Only you see the ones you add.");
    expect(draw([row("a", { from: day(3) })])).toMatchObject({ kind: "empty", footer: { text: "See what is coming up" } });
  });
});

it("every row of the launcher opens a place the app knows, and nothing else is one", () => {
  const rows = launcherCommandsOf(manifest);
  expect(rows).toHaveLength(manifest.launcher.commands.length);
  expect(rows.map(c => placeAsked(c.input)?.place).sort()).toEqual([...PLACES].sort());
  expect(placeAsked({ place: "goals", goal: "abc-1" })).toEqual({ place: "goals", goal: "abc-1" });
  expect(placeAsked({ place: "goals", goal: "../x" })).toEqual({ place: "goals" });
  for (const odd of [null, {}, { place: "settings" }, { waits: "day" }]) expect(placeAsked(odd)).toBeNull();
});

describe("from a project's copy on this device", () => {
  const c = { account: "acct", org: "org1", workspace: "portal/ws1", project: "p1" }, at = "collab/v1/t/j:acct/org1/portal/ws1/p1", SEEN = "checkin:acct:portal%2Fws1:p1:highlights-seen:me1";
  const kept = (room: string, id: string, value: object, by: string, ago = 1000) => [`${at}/${room}/e/${id}`, { value, seq: 1, by, at: NOW - ago }] as const, meta = (room: string) => [`${at}/${room}/meta`, { head: 1 }] as const;
  const thanks = (by: string, name: string, more: object = {}, ago = 1000) => kept("highlights", thanksId("r1", "shipped it", by), { kind: "thanks", on: "r1", said: NOW - DAY, words: "shipped it", line: "Shipped it", to: "me1", toName: "Me", text: "", name, ...more }, by, ago);
  const run = async <K extends "checkin.widget.latest.v1" | "checkin.widget.goals.v1">(action: K, entries: (readonly [string, unknown])[]) => {
    const store = new Map<string, unknown>(entries), asked: string[] = [];
    const cap = async (name: string, op: string, a: { key: string; keys: string[]; prefix: string; path: string }): Promise<unknown> => {
      if (name === "portal.api") { asked.push(a.path); return { status: 200, body: a.path === "me" ? { user: { id: "me1" } } : a.path.endsWith("/updates") ? { updates: [] } : { milestones: [], tasks: [], board: { columns: [] } } }; }
      return op === "list" ? { keys: [...store.keys()].filter(k => k.startsWith(a.prefix)) } : op === "getMany" ? { values: Object.fromEntries(a.keys.filter(k => store.has(k)).map(k => [k, store.get(k)])) } : { value: store.get(a.key) };
    };
    const ctx = { actor: { kind: "user" }, context: c, settings: {}, log() {}, invoke: async () => { throw new Error("none"); }, cap } as unknown as WorkerCtx;
    const out = await worker[action]({}, ctx) as Awaited<ReturnType<(typeof worker)[K]>>;
    expect(checkWidgetData(out)).toBeNull();
    return { out, asked };
  };
  const row = async (entries: (readonly [string, unknown])[]) => (await run("checkin.widget.latest.v1", entries)).out.items?.find(i => i.id === "thanks");
  it("says who thanked this person until they have seen it", async () => {
    expect(await row([meta("highlights"), thanks("u1", "Asha", { text: "The undo saved me." })])).toMatchObject({ title: "Asha thanked you", subtitle: "“The undo saved me.”", open: { params: { place: "highlights" } } });
    expect(await row([meta("highlights"), thanks("u1", "Asha"), thanks("u2", "Ben"), thanks("u3", "Cara", {}, 500)])).toMatchObject({ title: "Cara and 2 others thanked you", subtitle: "For Shipped it" });
    expect(await row([meta("highlights"), thanks("u1", "Asha"), [SEEN, { to: NOW }]])).toBeUndefined();
    // Thanks to somebody else, one's own, and one that somebody wrote in another's name are none of theirs.
    for (const odd of [thanks("u1", "Asha", { to: "u9" }), thanks("me1", "Me"), kept("highlights", thanksId("r1", "shipped it", "u1"), { kind: "thanks", on: "r1", said: NOW, words: "shipped it", line: "Shipped it", to: "me1", toName: "Me", text: "", name: "Asha" }, "u2")]) expect(await row([meta("highlights"), odd])).toBeUndefined();
    expect((await run("checkin.widget.latest.v1", [meta("highlights")])).asked).not.toContain("me");
  });
  it("shows the project's goals, and says when they were never seen here", async () => {
    const goal: GoalsValue = { kind: "goal", title: "Ten shops", done: "", who: null, measure: { type: "number", start: 0, target: 10, unit: "shops" }, from: day(-5), to: day(20), born: NOW - 5 * DAY, name: "Asha" }, said: GoalsValue = { kind: "said", goal: "a", at: NOW - DAY, value: 4, sure: "likely", note: "", lines: [], blockers: [], name: "Ben" };
    expect((await run("checkin.widget.goals.v1", [meta("goals"), kept("goals", goalId("a"), goal, "u1"), kept("goals", saidId("a", "s1", "u2"), said, "u2")])).out.items).toMatchObject([{ title: "Ten shops", subtitle: "4 of 10 shops · likely in time" }]);
    expect((await run("checkin.widget.goals.v1", [])).out.empty?.text).toContain("Open Check-ins once");
  });
});
