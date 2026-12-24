// @vitest-environment happy-dom
// A question for the Agent reaches an Agent that is already running once. `openView` hands the words to a running view
// (`view.params`), and the Agent sends what the command bar or the home page asks, so a second hand-off would send it twice.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { emptyLayout, type ShellLayout, type ViewItem } from "../state/layout";
import { layoutMode } from "../state/layoutModeModel";
import { apps, closeView, layout, recents, winW } from "../state/store";
import { viewParamsCommand } from "../state/viewParams";
import { registerFrame } from "./bridge";
import { askAgent } from "./Palette";
import { Panes } from "./Panes";

vi.mock("./layer/FrameLayer", () => ({ FrameSlot: () => null, FrameLayer: () => null }));

const AGENT = "dev.mini.agent";
const agent = { id: AGENT, enabled: true, scope: { kind: "local" }, manifest: { id: AGENT, name: "Agent", category: "agent", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: "Agent", slots: ["pane"] }] } } as never;
const ONCE = [{ mini: 1, ...viewParamsCommand({ prompt: "Plan my week", source: "palette" }) }];

let root: HTMLElement;
let unregister: () => void;
let win: { postMessage: ReturnType<typeof vi.fn> };
const commands = () => win.postMessage.mock.calls.map((c) => c[0]).filter((m) => m?.type === "command");

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  winW.value = 1600; layoutMode.value = "shell";
  apps.value = [agent];
  const open: ViewItem = { id: "a1", appId: AGENT, viewId: "main", slot: "pane", col: 0 };
  layout.value = { ...emptyLayout(), mode: 2, items: [open] } as ShellLayout;
  win = { postMessage: vi.fn() };
  const reg = registerFrame({ itemId: "a1", appId: AGENT, win: win as unknown as Window, hostOrigin: "http://localhost", handler: () => {} });
  reg.ctx.ready = true;
  unregister = reg.unregister;
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); unregister(); apps.value = []; layout.value = emptyLayout(); vi.unstubAllGlobals(); });

it("from the command bar", () => {
  expect(askAgent("Plan my week")).toBe(true);
  expect(commands()).toEqual(ONCE);
});

it("from the home page beside it, which leaves the Agent where it is", async () => {
  act(() => render(h(Panes, {}), root));
  const input = root.querySelector<HTMLTextAreaElement>(".home-ask-input");
  if (!input) throw new Error("no question");
  act(() => { input.value = "Plan my week"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  expect(commands()).toEqual(ONCE);
  expect(layout.value.items.map((i) => i.id)).toEqual(["a1"]);
});

it("the words are not kept with the view, so nothing that starts it again sends them again", () => {
  askAgent("Plan my week");
  expect(layout.value.items[0]?.params).toBeUndefined();
  closeView("a1");
  expect(recents.value[0]).toMatchObject({ appId: AGENT, viewId: "main" });
  expect(recents.value[0]?.params).toBeUndefined();
});
