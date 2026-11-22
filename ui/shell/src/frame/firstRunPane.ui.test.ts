// @vitest-environment happy-dom
// The first-run choice stands in for the empty pane. The two used to be drawn on top of each other: two headings, two
// rows of buttons, and the pane's own buttons still reachable behind the choice.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Panes } from "./Panes";
import { apps, firstRunChoice, firstRunShown, layout, winW } from "../state/store";
import { emptyLayout } from "../state/layout";
import { layoutMode } from "../state/layoutModeModel";

vi.mock("./layer/FrameLayer", () => ({ FrameSlot: () => null, FrameLayer: () => null }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})), iconUrl: () => "" } };
});

const app = (id: string, name: string, category: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name, category, capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;

let root: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  winW.value = 1400; layoutMode.value = "shell";
  apps.value = [app("dev.mini.agent", "Agent", "agent"), app("dev.mini.notes", "Notes", "productivity")];
  layout.value = emptyLayout();
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); firstRunChoice.value = false; vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("an empty workspace shows the empty pane", () => {
  firstRunChoice.value = false;
  act(() => render(h(Panes, {}), root));
  expect(firstRunShown.value).toBe(false);
  expect(root.querySelectorAll(".slot-empty").length).toBe(1);
});

it("the first-run choice replaces the empty pane instead of sitting on top of it", () => {
  firstRunChoice.value = true;
  act(() => render(h(Panes, {}), root));
  expect(firstRunShown.value).toBe(true);
  expect(root.querySelectorAll(".slot-empty").length).toBe(0);
  act(() => { firstRunChoice.value = false; });
  expect(root.querySelectorAll(".slot-empty").length).toBe(1);
});

it("is not shown when there is nothing to offer, so the empty pane stays", () => {
  apps.value = [app("dev.mini.notes", "Notes", "productivity")];
  firstRunChoice.value = true;
  act(() => render(h(Panes, {}), root));
  expect(firstRunShown.value).toBe(false);
  expect(root.querySelectorAll(".slot-empty").length).toBe(1);
});
