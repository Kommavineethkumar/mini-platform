// @vitest-environment happy-dom
// Dragging the window edge fires the ResizeObserver every frame; only crossing the 640 px line changes what the Editor draws.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { options, render, type VNode } from "preact";
import { act } from "preact/test-utils";
import { App } from "../src/App";

const mocks = vi.hoisted(() => ({ write: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn() }));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  fs: mocks, context: { workspace: "ws-a" }, view: {}, ui: { setTitle: () => {}, toast: () => {} }, handle: () => () => {}, on: () => () => {},
} }));

type Fire = (width: number) => void;
let fire: Fire = () => { throw new Error("no ResizeObserver yet"); };
let root: HTMLDivElement;
let renders = 0;
const realRO = globalThis.ResizeObserver;
const realDiffed = options.diffed;

beforeEach(async () => {
  localStorage.clear(); vi.clearAllMocks();
  mocks.list.mockResolvedValue([{ name: "a.txt", kind: "file" }]);
  mocks.stat.mockResolvedValue({ kind: "file", size: 1, mtime: 1 });
  mocks.read.mockResolvedValue("a");
  globalThis.ResizeObserver = class {
    constructor(cb: ResizeObserverCallback) {
      fire = (width) => cb([{ contentRect: { width } } as ResizeObserverEntry], this as unknown as ResizeObserver);
    }
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  options.diffed = (v: VNode) => { if (v.type === App) renders++; realDiffed?.(v); };
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(root.querySelector('.trow[title="a.txt"]')).toBeTruthy());
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  options.diffed = realDiffed; globalThis.ResizeObserver = realRO;
});

it("a 60-frame drag that stays wide does not re-render the Editor; crossing 640 px re-renders once and goes compact", async () => {
  renders = 0;
  for (let i = 0; i < 60; i++) await act(async () => { fire(900 + i); });
  expect(renders).toBe(0);
  expect(root.querySelector(".ed")?.classList.contains("compact")).toBe(false);

  for (let i = 0; i < 60; i++) await act(async () => { fire(639 - i); });
  expect(root.querySelector(".ed")?.classList.contains("compact")).toBe(true);
  expect(renders).toBeLessThanOrEqual(2); // the flip itself, plus the file tree closing in compact mode

  renders = 0;
  await act(async () => { fire(640); });
  expect(root.querySelector(".ed")?.classList.contains("compact")).toBe(false);
  expect(renders).toBeGreaterThan(0);
});

it("in a narrow pane a press beside the open file list, or Escape in it, puts it away", async () => {
  const at = <T extends HTMLElement>(sel: string) => root.querySelector<T>(sel);
  expect(at(".tree-scrim")).toBeNull(); // beside the file there is nothing to put away
  await act(async () => { fire(400); });
  expect(at(".welcome-s")?.textContent).not.toContain("sidebar"); // the words name only what is on the screen
  const show = () => act(async () => { at('button[aria-label="Show files"]')?.click(); });
  await show();
  expect(at(".tree-col")).toBeTruthy();
  await act(async () => { at(".tree-scrim")?.click(); });
  expect(at(".tree-col")).toBeNull();
  await show();
  await act(async () => { at(".trow")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  expect(at(".tree-col")).toBeNull();
});
