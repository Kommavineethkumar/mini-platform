// The sources rail's model (shelf/model.ts) and the client's item call: the view param, Notes' own groupings and each
// app's sources, grouping a private source's rows, and the words for a source that gave nothing.
import { describe, expect, it } from "vitest";
import type { KeptItem, KeptProvider } from "@mini/sdk/kept";
import { badgeFilters, findKept, groupByScope, railGroups, reasonWords, shelfItemParam, shelfParam } from "../src/shelf/model";
import { pageOf, SHELF_PAGE, SHELF_PAGE_GROUPED } from "../src/shelf/useShelf";
import { clientFor, replying } from "./kept-contract";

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
    expect(g[4]!.entries[0]!.icon).toBe("box");
    expect(findKept(g, { appId: "dev.mini.agent", source: "memory" })?.label).toBe("Memory");
    expect(findKept(g, { appId: "dev.mini.agent", source: "nope" })).toBeUndefined();
    expect(findKept(g, null)).toBeUndefined();
  });
  it("an app that did not answer, or named no source, has no entry; a kind in use is offered even with none", () => {
    const g = railGroups([], "transcript", [{ provider: agentP, sources: null }, { provider: browserP, sources: [] }]);
    expect(g.map((x) => x.id)).toEqual(["all", "written", "captured"]);
    expect(g[2]!.entries.map((e) => e.label)).toEqual(["Clips", "Transcripts"]);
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
    expect(await client.item(p!, "memory", "m_1")).toEqual({ ok: true, value: ITEM });
    expect(host.calls.at(-1)).toEqual({ action: "agent.kept.item.v1", input: { source: "memory", id: "m_1" } });
    // an answer about another row than the one asked is no row
    expect(await client.item(p!, "memory", "m_2")).toEqual({ ok: true, value: { item: null } });
  });
  it("an app without the action is absent; a rule that asks holds it; nonsense is malformed", async () => {
    const plain = clientFor([replying({ appId: "dev.mini.browser", appName: "Browser", ns: "browser" }, { list: { sources: [], items: [] } })]);
    expect(await plain.client.item((await plain.client.providers())[0]!, "bookmarks", "b_1")).toEqual({ ok: false, reason: "absent" });
    const held = clientFor([replying({ appId: "dev.mini.agent", appName: "Agent", ns: "agent" }, { list: { sources: [], items: [] }, item: ITEM }, { rule: "ask" })]);
    expect(await held.client.item((await held.client.providers())[0]!, "memory", "m_1")).toEqual({ ok: false, reason: "held" });
    const bad = clientFor([replying({ appId: "dev.mini.agent", appName: "Agent", ns: "agent" }, { list: { sources: [], items: [] }, item: "nonsense" })]);
    expect(await bad.client.item((await bad.client.providers())[0]!, "memory", "m_1")).toEqual({ ok: false, reason: "malformed" });
  });
});
