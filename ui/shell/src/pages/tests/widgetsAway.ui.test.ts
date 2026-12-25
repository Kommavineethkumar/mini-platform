// @vitest-environment happy-dom
// Widgets whose app is not here: they keep their place in the stored list and come back with the app, take none of the places in the
// sidebar and the top bar, and can be taken off in the Widget Gallery, named in words.
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import "../../frame/AppFrame";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InstalledApp } from "@mini/types";
import { api, bootstrap } from "../../api/client";
import { apps } from "../../state/store";
import { must } from "../../testSupport";
import { addToSidebar, addToTopbar, sidebarFull, sidebarWidgets, topbarFull, topbarWidgets, wireWidgets } from "../../state/widgets";
import { parseSidebarWidgets, parseTopbarWidgets, serializeSidebarWidgets } from "../../state/widgetsModel";
import { WidgetsPage } from "../widgets";

const app = (id: string, name: string, title: string): InstalledApp => ({
  id, version: "1.0.0", enabled: true, required: false, scope: { kind: "user" }, source: "test", sha256: "", installedAt: 0, dir: "",
  manifest: { schema: "mini.app/v1", id, name, version: "1.0.0", entry: { worker: "w.js" }, views: [], capabilities: [], actions: [],
    widgets: [{ id: "one", title, action: "one.read", sizes: ["s", "m"], defaultSize: "s", refreshSec: 60, placements: ["sidebar", "topbar"] }] },
}) as unknown as InstalledApp;
const NOTES = app("dev.test.notes", "Notes", "Recent notes"), PARCELS = app("dev.test.parcels", "Parcels", "On the way");
const away = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `g${i}`, app: "dev.test.gone", widget: `w${i}` }));

beforeAll(async () => {
  (window as unknown as Record<string, unknown>).__MINI__ = Object.freeze({ token: "shell-token", hostUrl: "http://127.0.0.1:7410", desktop: false, platform: "linux" });
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  await bootstrap();
  wireWidgets();
});
let root: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  localStorage.clear();
  root = document.createElement("div"); document.body.appendChild(root);
  apps.value = [NOTES, PARCELS];
  sidebarWidgets.value = []; topbarWidgets.value = [];
  vi.spyOn(api, "widgets").mockResolvedValue([]);
  vi.spyOn(api, "catalog").mockResolvedValue([]);
  vi.spyOn(api, "saveCoreSettings").mockResolvedValue({} as never);
  vi.spyOn(api, "contexts").mockResolvedValue({ local: [{ id: "w", name: "W" }], accounts: [], active: { workspace: "w" } } as never);
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); apps.value = []; });
const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); };
const open = async () => { await act(async () => { render(h(WidgetsPage, { params: {}, navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() } as never), root); }); await settle(); };

it("gives the places of apps that are gone to new widgets, and keeps theirs in the list", async () => {
  sidebarWidgets.value = away(6); topbarWidgets.value = away(3);
  expect(sidebarFull.value).toBe(false);
  expect(topbarFull.value).toBe(false);
  addToSidebar({ app: NOTES.id, widget: "one" });
  addToTopbar({ app: NOTES.id, widget: "one" });
  expect(sidebarWidgets.value.map((w) => w.app)).toEqual([...away(6).map((w) => w.app), NOTES.id]);
  expect(topbarWidgets.value.map((w) => w.app)).toEqual([...away(3).map((w) => w.app), NOTES.id]);
  // Read again as it is stored: the one just added is still there.
  expect(parseSidebarWidgets(serializeSidebarWidgets(sidebarWidgets.value))).toHaveLength(7);
  expect(parseTopbarWidgets(serializeSidebarWidgets(topbarWidgets.value))).toHaveLength(4);
  await settle();
});

it("counts every one while the apps are not read yet", () => {
  apps.value = [];
  sidebarWidgets.value = away(6);
  expect(sidebarFull.value).toBe(true);
});

it("lists them in the gallery by the names they had, and takes one off", async () => {
  sidebarWidgets.value = [{ id: "n", app: NOTES.id, widget: "one" }, { id: "p", app: PARCELS.id, widget: "one" }];
  topbarWidgets.value = [{ id: "t", app: PARCELS.id, widget: "one" }];
  await settle();
  apps.value = [NOTES];
  await open();
  expect(must(root.querySelector('[aria-label="In your sidebar"]')).textContent).toContain("1 of 6");
  const rows = [...root.querySelectorAll("[data-widget-away]")];
  expect(rows.map((r) => r.querySelector(".wg-side-tx")?.textContent)).toEqual(["On the wayFrom Parcels, in the sidebar", "On the wayFrom Parcels, in the top bar"]);
  await act(async () => { must(rows[1]?.querySelector("button")).click(); });
  expect(topbarWidgets.value).toEqual([]);
  expect(sidebarWidgets.value).toHaveLength(2);
});

it("never shows an id for one it has no name of", async () => {
  topbarWidgets.value = away(1);
  await open();
  const row = must(root.querySelector("[data-widget-away]"));
  expect(row.textContent).toContain("A widget");
  expect(row.textContent).not.toMatch(/dev\.test|w0/);
});
