// "Open them all" from a note's sources (browser.tabs.sources.v1): one group in the background, no page twice, and only for the person.
import { describe, expect, it } from "vitest";
import { openSources, readSourcePages } from "./core/noteSources";
import { KV, type Tab, type TabsState } from "./core/types";
import worker from "./worker";

type Run = (input: unknown, ctx: unknown) => Promise<{ opened: number; already: number; group: string | null }>;
const open = worker["browser.tabs.sources.v1"] as unknown as Run;
const NOTES = { actor: { kind: "app", appId: "dev.mini.notes" } };
const tab = (id: string, o: Partial<Tab> = {}): Tab => ({ id, url: `https://${id}.example/`, title: id, group: null, pinned: false, private: false, agent: false, lastActive: 1, ...o });
const state = (tabs: Tab[], groups: TabsState["groups"] = []): TabsState => ({ tabs, groups, activeId: tabs[0]?.id ?? null, rev: 1 });
function host(first?: TabsState, who: object = NOTES) {
  const kv = new Map<string, unknown>(first ? [[KV.tabs, first]] : []), rows: string[] = [];
  return { ...who, rows, tabs: () => kv.get(KV.tabs) as TabsState, cap: async (c: string, op: string, a: { key: string; replacement: { value: unknown }; entries: { id: string }[] }) => {
    if (c === "shell.sidebar") { if (op === "upsert") rows.push(...a.entries.map((e) => e.id)); return { entries: [] }; }
    if (op === "get") return { value: kv.get(a.key) ?? null };
    kv.set(a.key, a.replacement.value); return { swapped: true };
  } };
}
const pages = (...names: string[]) => names.map((n) => ({ url: `https://${n}.example/`, title: n }));

describe("browser.tabs.sources.v1", () => {
  it("opens the pages asleep in one group named after the note, behind the tab in front", async () => {
    const h = host(state([tab("mine")]));
    expect(await open({ name: "Harbour notes", pages: pages("a", "b", "a") }, h)).toEqual({ opened: 2, already: 0, group: "Harbour notes" });
    const s = h.tabs(), g = s.groups[0];
    expect(s.tabs.map((t) => [t.title, !!t.sleeping, t.group])).toEqual([["mine", false, null], ["a", true, g?.id], ["b", true, g?.id]]);
    expect([g?.name, s.activeId, h.rows.length]).toEqual(["Harbour notes", "mine", 2]);
  });
  it("a page that is open already gets no second tab, and the same press again goes on in the same group", async () => {
    const h = host(state([tab("a", { url: "https://a.example/#part" })]));
    expect(await open({ name: "Trip", pages: pages("a", "b", "c") }, h)).toEqual({ opened: 2, already: 1, group: "Trip" });
    expect(await open({ name: "Trip", pages: pages("a", "b", "c", "d") }, h)).toEqual({ opened: 1, already: 3, group: "Trip" });
    expect(h.tabs().groups).toHaveLength(1);
    const rev = h.tabs().rev;
    expect(await open({ name: "Trip", pages: pages("a", "d") }, h)).toEqual({ opened: 0, already: 2, group: null });
    expect(h.tabs().rev).toBe(rev);
  });
  it("one page alone makes no group", async () => {
    expect(await open({ name: "Trip", pages: pages("a") }, host())).toEqual({ opened: 1, already: 0, group: null });
  });
  it("a private tab is not counted as open or told of, and a group that follows a team's or has a private tab is not joined", () => {
    const env = { now: 5, id: (() => { let n = 0; return (p: string) => `${p}${n++}`; })() };
    const s = state([tab("a", { private: true, group: "g1" })], [{ id: "g1", name: "Trip", color: "#111", collapsed: false }]);
    const { state: next, result } = openSources(s, { name: "Trip", pages: pages("a", "b") }, env);
    expect(result).toMatchObject({ opened: 2, already: 0, group: "Trip 2" });
    expect(next.tabs.filter((t) => t.group === "g1")).toHaveLength(1);
    const team = state([tab("x", { group: "g1" })], [{ id: "g1", name: "Trip", color: "#111", collapsed: false, team: ["p"] }]);
    expect(openSources(team, { name: "Trip", pages: pages("a", "b") }, env).result.group).toBe("Trip 2");
  });
  it("only the person's press in Notes or Mini, and only pages of the web", async () => {
    for (const who of [{ actor: { kind: "agent", runId: "r" } }, { actor: { kind: "app", appId: "dev.mini.canvas" } }, { ...NOTES, task: "run_1" }, { actor: { kind: "user" }, task: "run_1" }]) {
      const h = host(undefined, who);
      await expect(open({ name: "x", pages: pages("a", "b") }, h)).rejects.toMatchObject({ code: "forbidden" });
      expect(h.tabs()).toBeUndefined();
    }
    for (const bad of [[], pages(...Array.from({ length: 21 }, (_, i) => `p${i}`)), [{ url: "javascript:alert(1)" }], [{ url: "file:///etc/passwd" }], "x"]) await expect(open({ name: "x", pages: bad }, host())).rejects.toThrow();
    expect(readSourcePages({ name: "", pages: [{ url: "https://me:pw@a.example/?token=abc#x" }] })).toEqual({ name: "Sources", pages: [{ url: expect.not.stringMatching(/pw|token|#/), title: "" }] });
  });
});
