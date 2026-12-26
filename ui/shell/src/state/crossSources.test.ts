// More of what the apps hold in the launcher's search: events, PDFs, notebook pages, Capital, terminal sessions and routines.
import { describe, expect, it, vi } from "vitest";
import type { ActionInfo, Context, InvokeRequest, InvokeResponse } from "@mini/types";
import { checkHit, hitTarget, searchWorkspace, type CrossHit } from "./crossSearch";
import { eventRanges, hitsFromBacklog, hitsFromDocuments, hitsFromEvents, hitsFromNotebook, hitsFromQueue, hitsFromRoutines, hitsFromSessions, whenWords } from "./crossSources";
import { liftNamed } from "../frame/picker/named";
import { groupByKind } from "./rank";

const act = (id: string, app: string, appName = app, sideEffect = "none"): ActionInfo => ({ id, appId: `dev.mini.${app}`, appName, title: id, sideEffect, input: {} } as unknown as ActionInfo);
const ACTIONS = [
  act("schedule.events.list.v1", "schedule", "Schedule"), act("reader.library.list.v1", "reader", "Reader"), act("moldable.pages.list.v1", "moldable", "Moldable"), act("moldable.search.v1", "moldable", "Moldable"),
  act("capital.backlog.list.v1", "capital", "Capital"), act("capital.task.list.v1", "capital", "Capital"), act("terminal.sessions.v1", "terminal", "Terminal"), act("recipes.routines.list.v1", "recipes", "Recipes"),
];
const ok = (output: unknown): InvokeResponse => ({ status: "ok", output, invocation: "i" });
const A: Context = { workspace: "ws-a" };
const pad = (n: number) => String(n).padStart(2, "0");
const stamp = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
// Wednesday 7 February 2024, 9:05.
const NOW = new Date(2024, 1, 7, 9, 5).getTime();
const ev = (id: string, title: string, day: number, hour: number, more: Record<string, unknown> = {}) => {
  const start = stamp(new Date(2024, 1, day, hour)), end = stamp(new Date(2024, 1, day, hour + 1));
  return { id, title, start, end, day: start.slice(0, 10), ...more };
};
const at = (hour: number) => new Date(2024, 1, 7, hour).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

describe("events", () => {
  it("come soonest first with when in words, and what is over comes last", () => {
    const hits = hitsFromEvents([ev("e4", "Budget review", 27, 14), ev("e0", "Budget chat", 6, 10), ev("e2", "Budget sync", 8, 14), ev("e1", "Budget call", 7, 9)], "budget", "s", NOW);
    expect(hits.map((h) => [h.ref, h.sub])).toEqual([
      ["e1", `Now, until ${at(10)}`], ["e2", `Tomorrow at ${at(14)}`],
      ["e4", `${new Date(2024, 1, 27).toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })} at ${at(14)}`],
    ]);
    expect(hitsFromEvents([ev("e0", "Budget chat", 6, 10)], "budget", "s", NOW)[0]?.sub).toBe(`Yesterday at ${at(10)}`);
    expect(whenWords(new Date(2024, 1, 9, 14).getTime(), NOW)).toBe(`${new Date(2024, 1, 9).toLocaleDateString([], { weekday: "long" })} at ${at(14)}`);
  });
  it("have no hour when they take whole days, and say the day they end on when it is not this one", () => {
    const span = (from: Date, to: Date) => ({ id: "x", title: "Trip", start: stamp(from), end: stamp(to), day: stamp(from).slice(0, 10) });
    const says = (from: Date, to: Date) => hitsFromEvents([span(from, to)], "trip", "s", NOW)[0]?.sub;
    expect(says(new Date(2024, 1, 7), new Date(2024, 1, 8))).toBe("Today, all day");
    expect(says(new Date(2024, 1, 8), new Date(2024, 1, 9))).toBe("Tomorrow, all day");
    expect(says(new Date(2024, 1, 6), new Date(2024, 1, 9))).toBe("Now, until tomorrow");
    expect(says(new Date(2024, 1, 6, 9), new Date(2024, 1, 9, 17))).toBe(`Now, until ${new Date(2024, 1, 9).toLocaleDateString([], { weekday: "long" })} at ${at(17)}`);
    // One that ends at midnight ends today.
    expect(says(new Date(2024, 1, 7, 9), new Date(2024, 1, 8))).toBe(`Now, until ${at(0)}`);
  });
  it("says from when until when the call of an event can be joined, and nothing of an event with none", () => {
    const facts = (more: object) => hitsFromEvents([{ ...ev("e", "Standup", 8, 9), ...more }], "standup", "s", NOW)[0]?.facts;
    const start = Date.parse(ev("e", "Standup", 8, 9).start), end = Date.parse(ev("e", "Standup", 8, 9).end);
    expect([facts({}), facts({ link: "http://a.test" }), facts({ link: "https://a.test" }), facts({ live: true })]).toEqual([undefined, undefined, { call: { from: start - 600_000, until: end } }, { call: { from: start - 600_000, until: end } }]);
  });
  it("are one row for a repeating event, at its next time, which is the day it opens on", () => {
    const hits = hitsFromEvents([ev("s", "Standup", 6, 9), ev("s", "Standup", 8, 9), ev("s", "Standup", 9, 9)], "standup", "s", NOW);
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ kind: "event", params: { eventId: "s", day: "2024-02-08" } });
  });
  it("are found by who is coming and by the day, but not by the first letters of a day", () => {
    const list = [ev("a", "Standup", 8, 9, { people: ["Mia Wong"], host: "Sam" }), ev("b", "Review", 7, 14)];
    const refs = (q: string) => hitsFromEvents(list, q, "s", NOW).map((h) => h.ref);
    expect(refs("mia")).toEqual(["a"]);
    expect(refs("tomorrow")).toEqual(["a"]);
    expect(refs("standup today")).toEqual([]);
    expect(refs("to")).toEqual([]);
  });
  it("are asked for from two days back to about sixty days ahead, at most 31 days at a time", () => {
    expect(eventRanges(NOW)).toEqual([{ from: "2024-02-05", to: "2024-03-06", limit: 100 }, { from: "2024-03-07", to: "2024-04-06", limit: 100 }]);
  });
});

describe("the other apps' things", () => {
  it("a PDF opens at the page where the person stopped", () => {
    expect(hitsFromDocuments({ documents: [{ path: "papers/attention.pdf", title: "Attention is all you need", page: 4, pages: 15 }, { path: "tax.pdf", title: "" }] }, "attention", "r")).toEqual([
      { id: "document:r:papers/attention.pdf", kind: "document", title: "Attention is all you need", sub: "Page 4 of 15 · papers", appId: "r", ref: "papers/attention.pdf", params: { path: "papers/attention.pdf", page: 4 }, hay: "papers/attention.pdf" },
    ]);
    expect(hitsFromDocuments({ documents: [{ path: "tax.pdf", title: "" }] }, "tax", "r")[0]).toMatchObject({ title: "tax.pdf", sub: "PDF", params: { path: "tax.pdf" } });
  });
  it("a notebook page is found by its title or inside it, never guessed between two with one title", () => {
    const pages = { pages: [{ id: "p1", title: "Orbits" }, { id: "p2", title: "Drafts" }, { id: "p3", title: "Drafts" }, { id: "p4", title: "Primes" }] };
    const found = { results: [{ page: "Primes", excerpt: "sieve orbit(3)" }, { page: "Drafts", excerpt: "orbit again" }] };
    expect(hitsFromNotebook(pages, found, "orbit", "m").map((h) => [h.ref, h.sub, h.params])).toEqual([["p1", "Page in Moldable", { page: "p1" }], ["p4", "sieve orbit(3)", { page: "p4" }]]);
  });
  it("Capital lists what is open in the backlog and puts finished tasks last", () => {
    expect(hitsFromBacklog({ backlog: [{ id: "b1", title: "Pricing page", minutes: 45, status: "open" }, { id: "b2", title: "Pricing talk", status: "completed" }] }, "pricing", "c").map((h) => [h.ref, h.sub, h.params])).toEqual([["b1", "Backlog · 45 min", { backlogId: "b1" }]]);
    expect(hitsFromQueue({ tasks: [{ id: "t1", title: "Pricing scan", status: "completed" }, { id: "t2", title: "Pricing notes", status: "needs_input" }] }, "pricing", "c").map((h) => [h.ref, h.sub])).toEqual([["t2", "Agent queue · Needs input"], ["t1", "Agent queue · Completed"]]);
  });
  it("a terminal session is known by its name and folder: never by what an agent was asked, and not once it has ended", () => {
    const hits = hitsFromSessions({ sessions: [
      { id: "s1", title: "rotate the key sk-1234 in mini", cwd: "~/code/mini", status: "running", agent: { label: "Claude Code", status: "waiting", title: "rotate the key sk-1234 in mini" } },
      { id: "s2", title: "Mini server", cwd: "~/srv", status: "running" },
      { id: "s3", title: "mini old", cwd: "~", status: "ended" },
    ] }, "mini", "t");
    expect(hits.map((h) => [h.title, h.sub, h.params])).toEqual([["Mini server", "~/srv", { sessionId: "s2" }], ["Claude Code", "~/code/mini · Waiting for you", { sessionId: "s1" }]]);
    expect(JSON.stringify(hits)).not.toContain("sk-1234");
    // A name the person gave a session wins over the agent's.
    expect(hitsFromSessions({ sessions: [{ id: "s", title: "Release", cwd: "~", status: "running", agent: { label: "Codex", title: "fix it" } }] }, "release", "t")[0]?.title).toBe("Release");
  });
  it("a routine says when it runs next, or that it is paused", () => {
    const next = new Date(2024, 1, 8, 9).getTime();
    const hits = hitsFromRoutines({ routines: [{ id: "r1", label: "Weekly digest", enabled: true, host: { nextAt: next } }, { id: "r2", label: "Digest mail", enabled: false, host: { nextAt: next } }] }, "digest", "r", NOW);
    expect(hits.map((h) => [h.ref, h.sub, h.params])).toEqual(expect.arrayContaining([["r1", `Next run: Tomorrow at ${at(9)}`, { tab: "routines", routineId: "r1" }], ["r2", "Paused", { tab: "routines", routineId: "r2" }]]));
  });
});

const soon = new Date(Date.now() + 86_400_000);
const event = (id: string, title: string, more: Record<string, unknown> = {}) => ({ id, title, start: stamp(soon), end: stamp(new Date(soon.getTime() + 3_600_000)), day: stamp(soon).slice(0, 10), ...more });
const OUT: Record<string, unknown> = {
  "schedule.events.list.v1": { events: [event("e1", "Atlas review")], truncated: false },
  "reader.library.list.v1": { documents: [{ path: "atlas.pdf", title: "Atlas brief", page: 2, pages: 9 }] },
  "moldable.pages.list.v1": { pages: [{ id: "p1", title: "Atlas numbers" }] },
  "moldable.search.v1": { results: [] },
  "capital.backlog.list.v1": { backlog: [{ id: "b1", title: "Atlas pitch", status: "open" }] },
  "capital.task.list.v1": { tasks: [{ id: "t1", title: "Atlas research", status: "queued" }] },
  "terminal.sessions.v1": { sessions: [{ id: "s1", title: "atlas server", cwd: "~/atlas", status: "running" }] },
  "recipes.routines.list.v1": { routines: [{ id: "r1", label: "Atlas digest", enabled: true }] },
};
const host = (over: Record<string, unknown> = {}) => vi.fn(async (r: InvokeRequest): Promise<InvokeResponse> => ok({ ...OUT, ...over }[r.action] ?? {}));

describe("searching them", () => {
  it("asks each app's own read action in this workspace, and nothing of an app that is not installed", async () => {
    const invoke = host();
    const r = await searchWorkspace("atlas", ACTIONS, invoke, A);
    expect(r.hits.map((h) => [h.kind, h.ref, h.workspace])).toEqual([["event", "e1", "ws-a"], ["document", "atlas.pdf", "ws-a"], ["notebook", "p1", "ws-a"], ["capital", "b1", "ws-a"], ["capital", "t1", "ws-a"], ["session", "s1", "ws-a"], ["routine", "r1", "ws-a"]]);
    expect(invoke.mock.calls.every(([c]) => c.context?.workspace === "ws-a")).toBe(true);
    const few = host();
    expect((await searchWorkspace("atlas", [act("notes.search.v1", "notes")], few, A)).hits).toEqual([]);
    expect(few.mock.calls.map(([c]) => c.action)).toEqual(["notes.search.v1"]);
  });
  it("never calls one of them that is not read-only", async () => {
    const invoke = host();
    await searchWorkspace("atlas", ACTIONS.map((a) => ({ ...a, sideEffect: "local" }) as ActionInfo), invoke, A);
    expect(invoke).not.toHaveBeenCalled();
  });
  it("leaves out busy blocks and what an app marks private, and marks the person's own Only me events so they stay here", async () => {
    const r = await searchWorkspace("atlas", ACTIONS, host({
      "schedule.events.list.v1": { private: true, events: [event("e1", "Atlas private", { private: true }), event("", "Atlas busy", { busy: true }), event("e2", "Atlas team")] },
      "reader.library.list.v1": { documents: [{ path: "atlas.pdf", title: "Atlas", private: true }] },
    }), A);
    expect(r.hits.filter((h) => h.kind === "event" || h.kind === "document").map((h) => [h.ref, h.facts?.private])).toEqual([["e1", true], ["e2", undefined]]);
  });
  it("keeps at most three rows of a kind", async () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => i);
    const r = await searchWorkspace("atlas", ACTIONS, host({
      "schedule.events.list.v1": { events: many(9).map((i) => event(`e${i}`, `Atlas ${i}`)) },
      "capital.backlog.list.v1": { backlog: many(9).map((i) => ({ id: `b${i}`, title: `Atlas ${i}`, status: "open" })) },
    }), A);
    expect(r.hits.filter((h) => h.kind === "event")).toHaveLength(3);
    expect(r.hits.filter((h) => h.kind === "capital")).toHaveLength(3);
  });
  it("one that fails or never answers is named and holds up no other", async () => {
    vi.useFakeTimers();
    try {
      const seen: string[][] = [];
      const invoke = vi.fn((r: InvokeRequest): Promise<InvokeResponse> => r.action.startsWith("capital.") ? new Promise(() => {}) : Promise.resolve(ok(r.action === "schedule.events.list.v1" ? { events: [], problem: "Could not read your schedule. Try again." } : OUT[r.action])));
      const done = searchWorkspace("atlas", ACTIONS, invoke, A, undefined, (s) => seen.push(s.hits.map((h) => h.kind)));
      await vi.advanceTimersByTimeAsync(10);
      expect(seen.at(-1)).toEqual(["document", "notebook", "session", "routine"]);
      await vi.advanceTimersByTimeAsync(3000);
      expect((await done).failed.sort()).toEqual(["Capital", "Schedule"]);
    } finally { vi.useRealTimers(); }
  });
  it("asks only for the kinds wanted", async () => {
    const invoke = host();
    await searchWorkspace("atlas", ACTIONS, invoke, A, new Set(["routine"]));
    expect(invoke.mock.calls.map(([c]) => c.action)).toEqual(["recipes.routines.list.v1"]);
  });
  it("puts an event and a PDF named by what is typed ahead of a command that only mentions it", async () => {
    const r = await searchWorkspace("atlas", ACTIONS, host(), A);
    const rows = [{ id: "action:x", kind: "action" as const, title: "Open the map (atlas)" }, ...r.hits.map((h) => ({ id: h.id, kind: h.kind, title: h.title, data: h }))];
    expect(liftNamed(groupByKind(rows), "atlas review").map((g) => g.kind)[0]).toBe("event");
    expect(liftNamed(groupByKind(rows), "atlas b").map((g) => g.kind)[0]).toBe("document");
  });
});

describe("opening them", () => {
  const deps = (invoke: ReturnType<typeof host>) => ({ actions: ACTIONS, invoke, context: () => A, installed: () => true });
  const hits = async () => (await searchWorkspace("atlas", ACTIONS, host(), A)).hits;
  it("opens each with the params its app reads, after its app says it is still there", async () => {
    for (const h of await hits()) {
      const r = await checkHit(h, deps(host()));
      expect(r, h.kind).toEqual({ ok: true, target: { appId: h.appId, params: h.params } });
      expect(hitTarget(h, () => true)).toEqual({ appId: h.appId, params: h.params });
    }
  });
  it("says so instead of opening something else when it is gone", async () => {
    const day = new Date(soon.getTime() + 86_400_000);
    const gone = host({
      // Moved to the day after.
      "schedule.events.list.v1": { events: [{ ...event("e1", "Atlas review"), day: stamp(day).slice(0, 10) }] },
      "reader.library.list.v1": { documents: [] }, "moldable.pages.list.v1": { pages: [{ id: "other", title: "Atlas numbers" }] },
      "capital.backlog.list.v1": { backlog: [{ id: "b1", title: "Atlas pitch", status: "completed" }] }, "capital.task.list.v1": { tasks: [] },
      "terminal.sessions.v1": { sessions: [{ id: "s1", status: "ended" }] }, "recipes.routines.list.v1": { routines: [] },
    });
    const said = await Promise.all((await hits()).map(async (h) => { const r = await checkHit(h, deps(gone)); return r.ok ? "opened" : r.message; }));
    expect(said).toEqual([
      `"Atlas review" is no longer on that day. It was moved or deleted.`,
      `"Atlas brief" is no longer in your recent PDFs. Open it from Files.`,
      `The page "Atlas numbers" is no longer available. It was deleted.`,
      `"Atlas pitch" is no longer in your backlog.`,
      `"Atlas research" is no longer in your agent queue.`,
      `The terminal session "atlas server" has ended.`,
      `The routine "Atlas digest" is no longer available. It was deleted.`,
    ]);
  });
  it("does not open one it could not check, or one from another workspace", async () => {
    const h = (await hits())[0] as CrossHit;
    const down = vi.fn(async (): Promise<InvokeResponse> => { throw new Error("down"); });
    expect(await checkHit(h, deps(down as never))).toEqual({ ok: false, message: "Mini couldn't check that this event is still there, so it didn't open it." });
    expect((await checkHit({ ...h, workspace: "ws-b" }, deps(host()))).ok).toBe(false);
  });
});
