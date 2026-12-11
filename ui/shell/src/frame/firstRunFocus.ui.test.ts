// @vitest-environment happy-dom
// The first run opens the Agent and raises `firstRunFocusAgent`: the Frame spends that signal once, moving keyboard focus onto the
// front view's iframe (the Agent then puts it in its message box), waits for a slow first load, and gives up quietly after the wait.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Frame } from "./Frame";
import { firstRunFocusAgent, layout } from "../state/store";
import { emptyLayout, type ShellLayout, type ViewItem } from "../state/layout";

vi.mock("./layer/FrameLayer", () => ({ FrameLayer: () => null, FrameSlot: () => null }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})) } };
});

const agent: ViewItem = { id: "ag1", appId: "dev.mini.agent", viewId: "main", slot: "pane" };
const withItems = (...items: ViewItem[]): ShellLayout => ({ ...emptyLayout(), items });
let root: HTMLElement;
const frames: HTMLElement[] = [];
const addFrame = () => {
  const f = document.createElement("iframe");
  f.setAttribute("data-item", agent.id);
  f.tabIndex = 0;
  document.body.appendChild(f);
  frames.push(f);
  return f;
};
const frameTick = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "requestAnimationFrame", "cancelAnimationFrame"] });
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  root = document.createElement("div");
  document.body.appendChild(root);
  layout.value = withItems(agent);
  act(() => render(h(Frame, {}), root));
});
afterEach(() => {
  act(() => render(null, root));
  root.remove();
  frames.splice(0).forEach((f) => f.remove());
  layout.value = emptyLayout();
  firstRunFocusAgent.value = false;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("spends the signal once and focuses the Agent's frame", async () => {
  const f = addFrame();
  act(() => { firstRunFocusAgent.value = true; });
  await frameTick(50);
  expect(firstRunFocusAgent.value).toBe(false);
  expect(document.activeElement).toBe(f);
});

it("waits for a frame that is drawn after a slow first load", async () => {
  act(() => { firstRunFocusAgent.value = true; });
  await frameTick(2500);
  expect(document.activeElement).toBe(document.body);
  const f = addFrame();
  await frameTick(100);
  expect(document.activeElement).toBe(f);
});

it("leaves focus alone when the frame never comes, and does not retry later", async () => {
  act(() => { firstRunFocusAgent.value = true; });
  await frameTick(6000);
  const f = addFrame();
  await frameTick(500);
  expect(document.activeElement).not.toBe(f);
  expect(firstRunFocusAgent.value).toBe(false);
});

it("does nothing when the first run did not open the Agent", async () => {
  const f = addFrame();
  await frameTick(500);
  expect(document.activeElement).not.toBe(f);
});
