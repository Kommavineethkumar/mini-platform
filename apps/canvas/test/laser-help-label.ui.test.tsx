// @vitest-environment happy-dom
// The Laser shortcut should be discoverable without arming it or making a board edit.
import { expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const mocks = vi.hoisted(() => ({
  collab: undefined as unknown,
  settings: { labsLaser: false },
  settingsListeners: new Set<(settings: { labsLaser: boolean }) => void>(),
}));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  const handle = () => () => {};
  return {
    ...real,
    mini: {
      get collab() { return mocks.collab; },
      get context() { return { workspace: "ws_1" }; },
      get settings() { return mocks.settings; },
      view: { params: {} },
      on: (event: string, cb: (settings: { labsLaser: boolean }) => void) => {
        if (event !== "settings") return () => {};
        mocks.settingsListeners.add(cb);
        return () => { mocks.settingsListeners.delete(cb); };
      },
      handle,
      duplicate: real.makeDuplicate(handle),
      ui: { setTitle: () => {}, toast: vi.fn() },
      activeInterval: () => () => {},
    },
  };
});
import { App } from "../src/App";
import { fakeCollab, relay, teamScope } from "./teamNet";

const must = <T,>(node: T | null): T => {
  if (node === null) throw new Error("Missing mounted help or board control");
  return node;
};

it("updates the view-only Laser shortcut in open help without arming it", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const context = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, {
    get: (_t, name) => name === "measureText" ? () => ({ width: 7 }) : () => {},
    set: () => true,
  })) as unknown as typeof context;
  const fakeResize = !globalThis.ResizeObserver;
  if (fakeResize) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
  const net = relay();
  const { collab, kv } = fakeCollab(teamScope("viewer"), net);
  const kvSet = vi.spyOn(kv, "set"), kvDelete = vi.spyOn(kv, "delete"), kvExchange = vi.spyOn(kv, "compareExchange");
  mocks.collab = collab;
  const sheet = () => host.querySelector<HTMLElement>('[role="dialog"].canvas-keys:not([data-exit])');
  const rows = () => [...must(must(sheet()).querySelector('[aria-label="View"]')).querySelectorAll("dl > div")];
  const laserShortcuts = () => rows().filter((r) => r.querySelector("dd")?.textContent?.trim() === "K")
    .map((r) => r.querySelector("dt")?.textContent?.trim());
  const toggle = (labsLaser: boolean) => act(async () => {
    mocks.settings = { labsLaser };
    for (const notify of mocks.settingsListeners) notify(mocks.settings);
  });
  const press = (target: Element, key: string, shiftKey = false) => {
    const e = new KeyboardEvent("keydown", { key, shiftKey, bubbles: true, cancelable: true });
    act(() => { target.dispatchEvent(e); });
    return e;
  };

  try {
    await act(async () => { render(<App />, host); });
    await vi.waitFor(() => expect(host.textContent).toContain("Shapes appear here when someone who can edit adds them."));
    const canvas = must(host.querySelector("canvas"));
    const originalStore = JSON.stringify([...kv.store.entries()]);
    kvSet.mockClear(); kvDelete.mockClear(); kvExchange.mockClear();
    canvas.focus();
    expect(press(canvas, "?", true).defaultPrevented).toBe(true);
    const dialog = must(sheet());
    await vi.waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    const focused = must(document.activeElement);
    expect(dialog.getAttribute("aria-label")).toBe("Keyboard shortcuts");
    expect(dialog.querySelector('[aria-label="Edit"]')).toBeNull();
    expect(laserShortcuts()).toEqual([]);

    await toggle(true);
    const whileOn = laserShortcuts();
    expect(sheet()).toBe(dialog);
    expect(document.activeElement).toBe(focused);
    expect(host.querySelector(".laser-pill")).toBeNull();
    await toggle(false);
    expect(laserShortcuts()).toEqual([]);
    expect(sheet()).toBe(dialog);
    expect(document.activeElement).toBe(focused);
    expect(dialog.getAttribute("aria-label")).toBe("Keyboard shortcuts");
    expect(host.querySelector(".laser-pill")).toBeNull();
    expect(press(focused, "Escape").defaultPrevented).toBe(true);
    expect(sheet()).toBeNull();
    expect(document.activeElement).toBe(canvas);
    expect(net.log).toEqual([]);
    expect(net.entries.size).toBe(0);
    expect(net.arrangement.size).toBe(0);
    expect(JSON.stringify([...kv.store.entries()])).toBe(originalStore);
    expect(kvSet).not.toHaveBeenCalled();
    expect(kvDelete).not.toHaveBeenCalled();
    expect(kvExchange).not.toHaveBeenCalled();
    expect(whileOn).toEqual(["Laser pointer"]);
  } finally {
    await act(async () => { render(null, host); });
    host.remove();
    mocks.collab = undefined;
    mocks.settings = { labsLaser: false };
    mocks.settingsListeners.clear();
    kvSet.mockRestore(); kvDelete.mockRestore(); kvExchange.mockRestore();
    HTMLCanvasElement.prototype.getContext = context;
    if (fakeResize) Reflect.deleteProperty(globalThis, "ResizeObserver");
  }
});
