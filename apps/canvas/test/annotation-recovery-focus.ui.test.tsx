// @vitest-environment happy-dom
// Real Canvas private annotation keyboard recovery after a synthetic same-board removal. No sends or actions.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { App } from "../src/App";
import type { CollabDriverEvent } from "@mini/sdk";
import { COORDS } from "../src/collab";
import { fakeCollab, relay, teamScope } from "./teamNet";
import type { BoxShape } from "../src/model";
import { recorder } from "./fixtures/boards";

const deniedHost = vi.hoisted(() => vi.fn(() => { throw new Error("Unexpected host access"); }));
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
      settings: { labsAnnotate: true },
      request: deniedHost, call: deniedHost, cap: deniedHost,
      view: { params: {} },
      on: () => () => {},
      handle, duplicate: real.makeDuplicate(handle), ui: { setTitle: () => {}, toast: vi.fn(), openView: deniedHost }, activeInterval: () => () => {},
    },
  };
});

const stage = (size: number) => ({ configurable: true, get(this: HTMLElement) { return this.classList.contains("stage") ? size : 0; } });
let host: HTMLElement;
beforeEach(() => {
  deniedHost.mockClear();
  host = document.createElement("div");
  document.body.append(host);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(stage(800).get);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(stage(600).get);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((() => { return recorder().g; }) as unknown as typeof HTMLCanvasElement.prototype.getContext);
});
afterEach(() => {
  render(null, host);
  host.remove();
  fixture.collab = undefined;
  vi.restoreAllMocks();
});

describe("private annotation recovery keyboard focus", () => {
  async function removal(keepOutside: boolean) {
    const net = relay();
    const box: BoxShape = { kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0,
      w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent" };
    net.arrangement.set(COORDS, { value: { relativeAfter: 0 }, seq: 1, by: "usr_fixture" });
    net.entries.set("mock:1", { value: box, seq: 2, by: "usr_fixture" });
    const initialSnapshot = JSON.stringify([[...net.arrangement], [...net.entries]]);
    const originalDriver = net.driver;
    const sends = vi.fn();
    const sendNow = vi.fn();
    let deliver: ((message: CollabDriverEvent) => void) | undefined;
    net.driver = (context) => {
      const driver = originalDriver(context);
      if (context.room !== "canvas") return driver;
      return {
        ...driver,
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
    const client = fakeCollab(teamScope("member"), net);
    fixture.collab = client.collab;
    await act(async () => { render(<App />, host); });
    const stage = host.querySelector("canvas");
    if (!stage) throw new Error("Missing Canvas");
    await vi.waitFor(() => expect(stage.getAttribute("aria-label")).toBe("Canvas with 1 shape"));
    const beforeKv = JSON.stringify([...client.kv.store]);
    const writes = [vi.spyOn(client.kv, "set"), vi.spyOn(client.kv, "delete"), vi.spyOn(client.kv, "compareExchange")];
    const press = async (key: string, options?: KeyboardEventInit) => act(async () => {
      stage.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...options }));
    });
    stage.focus();
    await press("a", { ctrlKey: true });
    await vi.waitFor(() => expect(stage.getAttribute("aria-label")).toBe("Canvas with 1 shape, 1 selected"));
    await press("c", { code: "KeyC" });
    const composer = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Comment for the Agent"]');
    if (!composer) throw new Error("Missing annotation");
    expect(document.activeElement).toBe(composer);
    const text = "  Synthetic private annotation.  ";
    await act(async () => {
      composer.value = text;
      composer.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(composer.value).toBe(text);
    const outside = document.createElement("button");
    outside.type = "button";
    outside.textContent = "Outside focus";
    host.append(outside);
    if (keepOutside) outside.focus();
    expect(document.activeElement).toBe(keepOutside ? outside : composer);

    await act(async () => {
      if (!deliver) throw new Error("Missing fake same-room receiver");
      deliver({ k: "ops", session: "fixture-inbound", head: 3, origin: "remote", ops: [
        { op: "del", id: "mock:1", seq: 3, at: 3, by: "usr_fixture" },
      ] });
    });
    await vi.waitFor(() => expect(stage.getAttribute("aria-label")).toBe("Canvas with 0 shapes"));
    expect(composer.isConnected).toBe(false);
    const recovery = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Private annotation for a removed shape"]');
    if (!recovery) throw new Error("Missing preserved private text");
    expect(recovery.readOnly).toBe(true);
    expect(recovery.value).toBe(text);
    expect(recovery.closest("section")?.querySelector('[role="status"]')?.textContent)
      .toBe("This shape was removed. Your annotation was not sent. Copy it before closing.");
    expect(host.querySelector('[aria-label="Send to the Agent now"], [aria-label="Queue for the Agent"]')).toBeNull();
    expect(deniedHost).not.toHaveBeenCalled();
    for (const write of writes) expect(write).not.toHaveBeenCalled();
    expect(JSON.stringify([...client.kv.store])).toBe(beforeKv);
    expect(sends).not.toHaveBeenCalled();
    expect(sendNow).not.toHaveBeenCalled();
    expect(net.log).toEqual([]);
    expect(JSON.stringify([[...net.arrangement], [...net.entries]])).toBe(initialSnapshot);
    return { recovery, outside };
  }

  it("does not take intentional outside focus when a private annotation enters recovery", async () => {
    const { outside } = await removal(true);
    expect(document.activeElement).toBe(outside);
  });

  it("keeps keyboard access to private text when its focused annotation enters recovery", async () => {
    const { recovery } = await removal(false);
    expect(document.activeElement).toBe(recovery);
  });
});
