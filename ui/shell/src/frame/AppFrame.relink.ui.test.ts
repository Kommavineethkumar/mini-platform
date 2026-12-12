// @vitest-environment happy-dom
// `mini app dev` links an open app's folder again: the host says `apps.changed {change: "relinked"}` and that app's open frame
// gets a new page (a new iframe element). A frame of another app keeps the page it has.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { AppFrame } from "./AppFrame";
import { api } from "../api/client";
import * as client from "../api/client";
import { appReloads } from "../state/appReloads";
import { handleEvent, layout, winW } from "../state/store";

const mk = (id: string) => ({ id, version: "1.0.0", enabled: true, manifest: { name: id, entry: { ui: "ui/index.html" }, views: [{ id: "main", slots: ["pane"] }], capabilities: [], actions: [] } }) as never;
const mine = { id: "f1", appId: "dev.acme.mine", viewId: "main", slot: "pane" as const };
const other = { id: "f2", appId: "dev.acme.other", viewId: "main", slot: "pane" as const };
let root: HTMLElement;

beforeEach(() => {
  root = document.createElement("div"); document.body.append(root);
  vi.spyOn(HTMLIFrameElement.prototype, "contentWindow", "get").mockReturnValue({ postMessage: vi.fn() } as unknown as Window);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.spyOn(client, "hostUrl").mockReturnValue("http://localhost");
  vi.spyOn(api, "appToken").mockResolvedValue({ token: "token_0123456789" } as never);
  vi.spyOn(api, "settings").mockResolvedValue({});
  vi.spyOn(api, "started").mockResolvedValue({} as never);
  layout.value = { mode: 1, items: [mine, other] }; winW.value = 1600;
  appReloads.value = {};
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const frames = () => ({
  mine: root.querySelector(`iframe[data-item="f1"]`),
  other: root.querySelector(`iframe[data-item="f2"]`),
});

it("replaces the iframe of the relinked app and leaves another app's iframe alone", async () => {
  await act(async () => { render(h("div", null, h(AppFrame, { item: mine, app: mk(mine.appId) }), h(AppFrame, { item: other, app: mk(other.appId) })), root); });
  const before = frames();
  expect(before.mine).not.toBeNull();
  expect(before.other).not.toBeNull();
  await act(async () => { handleEvent({ type: "apps.changed", appId: mine.appId, change: "relinked", at: 1 }); });
  const after = frames();
  expect(after.mine).not.toBeNull();
  expect(after.mine).not.toBe(before.mine);
  expect(after.other).toBe(before.other);
});

it("does not reload for a plain install of the same app", async () => {
  await act(async () => { render(h(AppFrame, { item: mine, app: mk(mine.appId) }), root); });
  const before = frames().mine;
  await act(async () => { handleEvent({ type: "apps.changed", appId: mine.appId, change: "installed", at: 1 }); });
  expect(frames().mine).toBe(before);
});
