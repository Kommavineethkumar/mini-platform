// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { type BoardPourArgs, useBoardPour } from "../src/BoardPour";
import { Layout } from "../src/spatial";

const fixture = vi.hoisted(() => ({
  settings: { labsPour: true },
  listeners: new Set<(settings: { labsPour: boolean }) => void>(),
}));
vi.mock("@mini/sdk", () => ({
  mini: {
    get settings() { return fixture.settings; },
    on(event: string, cb: (settings: { labsPour: boolean }) => void) {
      if (event !== "settings") throw new Error("Unexpected Pour fixture subscription");
      fixture.listeners.add(cb);
      return () => { fixture.listeners.delete(cb); };
    },
  },
}));

function Probe({ args }: { args: BoardPourArgs }) {
  const dock = useBoardPour(args);
  return <div ref={args.stageRef}><canvas tabIndex={0} />{dock}</div>;
}

it.each(["unchanged", "off", "off-on"] as const)("settles a queued Canvas shape in its original Lab visit (%s)", async (mode) => {
  fixture.settings = { labsPour: true };
  const root = document.body.appendChild(document.createElement("div"));
  const create = vi.fn();
  const network = vi.fn(async () => { throw new Error("Unexpected network from Pour fixture"); });
  const unexpected = vi.fn((): never => { throw new Error("Unexpected board write from Pour fixture"); });
  const stillHere = vi.fn(() => true);
  const args: BoardPourArgs = {
    room: {}, generation: 0, target: () => stillHere, peers: [], readOnly: false,
    stageRef: { current: null }, vpRef: { current: { x: 0, y: 0, zoom: 1 } },
    store: { current: new Layout() }, selRef: { current: [] }, mode: { current: { kind: "idle" } },
    create, cancelDrag: unexpected, commit: unexpected, fits: unexpected, nextId: unexpected, setSelection: unexpected,
  };
  const change = (labsPour: boolean) => {
    fixture.settings = { labsPour };
    for (const cb of fixture.listeners) cb(fixture.settings);
  };
  const click = async (button: HTMLButtonElement | null | undefined) => {
    if (!button) throw new Error("Missing fixture Add control");
    await act(() => button.click());
  };
  const pill = () => root.querySelector<HTMLButtonElement>(".pour-pill");
  const tile = () => [...root.querySelectorAll<HTMLButtonElement>(".pour-tile")].find((b) => b.textContent?.includes("Sticky note"));
  const queueTile = async () => {
    await click(pill());
    const choice = tile();
    expect(choice?.isConnected).toBe(true);
    const held = new Map<number, FrameRequestCallback>();
    let id = 0;
    const raf = vi.spyOn(globalThis, "requestAnimationFrame").mockImplementation((cb) => { held.set(++id, cb); return id; });
    const cancel = vi.spyOn(globalThis, "cancelAnimationFrame").mockImplementation((id) => { held.delete(id); });
    try {
      await click(choice);
      expect(held.size).toBeGreaterThan(0);
    } finally {
      raf.mockRestore();
      cancel.mockRestore();
    }
    expect(pill()?.getAttribute("aria-expanded")).toBe("false");
    return () => act(async () => { for (const cb of held.values()) cb(0); await Promise.resolve(); });
  };
  vi.stubGlobal("fetch", network);
  try {
    await act(() => render(<Probe args={args} />, root));
    const stage = args.stageRef.current;
    const release = await queueTile();
    expect(create).not.toHaveBeenCalled();
    if (mode !== "unchanged") await act(() => { change(false); if (mode === "off-on") change(true); });
    if (mode === "off") expect(pill()).toBeNull();
    expect(args.stageRef.current).toBe(stage);
    expect(stillHere()).toBe(true);
    await release();
    if (mode === "unchanged") {
      expect(create).toHaveBeenCalledExactlyOnceWith("sticky", expect.objectContaining({ w: expect.any(Number) }));
    } else {
      expect(create).not.toHaveBeenCalled();
      if (mode === "off") await act(() => change(true));
      const fresh = await queueTile();
      expect(create).not.toHaveBeenCalled();
      await fresh();
      expect(create).toHaveBeenCalledExactlyOnceWith("sticky", expect.objectContaining({ w: expect.any(Number) }));
    }
    expect(unexpected).not.toHaveBeenCalled();
    expect(network).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
    vi.unstubAllGlobals();
  }
});
