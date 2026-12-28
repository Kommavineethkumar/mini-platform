// What Mini's Agent can do with the finished apps of Builder's gallery (src/core/ready/use.ts): find one, and make an app from it.
import { createTestHost } from "@mini/sdk/testing";
import { checkLauncherScreen, type LauncherItem } from "@mini/types/launcher";
import { describe, expect, it } from "vitest";
import { readStyle } from "../src/core/app/look";
import { type KvLike, Store } from "../src/core/persist";
import { makeReady, READY, READY_SAY, READY_SAY_EMPTY, readyFrom } from "../src/core/ready";
import { findStarters, MAX_FOUND, type StartersFindOutput, type StarterUseOutput, useStarter } from "../src/core/ready/use";
import { openStarters, STARTERS_KEY } from "../src/core/starters";
import worker from "../src/worker";
import { PROJECTS_KEY } from "../src/widgets";

const memory = () => {
  const kept = new Map<string, unknown>();
  const kv: KvLike = { get: async (k) => structuredClone(kept.get(k) ?? null), set: async (k, v) => { kept.set(k, structuredClone(v)); } };
  return { kept, kv };
};
/** Keeps a starter of the person's own, made from a ready-made app. */
async function keepOwn(kv: KvLike, name: string, about = "", at = 1) {
  const { html, header, plan } = await makeReady("stock");
  return openStarters(kv, () => at, () => `s${at}`).keep({ html: `${html}<!-- mine -->`, header: { ...header, name }, plan }, { about });
}
const refused = (p: Promise<unknown>, words: string) => expect(p).rejects.toMatchObject({ code: "invalid_input", message: expect.stringContaining(words) });

describe("finding one", () => {
  it("gives the person's own first, and how many more there are", async () => {
    const { kv } = memory();
    await keepOwn(kv, "Pantry", "Stock at home", 5);
    const all = await findStarters(kv, undefined);
    expect(all.starters).toHaveLength(MAX_FOUND);
    expect(all.more).toBe(READY.length + 1 - MAX_FOUND);
    expect(all.starters[0]).toMatchObject({ starterId: "own:s5:5", name: "Pantry", group: "Yours", about: "Stock at home" });
    const stock = await findStarters(kv, { find: " an app for my stock " });
    expect(stock.starters.map((s) => s.starterId)).toEqual(["own:s5:5", "stock", "branches"]);
    expect(stock.starters[1]).toEqual({ starterId: "stock", name: "Shop stock", group: "Customers and sales", about: "A stock list for my shop.", has: READY.find((r) => r.id === "stock")?.has });
    expect(stock).not.toHaveProperty("note");
    expect(await findStarters(kv, { find: "zebra" })).toEqual({ starters: [], more: 0 });
  });
  it("still gives the ready-made ones when the list of their own cannot be read, and says so", async () => {
    const { kept, kv } = memory();
    kept.set(STARTERS_KEY, "something newer");
    const got = await findStarters(kv, { find: "stock" });
    expect(got.starters.map((s) => s.starterId)).toEqual(["stock", "branches"]);
    expect(got.note).toContain("could not be read");
    expect(kept.get(STARTERS_KEY)).toBe("something newer");
  });
});

describe("making an app from one", () => {
  it("keeps a ready-made one as version 1, and Builder opens on it", async () => {
    const { kv } = memory(), got = await useStarter(kv, { starter: "stock" });
    expect(got.name).toBe("Shop stock");
    expect(got.next).toContain("under Your apps");
    expect(got.next).toContain("not in their Mini until they press Publish");
    const d = await new Store(kv).open(), ready = await makeReady("stock");
    expect(d).toMatchObject({ projectId: got.draftId, name: "Shop stock" });
    expect(d.app).toMatchObject({ html: ready.html, header: ready.header, head: 0 });
    expect(d.app?.turns).toEqual([expect.objectContaining({ ask: "Use the ready-made shop stock", say: READY_SAY, status: "done", mine: true, plan: ready.plan.trim() })]);
    expect(readyFrom(d.app?.turns ?? [])?.id).toBe("stock");
    expect(d.sent ?? []).toEqual([]);
    expect((await new Store(kv).projects()).map((p) => [p.id, p.name])).toEqual([[got.draftId, "Shop stock"]]);
  });
  it("makes a tool as well, and takes a ready-made one by its name", async () => {
    const { kv } = memory(), wheel = READY.find((r) => r.id === "wheel");
    expect((await useStarter(kv, { starter: wheel?.name.toUpperCase() ?? "" })).name).toBe(wheel?.name);
  });
  it("makes one from a starter of the person's own, by its id or its name", async () => {
    const { kv } = memory();
    await keepOwn(kv, "Pantry", "Food", 5);
    const got = await useStarter(kv, { starter: "own:s5:5" }), d = await new Store(kv).project(got.draftId);
    expect(d.app?.html).toContain("<!-- mine -->");
    expect(d.app?.turns[0]?.ask).toBe("Start from my starter Pantry");
    // Kept again since it was found: the id has another time, and is still that starter.
    expect((await useStarter(kv, { starter: "own:s5:4" })).name).toBe("Pantry 2");
    expect((await useStarter(kv, { starter: "pantry" })).name).toBe("Pantry 3");
    expect(await openStarters(kv).rows()).toHaveLength(1);
  });
  it("gives it the name, the colour and the empty start that were asked for", async () => {
    const { kv } = memory();
    const got = await useStarter(kv, { starter: "stock", name: "  Our   shelves ", colour: "#0d7c74", empty: true });
    const d = await new Store(kv).project(got.draftId), html = d.app?.html ?? "";
    expect([got.name, d.name, d.app?.header.name]).toEqual(["Our shelves", "Our shelves", "Our shelves"]);
    expect(html).toContain("<h1>Our shelves</h1>");
    expect(readStyle(html)?.accent).toBe("#0d7c74");
    expect(html).not.toContain("// ---- Examples -");
    expect(d.app?.turns[0]).toMatchObject({ ask: "Use the ready-made shop stock", say: READY_SAY_EMPTY });
  });
  it("gives it another name when one of their apps has it", async () => {
    const { kv } = memory();
    await useStarter(kv, { starter: "stock", name: "Shelves" });
    const got = await useStarter(kv, { starter: "tracker", name: "shelves" });
    expect(got.name).toBe("shelves 2");
    expect((await new Store(kv).project(got.draftId)).app?.html).toContain("<h1>shelves 2</h1>");
    expect(await new Store(kv).projects()).toHaveLength(2);
  });
  it("refuses in plain words what it cannot use, and keeps nothing", async () => {
    const { kept, kv } = memory();
    await refused(useStarter(kv, undefined), "Say which starter");
    await refused(useStarter(kv, { starter: "zebra" }), 'no starter called "zebra"');
    await refused(useStarter(kv, { starter: "own:gone:1" }), "no starter called");
    await refused(useStarter(kv, { starter: "stock", colour: "teal" }), "#0d7c74");
    await keepOwn(kv, "Shop stock", "", 5);
    await refused(useStarter(kv, { starter: "shop stock" }), "There are 2 starters");
    expect(kept.has(PROJECTS_KEY)).toBe(false);
    expect((await useStarter(kv, { starter: "stock" })).name).toBe("Shop stock");
  });
  it("refuses a colour where the page has none to change", async () => {
    const { kv } = memory(), { header } = await makeReady("stock");
    await openStarters(kv, () => 1, () => "plain").keep({ html: "<!doctype html><html><head><title>Plain</title></head><body><h1>Plain</h1></body></html>", header: { ...header, name: "Plain" }, plan: "" }, { about: "" });
    await refused(useStarter(kv, { starter: "Plain", colour: "#0d7c74" }), "Leave colour out");
    expect((await useStarter(kv, { starter: "Plain" })).name).toBe("Plain");
  });
  it("never writes over a list it cannot read", async () => {
    const { kept, kv } = memory();
    kept.set(PROJECTS_KEY, "something newer");
    await expect(useStarter(kv, { starter: "stock" })).rejects.toMatchObject({ code: "conflict" });
    expect([...kept.entries()]).toEqual([[PROJECTS_KEY, "something newer"]]);
    kept.clear(); kept.set(STARTERS_KEY, "something newer");
    await expect(useStarter(kv, { starter: "Shop stock" })).rejects.toMatchObject({ code: "conflict" });
    expect([...kept.keys()]).toEqual([STARTERS_KEY]);
    expect((await useStarter(kv, { starter: "stock" })).name).toBe("Shop stock");
    expect(kept.get(STARTERS_KEY)).toBe("something newer");
  });
});

describe("in Builder's worker", () => {
  it("finds one, makes the app, and has the person's own starters in the command bar", async () => {
    const values: Record<string, unknown> = {};
    await keepOwn({ get: async (k) => values[k], set: async (k, v) => { values[k] = structuredClone(v); } }, "Pantry", "Stock at home", 5);
    const host = createTestHost({ kv: values });
    const { starters } = await host.run<StartersFindOutput>(worker, "builder.starters.find.v1", { find: "stock" });
    expect(starters.map((s) => s.name)).toEqual(["Pantry", "Shop stock", "Branch stock"]);
    expect((await host.run<StarterUseOutput>(worker, "builder.starter.use.v1", { starter: starters[1].starterId })).name).toBe("Shop stock");
    const screen = await host.run<{ items: LauncherItem[] }>(worker, "builder.launcher.make.v1", {});
    expect(checkLauncherScreen(screen)).toBeNull();
    expect(screen.items.slice(0, 2).map((i) => i.title)).toEqual(["Describe your own app", "Pantry"]);
    const found = await host.run<{ items: LauncherItem[] }>(worker, "builder.launcher.apps.v1", { query: "stock" });
    expect(found.items.map((i) => i.title)).toEqual(["Shop stock", "Pantry", "Shop stock", "Branch stock"]);
  });
  it("still shows the ready-made ones in the command bar when the starters cannot be read", async () => {
    const host = createTestHost({ kv: { [STARTERS_KEY]: "something newer" } });
    const screen = await host.run<{ items: LauncherItem[] }>(worker, "builder.launcher.make.v1", {});
    expect(screen.items).toHaveLength(READY.length + 1);
  });
});
