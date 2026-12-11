// @vitest-environment happy-dom
// Each frame that opens leaves a record in `frameOpens`, including the ones that never got ready.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InstalledApp } from "@mini/types";
import { AppFrame } from "./AppFrame";
import { api, HostError } from "../api/client";
import * as client from "../api/client";
import { layout, winW } from "../state/store";
import { frameOpens } from "../state/frameTiming";

const appId = "dev.mini.notes";
const item = { id: "n1", appId, viewId: "main", slot: "pane" as const };
const app = { id: appId, version: "1.0.0", enabled: true, manifest: { name: "Notes", entry: { ui: "ui/index.html" }, views: [{ id: "main", slots: ["pane"] }], capabilities: [], actions: [] } } as unknown as InstalledApp;
let root: HTMLElement;

beforeEach(() => {
  root = document.createElement("div"); document.body.append(root);
  frameOpens.value = [];
  vi.spyOn(HTMLIFrameElement.prototype, "contentWindow", "get").mockReturnValue({ postMessage: vi.fn() } as unknown as Window);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.spyOn(client, "hostUrl").mockReturnValue("http://localhost");
  vi.spyOn(api, "settings").mockResolvedValue({});
  vi.spyOn(api, "started").mockResolvedValue({} as never);
  layout.value = { mode: 1, items: [item] }; winW.value = 1600;
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); }); };

it("records an open whose token was refused as not ok", async () => {
  vi.spyOn(api, "appToken").mockRejectedValue(new HostError(403, { code: "forbidden", message: "" }));
  await act(async () => { render(h(AppFrame, { item, app }), root); });
  await flush();
  expect(frameOpens.value).toHaveLength(1);
  expect(frameOpens.value[0]).toMatchObject({ app: appId, instance: "n1", ok: false });
});

it("records an open that was unmounted before it got ready as not ok", async () => {
  vi.spyOn(api, "appToken").mockReturnValue(new Promise(() => {}));
  await act(async () => { render(h(AppFrame, { item, app }), root); });
  await flush();
  expect(frameOpens.value).toHaveLength(0);
  act(() => { render(null, root); });
  expect(frameOpens.value).toHaveLength(1);
  expect(frameOpens.value[0]).toMatchObject({ app: appId, ok: false });
});
