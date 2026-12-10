// Kin (labs.kin, ROOMS-SPEC.md 3.8): "Make a stack" on a pulled thread. The shell sends tab ids only; the Browser makes the
// group itself, named after its own tab, and Undo takes it away only while it still holds exactly the tabs it was made with.
import { describe, expect, it } from "vitest";
import { buildEntries, KIN_STACK_ACTION, KIN_UNSTACK_ACTION, planCommand } from "./sidebar";
import { emptyTabs, tabsReducer as r } from "./tabs";
import type { TabAction } from "./tabs";
import type { TabsState } from "./types";

const open = (s: TabsState, id: string, extra: Record<string, unknown> = {}) =>
  r(s, { type: "open", id, url: `https://${id}.example/page`, title: `Title ${id}`, now: 1000, activate: false, ...extra } as TabAction);
const env = { now: 5000, uid: (p: string) => `${p}_kin` };
const apply = (s: TabsState, ...a: TabAction[]) => a.reduce(r, s);
const stack = (s: TabsState, id: string, ids: unknown) => planCommand(s, "sidebar.action", { id, action: KIN_STACK_ACTION, with: ids }, env);

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

function base() {
  let s = open(emptyTabs(), "a", { title: "Ring buffers" });
  s = open(s, "b", { parentId: "a" });
  s = open(s, "c", { parentId: "b" });
  s = open(s, "p", { private: true });
  s = open(s, "pin", { pinned: true });
  s = open(s, "ag", { agent: true });
  s = r(s, { type: "createGroup", id: "g1", name: "Mine" });
  s = open(s, "x");
  s = r(s, { type: "setGroup", id: "x", group: "g1" });
  return s;
}

describe("a stack from kin", () => {
  it("puts the tab and the others in a new group named after the tab, and answers its id", () => {
    const plan = stack(base(), "a", ["b", "c"]);
    expect(plan.result).toEqual({ groupId: "g_kin", ids: ["a", "b", "c"] });
    const s = apply(base(), ...plan.actions);
    expect(s.groups.find((g) => g.id === "g_kin")?.name).toBe("Ring buffers thread");
    expect(s.tabs.filter((t) => t.group === "g_kin").map((t) => t.id)).toEqual(["a", "b", "c"]);
    // The sidebar then shows them as one pile under that name.
    const e = buildEntries(s, { now: 9000 }).filter((x) => x.group?.id === "g_kin");
    expect(e.map((x) => x.id)).toEqual(["a", "b", "c"]);
    expect(must(must(e[0], "entry").group, "group").title).toBe("Ring buffers thread");
  });

  it("leaves out private, pinned, grouped, agent and closed tabs, and refuses when fewer than two are left", () => {
    const plan = stack(base(), "a", ["p", "pin", "x", "ag", "gone", "b"]);
    expect(plan.result?.ids).toEqual(["a", "b"]);
    const s = apply(base(), ...plan.actions);
    expect(must(s.tabs.find((t) => t.id === "x"), "tab x").group).toBe("g1");
    expect(must(s.tabs.find((t) => t.id === "pin"), "tab pin").pinned).toBe(true);
    expect(() => stack(base(), "a", ["p", "pin"])).toThrowError(expect.objectContaining({ code: "conflict" }));
    expect(() => stack(base(), "pin", ["a", "b"])).toThrowError(expect.objectContaining({ code: "conflict" }));
    expect(() => stack(base(), "a", "b")).toThrowError(expect.objectContaining({ code: "invalid_input" }));
    expect(() => stack(base(), "a", Array.from({ length: 16 }, (_, i) => `t${i}`))).toThrowError(expect.objectContaining({ code: "invalid_input" }));
  });

  it("undo takes the group away only while it holds exactly those tabs", () => {
    const made = stack(base(), "a", ["b", "c"]);
    const s = apply(base(), ...made.actions);
    const undo = (st: TabsState, expect: unknown) => planCommand(st, "sidebar.action", { id: "a", action: `${KIN_UNSTACK_ACTION}g_kin`, expect }, env);
    const back = apply(s, ...undo(s, ["a", "b", "c"]).actions);
    expect(back.groups.some((g) => g.id === "g_kin")).toBe(false);
    expect(back.tabs.filter((t) => ["a", "b", "c"].includes(t.id)).every((t) => !t.group)).toBe(true);
    // A tab added since, or one taken out: the stack is left as it is.
    const more = r(s, { type: "setGroup", id: "pin", group: "g_kin" });
    expect(() => undo(more, ["a", "b", "c"])).toThrowError(expect.objectContaining({ code: "conflict" }));
    const fewer = r(s, { type: "setGroup", id: "c", group: null });
    expect(() => undo(fewer, ["a", "b", "c"])).toThrowError(expect.objectContaining({ code: "conflict" }));
    expect(() => undo(back, ["a", "b", "c"])).toThrowError(expect.objectContaining({ code: "conflict" }));
  });
});
