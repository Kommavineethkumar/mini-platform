// @vitest-environment happy-dom
// Living seams: an app frame's `seam.crossed` is recorded with the frame's pane as `to` and, as `from`, the pane whose
// frame said `seam.lifted` (it copied or started a drag); a hidden frame is ignored, and with the lab off nothing is kept.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InstalledApp } from "@mini/types";
import { AppFrame } from "./AppFrame";
import { frameById } from "./bridge";
import { api } from "../api/client";
import * as client from "../api/client";
import { layout, winW } from "../state/store";
import { labSeams, resetLabsForTest } from "../state/labs";
import { clearSeams, seamLog } from "../state/seamsSession";
import { liftsNow, recordAppCrossing, recordAppLift } from "../state/seamsCrossed";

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
  clearSeams(); resetLabsForTest(); layout.value = { mode: 1, items: [] };
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

const frameFor = async (hidden = false) => {
  await act(async () => { render(h(AppFrame, { item: notesItem, app, hidden }), root); });
  return frameById(notesItem.id)!;
};
const browserCopied = () => recordAppLift({ app: B, item: "b1" }, { via: "copy", ended: false });

it("records a paste into Notes as crossing from the Browser pane that copied it", async () => {
  labSeams.value = true;
  browserCopied();
  const frame = await frameFor();
  frame.handler({ type: "seam.crossed", kind: "link", via: "paste" });
  expect(seamLog.value).toHaveLength(1);
  expect(seamLog.value[0]).toMatchObject({ from: { app: B, item: "b1" }, to: { app: N, item: "n1" }, kind: "paste", content: "link" });
});

it("takes the frame's own seam.lifted: a paste of what Notes copied itself is not a seam", async () => {
  labSeams.value = true;
  browserCopied();
  const frame = await frameFor();
  frame.handler({ type: "seam.lifted", via: "copy", ended: false });
  expect(liftsNow().copy?.end).toEqual({ app: N, item: "n1" });
  frame.handler({ type: "seam.crossed", kind: "text", via: "paste" });
  expect(seamLog.value).toEqual([]);
});

it("a hidden frame's copy makes the last copy unknown, so nothing is recorded", async () => {
  labSeams.value = true;
  browserCopied();
  const frame = await frameFor(true);
  frame.handler({ type: "seam.lifted", via: "copy", ended: false });
  expect(liftsNow().copy).toBeNull();
});

it("ignores a hidden frame's crossing, and keeps nothing with the lab off", async () => {
  browserCopied();
  let frame = await frameFor();
  frame.handler({ type: "seam.crossed", kind: "text", via: "paste" });
  expect(seamLog.value).toEqual([]);
  act(() => { render(null, root); });
  labSeams.value = true;
  browserCopied();
  frame = await frameFor(true);
  frame.handler({ type: "seam.crossed", kind: "text", via: "paste" });
  expect(seamLog.value).toEqual([]);
});

it("a drag between panes: a drop that lands in Notes is recorded from the Browser pane whose drag is under way, kind only, once", async () => {
  labSeams.value = true;
  recordAppLift({ app: B, item: "b1" }, { via: "drag", ended: false });
  const frame = await frameFor();
  // An extra field a careless app might add is never kept.
  frame.handler({ type: "seam.crossed", kind: "image", via: "drop", name: "plan.png" } as never);
  expect(seamLog.value).toHaveLength(1);
  expect(seamLog.value[0]).toMatchObject({ from: { app: B, item: "b1" }, to: { app: N, item: "n1" }, kind: "drop", content: "image" });
  expect(JSON.stringify(seamLog.value)).not.toContain("plan");
  expect(liftsNow().drag).toBeNull(); // the drop used the drag up: a second drop is not from it
  vi.spyOn(Date, "now").mockReturnValue(Date.now() + 5000);
  frame.handler({ type: "seam.crossed", kind: "image", via: "drop" });
  expect(seamLog.value).toHaveLength(1);
});

it("a living source: Notes' seam.changed marks the crossing that carried what it lifted, from its own pane only", async () => {
  labSeams.value = true;
  const frame = await frameFor();
  frame.handler({ type: "seam.lifted", via: "copy", ended: false, source: "s1" });
  browserPastes();
  expect(seamLog.value[0]).toMatchObject({ from: { app: N, item: "n1" }, source: "s1" });
  frame.handler({ type: "seam.changed", source: "s2" });
  expect(seamLog.value[0]?.changed).toBeUndefined();
  frame.handler({ type: "seam.changed", source: "s1" });
  expect(seamLog.value[0]?.changed).toBe(true);
});

/** The Browser pane takes the paste of what Notes copied. */
function browserPastes() { recordAppCrossing({ app: B, item: "b1" }, { kind: "text", via: "paste", landing: "b9" }); }
