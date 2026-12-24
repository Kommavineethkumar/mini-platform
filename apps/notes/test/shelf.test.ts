// The sources rail's model (shelf/model.ts) and the client's item call: the view param, Notes' own groupings and each
// app's sources, grouping a private source's rows, and the words for a source that gave nothing.
import { describe, expect, it } from "vitest";
import type { KeptItem, KeptProvider } from "@mini/sdk/kept";
import { badgeFilters, findKept, groupByScope, railGroups, reasonWords, shelfItemParam, shelfParam } from "../src/shelf/model";
import { pageOf, SHELF_PAGE, SHELF_PAGE_GROUPED } from "../src/shelf/useShelf";
import { createKeptClient } from "../src/kept/client";
import { clientFor, fakeHost, replying } from "./kept-contract";

function must<T>(value: T | null | undefined, what = "value"): T {
  if (value == null) throw new Error(`expected ${what}`);
  return value;
}

const agentP: KeptProvider = { appId: "dev.mini.agent", appName: "Agent", list: "agent.kept.list.v1", about: "agent.kept.about.v1", item: "agent.kept.item.v1" };
const browserP: KeptProvider = { appId: "dev.mini.browser", appName: "Browser", list: "browser.kept.list.v1" };
const row = (id: string, o: Partial<KeptItem> = {}): KeptItem => ({ id, source: "memory", title: id, open: { view: "main", params: { memory: id } }, ...o });

describe("the source view param", () => {
  it("takes an app id and one of its source ids", () => {
    expect(shelfParam("dev.mini.agent/memory")).toEqual({ appId: "dev.mini.agent", source: "memory" });
    expect(shelfParam("dev.mini.browser/bookmarks")).toEqual({ appId: "dev.mini.browser", source: "bookmarks" });
  });
  it("anything else is no source (every note shows)", () => {
    for (const bad of [undefined, null, 5, "", "memory", "/memory", "dev.mini.agent/", "dev.mini.agent/Memory", "Dev.Mini/memory", "dev.mini.agent/mem ory", "a/b/c", `${"a".repeat(120)}/memory`, { appId: "dev.mini.agent" }]) {
      expect(shelfParam(bad), JSON.stringify(bad)).toBeNull();
    }
  });
  it("the item that goes with it is an id as the parser takes ids", () => {
    expect(shelfItemParam("m_abc")).toBe("m_abc");
    for (const bad of [undefined, 3, "", " m", "a\nb", "x".repeat(129)]) expect(shelfItemParam(bad)).toBeNull();
  });
});

describe("the rail", () => {
  const notes = [{ kind: "note" }, {}, { kind: "clip" }, { kind: "recipe" }];
  it("Notes' own groupings with counts, then a group per app that answered, with its sources, counts and lock", () => {
    const g = railGroups(notes, null, [
      { provider: agentP, sources: [{ id: "memory", label: "Memory", icon: "note", count: 31, private: true }, { id: "skills", label: "Skills", icon: "wand" }] },
      { provider: browserP, sources: [{ id: "bookmarks", label: "Bookmarks", icon: "not-an-icon", count: 3 }] },
    ]);
    expect(g.map((x) => [x.label, x.entries.map((e) => `${e.label}:${e.count ?? "-"}${e.kind === "kept" && e.private ? ":lock" : ""}`)])).toEqual([
      ["", ["All notes:4"]],
      ["Written", ["Notes:2", "Recipes:1"]],
      ["Captured", ["Clips:1"]],
      ["Agent", ["Memory:31:lock", "Skills:-"]],
      ["Browser", ["Bookmarks:3"]],
    ]);
    // an icon that is not the kit's is a plain box
    expect(g[4]?.entries[0]?.icon).toBe("box");
    expect(findKept(g, { appId: "dev.mini.agent", source: "memory" })?.label).toBe("Memory");
    expect(findKept(g, { appId: "dev.mini.agent", source: "nope" })).toBeUndefined();
    expect(findKept(g, null)).toBeUndefined();
  });
  it("an app that did not answer, or named no source, has no entry; a kind in use is offered even with none", () => {
    const g = railGroups([], "transcript", [{ provider: agentP, sources: null }, { provider: browserP, sources: [] }]);
    expect(g.map((x) => x.id)).toEqual(["all", "written", "captured"]);
    expect(g[2]?.entries.map((e) => e.label)).toEqual(["Transcripts"]);
  });
});

describe("a private source's rows", () => {
  it("are grouped by where they apply, in the order the app gave them, and filtered by their badges", () => {
    const items = [row("a", { scope: "This project", badge: "Fact" }), row("b", { scope: "Follows you everywhere", badge: "Preference" }), row("c", { scope: "This project", badge: "Fact" }), row("d")];
    expect(groupByScope(items).map((g) => [g.label, g.items.map((i) => i.id)])).toEqual([["This project", ["a", "c"]], ["Follows you everywhere", ["b"]], ["", ["d"]]]);
    expect(badgeFilters(items)).toEqual([{ badge: "Fact", count: 2 }, { badge: "Preference", count: 1 }]);
  });
  it("ask for a bigger first page, being grouped", () => {
    const rail = [{ provider: agentP, sources: [{ id: "memory", label: "Memory", private: true }, { id: "skills", label: "Skills" }] }];
    expect(pageOf({ appId: "dev.mini.agent", source: "memory" }, rail)).toBe(SHELF_PAGE_GROUPED);
    expect(pageOf({ appId: "dev.mini.agent", source: "skills" }, rail)).toBe(SHELF_PAGE);
  });
});

describe("words for a source that gave nothing", () => {
  it("say what happened, plainly, and whether trying again can help", () => {
    expect(reasonWords("timeout", "Agent")).toMatchObject({ title: "Agent did not answer in time", retry: true });
    expect(reasonWords("held", "Agent")).toMatchObject({ title: "Waiting for your answer", retry: false });
    expect(reasonWords("refused", "Browser")).toMatchObject({ title: "Browser did not allow this", retry: false });
    expect(reasonWords("malformed", "Browser").retry).toBe(true);
    for (const r of ["timeout", "held", "refused", "absent", "malformed", "error"] as const) expect(JSON.stringify(reasonWords(r, "X"))).not.toMatch(/kept\.items|provider|null/i);
  });
});

describe("the client's item call (kept.items 1.1)", () => {
  const ITEM = { item: row("m_1", { title: "Short…" }), text: "Short and then the rest", facts: [{ label: "Applies to", value: "This project" }] };
  it("asks the app's item action and checks the answer at the boundary", async () => {
    const { client, host } = clientFor([replying({ appId: "dev.mini.agent", appName: "Agent", ns: "agent" }, { list: { sources: [], items: [] }, item: ITEM })]);
    const [p] = await client.providers();
    expect(p?.item).toBe("agent.kept.item.v1");
    expect(await client.item(must(p, "the Agent"), "memory", "m_1")).toEqual({ ok: true, value: ITEM });
    expect(host.calls.at(-1)).toEqual({ action: "agent.kept.item.v1", input: { source: "memory", id: "m_1" } });
    // an answer about another row than the one asked is no row
    expect(await client.item(must(p, "the Agent"), "memory", "m_2")).toEqual({ ok: true, value: { item: null } });
  });
  it("an app without the action is absent; a rule that asks holds it; nonsense is malformed", async () => {
    const plain = clientFor([replying({ appId: "dev.mini.browser", appName: "Browser", ns: "browser" }, { list: { sources: [], items: [] } })]);
    expect(await plain.client.item(must((await plain.client.providers())[0], "the Browser"), "bookmarks", "b_1")).toEqual({ ok: false, reason: "absent" });
    const held = clientFor([replying({ appId: "dev.mini.agent", appName: "Agent", ns: "agent" }, { list: { sources: [], items: [] }, item: ITEM }, { rule: "ask" })]);
    expect(await held.client.item(must((await held.client.providers())[0], "the Agent"), "memory", "m_1")).toEqual({ ok: false, reason: "held" });
    const bad = clientFor([replying({ appId: "dev.mini.agent", appName: "Agent", ns: "agent" }, { list: { sources: [], items: [] }, item: "nonsense" })]);
    expect(await bad.client.item(must((await bad.client.providers())[0], "the Agent"), "memory", "m_1")).toEqual({ ok: false, reason: "malformed" });
  });
});

describe("which entries the rail holds (one rule for Notes' own and every app's)", () => {
  const agentSources = [{ id: "memory", label: "Memory", count: 0, private: true }, { id: "skills", label: "Skills", count: 0 }, { id: "plans", label: "Plans" }];
  const labels = (g: ReturnType<typeof railGroups>) => g.map((x) => [x.id, x.entries.map((e) => `${e.label}:${e.count ?? "-"}`)]);
  it("any entry only while it holds something or has no count; a group with none left is not drawn", () => {
    expect(labels(railGroups([], null, [{ provider: agentP, sources: agentSources }, { provider: browserP, sources: [{ id: "bookmarks", label: "Bookmarks", count: 0 }] }]))).toEqual([
      ["all", ["All notes:0"]],
      ["app:dev.mini.agent", ["Plans:-"]],
    ]);
  });
  it("Notes stands beside All notes once there is another kind, and Clips appears with the first clip, and while it is the filter in use", () => {
    expect(labels(railGroups([{ kind: "note" }], null, [])).map(([id]) => id)).toEqual(["all"]);
    expect(labels(railGroups([{ kind: "note" }, { kind: "clip" }], null, []))).toContainEqual(["written", ["Notes:1"]]);
    expect(labels(railGroups([{ kind: "clip" }], null, []))).toContainEqual(["captured", ["Clips:1"]]);
    // The filter in use keeps its place, so what is shown can be left again.
    expect(labels(railGroups([{ kind: "note" }], "note", []))).toContainEqual(["written", ["Notes:1"]]);
    expect(labels(railGroups([{ kind: "note" }], "clip", []))).toContainEqual(["captured", ["Clips:0"]]);
  });
  it("the entry in view stays whatever its count, so what is shown is never missing from the rail", () => {
    const g = railGroups([], null, [{ provider: agentP, sources: agentSources }], { appId: "dev.mini.agent", source: "skills" });
    expect(labels(g).at(-1)).toEqual(["app:dev.mini.agent", ["Skills:0", "Plans:-"]]);
    expect(findKept(g, { appId: "dev.mini.agent", source: "skills" })?.count).toBe(0);
  });
  it("while Notes' own list is not loaded, its entries carry no number rather than a 0 that is not true", () => {
    expect(labels(railGroups(null, null, []))).toEqual([["all", ["All notes:-"]]]);
    expect(labels(railGroups(null, "clip", []))).toContainEqual(["written", ["Notes:-"]]);
  });
});

describe("the client asks again", () => {
  const LIST = { sources: [{ id: "memory", label: "Memory", count: 1 }], items: [row("m_1")], total: 1 };
  const agentApp = { appId: "dev.mini.agent", appName: "Agent", ns: "agent" };
  const asks = (host: { calls: { action: string }[] }) => host.calls.filter((c) => c.action === "agent.kept.list.v1").length;
  it("an answer is reused for a while; refresh drops it (all, by age, or one app's), and Refresh lets a held app be asked", async () => {
    let t = 1_000;
    const { client, host } = clientFor([replying(agentApp, { list: LIST }), replying({ appId: "dev.mini.browser", appName: "Browser", ns: "browser" }, { list: { sources: [], items: [] } })], { now: () => t });
    const [agent, browser] = await client.providers().then((ps) => [must(ps.find((p) => p.appId === "dev.mini.agent"), "the Agent"), must(ps.find((p) => p.appId === "dev.mini.browser"), "the Browser")]);
    await client.list(agent, { source: "memory" });
    await client.list(agent, { source: "memory" });
    expect(asks(host)).toBe(1);
    t += 5_000;
    client.refresh({ olderThan: 10_000 }); // younger than that: kept
    await client.list(agent, { source: "memory" });
    expect(asks(host)).toBe(1);
    client.refresh({ appId: "dev.mini.browser" }); // another app's: kept
    await client.list(agent, { source: "memory" });
    expect(asks(host)).toBe(1);
    client.refresh({ appId: "dev.mini.agent" });
    await client.list(agent, { source: "memory" });
    expect(asks(host)).toBe(2);
    await client.list(browser, {});
    const browserAsks = host.calls.length;
    client.refresh();
    await client.list(browser, {});
    expect(host.calls.length).toBe(browserAsks + 1);
  });
  it("an app that asked the person is left alone, gets one more try on the way back (once), and is asked again on Refresh", async () => {
    let rule: "ask" | undefined = "ask";
    const host = fakeHost([{ ...agentApp, list: () => LIST, get rule() { return rule; } } as never]);
    const client = createKeptClient({ ...host.deps, timeoutMs: 100 });
    const [agent] = await client.providers();
    expect(await client.list(must(agent, "the Agent"), { source: "memory" })).toEqual({ ok: false, reason: "held" });
    expect(await client.list(must(agent, "the Agent"), { source: "memory" })).toEqual({ ok: false, reason: "held" });
    expect(asks(host)).toBe(1);
    // Still waiting: the one more try asks once, and is held again.
    expect(client.retryHeld()).toBe(true);
    expect((await client.list(must(agent, "the Agent"), { source: "memory" })).ok).toBe(false);
    expect(asks(host)).toBe(2);
    // The person said yes in Requests since; coming back again gives no further automatic try.
    rule = undefined;
    expect(client.retryHeld()).toBe(false);
    expect(await client.list(must(agent, "the Agent"), { source: "memory" })).toEqual({ ok: false, reason: "held" });
    expect(asks(host)).toBe(2);
    // Refresh is the person's own press: it asks.
    client.refresh({ held: true });
    expect((await client.list(must(agent, "the Agent"), { source: "memory" })).ok).toBe(true);
    expect(asks(host)).toBe(3);
  });
});
