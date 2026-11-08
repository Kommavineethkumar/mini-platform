import { describe, expect, it } from "vitest";
import { DASHBOARD_START, startOptions, startTarget } from "./startPage";

const apps = [{ id: "dev.mini.browser", name: "Browser" }, { id: "dev.mini.dashboard", name: "Dashboard" }, { id: "dev.mini.notes", name: "Notes" }];

describe("start page choices", () => {
  it("offers the Dashboard right after Library", () => {
    const o = startOptions(apps);
    expect(o.map((x) => x.label)).toEqual(["Where I left off", "Library", "Dashboard", "Browser", "Notes"]);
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
