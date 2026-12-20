// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { personalCollabScope } from "@mini/types";
import { App } from "../src/App";
import type { BoxShape } from "../src/model";

const mock = vi.hoisted(() => ({
  collab: undefined as unknown,
  settings: { labsDroplet: false },
  listeners: new Set<(s: { labsDroplet: boolean }) => void>(),
}));
vi.mock("@mini/sdk", () => {
  const unexpected = () => { throw new Error("No host action in the Canvas focus fixture"); };
  return {
    CollabConflictError: class extends Error {},
    MiniApiError: class extends Error {},
    isCollabPermissionError: unexpected,
    serveWorkHere: unexpected,
    workHereSource: unexpected,
    workHereOf: unexpected,
    isMiniError: (e: unknown): e is Error => e instanceof Error,
    mini: {
      get collab() { return mock.collab; },
      get settings() { return mock.settings; },
      context: { workspace: "local:fixture" },
      view: { params: {} },
      on(event: string, listener: (s: { labsDroplet: boolean }) => void) {
        if (event !== "settings") return () => {};
        mock.listeners.add(listener);
        return () => mock.listeners.delete(listener);
      },
      handle: () => () => {},
      activeInterval: () => () => {},
      ui: { setTitle: () => {}, toast: unexpected },
    },
  };
});

const scope = personalCollabScope("local:fixture", { workspace: "Fixture" });
const shape: BoxShape = { kind: "rect", parent: { id: "root", pos: "V" }, x: 100, y: 100, w: 120, h: 80, rot: 0, fill: "accent", stroke: "accent" };
const shapeEntry = { id: "fx:1", value: shape, seq: 1, by: "fixture", at: 1 };
let root: HTMLDivElement;
let outside: HTMLButtonElement;
let writes: ReturnType<typeof vi.fn>;
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  outside = document.body.appendChild(document.createElement("button"));
  outside.textContent = "Outside";
  const size = (value: number) => function (this: HTMLElement) { return this.classList.contains("stage") ? value : 0; };
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(size(800));
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(size(600));
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  const context = new Proxy({}, { get: (_target, k) => k === "measureText" ? (s: string) => ({ width: s.length * 7 }) : () => {}, set: () => true });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((() => context) as unknown as typeof HTMLCanvasElement.prototype.getContext);
  writes = vi.fn(async () => { throw new Error("No room write in this fixture"); });
  mock.collab = {
    scope: () => scope,
    onScope: () => () => {},
    room: async (name: string) => ({
      name, scope, status: "live", readOnly: false, capabilities: scope.capabilities,
      entries: () => name === "canvas" ? [shapeEntry] : [],
      arrangement: () => name === "canvas" ? { coords: { relativeAfter: 0 } } : {},
      get: (id: string) => name === "canvas" && id === shapeEntry.id ? shapeEntry : undefined,
      presence: () => [], subscribe: () => () => {}, setPresence: () => {}, close: () => {},
      batch: writes, arrange: writes, update: writes, patch: writes, remove: writes,
    }),
  };
});
afterEach(async () => {
  document.documentElement.removeAttribute("data-frame-hidden");
  await act(() => render(null, root));
  root.remove();
  outside.remove();
  mock.settings = { labsDroplet: false };
  mock.listeners.clear();
  mock.collab = undefined;
  vi.restoreAllMocks();
});
const need = <T,>(value: T | null): T => {
  if (value === null) throw new Error("Missing Canvas removal fixture control");
  return value;
};
const bar = () => root.querySelector(".colour-bar");
const droplet = () => root.querySelector(".canvas-droplet");
const flip = (labsDroplet: boolean) => act(() => {
  mock.settings = { labsDroplet };
  for (const fn of mock.listeners) fn(mock.settings);
});

it.each(["colour chip", "outside", "hidden", "Droplet button"] as const)("keeps keyboard focus when Canvas swaps selection bars: %s", async (owner) => {
  const reverse = owner === "Droplet button";
  mock.settings = { labsDroplet: reverse };
  await act(async () => { render(<App />, root); });
  const canvas = need(root.querySelector<HTMLCanvasElement>("canvas[tabindex]"));
  await vi.waitFor(() => expect(canvas.getAttribute("aria-label")).toBe("Canvas with 1 shape"));
  canvas.focus();
  await act(() => {
    canvas.dispatchEvent(new KeyboardEvent("keydown", { key: "a", ctrlKey: true, metaKey: true, bubbles: true, cancelable: true }));
  });
  await vi.waitFor(() => expect(canvas.getAttribute("aria-label")).toBe("Canvas with 1 shape, 1 selected"));
  const oldBar = need(reverse ? droplet() : bar());
  expect(reverse ? bar() : droplet()).toBeNull();
  const old = need(oldBar.querySelector<HTMLButtonElement>(reverse ? "button" : 'button[aria-pressed="true"]'));
  old.focus();
  expect(document.activeElement).toBe(old);
  if (owner === "outside") outside.focus();
  if (owner === "hidden") document.documentElement.setAttribute("data-frame-hidden", "");

  await flip(!reverse);

  expect(old.isConnected).toBe(false);
  expect(oldBar.isConnected).toBe(false);
  expect(reverse ? droplet() : bar()).toBeNull();
  expect(reverse ? bar() : droplet()).not.toBeNull();
  expect(root.querySelector("canvas[tabindex]")).toBe(canvas);
  expect(canvas.getAttribute("aria-label")).toBe("Canvas with 1 shape, 1 selected");
  expect(writes).not.toHaveBeenCalled();
  if (owner === "hidden") expect(document.activeElement).not.toBe(canvas);
  else expect(document.activeElement === (owner === "outside" ? outside : canvas)).toBe(true);
});
