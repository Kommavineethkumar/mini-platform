// @vitest-environment happy-dom
// Several of the sidebar's widgets could not be refreshed: one line for the block with one Retry, in place of one on each card. It goes by
// itself when they are back, and one that is back has the others asked again.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import "../AppFrame";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InstalledApp, WidgetState } from "@mini/types";
import { api } from "../../api/client";
import { apps } from "../../state/store";
import { sidebarLoaded, sidebarStack, sidebarWidgets, widgetNow, widgetStates } from "../../state/widgets";
import { instanceKey } from "../../state/widgetsModel";
import { must } from "../../testSupport";
import { SidebarWidgets } from "./Widgets";

const T0 = 1_800_000_000_000;
const app = (id: string, name: string): InstalledApp => ({
  id, version: "1.0.0", enabled: true, required: false, scope: { kind: "user" }, source: "test", sha256: "", installedAt: 0, dir: "",
  manifest: { schema: "mini.app/v1", id, name, version: "1.0.0", entry: { worker: "w.js" }, views: [], capabilities: [], widgets: [{ id: "one", title: `${name} now`, action: "x", placements: ["sidebar"] }], actions: [] },
}) as unknown as InstalledApp;
const [A, B, C] = [app("dev.test.a", "Notes"), app("dev.test.b", "Board"), app("dev.test.c", "Plan")];
const state = (a: InstalledApp, status: "ok" | "error"): WidgetState => ({ key: a.id, appId: a.id, widget: "one", status, data: { kind: "list", title: "x", items: [{ title: "Row" }] }, updatedAt: T0 - 14 * 60_000, refreshSec: 60, effectiveRefreshSec: 60, throttled: false, visible: true, ...(status === "error" ? { error: "The portal did not answer." } : {}) }) as unknown as WidgetState;
const put = (a: InstalledApp, status: "ok" | "error") => act(() => { widgetStates.value = { ...widgetStates.value, [instanceKey(a.id, "one")]: state(a, status) }; });

let root: HTMLDivElement;
let read: ReturnType<typeof vi.fn>;
/** What the host answers, by app. */
let now: Record<string, "ok" | "error">;
const settle = () => act(async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); });
beforeEach(async () => {
  root = document.createElement("div"); document.body.appendChild(root);
  apps.value = [A, B, C];
  sidebarWidgets.value = [A, B, C].map((a) => ({ id: a.id.slice(-1), app: a.id, widget: "one" }));
  sidebarStack.value = false; sidebarLoaded.value = true; widgetNow.value = T0; widgetStates.value = {};
  now = { [A.id]: "error", [B.id]: "error", [C.id]: "ok" };
  read = vi.fn(async (id: string) => state(must([A, B, C].find((a) => a.id === id)), must(now[id])));
  vi.spyOn(api, "widgetWatch").mockResolvedValue({ watching: 1 });
  vi.spyOn(api, "widgetRead").mockImplementation(read as never);
  act(() => { render(h(SidebarWidgets, {}), root); });
  await settle();
  read.mockClear();
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); apps.value = []; sidebarWidgets.value = []; });
const line = () => root.querySelector("[data-widgets-failed]");
const retries = () => [...root.querySelectorAll("button")].filter((b) => b.textContent === "Retry");

it("says it once, with one Retry, and each card only how old it is", async () => {
  expect(line()?.textContent).toBe("2 widgets could not be refreshed.Retry");
  expect(retries()).toHaveLength(1);
  expect(root.querySelector('[data-widget="dev.test.a/one"]')?.textContent).toContain("14 min ago");
  expect(root.textContent).not.toContain("The portal did not answer");
  now[A.id] = now[B.id] = "ok";
  must(retries()[0]).focus();
  await act(async () => { retries()[0]?.click(); });
  await settle();
  expect(read.mock.calls.map((c) => [c[0], c[3]])).toEqual([[A.id, true], [B.id, true]]);
  expect(line()).toBeNull();
  // The button that was pressed is gone: the keyboard stays in the block.
  expect(root.contains(document.activeElement)).toBe(true);
});

it("asks for the others again once one of them is back, and goes by itself", async () => {
  now[A.id] = now[B.id] = "ok";
  put(A, "ok");
  await settle();
  expect(read.mock.calls.map((c) => [c[0], c[3]])).toEqual([[B.id, true]]);
  expect([line(), retries().length]).toEqual([null, 0]);
});

it("leaves one alone to its own card, with why", () => {
  now[A.id] = "ok"; put(A, "ok");
  expect(line()).toBeNull();
  expect(root.querySelector('[data-widget="dev.test.b/one"] .sw-fix')?.textContent).toBe("Retry");
});
