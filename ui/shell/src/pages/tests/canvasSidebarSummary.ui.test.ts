// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InstalledApp, WidgetData, WidgetState } from "@mini/types";
import { api } from "../../api/client";
import { apps, contexts, flushSave, focusedId, layout } from "../../state/store";
import { emptyLayout } from "../../state/layout";
import { orgAudience, presenting, widgetsWhenLocked } from "../../state/audience";
import { protection } from "../../state/lock";
import { usageInfo } from "../../state/usage";
import { sidebarWidgets, widgetStates } from "../../state/widgets";
import { instanceKey } from "../../state/widgetsModel";
import { SidebarWidgets } from "../../frame/sidebar/Widgets";
import { boardsWidget } from "../../../../../apps/canvas/src/widgets";

const CANVAS = "dev.mini.canvas";
const NEARBY = "dev.test.notes";
const WIDGET = "boards";
function installed(id: string, name: string): InstalledApp {
  return {
    id, version: "1.0.0", scope: { kind: "user" }, enabled: true, required: false, source: "local", sha256: "fixture", installedAt: 1, dir: "",
    manifest: {
      schema: "mini.app/v1", id, name, version: "1.0.0", publisher: { id: "dev.test", name: "Fixture" }, entry: {},
      actions: [], capabilities: [], views: [{ id: "main", title: name, slots: ["pane"] }],
      widgets: [{ id: WIDGET, title: name, action: id + ".widget.read.v1", sizes: ["m"], defaultSize: "m", placements: ["sidebar"], privacy: "private" }],
    },
  };
}

it("keeps Canvas summary rows passive, with only the existing Open Canvas control", async () => {
  const now = Date.now();
  const canvas = boardsWidget([
    { kind: "workspace", shapes: 4, frames: 1, texts: 0, capped: false, editedAt: now - 1_000 },
    { kind: "project", shapes: 7, frames: 2, texts: 0, capped: false, editedAt: now - 2_000 },
  ], now);
  const nearby: WidgetData = { kind: "list", title: "Notes", private: true, items: [
    { id: "one", title: "Example note", private: true, open: { app: NEARBY, view: "main", params: { note: "one" } } },
  ] };
  const watch = vi.spyOn(api, "widgetWatch").mockResolvedValue({ watching: 2 });
  const read = vi.spyOn(api, "widgetRead").mockImplementation(async (appId): Promise<WidgetState> => ({
    appId, widget: WIDGET, key: instanceKey(appId, WIDGET), status: "ok", data: appId === CANVAS ? canvas : nearby, updatedAt: now,
    refreshSec: 60, effectiveRefreshSec: 60, throttled: false, visible: true,
  }));
  const fetch = vi.fn(async () => { throw new Error("This offline fixture makes no Host calls"); });
  vi.stubGlobal("fetch", fetch);
  const prior = [apps.peek(), contexts.peek(), focusedId.peek(), layout.peek(), protection.peek(), presenting.peek(), sidebarWidgets.peek(), widgetStates.peek(),
    usageInfo.peek(), orgAudience.peek(), widgetsWhenLocked.peek()] as const;
  apps.value = [installed(CANVAS, "Canvas"), installed(NEARBY, "Notes")];
  contexts.value = null;
  protection.value = null;
  presenting.value = false;
  orgAudience.value = {};
  widgetsWhenLocked.value = "redact";
  usageInfo.value = { enabled: false } as NonNullable<typeof usageInfo.value>;
  layout.value = emptyLayout();
  focusedId.value = null;
  widgetStates.value = {};
  sidebarWidgets.value = [CANVAS, NEARBY].map((app) => ({ id: app, app, widget: WIDGET, size: "m" }));
  const root = document.createElement("div");
  document.body.append(root);
  try {
    await act(async () => { render(h(SidebarWidgets, {}), root); });
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    const card = (app: string) => root.querySelector<HTMLElement>('[data-widget="' + app + '/boards"]')!;
    const canvasCard = card(CANVAS);
    const otherCard = card(NEARBY);
    await act(async () => {
      canvasCard.querySelector<HTMLButtonElement>("button.sw-title")!.click();
      otherCard.querySelector<HTMLButtonElement>("button.sw-title")!.click();
    });

    const rows = [...canvasCard.querySelectorAll<HTMLElement>(".wv-row")];
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain("Team canvas");
    expect(rows[0].textContent).toContain("4 shapes");
    expect(rows[1].textContent).toContain("Project canvas");
    expect(rows[1].textContent).toContain("7 shapes");
    expect(rows.every((row) => row.tagName === "DIV" && row.tabIndex === -1 && !row.hasAttribute("title"))).toBe(true);
    expect(canvasCard.querySelector(".wv-foot")).toBeNull();
    expect([...canvasCard.querySelectorAll(".sw-body button")].map((b) => b.textContent)).toEqual(["Open Canvas"]);
    expect(widgetStates.peek()[instanceKey(CANVAS, WIDGET)].data).toEqual(canvas);

    expect(layout.peek().items).toHaveLength(0);
    await act(async () => canvasCard.querySelector<HTMLButtonElement>("button.sw-open")!.click());
    expect(layout.peek().items).toHaveLength(1);
    expect(layout.peek().items[0]).toMatchObject({ appId: CANVAS, viewId: "main" });
    expect(layout.peek().items[0].params ?? null).toBeNull();

    const stillInteractive = otherCard.querySelector<HTMLButtonElement>("button.wv-row")!;
    expect(stillInteractive.title).toBe("Open Example note");
    await act(async () => stillInteractive.click());
    expect(layout.peek().items.find((p) => p.id === focusedId.peek())).toMatchObject({ appId: NEARBY, viewId: "main", params: { note: "one" } });

    const privateOutputsHidden = () => {
      expect(canvasCard.querySelector(".sw-open, button.wv-row, button.wv-foot")).toBeNull();
      expect(canvasCard.textContent).not.toMatch(/Team canvas|Project canvas|4 shapes|7 shapes/);
    };
    await act(async () => { presenting.value = true; });
    privateOutputsHidden();
    await act(async () => { orgAudience.value = { presenting: "hidden" }; });
    privateOutputsHidden();
    await act(async () => {
      presenting.value = false;
      orgAudience.value = {};
      protection.value = { state: "locked" } as NonNullable<typeof protection.value>;
    });
    privateOutputsHidden();

    expect(read.mock.calls).toEqual([[CANVAS, WIDGET, undefined, false], [NEARBY, WIDGET, undefined, false]]);
    expect(watch).toHaveBeenCalledExactlyOnceWith("sidebar", [
      { app: CANVAS, widget: WIDGET, input: undefined },
      { app: NEARBY, widget: WIDGET, input: undefined },
    ]);
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    flushSave();
    act(() => { render(null, root); });
    root.remove();
    [apps.value, contexts.value, focusedId.value, layout.value, protection.value, presenting.value, sidebarWidgets.value, widgetStates.value,
      usageInfo.value, orgAudience.value, widgetsWhenLocked.value] = prior;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
