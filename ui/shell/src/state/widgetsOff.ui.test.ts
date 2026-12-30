// @vitest-environment happy-dom
// "Remove from sidebar" and "Remove from top bar" say it with Undo (state/widgetsOff.ts): the widget is back at its place, as it was set.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { InstalledApp } from "@mini/types";
import { api } from "../api/client";
import { must } from "../testSupport";
import { politeText } from "./announce";
import { apps, toasts } from "./store";
import { addToSidebar, loadSidebarWidgets, removeFromSidebar, sidebarLoaded, sidebarWidgets, topbarWidgets } from "./widgets";
import { removeFromSidebarWithUndo, removeFromTopbarWithUndo } from "./widgetsOff";
import { SIDEBAR_WIDGETS_MAX, TOPBAR_WIDGETS_MAX, type SidebarWidget } from "./widgetsModel";

const app = (id: string) => ({ id, version: "1.0.0", enabled: true, manifest: { id, name: id, version: "1.0.0", views: [], capabilities: [], actions: [], widgets: ["one", "two", "three"].map((w) => ({ id: w, title: `Widget ${w}` })) } }) as unknown as InstalledApp;
const settle = async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 2)); };
const undo = () => { const t = must(toasts.value.at(-1)); expect([t.action, t.undo]).toEqual(["Undo", true]); t.onAction?.(); };
const list = (): SidebarWidget[] => [
  { id: "w1", app: "a", widget: "one" },
  { id: "w2", app: "a", widget: "two", input: { list: "Work" }, size: "s", style: { mode: "dark", tint: "blue" } as never },
  { id: "w3", app: "a", widget: "three" },
];
let host: Record<string, unknown>;
const kept = (key: string) => (host[key] as { items: SidebarWidget[] }).items;
beforeEach(() => {
  host = {};
  apps.value = [app("a"), app("b")]; toasts.value = []; sidebarLoaded.value = true;
  vi.spyOn(api, "coreSettings").mockImplementation(async () => ({ ...host }));
  vi.spyOn(api, "saveCoreSettings").mockImplementation((async (s: Record<string, unknown>) => { Object.assign(host, s); return {}; }) as never);
  sidebarWidgets.value = list(); topbarWidgets.value = list();
});
afterEach(async () => { await settle(); vi.restoreAllMocks(); apps.value = []; toasts.value = []; sidebarWidgets.value = []; topbarWidgets.value = []; });

it("puts a widget of the sidebar back at its place, with its choices and its look", async () => {
  const was = sidebarWidgets.value;
  removeFromSidebarWithUndo("w2");
  expect(sidebarWidgets.value.map((w) => w.id)).toEqual(["w1", "w3"]);
  expect(toasts.value.at(-1)?.text).toBe("Removed from the sidebar.");
  await vi.waitFor(() => expect(politeText.value).toContain("Undo available"));
  undo();
  expect(sidebarWidgets.value).toEqual(was);
  await settle();
  expect(kept("sidebar.widgets").map((w) => [w.id, w.input, w.size, w.style])).toEqual(was.map((w) => [w.id, w.input, w.size, w.style]));
  await loadSidebarWidgets();
  expect(sidebarWidgets.value.map((w) => w.id)).toEqual(["w1", "w2", "w3"]);
});

it("and one of the top bar", async () => {
  topbarWidgets.value = list().slice(0, TOPBAR_WIDGETS_MAX);
  const was = topbarWidgets.value;
  removeFromTopbarWithUndo("w1");
  expect(toasts.value.at(-1)?.text).toBe("Removed from the top bar.");
  expect(topbarWidgets.value).toEqual(was.slice(1));
  undo();
  expect(topbarWidgets.value).toEqual(was);
  await settle();
  expect(kept("topbar.widgets")[0]?.id).toBe("w1");
});

it("does not put it there twice, keeps what was added since, and says when there is no room now", () => {
  removeFromSidebarWithUndo("w2");
  addToSidebar({ app: "b", widget: "one" });
  undo();
  expect(sidebarWidgets.value.map((w) => `${w.app}/${w.widget}`)).toEqual(["a/one", "a/two", "a/three", "b/one"]);
  removeFromSidebarWithUndo("w2");
  addToSidebar({ app: "a", widget: "two", input: { list: "Work" } });
  const now = sidebarWidgets.value;
  undo();
  expect(sidebarWidgets.value).toBe(now);

  removeFromSidebar("w3");
  removeFromSidebarWithUndo("w1");
  for (let i = 0; sidebarWidgets.value.length < SIDEBAR_WIDGETS_MAX; i++) addToSidebar({ app: "b", widget: "one", input: { i } });
  const full = sidebarWidgets.value;
  undo();
  expect(sidebarWidgets.value).toBe(full);
  expect(toasts.value.at(-1)?.text).toBe(`The sidebar holds at most ${SIDEBAR_WIDGETS_MAX} widgets.`);
});

it("says nothing for a widget that is not there any more", () => {
  removeFromSidebarWithUndo("gone");
  expect(toasts.value).toEqual([]);
});
