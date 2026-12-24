// @vitest-environment happy-dom
// Closing an app that has changes that aren't saved (state/openApps.ts with state/frames.ts). It has a file of its own because the
// frame lifecycle, once started, stays on for every test after it.
import { beforeEach, expect, it, vi } from "vitest";
import { closeOpenApp, openRows, resetOpenAppsForTest, wireOpenApps } from "./openApps";
import { markUnsaved, parked, startFrameLifecycle } from "./frames";
import { setFrameReuseCheck } from "./frameLru";
import { CORE } from "./layout";
import { OTHER_PAGE, innerIdOf } from "./otherWorkspaceModel";
import { sidebarEntries, sidebarLayoutEntries } from "./sidebar";
import { apps, boot, closeView, contexts, focusedId, layout, openView, toasts } from "./store";

const NOTES = "dev.mini.notes", CANVAS = "dev.mini.canvas";
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane"], default: "pane" }] } }) as never;

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  resetOpenAppsForTest();
  boot.value = { state: "ready" } as never;
  contexts.value = { active: { account: "a", workspace: "a/w" }, accounts: [] } as never;
  apps.value = [app(NOTES, "Notes"), app(CANVAS, "Canvas")];
  layout.value = { mode: 1, items: [] }; focusedId.value = null;
  wireOpenApps();
  startFrameLifecycle(); setFrameReuseCheck(() => true);
  toasts.value = [];
});

it("an app with changes that aren't saved stays in the list when it is closed, and is not said to be closed", () => {
  openView({ appId: NOTES });
  openView({ appId: CANVAS });
  const id = layout.value.items.find((i) => i.appId === CANVAS)!.id;
  markUnsaved(id, true);
  closeOpenApp(CANVAS);
  expect(openRows.value.map((r) => [r.appId, r.front])).toEqual([[NOTES, true], [CANVAS, false]]);
  expect(parked.value.map((p) => p.item.id)).toContain(id);
  expect(toasts.value.map((t) => t.text)).toEqual(["Canvas is still open, because your latest changes in it aren't saved."]);
  markUnsaved(id, false);
});

it("what is open in it stays in the sidebar too, however it was closed", () => {
  const listed = () => sidebarLayoutEntries.value.map((e) => e.id);
  sidebarEntries.value = [{ appId: CANVAS, id: "a", kind: "item", title: "a", actions: [{ id: "close", label: "Close" }] }];
  for (const close of [() => closeOpenApp(CANVAS), () => closeView(layout.value.items.find((i) => i.appId === CANVAS)!.id)]) {
    openView({ appId: NOTES });
    openView({ appId: CANVAS });
    const id = layout.value.items.find((i) => i.appId === CANVAS)!.id;
    markUnsaved(id, true);
    close();
    expect(listed()).toEqual(["a"]);
    markUnsaved(id, false);
  }
  sidebarEntries.value = [];
});

it("Open brings back the same page, with what was typed in it", () => {
  openView({ appId: NOTES });
  openView({ appId: CANVAS });
  const id = layout.value.items.find((i) => i.appId === CANVAS)!.id;
  markUnsaved(id, true);
  closeOpenApp(CANVAS);
  toasts.value[0].onAction?.();
  expect(layout.value.items.map((i) => i.id)).toEqual([id]);
  // Closed once more from the screen, it is said again; closed while it is out of sight, it goes.
  closeOpenApp(CANVAS);
  expect(parked.value.map((p) => p.item.id)).toContain(id);
  expect(toasts.value.filter((t) => t.text.startsWith("Canvas is still open"))).not.toHaveLength(0);
  closeOpenApp(CANVAS);
  expect(parked.value.map((p) => p.item.id)).not.toContain(id);
  expect(openRows.value.map((r) => r.appId)).toEqual([NOTES]);
  markUnsaved(id, false);
});

it("a pane from another workspace comes back as itself too", () => {
  const pane = { id: "o1", appId: CORE, viewId: OTHER_PAGE, slot: "pane" as const, params: { context: { account: "a", workspace: "a/x" }, app: CANVAS, view: "main" } };
  layout.value = { mode: 1, items: [pane] }; focusedId.value = "o1";
  markUnsaved(innerIdOf("o1"), true);
  closeView("o1");
  expect(layout.value.items.map((i) => i.id)).not.toContain("o1");
  expect(toasts.value).toHaveLength(1);
  toasts.value[0].onAction?.();
  expect(layout.value.items).toEqual([pane]);
  markUnsaved(innerIdOf("o1"), false);
});
