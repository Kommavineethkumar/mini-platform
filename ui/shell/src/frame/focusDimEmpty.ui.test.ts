// @vitest-environment happy-dom
// A focus block (Labs: Dim everything but your focus) dims an empty pane too, and only while one pane is kept lit.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { focusDimActive, focusLit } from "../state/focusDimSignals";
import type { ShellLayout } from "../state/layout";
import { apps, layout, winW } from "../state/store";
import { Panes } from "./Panes";

const root = document.createElement("div");
document.body.appendChild(root);
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  winW.value = 1600;
  apps.value = [{ id: "a", enabled: true, manifest: { name: "A", views: [{ id: "main", title: "A", slots: ["pane"] }] } }] as never;
  layout.value = { mode: 2, items: [{ id: "a1", appId: "a", viewId: "main", slot: "pane" }] } as ShellLayout;
});
afterEach(() => { act(() => render(null, root)); focusDimActive.value = false; focusLit.value = null; apps.value = []; layout.value = { mode: 1, items: [] }; vi.unstubAllGlobals(); });

it("dims the empty pane while a block keeps the other one lit, and lets it go after", () => {
  act(() => render(h(Panes, {}), root));
  const scrim = () => root.querySelectorAll(".slot-empty .fd-scrim").length;
  expect(scrim()).toBe(0);
  act(() => { focusDimActive.value = true; });
  expect(scrim()).toBe(0);
  act(() => { focusLit.value = "a1"; });
  expect(scrim()).toBe(1);
  expect(root.querySelector("#pane-a1 .fd-scrim")).toBeNull();
  act(() => { focusDimActive.value = false; });
  expect(scrim()).toBe(0);
});
