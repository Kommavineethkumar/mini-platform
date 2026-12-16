// @vitest-environment happy-dom
// Loading and offline feedback on the board:
//  - while the board opens, a quiet skeleton shows only after 250ms, so a fast open never flashes (BoardLoading.tsx);
//  - offline, one calm line under the toolbar says the changes are kept and sent later, and goes when back online.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const mocks = vi.hoisted(() => ({ collab: undefined as unknown }));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  const handle = () => () => {};
  return {
    ...real,
    mini: {
      get collab() { return mocks.collab; }, get context() { return { workspace: "ws_1" }; }, settings: {},
      view: { params: {} }, on: () => () => {}, handle, duplicate: real.makeDuplicate(handle),
      ui: { setTitle: () => {}, toast: vi.fn() },
      activeInterval: () => () => {},
    },
  };
});
import { App } from "../src/App";
import { BoardLoading, LOADING_DELAY_MS } from "../src/BoardLoading";
import { fakeCollab, relay, teamScope } from "./teamNet";

for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, {
  get: (_t, k) => (k === "measureText" ? () => ({ width: 7 }) : () => {}),
  set: () => true,
})) as unknown as typeof HTMLCanvasElement.prototype.getContext;
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const el = document.createElement("div");
document.body.append(el);
const tick = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
afterEach(() => { render(null, el); vi.useRealTimers(); mocks.collab = undefined; });

describe("the board while it opens", () => {
  it("shows nothing for a fast open, then a quiet skeleton and one status after 250ms", async () => {
    vi.useFakeTimers();
    await act(() => { render(<BoardLoading on />, el); });
    await act(() => { vi.advanceTimersByTime(LOADING_DELAY_MS - 1); });
    expect(el.querySelector(".board-skeleton")).toBeNull();
    expect(el.textContent).toBe("");
    await act(() => { vi.advanceTimersByTime(1); });
    const skeleton = el.querySelector(".board-skeleton");
    expect(skeleton?.getAttribute("aria-hidden")).toBe("true");
    expect(skeleton?.querySelectorAll("span").length).toBeGreaterThan(1);
    const status = el.querySelectorAll('[role="status"]');
    expect(status).toHaveLength(1);
    expect(status[0]?.textContent).toBe("Loading the board");
    expect(status[0]?.classList.contains("sr-only")).toBe(true);
  });

  it("never shows the skeleton when the board opens within 250ms, and hides it at once when open", async () => {
    vi.useFakeTimers();
    await act(() => { render(<BoardLoading on />, el); });
    await act(() => { vi.advanceTimersByTime(200); });
    await act(() => { render(<BoardLoading on={false} />, el); });
    await act(() => { vi.advanceTimersByTime(1000); });
    expect(el.querySelector(".board-loading")).toBeNull();
    await act(() => { render(<BoardLoading on />, el); });
    await act(() => { vi.advanceTimersByTime(LOADING_DELAY_MS); });
    expect(el.querySelector(".board-loading")).not.toBeNull();
    await act(() => { render(<BoardLoading on={false} />, el); });
    expect(el.querySelector(".board-loading")).toBeNull();
  });

  it("leaves the open board without a skeleton or a busy stage", async () => {
    const net = relay();
    mocks.collab = fakeCollab(teamScope("member"), net).collab;
    await act(async () => { render(<App />, el); });
    await tick(300);
    expect(el.querySelector(".board-loading")).toBeNull();
    expect(el.querySelector(".stage")?.hasAttribute("aria-busy")).toBe(false);
  });
});

describe("the board offline", () => {
  const offlineLine = () => el.querySelector(".canvas-notes .board-offline")?.textContent;

  it("says once, calmly, that changes are kept and sent later, and goes when back online", async () => {
    const net = relay();
    mocks.collab = fakeCollab(teamScope("member"), net).collab;
    await act(async () => { render(<App />, el); });
    await tick(40);
    expect(offlineLine()).toBeUndefined();
    await act(async () => { net.status("offline"); });
    await tick();
    expect(offlineLine()).toBe("You are offline. Changes are kept on this device and sent when you are back.");
    expect(el.querySelectorAll(".board-offline")).toHaveLength(1);
    expect(el.querySelector(".board-offline")?.getAttribute("role")).toBeNull();
    expect(offlineLine()).not.toContain("!");
    await act(async () => { net.status("live"); });
    await tick();
    expect(offlineLine()).toBeUndefined();
  });

  it("tells a viewer the board may be out of date instead", async () => {
    const net = relay();
    mocks.collab = fakeCollab(teamScope("viewer"), net).collab;
    await act(async () => { render(<App />, el); });
    await tick(40);
    await act(async () => { net.status("offline"); });
    await tick();
    expect(offlineLine()).toBe("You are offline. The board may be out of date.");
  });
});
