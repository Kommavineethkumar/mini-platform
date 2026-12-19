// @vitest-environment happy-dom
// Real Canvas hover painting and fake receiver delivery. No writes, pointerdown, sender or host.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { App } from "../src/App";
import type { CollabDriverEvent } from "@mini/sdk";
import { COORDS } from "../src/collab";
import { fakeCollab, relay, teamScope } from "./teamNet";
import type { BoxShape } from "../src/model";
import { recorder } from "./fixtures/boards";
import { boardAction } from "./fixtures/boardMenus";

const fixture = vi.hoisted(() => ({
  collab: undefined as unknown,
}));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  const handle = () => () => {};
  return {
    ...real,
    mini: {
      get collab() { return fixture.collab; }, context: { workspace: "ws_1" },
      settings: { labsBorrow: true },
      view: { params: {} },
      on: () => () => {},
      handle, duplicate: real.makeDuplicate(handle), ui: { setTitle: () => {}, toast: vi.fn() }, activeInterval: () => () => {},
    },
  };
});

const stage = (size: number) => ({ configurable: true, get(this: HTMLElement) { return this.classList.contains("stage") ? size : 0; } });
let lastPaint = recorder();
let host: HTMLElement;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(stage(800).get);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(stage(600).get);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((() => { lastPaint = recorder(); return lastPaint.g; }) as unknown as typeof HTMLCanvasElement.prototype.getContext);
});
afterEach(() => {
  render(null, host);
  host.remove();
  fixture.collab = undefined;
  vi.restoreAllMocks();
});

it("retires the Borrow preview when the donor moves away in a received board update", async () => {
  const net = relay();
  const box: BoxShape = { kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0,
    w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent" };
  const donor: BoxShape = { ...box, parent: { id: "root", pos: "b" }, x: 120, fill: "danger", stroke: "progress" };
  // Preload a current-format board directly in the fake initial snapshot. The relay sends no edit.
  net.arrangement.set(COORDS, { value: { relativeAfter: 0 }, seq: 1, by: "usr_fixture" });
  net.entries.set("mock:1", { value: box, seq: 2, by: "usr_fixture" });
  net.entries.set("mock:2", { value: donor, seq: 3, by: "usr_fixture" });
  const initialSnapshot = JSON.stringify([[...net.arrangement], [...net.entries]]);
  let deliver: ((message: CollabDriverEvent) => void) | undefined;
  const sends = vi.fn();
  const sendNow = vi.fn();
  const originalDriver = net.driver;
  net.driver = (context) => {
    const driver = originalDriver(context);
    if (context.room !== "canvas") return driver;
    return {
      ...driver,
      // Receive the deterministic input below, but allow no actual send or sender presence.
      presence() {},
      async send(ops) { sends(ops); throw new Error("Unexpected fake board write"); },
      async sendNow(op) { sendNow(op); throw new Error("Unexpected fake immediate board write"); },
      listen(callback) {
        deliver = callback;
        const stop = driver.listen(callback);
        return () => { if (deliver === callback) deliver = undefined; stop(); };
      },
    };
  };
  fixture.collab = fakeCollab(teamScope("member"), net).collab;
  await act(async () => { render(<App />, host); });
  const canvas = () => {
    const node = host.querySelector("canvas");
    if (!node) throw new Error("Missing Canvas");
    return node;
  };
  const selected = () => canvas().getAttribute("aria-label");
  await vi.waitFor(() => expect(selected()).toBe("Canvas with 2 shapes"));
  // Standard local Layers controls select the previously seeded recipient, without a stage press or creation.
  await boardAction("Layers", host);
  const row = host.querySelector<HTMLButtonElement>('button[data-layer-id="mock:1"]');
  if (!row) throw new Error("Missing seeded recipient row");
  await act(async () => { row.click(); });
  await vi.waitFor(() => expect(selected()).toBe("Canvas with 2 shapes, 1 selected"));
  canvas().focus();
  const hover = async (x: number) => act(async () => {
    canvas().dispatchEvent(new PointerEvent("pointermove", {
      clientX: x + 40, clientY: 90, bubbles: true, pointerId: 1, pointerType: "mouse", altKey: true,
    }));
  });
  const boxAt = (x: number) => lastPaint.calls.some(({ op, args }) =>
    op === "rect" && args[0] === x && args[1] === 0 && args[2] === 100 && args[3] === 100);
  const ringAt = (x: number) => lastPaint.calls.some(({ op, args }) =>
    op === "roundRect" && args[0] === x - 4 && args[1] === -4 && args[2] === 108 && args[3] === 108);
  const mark = (x: number) => ({ ring: ringAt(x), copy: canvas().style.cursor === "copy" });
  await hover(126);
  await vi.waitFor(() => expect(mark(120)).toEqual({ ring: true, copy: true }));
  expect(boxAt(120)).toBe(true);

  await act(async () => {
    if (!deliver) throw new Error("Missing fake receiver");
    deliver({ k: "ops", session: "fixture-inbound", head: 4, origin: "remote", ops: [{
      op: "set", id: "mock:2", seq: 4, at: 4, by: "usr_fixture", value: { ...donor, x: 330 },
    }] });
  });
  // Exact new donor path must be drawn (not only a driver callback or status) before checking the stale affordance.
  await vi.waitFor(() => expect(boxAt(330)).toBe(true));
  expect(boxAt(120)).toBe(false);
  const whileStill = mark(330);

  await hover(127);
  await vi.waitFor(() => expect(mark(330)).toEqual({ ring: false, copy: false }));
  await hover(350);
  await vi.waitFor(() => expect(mark(330)).toEqual({ ring: true, copy: true }));
  expect(document.activeElement).toBe(canvas());
  expect(row.getAttribute("aria-pressed")).toBe("true");
  expect(selected()).toBe("Canvas with 2 shapes, 1 selected");
  expect(sends).not.toHaveBeenCalled();
  expect(sendNow).not.toHaveBeenCalled();
  expect(net.log).toEqual([]);
  expect(JSON.stringify([[...net.arrangement], [...net.entries]])).toBe(initialSnapshot);
  expect(whileStill).toEqual({ ring: false, copy: false });
});
