// @vitest-environment happy-dom
// Closing an app that has changes that aren't saved (state/openApps.ts with state/frames.ts). It has a file of its own because the
// frame lifecycle, once started, stays on for every test after it.
import { expect, it, vi } from "vitest";
import { closeOpenApp, openRows, resetOpenAppsForTest, wireOpenApps } from "./openApps";
import { markUnsaved, parked, startFrameLifecycle } from "./frames";
import { apps, boot, contexts, focusedId, layout, openView, toasts } from "./store";

const NOTES = "dev.mini.notes", CANVAS = "dev.mini.canvas";
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane"], default: "pane" }] } }) as never;

it("an app with changes that aren't saved stays in the list when it is closed, and is not said to be closed", () => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  resetOpenAppsForTest();
  boot.value = { state: "ready" } as never;
  contexts.value = { active: { account: "a", workspace: "a/w" }, accounts: [] } as never;
  apps.value = [app(NOTES, "Notes"), app(CANVAS, "Canvas")];
  layout.value = { mode: 1, items: [] }; focusedId.value = null;
  wireOpenApps();
  startFrameLifecycle();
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
