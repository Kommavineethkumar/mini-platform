// @vitest-environment happy-dom
// The widgets the menu bar shows without being placed (state/menubarPrefs.ts): the next event, the focus timer and my tasks. A row
// appears only when its widget has something to say, never on a shared screen, and what the person placed keeps its own rules.
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import "../../frame/AppFrame";
import type { InstalledApp } from "@mini/types";
import { api, bootstrap } from "../../api/client";
import { presenting } from "../../state/audience";
import { glanceNow, glancePopoverOpen, glanceWidgets, wireGlance } from "../../state/glanceBoot";
import { EMPTY_MENUBAR, menubarPrefs } from "../../state/menubarPrefs";
import { apps, islands } from "../../state/store";
import { widgetStates } from "../../state/widgets";
import { instanceKey } from "../../state/widgetsModel";

const app = (id: string, widget: string, title: string): InstalledApp => ({
  id, version: "1.0.0", enabled: true, required: false, scope: { kind: "user" }, source: "test", sha256: "", installedAt: 0, dir: "",
  manifest: { schema: "mini.app/v1", id, name: title, version: "1.0.0", views: [], capabilities: [], actions: [], widgets: [{ id: widget, title, action: `${id}.w`, placements: ["menubar"] }] },
}) as unknown as InstalledApp;
const SCHEDULE = "dev.mini.schedule", FOCUS = "dev.mini.focus", BOARD = "dev.mini.teamboard", OTHER = "dev.test.other";
const NEXT: Record<string, unknown> = { kind: "timeline", items: [{ title: "Dentist", private: true }], glance: { text: "Next in 25 min" } };
const NONE = { kind: "empty", empty: { text: "Nothing" }, glance: { text: "Clear" } };
const state = (id: string, widget: string, data: unknown, status = "ok") => ({ [instanceKey(id, widget)]: { key: instanceKey(id, widget), appId: id, widget, status, data, updatedAt: 1, refreshSec: 60, effectiveRefreshSec: 60, throttled: false, visible: true } as never });
const rows = () => glanceWidgets.value.map((w) => `${w.title}: ${w.text}`);

beforeAll(async () => {
  (window as unknown as Record<string, unknown>).__MINI__ = Object.freeze({ token: "shell-token", hostUrl: "http://127.0.0.1:7410", desktop: false, platform: "linux" });
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  await bootstrap();
});
beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  apps.value = [app(SCHEDULE, "next", "Up next"), app(FOCUS, "active", "Focus"), app(BOARD, "my-open", "My open tasks"), app(OTHER, "w", "Other")];
});
afterEach(() => {
  glancePopoverOpen.value = false; islands.value = {}; presenting.value = false; menubarPrefs.value = EMPTY_MENUBAR; widgetStates.value = {}; apps.value = [];
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

it("draws nothing until there is something to say, and leaves out what says it has nothing", () => {
  expect(rows()).toEqual([]);
  widgetStates.value = { ...state(SCHEDULE, "next", NEXT), ...state(FOCUS, "active", NONE), ...state(BOARD, "my-open", { kind: "list", items: [] }) };
  expect(rows()).toEqual(["Up next: Next in 25 min"]);
  expect(JSON.stringify(glanceNow.value)).not.toContain("Dentist");
  widgetStates.value = { ...state(SCHEDULE, "next", null, "error"), ...state(BOARD, "my-open", { kind: "list", items: [], glance: { text: "3 open, 1 overdue" } }) };
  expect(rows()).toEqual(["My open tasks: 3 open, 1 overdue"]);
});

it("keeps what the person placed as it was: its title until it answers, and no row when it has nothing", () => {
  menubarPrefs.value = { ...EMPTY_MENUBAR, widgets: [{ app: OTHER, widget: "w" }] };
  expect(rows()).toEqual(["Other: "]);
  widgetStates.value = state(OTHER, "w", { kind: "list", items: [] });
  expect(rows()).toEqual(["Other: "]);
  widgetStates.value = state(OTHER, "w", NONE);
  expect(rows()).toEqual([]);
});

it("shows none of them while Presenting unless the person placed it", () => {
  widgetStates.value = { ...state(SCHEDULE, "next", NEXT), ...state(FOCUS, "active", { kind: "markdown", markdown: "x", glance: { text: "12 min left" } }) };
  expect(rows()).toHaveLength(2);
  presenting.value = true;
  expect(rows()).toEqual([]);
  menubarPrefs.value = { ...EMPTY_MENUBAR, widgets: [{ app: SCHEDULE, widget: "next" }] };
  expect(rows()).toEqual(["Up next: Next in 25 min"]);
});

it("reads its rows afresh on opening, and the focus timer when Focus says it changed", async () => {
  vi.spyOn(api, "coreSettings").mockResolvedValue({} as never);
  vi.spyOn(api, "widgetWatch").mockResolvedValue({ watching: 3 });
  const read = vi.spyOn(api, "widgetRead").mockImplementation((async (id: string, w: string) => Object.values(state(id, w, NONE))[0]) as never);
  const forced = () => read.mock.calls.filter((c) => c[3] === true).map((c) => c[0]);
  wireGlance();
  await vi.waitFor(() => expect(apps.value).toHaveLength(4));
  expect(forced()).toEqual([]);
  glancePopoverOpen.value = true;
  await vi.waitFor(() => expect(forced().sort()).toEqual([SCHEDULE, FOCUS, BOARD].sort()));
  islands.value = { [FOCUS]: { appId: FOCUS, kind: "working", text: "Focus · 25m left", at: 5 } };
  await vi.waitFor(() => expect(forced().slice(3)).toEqual([FOCUS]));
  islands.value = { ...islands.value, [OTHER]: { appId: OTHER, kind: "working", text: "Busy", at: 6 } };
  await new Promise((r) => setTimeout(r, 20));
  expect(forced()).toHaveLength(4);
});
