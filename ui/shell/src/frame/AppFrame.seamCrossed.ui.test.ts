// @vitest-environment happy-dom
// Living seams: an app frame's `seam.crossed` is recorded with the frame's pane as `to` and the pane the person just left
// as `from`; a hidden frame is ignored, and with the lab off nothing is kept.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InstalledApp } from "@mini/types";
import { AppFrame } from "./AppFrame";
import { frameById } from "./bridge";
import { api } from "../api/client";
import * as client from "../api/client";
import { focusedId, layout, winW } from "../state/store";
import { labSeams, resetLabsForTest } from "../state/labs";
import { clearSeams, seamLog } from "../state/seamsSession";

const N = "dev.mini.notes", B = "dev.mini.browser";
const notesItem = { id: "n1", appId: N, viewId: "main", slot: "pane" as const };
const browserItem = { id: "b1", appId: B, viewId: "main", slot: "pane" as const };
const app = { id: N, version: "1.0.0", enabled: true, manifest: { name: "Notes", entry: { ui: "ui/index.html" }, views: [{ id: "main", slots: ["pane"] }], capabilities: [], actions: [] } } as unknown as InstalledApp;
let root: HTMLElement;

beforeEach(() => {
  root = document.createElement("div"); document.body.append(root);
  vi.spyOn(HTMLIFrameElement.prototype, "contentWindow", "get").mockReturnValue({ postMessage: vi.fn() } as unknown as Window);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.spyOn(client, "hostUrl").mockReturnValue("http://localhost");
  vi.spyOn(api, "appToken").mockResolvedValue({ token: "token_0123456789" } as never);
  vi.spyOn(api, "settings").mockResolvedValue({});
  vi.spyOn(api, "started").mockResolvedValue({} as never);
  layout.value = { mode: 2, items: [browserItem, notesItem] }; winW.value = 1600;
});
afterEach(() => {
  act(() => { render(null, root); }); root.remove();
  clearSeams(); resetLabsForTest(); focusedId.value = null; layout.value = { mode: 1, items: [] };
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

const frameFor = async (hidden = false) => {
  await act(async () => { render(h(AppFrame, { item: notesItem, app, hidden }), root); });
  return frameById(notesItem.id)!;
};

it("records a paste into Notes as crossing from the Browser pane the person just left", async () => {
  labSeams.value = true;
  focusedId.value = "b1";
  focusedId.value = "n1";
  const frame = await frameFor();
  frame.handler({ type: "seam.crossed", kind: "link", via: "paste" });
  expect(seamLog.value).toHaveLength(1);
  expect(seamLog.value[0]).toMatchObject({ from: { app: B, item: "b1" }, to: { app: N, item: "n1" }, kind: "paste", content: "link" });
});

it("ignores a hidden frame, and keeps nothing with the lab off", async () => {
  focusedId.value = "b1";
  focusedId.value = "n1";
  let frame = await frameFor();
  frame.handler({ type: "seam.crossed", kind: "text", via: "paste" });
  expect(seamLog.value).toEqual([]);
  act(() => { render(null, root); });
  labSeams.value = true;
  focusedId.value = "b1";
  focusedId.value = "n1";
  frame = await frameFor(true);
  frame.handler({ type: "seam.crossed", kind: "text", via: "paste" });
  expect(seamLog.value).toEqual([]);
});
