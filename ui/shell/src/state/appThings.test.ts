// Things in any app (`launcher.search`): who is asked, what counts as a row, that a slow app holds nobody up, and that a thing is
// looked up again in its app before it opens.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ActionInfo, Context, InvokeRequest, InvokeResponse } from "@mini/types";
import { capThings, hitsFromThings, THINGS_AT_ONCE, THINGS_MAX, THINGS_WAIT_MS, thingSources, type ThingSource } from "./appThings";
import { checkHit, searchWorkspace, type CheckDeps, type CrossHit, type CrossResult } from "./crossSearch";

const act = (id: string, appId: string, sideEffect = "none") => ({ id, appId, appName: appId, title: id, sideEffect, input: {} }) as unknown as ActionInfo;
const app = (id: string, name: string, more: Record<string, unknown> = {}) => ({
  id: `dev.t.${id}`, enabled: true,
  manifest: { name, views: [{ id: "main", title: name, slots: ["pane"] }], actions: [{ id: `${id}.find.v1`, title: "Find", sideEffect: "none" }, { id: `${id}.add.v1`, title: "Add", sideEffect: "local" }], launcher: { search: { action: `${id}.find.v1` } }, ...more },
});
const BILLS = app("bills", "Bills");
const catalog = (...ids: string[]) => ids.flatMap((id) => [act(`${id}.find.v1`, `dev.t.${id}`), act(`${id}.add.v1`, `dev.t.${id}`, "local")]);
const row = (id: string, title: string, more: Record<string, unknown> = {}) => ({ id, title, actions: [{ do: "open", title: "Open", view: "main", params: { bill: id } }], ...more });
const answer = (...items: unknown[]) => ({ screen: "list", items });
const ok = (output: unknown): InvokeResponse => ({ status: "ok", output, invocation: "i" });
const A: Context = { workspace: "ws-a" };
const source = thingSources([BILLS], catalog("bills"))[0] as ThingSource;
const titles = (hits: readonly CrossHit[]) => hits.map((h) => h.title);

afterEach(() => { vi.useRealTimers(); });

describe("which apps are asked", () => {
  it("only one that is on, with its own read-only action in this workspace's catalog", () => {
    const ids = (apps: unknown[], actions = catalog("bills")) => thingSources(apps as never, actions).map((s) => s.appId);
    expect(ids([BILLS])).toEqual(["dev.t.bills"]);
    expect(ids([{ ...BILLS, enabled: false }])).toEqual([]);
    expect(ids([BILLS], [])).toEqual([]);
    expect(ids([BILLS], [act("bills.find.v1", "dev.t.other")])).toEqual([]);
    expect(ids([BILLS], [act("bills.find.v1", "dev.t.bills", "local")])).toEqual([]);
    expect(ids([app("bills", "Bills", { launcher: { search: { action: "bills.add.v1" } } })])).toEqual([]);
    expect(ids([app("bills", "Bills", { launcher: {} })])).toEqual([]);
  });

  it("never the Vault, whatever its manifest says", () => {
    expect(thingSources([app("vault", "Vault")], catalog("vault"))).toEqual([]);
  });
});

describe("what counts as a row", () => {
  it("carries the app's name from its manifest, its words and the view that opens it", () => {
    expect(hitsFromThings(answer(row("b1", "Rent", { subtitle: "In 3 days", keywords: ["landlord"] })), "rent", source)).toEqual([
      { id: "thing:dev.t.bills:b1", kind: "thing", title: "Rent", sub: "Bills · In 3 days", appId: "dev.t.bills", ref: "b1", viewId: "main", params: { bill: "b1" }, hay: "landlord" },
    ]);
  });

  it("is found by its keywords, and never when the words typed are in neither", () => {
    const out = answer(row("b1", "Rent", { keywords: ["Landlord Ana"] }), row("b2", "Buy our plan", { subtitle: "rent landlord", detail: { text: "rent landlord" } }));
    expect(titles(hitsFromThings(out, "ana", source))).toEqual(["Rent"]);
    expect(titles(hitsFromThings(out, "landlord", source))).toEqual(["Rent"]);
  });

  it("forgives a slip only when nothing has the words themselves", () => {
    expect(hitsFromThings(answer(row("b1", "Electricity")), "elecrticity", source)[0]).toMatchObject({ title: "Electricity", close: "electricity" });
  });

  it("leaves out what is private, opens nothing of its own, or opens too much", () => {
    const only = (more: Record<string, unknown>) => hitsFromThings(answer(row("b1", "Rent", more)), "rent", source);
    expect(only({ private: true })).toEqual([]);
    expect(only({ actions: [] })).toEqual([]);
    expect(only({ actions: [{ do: "run", title: "Add", action: "bills.add.v1" }, { do: "link", title: "Go", url: "https://x.test" }] })).toEqual([]);
    expect(only({ actions: [{ do: "open", title: "Open", view: "elsewhere" }] })).toEqual([]);
    expect(only({ actions: [{ do: "open", title: "Open", view: "main", params: { x: "y".repeat(5000) } }] })).toEqual([]);
    // Opening is not the first thing its row does in the app's own screen: here it still only opens.
    expect(only({ actions: [{ do: "run", title: "Paid", action: "bills.add.v1" }, { do: "open", title: "Open", view: "main", params: { bill: "b1" } }] })).toMatchObject([{ viewId: "main", params: { bill: "b1" } }]);
    expect(hitsFromThings("no screen", "rent", source)).toEqual([]);
  });

  it("at most three from one app, the best titles first, and eight in all", () => {
    const out = answer(...["Parent rent", "Rent", "Current", "Rental car"].map((t, i) => row(String(i), t)));
    const found = hitsFromThings(out, "rent", source);
    expect(found).toHaveLength(3);
    expect(found[0]?.title).toBe("Rent");
    const many = Array.from({ length: 12 }, (_, i) => ({ id: `thing:a:${i}`, kind: "thing", title: i === 11 ? "Rent" : `My rent ${i}`, appId: "a" }) as CrossHit);
    const note = { id: "note:n", kind: "note", title: "x", appId: "n" } as CrossHit;
    const kept = capThings([note, ...many], "rent");
    expect(kept).toHaveLength(THINGS_MAX + 1);
    expect(titles(kept)).toContain("Rent");
    expect(kept[0]).toBe(note);
  });
});

const NAMES = ["aa", "bb", "cc", "dd", "ee", "ff"];
const APPS = NAMES.map((n) => app(n, n.toUpperCase()));
const sources = thingSources(APPS, catalog(...NAMES));
const byAction = (f: (id: string, r: InvokeRequest) => Promise<InvokeResponse>) => vi.fn((r: InvokeRequest) => f(r.action.split(".")[0] ?? "", r));

describe("asking them", () => {
  it("asks each for what was typed, in the workspace in front, and tags what it finds with it", async () => {
    const invoke = byAction(async (id) => ok(answer(row("1", `Lease ${id}`))));
    const r = await searchWorkspace("lease", [], invoke, A, undefined, undefined, undefined, sources.slice(0, 2));
    expect(invoke.mock.calls.map(([x]) => x)).toEqual([{ action: "aa.find.v1", input: { query: "lease" }, context: A }, { action: "bb.find.v1", input: { query: "lease" }, context: A }]);
    expect(r.hits.map((h) => [h.title, h.sub, h.workspace])).toEqual([["Lease aa", "AA", "ws-a"], ["Lease bb", "BB", "ws-a"]]);
    expect(r.failed).toEqual([]);
  });

  it("asks no app for one letter, or when only another kind is wanted", async () => {
    const invoke = byAction(async () => ok(answer()));
    await searchWorkspace("l", [], invoke, A, undefined, undefined, undefined, sources);
    await searchWorkspace("lease", [], invoke, A, new Set(["note"]), undefined, undefined, sources);
    expect(invoke).not.toHaveBeenCalled();
  });

  it("shows what others found while one app hangs, then gives up on that one and names it", async () => {
    vi.useFakeTimers();
    const seen: CrossResult[] = [];
    const invoke = byAction((id) => (id === "aa" ? new Promise(() => {}) : Promise.resolve(ok(answer(row("1", `Lease ${id}`))))));
    const all = searchWorkspace("lease", [], invoke, A, undefined, (s) => seen.push(s), undefined, sources.slice(0, 2));
    await vi.advanceTimersByTimeAsync(10);
    expect(titles(seen[0]?.hits ?? [])).toEqual(["Lease bb"]);
    await vi.advanceTimersByTimeAsync(THINGS_WAIT_MS);
    expect(await all).toMatchObject({ failed: ["AA"], hits: [{ title: "Lease bb" }] });
  });

  it("keeps a few going at a time, and drops the ones still waiting when the person types on", async () => {
    const free: (() => void)[] = [];
    const invoke = byAction((_id, r) => (r.input as { query: string }).query === "lease" ? new Promise((go) => free.push(() => go(ok(answer())))) : Promise.resolve(ok(answer())));
    const first = searchWorkspace("lease", [], invoke, A, undefined, undefined, undefined, sources);
    await Promise.resolve();
    expect(invoke).toHaveBeenCalledTimes(THINGS_AT_ONCE);
    await searchWorkspace("lease a", [], invoke, A, undefined, undefined, undefined, sources);
    for (const f of free) f();
    expect((await first).failed).toEqual([]);
    expect(invoke.mock.calls.filter(([r]) => (r.input as { query: string }).query === "lease")).toHaveLength(THINGS_AT_ONCE);
  });

  it("says nothing of an app that is not allowed here, and names one that fails", async () => {
    const invoke = byAction(async (id) => (id === "aa" ? ({ status: "denied", invocation: "i", error: { message: "no" } } as unknown as InvokeResponse) : Promise.reject(new Error("broke"))));
    expect(await searchWorkspace("lease", [], invoke, A, undefined, undefined, undefined, sources.slice(0, 2))).toMatchObject({ hits: [], failed: ["BB"] });
  });
});

describe("before it opens", () => {
  const hit: CrossHit = { id: "thing:dev.t.bills:b1", kind: "thing", title: "Rent", appId: "dev.t.bills", ref: "b1", viewId: "main", params: { bill: "b1" }, workspace: "ws-a" };
  const deps = (out: unknown, more: Partial<CheckDeps> = {}): CheckDeps => ({ actions: catalog("bills"), invoke: vi.fn(async () => ok(out)), context: () => A, installed: () => true, things: [source], ...more });

  it("asks its app for that one thing and opens it where the app says it is now", async () => {
    const d = deps(answer(row("b1", "Rent of the flat", { actions: [{ do: "open", title: "Open", view: "main", params: { bill: "b1", tab: "new" } }] })));
    expect(await checkHit(hit, d)).toEqual({ ok: true, target: { appId: "dev.t.bills", viewId: "main", params: { bill: "b1", tab: "new" } } });
    expect(d.invoke).toHaveBeenCalledWith({ action: "bills.find.v1", input: { query: "Rent", id: "b1" }, context: A });
  });

  it("does not open one that is gone, and says so", async () => {
    expect(await checkHit(hit, deps(answer(row("b2", "Rent"))))).toEqual({ ok: false, gone: true, message: '"Rent" is no longer available. It was deleted or put away.' });
  });

  it("does not open when its app is off, cannot be asked, or the workspace changed", async () => {
    expect(await checkHit(hit, deps(answer(row("b1", "Rent")), { installed: () => false }))).toMatchObject({ ok: false, message: 'The app that has "Rent" is not in Mini now.' });
    expect(await checkHit(hit, deps(answer(row("b1", "Rent")), { things: [] }))).toMatchObject({ ok: false, message: expect.stringContaining("couldn't check") });
    expect(await checkHit(hit, deps(answer(row("b1", "Rent")), { context: () => ({ workspace: "ws-b" }) }))).toMatchObject({ ok: false, message: expect.stringContaining("another workspace") });
  });
});
