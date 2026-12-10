import { describe, expect, it } from "vitest";
import { DASHBOARD_START, NEW_TAB_START, lockedStartLine, startLabel, startOptions, startTarget } from "./startPage";

const apps = [{ id: "dev.mini.browser", name: "Browser" }, { id: "dev.mini.dashboard", name: "Dashboard" }, { id: "dev.mini.notes", name: "Notes" }];

describe("start page choices", () => {
  it("offers the Dashboard right after Library", () => {
    const o = startOptions(apps);
    expect(o.map((x) => x.label)).toEqual(["Where I left off", "Library", "Dashboard", "New tab", "Browser", "Notes"]);
    expect(o[2].value).toBe(DASHBOARD_START);
    expect(o.filter((x) => x.value === DASHBOARD_START)).toHaveLength(1);
  });
  it("does not offer a Dashboard that is not installed", () => {
    expect(startOptions(apps.filter((a) => a.id !== "dev.mini.dashboard")).some((x) => x.value === DASHBOARD_START)).toBe(false);
  });
});

describe("what the start page opens", () => {
  const has = (id: string) => apps.some((a) => a.id === id);
  it("opens the Dashboard when it is the start page", () => {
    expect(startTarget(DASHBOARD_START, has)).toEqual({ kind: "app", appId: "dev.mini.dashboard" });
  });
  it("opens the Library, and nothing extra for restore, home, unknown values or a missing app", () => {
    expect(startTarget("library", has)).toEqual({ kind: "library" });
    for (const v of ["restore", "home", undefined, 3, "app:dev.mini.gone"]) expect(startTarget(v, has)).toBeNull();
    expect(startTarget(DASHBOARD_START, () => false)).toBeNull();
  });
});

describe("the New tab start page (flow ACC-22)", () => {
  const has = (id: string) => apps.some((a) => a.id === id);
  it("is offered right after the Dashboard, only when the Browser is installed", () => {
    const o = startOptions(apps);
    expect(o[3]).toEqual({ value: NEW_TAB_START, label: "New tab" });
    expect(startOptions(apps.filter((a) => a.id !== "dev.mini.browser")).some((x) => x.value === NEW_TAB_START)).toBe(false);
    expect(startOptions(apps.filter((a) => a.id !== "dev.mini.dashboard")).map((x) => x.label)).toEqual(["Where I left off", "Library", "New tab", "Browser", "Notes"]);
  });
  it("opens a blank Browser tab, and nothing extra when the Browser is gone", () => {
    expect(startTarget(NEW_TAB_START, has)).toEqual({ kind: "newtab", appId: "dev.mini.browser" });
    expect(startTarget(NEW_TAB_START, (id) => id !== "dev.mini.browser")).toBeNull();
  });
  it("reads as its label; the host's home reads as New tab; anything unknown as Where I left off", () => {
    const o = startOptions(apps);
    expect(startLabel(NEW_TAB_START, o)).toBe("New tab");
    expect(startLabel(DASHBOARD_START, o)).toBe("Dashboard");
    expect(startLabel("home", o)).toBe("New tab");
    expect(startLabel("app:dev.mini.gone", o)).toBe("Where I left off");
  });
});

describe("the start page an organisation set", () => {
  const tree = {
    active: { account: "a1", org: "o1", workspace: "w1" },
    accounts: [{ id: "a1", orgs: [{ id: "o0", name: "Other" }, { id: "o1", name: "Fieldwork Studio" }] }],
  };
  it("names the organisation in front, then what it chose, as the mock has it", () => {
    expect(lockedStartLine(tree, "Dashboard")).toBe("Fieldwork Studio · Dashboard");
  });
  it("is just the choice when no organisation can be named", () => {
    expect(lockedStartLine({ active: { workspace: "local" }, accounts: [] }, "New tab")).toBe("New tab");
    expect(lockedStartLine(null, "Library")).toBe("Library");
    expect(lockedStartLine({ ...tree, accounts: [{ id: "a1", orgs: [{ id: "o1", name: "  " }] }] }, "Dashboard")).toBe("Dashboard");
  });
});
