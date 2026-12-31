// @vitest-environment happy-dom
// The sidebar a theme pack moved, on the shell itself (state/themeWipeShell.ts): the notice comes when Mini's own look is chosen, and
// also when the pack goes with its app.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { must } from "../testSupport";
import { sidebarCollapsed, sidebarHidden, toasts } from "./store";
import { installedPacks, packById, setThemePack, themePackPref } from "./themePack";
import { switchPack, wireThemeWipe } from "./themeWipeShell";

const said = () => toasts.value.map((t) => [t.text, t.action]);
const settle = () => new Promise((r) => setTimeout(r, 20));
beforeEach(async () => {
  localStorage.clear();
  installedPacks.value = [{ ...must(packById("night")), id: "dusk", name: "Dusk" }];
  sidebarCollapsed.value = false; sidebarHidden.value = false; toasts.value = [];
  wireThemeWipe();
  switchPack("dusk");
  await vi.waitFor(() => expect([themePackPref.value, sidebarCollapsed.value]).toEqual(["dusk", true]));
});
afterEach(() => { setThemePack(null); installedPacks.value = []; toasts.value = []; });

it("offers it when Mini's own look is chosen", async () => {
  switchPack(null);
  await settle();
  expect(said()).toEqual([["The sidebar stays as Dusk had it.", "Put it back"]]);
  toasts.value[0]?.onAction?.();
  expect(sidebarCollapsed.value).toBe(false);
});

it("offers it when the app the theme came in is taken away, and once", async () => {
  installedPacks.value = [];
  await settle();
  expect(said()).toEqual([["The sidebar stays as Dusk had it.", "Put it back"]]);
  switchPack(null);
  await settle();
  expect(said()).toHaveLength(1);
});
