// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope } from "@mini/types";
import type { MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import type { CanvasRoom } from "../src/collab";
import { FIXED_PALETTE, recorder, rect } from "./fixtures/boards";

const fixture = vi.hoisted(() => ({
  settings: new Set<(s: Record<string, unknown>) => void>(),
  collab: undefined as MiniCollab | undefined,
  title: vi.fn(),
}));
vi.mock("@mini/sdk", async (original) => {
  const real = await original<typeof import("@mini/sdk")>();
  const handle = () => () => {};
  return { ...real, mini: {
    get collab() { return fixture.collab; },
    context: { workspace: "local:lantern_fixture" },
    settings: {},
    view: { params: {} },
    on: (type: string, cb: (s: Record<string, unknown>) => void) => {
      if (type === "settings") fixture.settings.add(cb);
      return () => { fixture.settings.delete(cb); };
    },
    handle, duplicate: real.makeDuplicate(handle),
    ui: { setTitle: fixture.title, toast: vi.fn() },
    activeInterval: () => () => {},
  } };
});
vi.mock("@mini/kit", async (original) => ({
  ...await original<typeof import("@mini/kit")>(), reducedMotion: () => true, frameHidden: () => false,
}));
vi.mock("../src/palette", async () => {
  const { FIXED_PALETTE } = await import("./fixtures/boards");
  return { readPalette: () => FIXED_PALETTE };
});

it.each([false, true])("requires fresh local aim after turning Lit Grid off (painted off: %s)", async (paintOff) => {
  const base = personalCollabScope("local:lantern_fixture", { workspace: "Fixture lantern" });
  const scope = { ...base, capabilities: { ...base.capabilities, canWrite: false, canArrange: false } };
  const forbidden = vi.fn(() => { throw new Error("Lit Grid fixture draws; it must not write"); });
  const room = {
    name: "canvas", scope, status: "live", readOnly: true, capabilities: scope.capabilities, me: scope.self,
    entries: () => [{ id: "fixture:1", value: rect({ x: 40, y: 60 }), seq: 1, by: "fixture", at: 1 }],
    arrangement: () => ({ coords: { relativeAfter: 0 } }), presence: () => [],
    subscribe: () => () => {}, close: () => {},
    setPresence: vi.fn(), update: forbidden, batch: forbidden, writeNow: forbidden,
  } as unknown as CanvasRoom;
  fixture.collab = {
    scope: () => scope, onScope: () => () => {}, setMode: vi.fn(),
    room: (async (name: string) => { if (name !== "canvas") throw new Error("Unexpected fixture room"); return room; }) as MiniCollab["room"],
  };

  const frames: ReturnType<typeof recorder>["calls"][] = [];
  let time = 0, sequence = 0;
  const rafs = new Map<number, FrameRequestCallback>();
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => { const id = ++sequence; rafs.set(id, cb); return id; });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => { rafs.delete(id); });
  const clock = vi.spyOn(performance, "now").mockImplementation(() => time);
  const context = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    const r = recorder();
    if (this.matches(".stage > canvas")) frames.push(r.calls);
    return r.g;
  });
  const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(800);
  const height = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
  const root = document.createElement("div");
  document.body.append(root);
  const snap = (at: number) => {
    frames.length = 0;
    time = at;
    const callbacks = [...rafs.values()];
    rafs.clear();
    act(() => { for (const callback of callbacks) callback(at); });
    expect(frames.length).toBeGreaterThan(0);
    const radii = frames.flatMap((frame) => frame.filter(({ op }) => op === "arc").map(({ args }) => Number(args[2])));
    expect(radii).toContain(1);
    return radii.some((r) => r > 1 && r <= 2.25);
  };
  const setting = (on: boolean) => { for (const fn of [...fixture.settings]) fn({ labsLantern: on }); };
  const move = (canvas: Element, x: number) => {
    act(() => { canvas.dispatchEvent(new PointerEvent("pointermove", { pointerType: "mouse", clientX: x, clientY: 300, bubbles: true })); });
  };
  try {
    await act(async () => { render(<App />, root); });
    await vi.waitFor(() => expect(fixture.title).toHaveBeenCalledWith("Canvas", "Fixture lantern"));
    const canvas = root.querySelector(".stage > canvas");
    if (!canvas) throw new Error("Canvas draw surface missing");
    expect(snap(100)).toBe(false);
    act(() => setting(true));
    expect(snap(120)).toBe(false);
    move(canvas, 400);
    expect(snap(140)).toBe(true);

    if (paintOff) {
      act(() => setting(false));
      expect(snap(150)).toBe(false);
      act(() => setting(true));
    } else {
      act(() => { setting(false); setting(true); });
    }
    expect(snap(160)).toBe(false);

    move(canvas, 410);
    expect(snap(180)).toBe(true);
    expect(forbidden).not.toHaveBeenCalled();
  } finally {
    await act(async () => { render(null, root); });
    fixture.collab = undefined;
    fixture.settings.clear();
    fixture.title.mockClear();
    root.remove();
    clock.mockRestore();
    width.mockRestore();
    height.mockRestore();
    context.mockRestore();
    vi.unstubAllGlobals();
  }
});
