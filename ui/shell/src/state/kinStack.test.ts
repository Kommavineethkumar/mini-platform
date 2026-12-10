// @vitest-environment happy-dom
// Kin (ROOMS-SPEC.md 3.8 `kinStack`): what "Make a stack" on a pulled thread gathers. Up to 3 steps back and 12 straight on;
// Browser tabs only, never private, pinned, grouped or an agent's; another app's rows and private ones stay where they are.
import { describe, expect, it } from "vitest";
import { KIN_STACK_MAX, kinStack, kinStackPlan, stackableTab } from "./kinStack";
import { kinGraph } from "./rooms";
import { keyOf, type SbEntry } from "./sidebarModel";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const B = "dev.mini.browser";
const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id, kind: "tab", title: `Page ${id}`, openedAt: 1000, ...extra });
const opened = (id: string, at = 1000) => ({ from: [{ rel: "opened" as const, id }], openedAt: at });
const K = (id: string, appId = B) => keyOf({ appId, id });
const planOf = (rows: SbEntry[], id: string) => kinStackPlan(must(rows.find((e) => e.id === id), `row ${id}`), kinGraph(rows, []).thread(K(id)));

describe("kinStack", () => {
  it("gathers the thread from where it started, the row, then what came straight from it", () => {
    const rows = [tab("a"), tab("b", opened("a")), tab("c", opened("b")), tab("d", opened("c", 2000)), tab("e", opened("c", 3000)), tab("f", opened("d"))];
    const p = must(planOf(rows, "c"), "plan");
    expect(p.anchor.id).toBe("a");
    // f is two steps on from c: not gathered.
    expect(p.tabs.map((t) => t.id)).toEqual(["a", "b", "c", "e", "d"]);
    expect(p.left).toBe(0);
    expect(kinStack(rows, [], K("c"))).toEqual(["a", "b", "c", "e", "d"].map((x) => K(x)));
  });

  it("gathers a tab copy (`forked`) with the tab it copied, like an opened one", () => {
    const rows = [tab("a"), tab("b", { from: [{ rel: "forked", id: "a" }], openedAt: 2000 }), tab("c", opened("b", 3000))];
    const p = must(planOf(rows, "b"), "plan");
    expect(p.anchor.id).toBe("a");
    expect(p.tabs.map((t) => t.id)).toEqual(["a", "b", "c"]);
  });

  it("reaches at most 3 steps back", () => {
    const rows = [tab("a"), tab("b", opened("a")), tab("c", opened("b")), tab("d", opened("c")), tab("e", opened("d"))];
    expect(must(planOf(rows, "e"), "plan").tabs.map((t) => t.id)).toEqual(["b", "c", "d", "e"]);
  });

  it("leaves out notes, private, pinned, grouped and agent tabs, and counts what stays", () => {
    const rows: SbEntry[] = [
      tab("a"),
      tab("b", opened("a")),
      tab("p", { ...opened("a"), private: true }),
      tab("pin", { ...opened("a"), pinned: true }),
      tab("g", { ...opened("a"), group: { id: "g1", title: "Mine" } }),
      tab("ag", { ...opened("a"), state: { agent: true } }),
      { appId: "notes", id: "n1", kind: "item", title: "Queue notes", from: [{ rel: "cites", id: "a", appId: B }], openedAt: 1000 },
    ];
    const p = must(planOf(rows, "a"), "plan");
    expect(p.tabs.map((t) => t.id)).toEqual(["a", "b"]);
    // The private tab is not a relative at all (kinGraph drops it); the rest stay where they are.
    expect(p.left).toBe(4);
    for (const id of ["p", "pin", "g", "ag"]) expect(stackableTab(rows.find((e) => e.id === id))).toBe(false);
  });

  it("can start from a note whose relatives are tabs, and offers nothing with fewer than two tabs", () => {
    const note: SbEntry = { appId: "notes", id: "n1", kind: "item", title: "Queue notes", from: [{ rel: "cites", id: "a", appId: B }], openedAt: 1000 };
    expect(planOf([tab("a"), tab("b", opened("a")), note], "n1")).toBeNull(); // only a is a direct relative of the note
    expect(must(planOf([tab("a"), tab("b", opened("a")), note], "b"), "plan").tabs.map((t) => t.id)).toEqual(["a", "b"]);
    expect(planOf([tab("a"), tab("b")], "a")).toBeNull();
    expect(planOf([tab("a", { private: true }), tab("b", opened("a"))], "a")).toBeNull();
  });

  it("never gathers more than the Browser takes", () => {
    const rows = [tab("a"), ...Array.from({ length: 20 }, (_, i) => tab(`k${i}`, opened("a", 1000 + i)))];
    const p = must(planOf(rows, "a"), "plan");
    expect(p.tabs).toHaveLength(13); // the row and its 12 nearest
    expect(p.tabs.length).toBeLessThanOrEqual(KIN_STACK_MAX);
  });
});
