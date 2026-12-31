// @vitest-environment happy-dom
// "Recent notes added to the sidebar" has an Undo (state/widgetPlaced.ts): it takes out what was added and nothing else.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { InstalledApp } from "@mini/types";
import { api } from "../api/client";
import { must } from "../testSupport";
import { apps, toasts } from "./store";
import { placeAndTell } from "./widgetPlaced";
import { DASHBOARD_APP, removeFromSidebar, sidebarLoaded, sidebarWidgets, topbarWidgets, type PlaceRequest } from "./widgets";

const app = (id: string, actions: { id: string }[] = []) => ({ id, version: "1.0.0", enabled: true, manifest: { id, name: id, version: "1.0.0", views: [], capabilities: [], actions, widgets: ["one", "two", "three"].map((w) => ({ id: w, title: w })) } }) as unknown as InstalledApp;
const settle = async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 2)); };
const ask = (target: PlaceRequest["target"], widget = "two") => placeAndTell({ target, size: "m", widget: { appId: "a", widget, title: "Two things", placements: ["sidebar", "topbar", "dashboard"] } as unknown as PlaceRequest["widget"] });
const said = () => { const t = toasts.value.at(-1); return [t?.text, t?.action]; };
const undo = () => must(toasts.value.at(-1)?.onAction)();
let invoked: { action: string; input: unknown }[];
beforeEach(() => {
  let host: Record<string, unknown> = {};
  invoked = [];
  apps.value = [app("a")]; toasts.value = []; sidebarLoaded.value = true;
  vi.spyOn(api, "coreSettings").mockImplementation(async () => ({ ...host }));
  vi.spyOn(api, "saveCoreSettings").mockImplementation((async (s: Record<string, unknown>) => { host = { ...host, ...s }; return {}; }) as never);
  vi.spyOn(api, "invoke").mockImplementation((async (r: { action: string; input: unknown }) => { invoked.push(r); return { status: "ok", output: r.action === "dashboard.tile.add.v1" ? { id: "t9" } : {} }; }) as never);
  sidebarWidgets.value = [{ id: "w1", app: "a", widget: "one" }]; topbarWidgets.value = [];
});
afterEach(async () => { await settle(); vi.restoreAllMocks(); apps.value = []; toasts.value = []; sidebarWidgets.value = []; topbarWidgets.value = []; });

it("takes a widget out of the sidebar and the top bar again, and leaves the others", async () => {
  for (const [target, list, place] of [["sidebar", sidebarWidgets, "sidebar"], ["topbar", topbarWidgets, "top bar"]] as const) {
    const was = list.value;
    await ask(target);
    expect(list.value).toHaveLength(was.length + 1);
    expect(said()).toEqual([`Two things added to the ${place}`, "Undo"]);
    undo();
    expect(list.value).toEqual(was);
  }
});

it("does not touch what was changed since", async () => {
  await ask("sidebar");
  removeFromSidebar("w1");
  undo();
  expect(sidebarWidgets.value).toEqual([]);
});

it("takes one off the Dashboard by its id, and offers nothing where the Dashboard cannot", async () => {
  await ask("dashboard");
  expect(said()).toEqual(["Two things added to the Dashboard", undefined]);
  apps.value = [app("a"), app(DASHBOARD_APP, [{ id: "dashboard.tile.remove.v1" }])];
  await ask("dashboard");
  expect(said()).toEqual(["Two things added to the Dashboard", "Undo"]);
  undo();
  await settle();
  expect(invoked.at(-1)).toEqual({ action: "dashboard.tile.remove.v1", input: { ids: ["t9"] } });
});
