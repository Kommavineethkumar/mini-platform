// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { toggleSidebar } from "./TopBand";
import { themePackPref } from "../state/themePack";
import { sidebarCollapsed, sidebarSheet, sidebarHidden, toasts } from "../state/store";
import { must } from "../testSupport";

describe("toggleSidebar in a theme pack frame", () => {
  it("leaves the frame's own side surface alone and says why, instead of doing nothing", () => {
    themePackPref.value = "shapes";
    const before = [sidebarCollapsed.value, sidebarSheet.value, sidebarHidden.value];
    const n = toasts.value.length;
    toggleSidebar();
    expect([sidebarCollapsed.value, sidebarSheet.value, sidebarHidden.value]).toEqual(before);
    expect(toasts.value.length).toBe(n + 1);
    expect(must(toasts.value.at(-1)).text).toMatch(/Shapes keeps its sidebar in view/);
  });
});
