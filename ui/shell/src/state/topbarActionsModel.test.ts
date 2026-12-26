import { describe, expect, it } from "vitest";
import type { ActionDef, TopbarAction } from "@mini/types";
import { menuActions, planPress, showLast, stripCapacity } from "./topbarActionsModel";
import { audienceSettings, PRESENTING_KEY, WHEN_LOCKED_KEY } from "./audienceModel";

const app = { name: "Notes", mainView: "main" };
const act = (over: Partial<TopbarAction> = {}): TopbarAction => ({ id: "t", title: "New note", icon: "plus", action: "notes.new.v1", default: true, ...over } as TopbarAction);
const def = (over: Record<string, unknown> = {}): ActionDef => ({ id: "notes.new.v1", title: "New note", sideEffect: "write", ...over } as unknown as ActionDef);

describe("strip capacity", () => {
  it("shows two wide, one medium, none (menu only) when narrow", () => {
    expect(stripCapacity(1400)).toBe(2);
    expect(stripCapacity(1100)).toBe(2);
    expect(stripCapacity(1099)).toBe(1);
    expect(stripCapacity(900)).toBe(1);
    expect(stripCapacity(800)).toBe(1);
    expect(stripCapacity(799)).toBe(0);
    expect(stripCapacity(600)).toBe(0);
    expect(stripCapacity(1400, 5)).toBe(5);
    expect(stripCapacity(900, 0)).toBe(0);
  });
});

describe("the last action left over", () => {
  const [a, b, c] = ["a", "b", "c"].map((id) => act({ id }));
  it("shows when it is alone in More, and stays there with another", () => {
    expect(showLast({ visible: [a], more: [b] })).toEqual({ visible: [a, b], more: [] });
    expect(showLast({ visible: [], more: [a] })).toEqual({ visible: [a], more: [] });
    const two = { visible: [a], more: [b, c] }, none = { visible: [a], more: [] };
    expect(showLast(two)).toBe(two);
    expect(showLast(none)).toBe(none);
  });
});

describe("pressing an action", () => {
  it("runs a plain action straight away", () => {
    expect(planPress(act(), def(), app)).toEqual({ how: "run", input: {} });
  });
  it("asks before a destructive action, with the declared text if any", () => {
    const p = planPress(act({ title: "Clear" }), def({ sideEffect: "destructive", title: "Clear screen" }), app);
    expect(p.how === "run" && p.confirm?.danger).toBe(true);
    const q = planPress(act({ confirm: "Wipe it?" }), def({ sideEffect: "destructive" }), app);
    expect(q.how === "run" && q.confirm?.body).toBe("Wipe it?");
  });
  it("asks before an external action, not as danger", () => {
    const p = planPress(act(), def({ sideEffect: "external" }), app);
    expect(p.how === "run" && p.confirm && !p.confirm.danger).toBe(true);
  });
  it("opens the main view when required input is missing, and does nothing without a view", () => {
    const d = def({ input: { type: "object", required: ["q"] } });
    expect(planPress(act(), d, app)).toMatchObject({ how: "open", viewId: "main", missing: ["q"] });
    expect(planPress(act({ input: { q: "x" } }), d, app)).toMatchObject({ how: "run" });
    expect(planPress(act(), d, { name: "Notes" }).how).toBe("none");
  });
  it("does nothing when the action no longer exists", () => {
    expect(planPress(act(), undefined, app).how).toBe("none");
  });
});

describe("audience settings", () => {
  it("defaults to not presenting and redact", () => {
    expect(audienceSettings({})).toEqual({ presenting: false, widgetsWhenLocked: "redact" });
    expect(audienceSettings(undefined)).toEqual({ presenting: false, widgetsWhenLocked: "redact" });
  });
  it("reads flat and nested keys and ignores junk", () => {
    expect(audienceSettings({ [PRESENTING_KEY]: true, [WHEN_LOCKED_KEY]: "hide" })).toEqual({ presenting: true, widgetsWhenLocked: "hide" });
    expect(audienceSettings({ privacy: { presenting: true, widgetsWhenLocked: "show" } })).toEqual({ presenting: true, widgetsWhenLocked: "show" });
    expect(audienceSettings({ [PRESENTING_KEY]: "yes", [WHEN_LOCKED_KEY]: "all" })).toEqual({ presenting: false, widgetsWhenLocked: "redact" });
  });
});

describe("the actions a More menu lists", () => {
  const model = { visible: [act({ id: "a" }), act({ id: "b" })], more: [act({ id: "c" })] };
  it("lists only the overflow by default, as the strip's menu does", () => {
    expect(menuActions(model, false).map((a) => a.id)).toEqual(["c"]);
  });
  it("lists the visible actions then the overflow, in order, when asked for every action (a theme frame)", () => {
    expect(menuActions(model, true).map((a) => a.id)).toEqual(["a", "b", "c"]);
  });
  it("leaves hidden actions out and gives an empty list for an app with none", () => {
    expect(menuActions({ visible: [], more: [] }, true)).toEqual([]);
    expect(menuActions({ visible: [], more: [] }, false)).toEqual([]);
  });
});
