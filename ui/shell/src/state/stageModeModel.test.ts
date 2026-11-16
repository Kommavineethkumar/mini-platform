import { describe, expect, it } from "vitest";
import { STRIP_WIDTH, parseStageMode, resolveStage, skinAttr, stageSidebarMode, type StageInputs } from "./stageModeModel";

const base: StageInputs = { requested: "full-shell", layoutMode: "shell", paneCount: 1, startInStrip: false, winW: 1400 };
const stage = (o: Partial<StageInputs>) => resolveStage({ ...base, ...o });

describe("stage mode", () => {
  it("reads junk as the full shell", () => {
    for (const v of [undefined, null, "", "strip", 3, {}, "FULL-SHELL"]) expect(parseStageMode(v)).toBe("full-shell");
    expect(parseStageMode("launcher-strip")).toBe("launcher-strip");
    expect(parseStageMode("full-skin")).toBe("full-skin");
    expect(STRIP_WIDTH).toBe(300);
  });

  it("rule 1: a single-surface layout mode is full-skin and wins over a strip request", () => {
    expect(stage({ layoutMode: "browser" })).toBe("full-skin");
    expect(stage({ layoutMode: "terminal", requested: "launcher-strip" })).toBe("full-skin");
  });

  it("rule 2: a requested full-skin", () => {
    expect(stage({ requested: "full-skin" })).toBe("full-skin");
    expect(stage({ requested: "full-skin", winW: 600 })).toBe("full-skin");
  });

  it("rule 3: a requested strip", () => {
    expect(stage({ requested: "launcher-strip" })).toBe("launcher-strip");
    expect(stage({ requested: "launcher-strip", paneCount: 3 })).toBe("launcher-strip");
  });

  it("rule 4: no panes and the start-in-strip setting", () => {
    expect(stage({ paneCount: 0, startInStrip: true })).toBe("launcher-strip");
    expect(stage({ paneCount: 0, startInStrip: false })).toBe("full-shell");
    expect(stage({ paneCount: 1, startInStrip: true })).toBe("full-shell");
  });

  it("rule 5: otherwise the full shell", () => {
    expect(stage({})).toBe("full-shell");
  });

  it("below 800 px there is no strip, unless the desktop made the window that narrow", () => {
    expect(stage({ requested: "launcher-strip", winW: 799 })).toBe("full-shell");
    expect(stage({ paneCount: 0, startInStrip: true, winW: 500 })).toBe("full-shell");
    expect(stage({ requested: "launcher-strip", winW: 300, hostResize: true })).toBe("launcher-strip");
  });

  it("gives the sidebar its mode for each stage", () => {
    expect(stageSidebarMode("launcher-strip", null, "shell", "rail")).toBe("full");
    expect(stageSidebarMode("launcher-strip", null, "shell", "hidden")).toBe("full");
    expect(stageSidebarMode("full-shell", null, "shell", "rail")).toBe("rail");
    expect(stageSidebarMode("full-skin", { kind: "view", id: "v" }, "shell", "full")).toBe("hidden");
    expect(stageSidebarMode("full-skin", { kind: "sidebar" }, "shell", "rail")).toBe("full");
    expect(stageSidebarMode("full-skin", null, "browser", "hidden")).toBe("hidden");
  });

  it("sets data-skin only for the workspace layout", () => {
    expect(skinAttr("full-skin", { kind: "view", id: "v" }, "shell")).toBe("view");
    expect(skinAttr("full-skin", { kind: "view", id: "v" }, "browser")).toBeUndefined();
    expect(skinAttr("full-shell", { kind: "island" }, "shell")).toBeUndefined();
    expect(skinAttr("full-skin", null, "shell")).toBeUndefined();
  });
});
