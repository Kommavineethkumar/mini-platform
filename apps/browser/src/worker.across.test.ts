// The worker's side of moving tabs between workspaces: who may, and that a saved list loses nothing (browser.tabs.receive.v1 and its Undo).
import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { ACROSS_MAX, type AcrossReceipt } from "./core/across";
import { KV, type Tab, type TabsState } from "./core/types";
import worker from "./worker";

/** What the host is asked, whatever the capability. */
interface Args { key: string; value: unknown; expected: { present: boolean; value?: unknown }; replacement: { value: unknown }; entries: { id: string; title: string }[]; ids: string[] }
type Run = (input: unknown, ctx: unknown) => Promise<unknown>;
const receive = worker["browser.tabs.receive.v1"] as unknown as Run;
const undo = worker["browser.tabs.receive.undo.v1"] as unknown as Run;
const person = { actor: { kind: "user" } };
const clone = <T,>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

/** A workspace's Browser storage, and its rows in the sidebar. `beforeSwap` runs once, right before the first write lands: another view's save. */
function host(initial: Record<string, unknown> = {}, who: object = person, beforeSwap?: (kv: Map<string, unknown>) => void) {
  const kv = new Map<string, unknown>(Object.entries(clone(initial)));
  const rows = new Map<string, { id: string; title: string }>();
  const wrote: string[] = [];
  let first = beforeSwap;
  return {
    ...who, kv, rows, wrote,
    cap: async (capability: string, op: string, args: Args): Promise<unknown> => {
      if (capability === "shell.sidebar") {
        if (op === "list") return { entries: [...rows.values()] };
        if (op === "upsert") for (const e of args.entries) rows.set(e.id, e);
        if (op === "remove") for (const id of args.ids) rows.delete(id);
        return {};
      }
      expect(capability).toBe("storage.kv");
      if (op === "get") return { value: clone(kv.get(args.key)) ?? null };
      if (op === "set") { kv.set(args.key, clone(args.value)); return {}; }
      if (op === "delete") { kv.delete(args.key); return {}; }
      if (op !== "compareExchange") throw new Error(`unexpected op ${op}`);
      const go = first; first = undefined; go?.(kv);
      if (JSON.stringify(kv.get(args.key)) !== JSON.stringify(args.expected.present ? args.expected.value : undefined)) return { swapped: false };
      kv.set(args.key, clone(args.replacement.value)); wrote.push(args.key);
      return { swapped: true };
    },
  };
}
const tab = (id: string, o: Partial<Tab> = {}): Tab => ({ id, url: `https://${id}.example/`, title: id, group: null, pinned: false, private: false, agent: false, lastActive: 1, ...o });
const list = (tabs: Tab[], o: Partial<TabsState> & { shards?: number } = {}) => ({ tabs, groups: [], activeId: tabs[0]?.id ?? null, rev: 1, ...o });
const saved = (h: { kv: Map<string, unknown> }, key: string = KV.tabs) => h.kv.get(key) as TabsState & { shards?: number };
const two = { tabs: [{ url: "https://one.example/", title: "One" }, { url: "https://two.example/", title: "Two", group: { name: "Trip", color: "#c2477d" } }] };

describe("browser.tabs.receive.v1", () => {
  it("adds the tabs in one write, and lists them in the sidebar for when no Browser view is open", async () => {
    const h = host({ [KV.tabs]: list([tab("mine")]) });
    const r = await receive(two, h) as AcrossReceipt;
    expect(h.wrote).toEqual([KV.tabs]);
    expect(saved(h).tabs.map((t) => [t.title, !!t.sleeping])).toEqual([["mine", false], ["One", true], ["Two", true]]);
    expect(saved(h).activeId).toBe("mine");
    expect([...h.rows.keys()]).toEqual(r.added.map((t) => t.id));
  });
  it("starts a list where the Browser was never opened", async () => {
    const h = host();
    await receive(two, h);
    expect(saved(h).tabs).toHaveLength(2);
    expect(saved(h).activeId).toBeNull();
  });
  it("keeps every tab of a list saved in several parts, and that it is one", async () => {
    const parts = { [KV.tabs]: list([tab("r1"), tab("r2")], { shards: 2 }), [`${KV.tabs}.shard.1`]: list([tab("s1")]), [`${KV.tabs}.shard.2`]: list([tab("s2")]) };
    const h = host(parts), all = () => { const root = saved(h) as TabsState & { parts: string[] }; return [root, ...root.parts.map((k) => saved(h, k))].map((x) => x.tabs.map((t) => t.title)); };
    const r = await receive(two, h) as AcrossReceipt;
    expect(all()).toEqual([["r1", "r2"], ["s1"], ["s2", "One", "Two"]]);
    expect(saved(h, `${KV.tabs}.shard.1`)).toEqual(parts[`${KV.tabs}.shard.1`]);
    expect(h.kv.has(`${KV.tabs}.shard.2`)).toBe(false);
    // The undo too; the group made for it stays, as a tab of it could be in a part that was not read.
    expect(await undo(r, h)).toEqual({ removed: [0, 1], kept: [], gone: [] });
    expect(all()).toEqual([["r1", "r2"], ["s1"], ["s2"]]);
    expect(saved(h).shards).toBe(2);
    expect(saved(h).groups.map((g) => g.name)).toEqual(["Trip"]);
  });
  it("adds to what another view saved meanwhile, never over it", async () => {
    const h = host({ [KV.tabs]: list([tab("mine")]) }, person, (kv) => { kv.set(KV.tabs, list([tab("mine"), tab("just-opened")], { rev: 2 })); });
    await receive(two, h);
    expect(saved(h).tabs.map((t) => t.title)).toEqual(["mine", "just-opened", "One", "Two"]);
  });
  it("adds a project's tab only with that very profile here, and nothing when the profiles can't be read", async () => {
    const ask = { tabs: [{ url: "https://one.example/", title: "One", profile: { key: "acme-1", projectId: "prj_acme" } }] };
    const acme = { key: "acme-1", projectId: "prj_acme", name: "Acme", createdAt: 1 };
    const has = host({ [KV.profiles]: [acme] });
    await receive(ask, has);
    expect(saved(has).tabs[0]?.profile).toBe("project-acme-1");
    for (const profiles of [undefined, [{ ...acme, projectId: "prj_other" }], "damaged"]) {
      const h = host(profiles === undefined ? {} : { [KV.profiles]: profiles });
      expect(await receive(ask, h)).toEqual({ added: [], stays: [{ index: 0, why: "profile" }], groups: [] });
      expect(h.wrote).toEqual([]);
    }
    const broken = host();
    const cap = broken.cap;
    broken.cap = async (c, op, args) => { if (args?.key === KV.profiles) throw new Error("storage is away"); return cap(c, op, args); };
    await expect(receive(ask, broken)).rejects.toThrow("storage is away");
    expect(broken.wrote).toEqual([]);
  });
  it("refuses a wrong request whole", async () => {
    const h = host();
    for (const bad of [undefined, {}, { tabs: [] }, { tabs: [...two.tabs, { url: "https://a.example/?token=1", title: "" }] }, { tabs: Array.from({ length: ACROSS_MAX + 1 }, () => two.tabs[0]) }]) {
      await expect(receive(bad, h)).rejects.toMatchObject({ code: "invalid_input" });
    }
    await expect(undo({ added: "x" }, h)).rejects.toMatchObject({ code: "invalid_input" });
    expect(h.wrote).toEqual([]);
  });
});

describe("who may", () => {
  const others: [string, object][] = [
    ["the Browser itself", { actor: { kind: "app", appId: "dev.mini.browser" } }], ["another app", { actor: { kind: "app", appId: "dev.mini.notes" } }],
    ["the Agent or a bot", { actor: { kind: "agent", appId: "dev.mini.agent" } }], ["a guest agent", { actor: { kind: "external" } }],
    ["a background call", { actor: { kind: "system" } }], ["a run that speaks as the person", { ...person, task: "run_1" }], ["nobody named", {}],
  ];
  it.each(others)("refuses %s, and touches nothing", async (_who, ctx) => {
    const h = host({ [KV.tabs]: list([tab("mine")]) }, ctx);
    await expect(receive(two, h)).rejects.toMatchObject({ code: "forbidden" });
    await expect(undo({ added: [], groups: [] }, h)).rejects.toMatchObject({ code: "forbidden" });
    expect(h.wrote).toEqual([]);
    expect(h.rows.size).toBe(0);
  });
});

describe("browser.tabs.receive.undo.v1", () => {
  it("takes them out of the list and the sidebar, but for one that was used", async () => {
    const h = host({ [KV.tabs]: list([tab("mine")]) });
    const r = await receive(two, h) as AcrossReceipt;
    const s = saved(h), used = r.added[0]?.id;
    h.kv.set(KV.tabs, { ...s, tabs: s.tabs.map((t) => (t.id === used ? { ...t, sleeping: false, lastActive: t.lastActive + 5 } : t)) });
    expect(await undo(r, h)).toEqual({ removed: [1], kept: [0], gone: [] });
    expect(saved(h).tabs.map((t) => t.title)).toEqual(["mine", "One"]);
    expect(saved(h).groups).toEqual([]);
    expect([...h.rows.keys()]).toEqual([used]);
  });
});

it("the manifest says they are the person's, with the number of tabs the code takes", () => {
  const by = (id: string) => manifest.actions.find((a) => a.id === id) as unknown as { sideEffect: string; handler: string; description: string; input: { properties: { tabs?: { maxItems: number }; added?: { maxItems: number } } } };
  expect(by("browser.tabs.receive.v1")).toMatchObject({ sideEffect: "local", handler: "worker" });
  expect(by("browser.tabs.receive.undo.v1")).toMatchObject({ sideEffect: "destructive", handler: "worker" });
  for (const id of ["browser.tabs.receive.v1", "browser.tabs.receive.undo.v1"]) expect(by(id).description).toContain("Only the person can do this");
  expect(by("browser.tabs.receive.v1").input.properties.tabs?.maxItems).toBe(ACROSS_MAX);
  expect(by("browser.tabs.receive.undo.v1").input.properties.added?.maxItems).toBe(ACROSS_MAX);
});

describe("a long tab list, saved in parts", () => {
  const agent = { actor: { kind: "agent", appId: "dev.mini.agent" } };
  const groups = [{ id: "g1", name: "Trip", color: "#1f5fd0", collapsed: false }, { id: "g2", name: "Work", color: "#c2477d", collapsed: false }];
  const parts = () => ({ [KV.tabs]: list([tab("r1"), tab("r2", { group: "g1" })], { shards: 1, groups }), [`${KV.tabs}.shard.1`]: list([tab("s1", { group: "g2" })]) });

  it("is listed whole", async () => {
    const out = await (worker["browser.tabs.list.v1"] as unknown as Run)({}, host(parts(), agent)) as { tabs: { id: string; group: string | null }[] };
    expect(out.tabs.map((t) => [t.id, t.group])).toEqual([["r1", null], ["r2", "Trip"], ["s1", "Work"]]);
  });

  it("keeps a group whose tabs are in another part when the agent files a tab", async () => {
    const h = host(parts(), agent);
    await (worker["browser.tabs.group.v1"] as unknown as Run)({ groups: [{ name: "Reading", tabIds: ["r1"] }] }, h);
    expect(saved(h).groups.map((g) => g.name)).toEqual(["Trip", "Work", "Reading"]);
  });
});
