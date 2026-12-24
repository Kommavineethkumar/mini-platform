// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import type { ShellLayout, ViewItem } from "./layout";
import { appViews, fittingPane } from "./viewRows";

const pane = (id: string, appId = "agent", slot: ViewItem["slot"] = "pane"): ViewItem => ({ id, appId, viewId: "main", slot });
const two = (...items: ViewItem[]): ShellLayout => ({ mode: 2, items });

describe("what an app's views on screen show", () => {
  it("names the view that shows each row, and is sure once every view on screen has said", () => {
    const v = appViews(two(pane("l"), pane("r")), "r", new Map([["l", "c1"], ["r", "c2"]])).get("agent");
    expect(v).toMatchObject({ count: 2, sure: true });
    expect([...(v?.by ?? [])]).toEqual([["c1", "l"], ["c2", "r"]]);
  });
  it("is not sure while a view on screen has not said, and a view that shows nothing has said so", () => {
    expect(appViews(two(pane("l"), pane("r")), "l", new Map([["l", "c1"]])).get("agent")?.sure).toBe(false);
    expect(appViews(two(pane("l"), pane("r")), "l", new Map([["l", "c1"], ["r", null]])).get("agent")?.sure).toBe(true);
  });
  it("gives a row two panes show to the focused one", () => {
    const rows = new Map([["l", "c1"], ["r", "c1"]]);
    expect(appViews(two(pane("l"), pane("r")), "r", rows).get("agent")?.by.get("c1")).toBe("r");
    expect(appViews(two(pane("l"), pane("r")), "elsewhere", rows).get("agent")?.by.get("c1")).toBe("l");
  });
  it("leaves out a view that is not on screen and Mini's own pages", () => {
    const v = appViews({ mode: 1, items: [pane("l"), pane("hidden"), pane("s", "core", "dock")] }, "l", new Map([["l", "c1"], ["hidden", "c2"]]));
    expect([...v.keys()]).toEqual(["agent"]);
    expect(v.get("agent")).toMatchObject({ count: 1, sure: true });
    expect(v.get("agent")?.by.has("c2")).toBe(false);
  });
});

describe("the pane an open goes to, of several of one view", () => {
  const view = { appId: "agent", viewId: "main" }, rows = new Map([["l", "c1"], ["r", "c2"]]);
  const at = (params: unknown, last?: string, items = [pane("l"), pane("r")]) => fittingPane(items, view, params, rows, last);
  it("is the one that shows it already, else the one used last", () => {
    expect(at({ boardId: "c1" }, "r")).toBe("l");
    expect(at({ intent: "share.text", data: { text: "Hi", board: "c2" } }, "l")).toBe("r");
    expect(at({ intent: "share.text", data: { text: "Hi" } }, "r")).toBe("r");
    expect(at(undefined, "r")).toBe("r");
    expect(at({ boardId: "c9" })).toBeUndefined();
  });
  it("is the one that was opened with the same file", () => {
    const pdf = (id: string, path: string) => ({ ...pane(id), params: { path } });
    expect(at({ intent: "open.file", data: { path: "a.pdf" } }, "r", [pdf("l", "a.pdf"), pdf("r", "b.pdf")])).toBe("l");
  });
  it("is not asked about while there is one", () => { expect(at({ boardId: "c2" }, "l", [pane("l")])).toBeUndefined(); });
});
