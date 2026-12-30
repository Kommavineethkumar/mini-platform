// Two Terminals on screen over the same sessions and one stored arrangement: what either of them was given is there when Mini opens again.
import { describe, expect, it } from "vitest";
import { type Arranged, KeptLayout, mergeLayout } from "../src/keptLayout";
import { type Layout, pane, panes, type Tab } from "../src/layout";

const tab = (key: string, layout: Layout | string, more: Partial<Tab> = {}): Tab => { const l = typeof layout === "string" ? pane(layout) : layout; return { key, name: "", layout: l, focus: panes(l)[0], ...more }; };
const beside = (a: string, b: string): Layout => ({ kind: "split", dir: "row", ratio: 0.5, a: pane(a), b: pane(b) });
const desk = (tabs: Tab[], more: Partial<Arranged> = {}): Arranged => ({ tabs, active: tabs[0]?.key ?? null, schemes: {}, places: {}, runs: {}, ...more });
const says = (a: Arranged): string[] => a.tabs.map((t) => `${t.name || "-"}:${panes(t.layout).join("+")}`);

function store(at?: unknown) {
  const kv = { value: at as unknown, writes: 0, before: undefined as (() => void) | undefined };
  const text = (v: unknown) => JSON.stringify(v);
  const get = async () => structuredClone(kv.value), set = async (_: string, v: unknown) => { kv.writes++; kv.value = structuredClone(v); };
  return { kv, get, set, compareExchange: async (_: string, was: unknown, v: unknown) => { const b = kv.before; kv.before = undefined; b?.(); if (text(was) !== text(kv.value)) return false; await set("", v); return true; } };
}
const view = (s: ReturnType<typeof store>) => { const k = new KeptLayout(s, "layout/v1", (raw) => (raw ?? {}) as Arranged["runs"]); k.loaded(structuredClone(s.kv.value)); return k; };
const kept = (s: ReturnType<typeof store>) => s.kv.value as Arranged;

describe("the arrangement of two Terminals", () => {
  const start = desk([tab("1", "a"), tab("2", "b"), tab("3", "c")]);

  it("keeps the names, splits and colours both of them were given", async () => {
    const s = store(start), one = view(s), two = view(s);
    await one.save(desk([tab("1", "a", { name: "Build" }), tab("2", beside("b", "c"))], { schemes: { a: "dusk" } }));
    await two.save(desk([tab("1", "a"), tab("2", "b"), tab("3", "c", { name: "Logs" })], { schemes: { b: "paper" }, active: "3" }));
    expect(says(kept(s))).toEqual(["Build:a", "Logs:b+c"]);
    expect([kept(s).schemes, kept(s).active]).toEqual([{ a: "dusk", b: "paper" }, "2"]);
    // And again, now that each knows only its own: nothing of the other's goes.
    await one.save(desk([tab("1", "a", { name: "Tests" }), tab("2", beside("b", "c"))], { schemes: { a: "dusk" } }));
    expect(says(kept(s))).toEqual(["Tests:a", "Logs:b+c"]);
  });

  it("keeps a tab whose shell is gone, a new one, and lets a closed one go for good", async () => {
    const s = store(start), one = view(s), two = view(s);
    await one.save(desk([tab("1", "a"), tab("2", "b"), tab("3", "c"), tab("x", "new", { name: "Mine" })], { places: { new: { cwd: "/w" } } }));
    // The other one found the session by itself, and gave it a tab of its own.
    await two.save(desk([tab("1", "a"), tab("3", "c"), tab("y", "new"), tab("z", "z")]));
    expect(says(kept(s))).toEqual(["-:a", "-:c", "Mine:new", "-:z"]);
    expect(kept(s).places).toEqual({ new: { cwd: "/w" } });
    await one.save(desk([tab("3", "c"), tab("1", "a"), tab("x", "new", { name: "Mine" })]));
    expect(says(kept(s)).slice(0, 2)).toEqual(["-:c", "-:a"]);
  });

  it("is written whole where there is one Terminal, and after the last change as the page goes", async () => {
    const s = store(start), one = view(s), mine = desk([tab("3", "c"), tab("9", beside("a", "b"))]);
    await one.save(mine);
    expect(kept(s)).toEqual(mine);
    const two = view(s);
    await two.save(desk([tab("3", "c", { name: "Logs" }), tab("9", beside("a", "b"))]));
    one.heard();
    await new Promise((r) => setTimeout(r));
    void one.save(desk([tab("3", "c"), tab("9", beside("a", "b"), { name: "Work" })]), true);
    expect(says(kept(s))).toEqual(["Logs:c", "Work:a+b"]);
  });

  it("puts a change on what was written in that very moment", async () => {
    const s = store(start), one = view(s);
    s.kv.before = () => { s.kv.value = desk([tab("1", "a"), tab("2", "b", { name: "Theirs" }), tab("3", "c")]); };
    await one.save(desk([tab("1", "a", { name: "Mine" }), tab("2", "b"), tab("3", "c")]));
    expect(says(kept(s))).toEqual(["Mine:a", "Theirs:b", "-:c"]);
  });

  it("never has a pane twice, and loses none that either still has, whatever both do", () => {
    let seed = 7;
    const pick = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
    const change = (d: Arranged, n: number, who: string): Arranged => {
      let tabs = structuredClone(d.tabs);
      for (let i = 0; i < n; i++) {
        const at = pick(tabs.length || 1), t = tabs[at], what = pick(5);
        if (!t) break;
        if (what === 0) t.name = `${who}${i}`;
        else if (what === 1) tabs = tabs.filter((x) => x !== t);
        else if (what === 2) tabs.push(tab(`${who}${seed}`, `${who}-${seed}`));
        else if (what === 3) tabs.reverse();
        else { const o = tabs[pick(tabs.length)]; if (o !== t) { t.layout = { kind: "split", dir: "row", ratio: 0.5, a: t.layout, b: o.layout }; tabs = tabs.filter((x) => x !== o); } }
      }
      return desk(tabs);
    };
    const ids = (d: Arranged) => d.tabs.flatMap((t) => panes(t.layout));
    for (let round = 0; round < 400; round++) {
      const was = desk(["a", "b", "c", "d", "e"].map((id) => tab(`k${id}`, id))), mine = change(was, 3, "m"), theirs = change(was, 3, "t"), out = mergeLayout(was, mine, theirs), all = ids(out);
      expect(new Set(all).size).toBe(all.length);
      expect(new Set(out.tabs.map((t) => t.key)).size).toBe(out.tabs.length);
      // One closed here is gone; one closed there too, unless its tab was changed here meanwhile.
      const closed = (d: Arranged) => ids(was).filter((id) => !ids(d).includes(id)), here = new Set(closed(mine)), there = new Set(closed(theirs));
      for (const id of new Set([...ids(mine), ...ids(theirs)])) if (here.has(id)) expect(all).not.toContain(id); else if (!there.has(id)) expect(all).toContain(id);
      for (const t of out.tabs) expect(panes(t.layout)).toContain(t.focus);
      expect(out.tabs.some((t) => t.key === out.active) || !out.tabs.length).toBe(true);
    }
  });
});
