// @vitest-environment happy-dom
// A Browser pane moved to a window of its own goes on with the tab in it, not with the page it was once opened at.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { apps, hooks, layout, tearOff } from "./store";
import { toolbarStates } from "./toolbar";
import { shownAs } from "./viewRows";

const BROWSER = "dev.mini.browser";
const opened = vi.fn();
const paramsOf = () => JSON.parse(new URL(String(opened.mock.calls[0]?.[0])).searchParams.get("params") ?? "null");

beforeEach(() => {
  hooks.shownAs = shownAs; // as frame/WindowApp.tsx does
  apps.value = [{ id: BROWSER, enabled: true, scope: { kind: "local" }, manifest: { name: "Browser", capabilities: [], views: [{ id: "main", slots: ["pane"] }] } }] as never;
  layout.value = { mode: 2, items: [
    { id: "a", appId: BROWSER, viewId: "main", slot: "pane" },
    { id: "b", appId: BROWSER, viewId: "main", slot: "pane", params: { url: "https://old.example/", fresh: true } },
  ] } as never;
  opened.mockReset().mockReturnValue({ closed: false });
  vi.stubGlobal("open", opened);
});
afterEach(() => { vi.unstubAllGlobals(); toolbarStates.value = {}; });

it("takes the tab the pane shows", () => {
  toolbarStates.value = { b: { tabId: "t_now", items: [], menu: [] } } as never;
  expect(tearOff(["b"])).toBe(true);
  expect(paramsOf()).toEqual({ tabId: "t_now", adoptFrom: "b", moveTab: true });
  expect(layout.value.items.map((i) => i.id)).toEqual(["a"]);
});

it("keeps what it was opened with while the pane has not said which tab it shows", () => {
  expect(tearOff(["b"])).toBe(true);
  expect(paramsOf()).toEqual({ url: "https://old.example/", fresh: true });
});
