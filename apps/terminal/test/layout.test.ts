import { describe, expect, it } from "vitest";
import {
  closePane, cycle, dividers, equalize, keepPlaces, moveTab, neighbor, pane, panes, readPlaces, readTabs, reconcile, rects, remove, replace, restoreTabs, setRatio, split, tabOf, type Tab,
} from "../src/layout";

describe("split panes", () => {
  it("splits right and down, in reading order", () => {
    let l = split(pane("a"), "a", "b", "row");
    l = split(l, "b", "c", "col");
    expect(panes(l)).toEqual(["a", "b", "c"]);
    const r = rects(l);
    expect(r.get("a")).toEqual({ x: 0, y: 0, w: 0.5, h: 1 });
    expect(r.get("b")).toEqual({ x: 0.5, y: 0, w: 0.5, h: 0.5 });
    expect(r.get("c")).toEqual({ x: 0.5, y: 0.5, w: 0.5, h: 0.5 });
  });
  it("leaves the tree alone when the target is missing", () => {
    const l = pane("a");
    expect(split(l, "zz", "b", "row")).toBe(l);
  });
  it("removing a pane gives its space to the sibling; the last pane leaves nothing", () => {
    const l = split(split(pane("a"), "a", "b", "row"), "b", "c", "col");
    expect(panes(remove(l, "b")!)).toEqual(["a", "c"]);
    expect(rects(remove(l, "b")!).get("c")).toEqual({ x: 0.5, y: 0, w: 0.5, h: 1 });
    expect(remove(pane("a"), "a")).toBeNull();
    expect(panes(replace(l, "b", "z"))).toEqual(["a", "z", "c"]);
  });
  it("dividers sit between panes and resize with clamped ratios", () => {
    const l = split(split(pane("a"), "a", "b", "row"), "b", "c", "col");
    const d = dividers(l);
    expect(d.map((x) => [x.path, x.dir, x.at])).toEqual([["", "row", 0.5], ["b", "col", 0.5]]);
    const wide = setRatio(l, "", 0.99);
    expect(rects(wide).get("a")!.w).toBeCloseTo(0.88);
    const lower = setRatio(l, "b", 0.25);
    expect(rects(lower).get("b")!.h).toBeCloseTo(0.25);
    expect(rects(equalize(lower)).get("b")!.h).toBeCloseTo(0.5);
  });
  it("finds neighbours by geometry and cycles in reading order", () => {
    const l = split(split(pane("a"), "a", "b", "row"), "b", "c", "col");
    expect(neighbor(l, "a", "right")).toBe("b");
    expect(neighbor(l, "c", "left")).toBe("a");
    expect(neighbor(l, "b", "down")).toBe("c");
    expect(neighbor(l, "c", "up")).toBe("b");
    expect(neighbor(l, "a", "left")).toBeNull();
    expect(cycle(l, "c", 1)).toBe("a");
    expect(cycle(l, "a", -1)).toBe("c");
  });
});

describe("tabs", () => {
  const t = (key: string, ...ids: string[]): Tab => ({ key, name: "", layout: ids.slice(1).reduce((l, id, i) => split(l, ids[i], id, "row"), pane(ids[0])), focus: ids[0] });

  it("reorders by drag", () => {
    const tabs = [t("1", "a"), t("2", "b"), t("3", "c")];
    expect(moveTab(tabs, 0, 2).map((x) => x.key)).toEqual(["2", "3", "1"]);
    expect(moveTab(tabs, 2, 0).map((x) => x.key)).toEqual(["3", "1", "2"]);
    expect(moveTab(tabs, 1, 1)).toBe(tabs);
  });
  it("the keyboard goes to the pane that takes the space of the closed one, not to the first of the tab", () => {
    // a | (b over c)
    const layout = split(split(pane("a"), "a", "b", "row"), "b", "c", "col"), tab = (focus: string): Tab => ({ key: "1", name: "", layout, focus });
    expect(closePane([tab("c")], "c")[0]?.focus).toBe("b");
    expect(closePane([tab("b")], "b")[0]?.focus).toBe("c");
    expect(closePane([tab("a")], "a")[0]?.focus).toBe("b");
    expect(closePane([tab("c")], "a")[0]?.focus).toBe("c");
  });
  it("a tab with one pane left no longer types into every pane, so a later split does not either", () => {
    const two: Tab = { ...t("1", "a", "b"), broadcast: true }, three: Tab = { ...t("1", "a", "b", "c"), broadcast: true };
    expect(closePane([two], "b")[0]).not.toHaveProperty("broadcast");
    expect(reconcile([two], ["a"])[0]).not.toHaveProperty("broadcast");
    expect(closePane([three], "b")[0]?.broadcast).toBe(true);
    expect(reconcile([two], ["a", "b"])[0]?.broadcast).toBe(true);
  });
  it("closing a pane moves focus; closing the last pane closes the tab", () => {
    const tabs = [t("1", "a", "b"), t("2", "c")];
    const after = closePane(tabs, "a");
    expect(after[0].focus).toBe("b");
    expect(closePane(after, "c").map((x) => x.key)).toEqual(["1"]);
    expect(tabOf(tabs, "b")?.key).toBe("1");
  });
  it("reconciles a saved arrangement with the host's sessions", () => {
    const saved = [t("1", "a", "gone"), t("2", "gone2"), t("3", "a")];
    const next = reconcile(saved, ["a", "new"]);
    expect(next.map((x) => [x.key.length > 0, panes(x.layout)])).toEqual([[true, ["a"]], [true, ["new"]]]);
    expect(next[0].focus).toBe("a");
  });
  it("on restore, a pane whose session is gone stays where it was and is named as ended (it is not dropped)", () => {
    const saved = [t("1", "a", "gone"), t("2", "gone2"), t("3", "gone")];
    const { tabs, gone } = restoreTabs(saved, ["a", "new"]);
    expect(gone).toEqual(["gone", "gone2"]);
    // Tab 1 keeps its split with the ended pane beside the live one; tab 2 keeps its only (ended) pane; "gone" is shown once;
    // a session the saved tabs never named still gets a tab of its own.
    expect(tabs.map((x) => panes(x.layout))).toEqual([["a", "gone"], ["gone2"], ["new"]]);
    expect(tabs.slice(0, 2).map((x) => x.key)).toEqual(["1", "2"]);
    expect(tabs[0]?.layout).toEqual(saved[0]?.layout);
    expect(tabs[1]?.focus).toBe("gone2");
    // Nothing gone: the same as reconcile.
    expect(restoreTabs(saved, ["a", "gone", "gone2"])).toEqual({ tabs: reconcile(saved, ["a", "gone", "gone2"]), gone: [] });
    expect(restoreTabs([], [])).toEqual({ tabs: [], gone: [] });
  });
  it("drops malformed stored tabs", () => {
    const ok = t("1", "a", "b");
    const out = readTabs([ok, { key: "x" }, { key: "y", layout: { kind: "split", dir: "diag", ratio: 0.5, a: pane("a"), b: pane("b") } }, null, "junk"]);
    expect(out).toEqual([ok]);
    expect(readTabs("nope")).toEqual([]);
  });
});

describe("places", () => {
  it("readPlaces drops malformed entries and over-long values", () => {
    const long = (n: number) => "x".repeat(n);
    expect(readPlaces({
      a: { cwd: "/work/a", name: "build" },
      b: { cwd: "/work/b" },
      c: { cwd: "/work/c", name: 7 }, // a bad name is dropped, the folder kept
      d: { cwd: "/work/d", name: long(200) },
      e: { cwd: "/work/e", name: "" },
      f: { cwd: "/work/f", extra: true },
      noCwd: { name: "x" },
      emptyCwd: { cwd: "" },
      longCwd: { cwd: long(4096) },
      numCwd: { cwd: 12 },
      nul: null,
      str: "/work",
      arr: ["/work"],
      [long(200)]: { cwd: "/work/key" },
    })).toEqual({ a: { cwd: "/work/a", name: "build" }, b: { cwd: "/work/b" }, c: { cwd: "/work/c" }, d: { cwd: "/work/d" }, e: { cwd: "/work/e" }, f: { cwd: "/work/f" } });
    expect(readPlaces({ k: { cwd: long(4095), name: long(199) } })).toEqual({ k: { cwd: long(4095), name: long(199) } });
    for (const junk of [undefined, null, "nope", 3, [{ cwd: "/x" }]]) expect(readPlaces(junk)).toEqual({});
  });

  it("keepPlaces refreshes listed sessions, keeps remembered entries for panes whose session is gone, and drops entries for panes no longer in any tab", () => {
    const prev = { live: { cwd: "/old", name: "old name" }, gone: { cwd: "/was/here", name: "server" }, closed: { cwd: "/closed" } };
    const sessions = [{ id: "live", cwd: "/now", customName: null }, { id: "fresh", cwd: "/fresh", customName: "db" }, { id: "untabbed", cwd: "/elsewhere" }];
    expect(keepPlaces(prev, sessions, ["live", "gone", "fresh"])).toEqual({
      live: { cwd: "/now" }, // the folder moved and the name was cleared
      gone: { cwd: "/was/here", name: "server" },
      fresh: { cwd: "/fresh", name: "db" },
    });
    // Nothing changed: the same value, in pane order, so a JSON compare sees no difference.
    const kept = keepPlaces(prev, sessions, ["live", "gone", "fresh"]);
    expect(JSON.stringify(keepPlaces(kept, sessions, ["live", "gone", "fresh", "live"]))).toBe(JSON.stringify(kept));
    expect(keepPlaces(prev, [], [])).toEqual({});
  });

  it("keepPlaces keeps the remembered folder for a listed session that reports none", () => {
    const prev = { a: { cwd: "/kept", name: "n" } };
    expect(keepPlaces(prev, [{ id: "a" }, { id: "b", cwd: "" }], ["a", "b"])).toEqual({ a: { cwd: "/kept", name: "n" } });
    // A pane id that is also a property every object has is not mistaken for a remembered place.
    expect(keepPlaces({}, [], ["constructor", "toString"])).toEqual({});
    const read = readPlaces(JSON.parse('{"__proto__":{"cwd":"/x"},"ok":{"cwd":"/y"}}'));
    expect(Object.keys(read)).toEqual(["ok"]);
    expect(Object.getPrototypeOf(read)).toBe(Object.prototype);
    const kept = keepPlaces({}, [{ id: "__proto__", cwd: "/x" }], ["__proto__"]);
    expect(Object.keys(kept)).toEqual([]);
    expect(Object.getPrototypeOf(kept)).toBe(Object.prototype);
  });
});

