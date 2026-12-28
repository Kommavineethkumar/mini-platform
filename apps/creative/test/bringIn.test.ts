// "Bring in from other apps…" (bringSources.ts) against what the apps really answer: Board's, Notes' and Browser's own workers, asked as Creative. And the
// rules: the same source as when the app sends the thing itself, nothing private, refusals told from failures.
import { afterEach, describe, expect, it, vi } from "vitest";
import { sessionCardsParams, type SessionCardsSend } from "@mini/sdk";
import type { WorkerCtx } from "@mini/sdk/worker";
import browser from "../../browser/src/worker";
import { KV } from "../../browser/src/core/types";
import notes from "../../notes/src/worker";
import board from "../../teamboard/src/worker";
import manifest from "../manifest.json";
import { readCardsArrival } from "../src/arrivals";
import {
  actionsHere, ANSWER_MS, asksAgain, countWords, emptyWords, fromApp, PICKED_MAX, readBookmarks, readNotes, readTabs, readTasks, Refused, seenByAll, shownOf, SOURCES, type BringHost, type SourceId,
} from "../src/bringSources";

type Handler = (input: unknown, ctx: WorkerCtx) => Promise<unknown>;
const WORKERS = { ...board, ...notes, ...browser } as unknown as Record<string, Handler>;
/** What the host does for `storage.kv`, for one app. */
function appCtx(actor: unknown = { kind: "app", appId: "dev.mini.creative" }): { ctx: WorkerCtx; store: Map<string, unknown> } {
  const store = new Map<string, unknown>();
  return { store, ctx: { actor, context: { workspace: "local:ws_1" }, settings: {}, log: () => {}, invoke: async () => { throw new Error("not used"); },
    cap: async (capability: string, op: string, a: { key: string; value: unknown; prefix?: string }) => {
      if (capability !== "storage.kv") throw new Error(`Unknown capability ${capability}.`);
      if (op === "get") return { value: store.has(a.key) ? structuredClone(store.get(a.key)) : null };
      if (op === "list") return { keys: [...store.keys()].filter((k) => k.startsWith(a.prefix ?? "")).sort() };
      if (op === "set") { store.set(a.key, structuredClone(a.value)); return {}; }
      throw new Error(`unknown op ${op}`);
    } } as unknown as WorkerCtx };
}
const hostOf = (ctx: WorkerCtx): BringHost => ({ actions: async () => null, invoke: async (action, input) => ({ status: "ok", output: await WORKERS[action]?.(input, ctx) }) });
const answering = (invoke: BringHost["invoke"]): BringHost => ({ actions: async () => null, invoke });
const read = (id: SourceId, host: BringHost, q = "", can: (a: string) => boolean = () => true) => {
  const s = SOURCES.find((x) => x.id === id);
  if (!s) throw new Error(id);
  return s.read(host, q, can, Date.now());
};
/** The source the same thing has when its own app sends it. */
const sentSource = (send: SessionCardsSend) => { const a = readCardsArrival(sessionCardsParams(send), Date.now()); return a?.ok ? a.value.cards[0] : null; };
afterEach(() => { vi.useRealTimers(); });

describe("the Board", () => {
  it("gives its tasks by title, with who has each and its column, and the source Board's own send gives", async () => {
    const { ctx } = appCtx(), host = hostOf(ctx);
    const { task } = await board["teamboard.task.create.v1"]({ title: "Fix login", notes: "The secret is hunter2" }, ctx) as { task: { id: string } };
    const done = await board["teamboard.task.create.v1"]({ title: "Shipped last week", column: "Done" }, ctx) as { task: { id: string } };
    const a = await read("tasks", host), it = a.found.find((f) => f.card.text === "Fix login");
    expect(a.whole).toBe(true);
    expect(it?.detail).toContain("To do");
    expect(it?.card).toEqual(sentSource({ from: "board", title: "In review", cards: [{ text: "Fix login", back: { view: "main", params: { task: task.id } } }] }));
    expect(JSON.stringify(a)).not.toContain("hunter2");
    // What is done is left out until it is searched for, and then comes last.
    expect(a.found.find((f) => f.card.source?.back?.params.task === done.task.id)?.done).toBe(true);
    expect(shownOf(a, undefined, "").map((f) => f.card.text)).not.toContain("Shipped last week");
    expect(shownOf(a, undefined, "last week SHIPPED").map((f) => f.card.text)).toEqual(["Shipped last week"]);
  });

  it("asks again for a search only when it holds more tasks than it lists at once", async () => {
    const task = (n: number) => ({ id: `t${n}`, title: `Task ${n}`, columnId: "a", assignee: n ? "agent:Rob" : "Priya" });
    const answer = (n: number) => ({ board: { columns: [{ id: "a", name: "Now" }] }, tasks: Array.from({ length: n }, (_, i) => task(i)) });
    const some = readTasks(answer(2)), full = readTasks(answer(500));
    expect(some?.found.map((f) => f.detail)).toEqual(["Priya · Now", "Rob · Now"]);
    expect([asksAgain("tasks", some ?? undefined, "x"), asksAgain("tasks", full ?? undefined, "x"), asksAgain("tasks", full ?? undefined, "")]).toEqual([false, true, false]);
    const asked = vi.fn(async () => ({ status: "ok", output: answer(1) }));
    await read("tasks", answering(asked), "login");
    expect(asked).toHaveBeenCalledWith("teamboard.tasks.list.v1", { limit: 500, query: "login" });
  });
});

describe("Notes", () => {
  it("gives titles, never the text, and finds a note by its text too", async () => {
    const { ctx } = appCtx(), host = hostOf(ctx);
    const { id } = await notes["notes.create.v1"]({ text: "[ ] Trip plan\nThe hotel code is 4711" }, ctx);
    const a = await read("notes", host), it = a.found[0];
    expect(it?.card).toEqual(sentSource({ from: "notes", title: "x", cards: [{ text: "Trip plan", from: { kind: "note", id, title: "Trip plan" } }] }));
    expect(it?.detail).toBe("Edited just now");
    const s = await read("notes", host, "hotel");
    expect(shownOf(a, s, "hotel").map((f) => f.card.text)).toEqual(["Trip plan"]);
    expect(shownOf(a, undefined, "hotel")).toEqual([]);
    expect(JSON.stringify([a, s])).not.toContain("4711");
  });
  it("says when a note was edited, and knows when there are more than it asked for", () => {
    const now = new Date(2026, 5, 10, 12).getTime(), n = (id: string, updatedAt?: unknown) => ({ id, title: id, updatedAt });
    const a = readNotes({ notes: [n("a", now - 3 * 3_600_000), n("b", now - 30 * 3_600_000), n("c")] }, now, 3);
    expect(a?.found.map((f) => f.detail)).toEqual(["Edited 3 h ago", "Edited yesterday", ""]);
    expect([a?.whole, readNotes({ notes: [] }, now, 3)?.whole]).toEqual([false, true]);
  });
});

describe("Browser", () => {
  const tab = (id: string, o: object = {}) => ({ id, url: `https://www.${id}.example/`, title: id.toUpperCase(), group: null, pinned: false, private: false, agent: false, lastActive: 1, ...o });
  const mark = (id: string, o: object = {}) => ({ id, url: `https://${id}.example/`, title: id, folder: null, addedAt: 1, ...o });
  function stocked() {
    const c = appCtx();
    c.store.set(KV.tabs, { rev: 1, activeId: "a", groups: [], tabs: [tab("a"), tab("b", { lastActive: 9 }), tab("hidden", { private: true }), tab("bot", { agent: true }), tab("blank", { url: "about:blank" })] });
    c.store.set(KV.bookmarks, { folders: [], items: [mark("old"), mark("new", { addedAt: 5 }), mark("a"), mark("shy", { private: true })] });
    return c;
  }
  it("answers another app's view without what is private: open pages, the last used first, then bookmarks, each page once", async () => {
    const { ctx } = stocked(), a = await read("pages", hostOf(ctx));
    expect(shownOf(a, undefined, "").map((f) => [f.card.text, f.detail])).toEqual([["B", "b.example"], ["A", "a.example"], ["new", "new.example · Bookmark"], ["old", "old.example · Bookmark"]]);
    expect(JSON.stringify(a)).not.toMatch(/hidden|shy|bot\./);
    // By its title or its address.
    expect(shownOf(a, undefined, "old.exam").map((f) => f.card.text)).toEqual(["old"]);
  });
  it("gives a page the source Browser's own send gives, without what an address may carry", () => {
    const [f] = readTabs({ tabs: [{ url: "https://user:pw@docs.example/a?id=7&access_token=s3cret#x", title: " Release\nplan " }] }) ?? [];
    expect(f?.card).toEqual(sentSource({ from: "browser", title: "x", cards: [{ text: "Release plan", from: { kind: "page", url: "https://docs.example/a?id=7", title: "Release plan" } }] }));
    expect(readBookmarks({ bookmarks: [{ url: "https://no.title/" }, { url: "file:///etc/passwd", title: "No" }, null, 3] })?.map((b) => b.card.text)).toEqual(["no.title"]);
  });
  it("needs only one of its two lists, unless that one is empty", async () => {
    const tabs = { status: "ok", output: { tabs: [tab("a")] } }, only = vi.fn(async (action: string) => { if (action.includes("bookmarks")) throw new Error("down"); return tabs; });
    expect((await read("pages", answering(only))).found).toHaveLength(1);
    await expect(read("pages", answering(async (a) => { if (a.includes("bookmarks")) throw new Error("down"); return { status: "ok", output: { tabs: [] } }; }))).rejects.toThrow("down");
    only.mockClear();
    await read("pages", answering(only), "", (a) => a.includes("tabs"));
    expect(only.mock.calls.map(([a]) => a)).toEqual(["browser.tabs.list.v1"]);
  });
});

describe("no answer", () => {
  // Records are asked of Mini itself, not of an app.
  const APPS = SOURCES.filter((s) => s.app);
  it("tells a refusal, a call that waits for an approval too, from an app that failed or was too slow", async () => {
    const code = (c: string) => answering(async () => { throw Object.assign(new Error("No."), { code: c }); });
    for (const host of [code("forbidden"), code("capability_not_granted"), answering(async () => ({ status: "pending" })), answering(async () => ({ status: "denied" }))]) for (const s of APPS) await expect(read(s.id, host)).rejects.toBeInstanceOf(Refused);
    await expect(read("tasks", code("worker_error"))).rejects.not.toBeInstanceOf(Refused);
    for (const s of APPS) for (const output of [null, "x", {}, { tasks: 1, notes: {}, tabs: null, bookmarks: 2 }]) await expect(read(s.id, answering(async () => ({ status: "ok", output })))).rejects.toThrow(/could not read/);
    vi.useFakeTimers();
    const slow = expect(read("tasks", answering(() => new Promise(() => {})))).rejects.toThrow("No answer yet.");
    await vi.advanceTimersByTimeAsync(ANSWER_MS);
    await slow;
  });
  it("tells records that could not be read from there being none, and from some that could not", async () => {
    const host = (got: { records: never[]; missed: boolean } | null) => ({ ...answering(async () => ({ status: "done", output: {} })), records: async () => got });
    for (const got of [null, { records: [], missed: true }]) await expect(read("records", host(got))).rejects.toThrow("The records could not be read.");
    expect(await read("records", host({ records: [], missed: false }))).toEqual({ found: [], whole: false });
  });
  it("leaves out rows it cannot use and never throws on one", () => {
    expect(readTasks({ board: { columns: [] }, tasks: [null, { id: "t1" }, { title: "x" }, { id: "t 2", title: "Two words" }] })?.found.map((f) => f.card.text)).toEqual(["Two words"]);
    expect(readNotes({ notes: [{ title: "No id" }, 4, { id: "n_1", title: 7 }] }, 0, 9)?.found.map((f) => f.card.text)).toEqual(["Untitled"]);
  });
  it("knows which apps are here, or that it cannot tell", async () => {
    const host = (actions: unknown): BringHost => ({ invoke: async () => ({ status: "ok" }), actions: async () => { if (actions instanceof Error) throw actions; return actions; } });
    expect(await actionsHere(host({ actions: [{ id: "notes.list.v1" }, {}] }))).toEqual(new Set(["notes.list.v1"]));
    expect([await actionsHere(host(new Error("x"))), await actionsHere(host({}))]).toEqual([null, null]);
  });
});

it("Creative's manifest names exactly what is asked, and every one of these only reads", async () => {
  const cap = manifest.capabilities.find((c) => c.id === "actions.invoke") as { actions: string[] };
  const used = [...SOURCES.flatMap((s) => s.actions), "notes.search.v1"];
  expect(cap.actions).toEqual(expect.arrayContaining(used));
  const theirs = (await Promise.all([
    import("../../teamboard/manifest.json"),
    import("../../notes/manifest.json"),
    import("../../browser/manifest.json"),
    import("../../builder/manifest.json"),
    import("../../canvas/manifest.json"),
  ])).flatMap((m) => m.default.actions as { id: string; sideEffect: string }[]);
  expect(used.map((id) => theirs.find((a) => a.id === id)?.sideEffect)).toEqual(used.map(() => "none"));
});

it("says it in plain words", () => {
  expect([emptyWords("tasks", "project", false), emptyWords("tasks", "personal", true), emptyWords("notes", "workspace", false)]).toEqual(["No open tasks on this project's Board.", "No open tasks on your Board. Search to find one that is done.", "No notes in this workspace."]);
  expect([countWords("tasks", 1, false), countWords("notes", 1, true), countWords("pages", 60, false)]).toEqual(["1 task", "1 note matches", "More than 50 pages"]);
  expect([seenByAll(false), seenByAll(true)]).toEqual(["Everyone in this session will see the titles you bring in.", "Everyone in this session will see the titles and page addresses you bring in."]);
  const s = (app: string) => ({ source: { app } });
  expect([fromApp([s("dev.mini.notes"), s("dev.mini.notes")]), fromApp([s("dev.mini.notes"), s("dev.mini.teamboard")]), PICKED_MAX]).toEqual(["Notes", "", 40]);
});
