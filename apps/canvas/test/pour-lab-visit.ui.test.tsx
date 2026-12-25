// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { type BoardPourArgs, useBoardPour } from "../src/BoardPour";
import { Layout } from "../src/spatial";
import type { ShapeId } from "../src/model";
import { rect } from "./fixtures/boards";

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
    create, cancelDrag: unexpected, commit: unexpected, fits: unexpected, nextId: unexpected, setSelection: unexpected, say: unexpected,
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

it("does not say a kept rectangle was poured when the current board has no capacity", async () => {
  fixture.settings = { labsPour: true };
  const root = document.body.appendChild(document.createElement("div"));
  const deny = vi.fn((): never => { throw new Error("Unexpected Canvas pocket fixture action"); });
  const network = vi.fn(async (): Promise<never> => { throw new Error("Unexpected fetch from Canvas pocket fixture"); });
  const original = "fixture:1" as ShapeId;
  const copy = "fixture:2" as ShapeId;
  const store = new Layout();
  store.update(new Map([[original, rect({ kind: "rect", x: 70, y: 80 })]]));
  const fits = vi.fn<(count: number) => boolean>().mockReturnValue(false);
  const commit = vi.fn<BoardPourArgs["commit"]>().mockReturnValue(true);
  const nextId = vi.fn(() => copy);
  const setSelection = vi.fn<BoardPourArgs["setSelection"]>();
  const spoken = vi.fn();
  const stillCurrent = () => true;
  const args: BoardPourArgs = {
    room: {}, generation: 0, target: () => stillCurrent, peers: [], readOnly: false,
    stageRef: { current: null }, vpRef: { current: { x: 0, y: 0, zoom: 1 } },
    store: { current: store }, selRef: { current: [original] }, mode: { current: { kind: "idle" } },
    create: deny, cancelDrag: deny, commit, fits, nextId, setSelection, say: spoken,
  };
  const click = async (button: HTMLButtonElement | null) => {
    if (!button?.isConnected) throw new Error("Missing exact Canvas pocket control");
    await act(() => button.click());
  };
  const pill = () => root.querySelector<HTMLButtonElement>(".pour-pill");
  const keep = () => root.querySelector<HTMLButtonElement>(".pour-keep");
  const item = () => root.querySelector<HTMLButtonElement>('.pour-pocket button[aria-label="Pour back Rectangle"]');
  const said = () => root.querySelector('.pour-layer + [role="status"]')?.textContent ?? "";
  vi.stubGlobal("fetch", network);
  try {
    await act(() => render(<Probe args={args} />, root));
    await click(pill());
    expect(keep()?.textContent).toContain("Keep the selected shape in the pocket");
    await click(keep());
    expect(said()).toContain("Kept Rectangle in the pocket");
    await click(pill());
    await click(item());
    await vi.waitFor(() => expect(fits).toHaveBeenCalledExactlyOnceWith(1));
    const whileRefused = said();
    expect(spoken).not.toHaveBeenCalled();
    expect(commit).not.toHaveBeenCalled();
    expect(nextId).not.toHaveBeenCalled();
    expect(setSelection).not.toHaveBeenCalled();
    expect([...store.doc.keys()]).toEqual([original]);

    // The same in-memory piece remains available; only a new deliberate press proceeds.
    fits.mockReturnValue(true);
    await click(pill());
    expect(item()?.isConnected).toBe(true);
    expect(pill()?.getBoundingClientRect()).toMatchObject({ width: 0, height: 0 });
    expect(commit).not.toHaveBeenCalled();
    await click(item());
    await vi.waitFor(() => expect(commit).toHaveBeenCalledExactlyOnceWith([
      expect.objectContaining({ op: "create", id: copy }),
    ]));
    expect(fits.mock.calls).toEqual([[1], [1]]);
    expect(setSelection).toHaveBeenCalledExactlyOnceWith([copy]);
    expect(spoken).toHaveBeenCalledExactlyOnceWith("Poured back Rectangle.");
    expect(root.querySelector(".pour-layer[data-busy]")).toBeNull();
    expect(whileRefused).not.toContain("Poured back Rectangle");
    expect(deny).not.toHaveBeenCalled();
    expect(network).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
    vi.unstubAllGlobals();
  }
});

it("does not pour a queued pocket choice into a replacement Lab visit", async () => {
  fixture.settings = { labsPour: true };
  const root = document.body.appendChild(document.createElement("div"));
  const original = "fixture:1" as ShapeId, copy = "fixture:2" as ShapeId;
  const store = new Layout();
  store.update(new Map([[original, rect({ kind: "rect", x: 70, y: 80 })]]));
  const forbidden = vi.fn((): never => { throw new Error("Unexpected Canvas action"); });
  const network = vi.fn(async (): Promise<never> => { throw new Error("Unexpected fetch"); });
  const fits = vi.fn(() => true), commit = vi.fn<BoardPourArgs["commit"]>().mockReturnValue(true);
  const nextId = vi.fn(() => copy), setSelection = vi.fn<BoardPourArgs["setSelection"]>(), say = vi.fn();
  const args: BoardPourArgs = {
    room: {}, generation: 0, target: () => () => true, peers: [], readOnly: false,
    stageRef: { current: null }, vpRef: { current: { x: 0, y: 0, zoom: 1 } },
    store: { current: store }, selRef: { current: [original] }, mode: { current: { kind: "idle" } },
    create: forbidden, cancelDrag: forbidden, commit, fits, nextId, setSelection, say,
  };
  const click = async (selector: string) => {
    const button = root.querySelector<HTMLButtonElement>(selector);
    if (!button?.isConnected) throw new Error("Missing exact pocket control");
    await act(() => button.click());
  };
  const item = '.pour-pocket button[aria-label="Pour back Rectangle"]';
  const setting = (labsPour: boolean) => {
    fixture.settings = { labsPour };
    for (const cb of fixture.listeners) cb(fixture.settings);
  };
  vi.stubGlobal("fetch", network);
  try {
    await act(() => render(<Probe args={args} />, root));
    await click(".pour-pill"); await click(".pour-keep");
    await click(".pour-pill");
    const held = new Map<number, FrameRequestCallback>();
    let serial = 0;
    const raf = vi.spyOn(globalThis, "requestAnimationFrame").mockImplementation((cb) => { held.set(++serial, cb); return serial; });
    const cancel = vi.spyOn(globalThis, "cancelAnimationFrame").mockImplementation((id) => { held.delete(id); });
    try { await click(item); expect(held.size).toBeGreaterThan(0); }
    finally { raf.mockRestore(); cancel.mockRestore(); }
    expect(commit).not.toHaveBeenCalled();
    await act(() => { setting(false); setting(true); });
    await act(async () => { for (const cb of held.values()) cb(0); await Promise.resolve(); });
    expect(commit).not.toHaveBeenCalled();
    expect(nextId).not.toHaveBeenCalled();
    expect(setSelection).not.toHaveBeenCalled(); expect(say).not.toHaveBeenCalled();
    await click(".pour-pill");
    await click(item);
    await vi.waitFor(() => expect(commit).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ op: "create", id: copy })]));
    expect(setSelection).toHaveBeenCalledExactlyOnceWith([copy]);
    expect(say).toHaveBeenCalledExactlyOnceWith("Poured back Rectangle.");
    expect([...store.doc.keys()]).toEqual([original]);
    expect(forbidden).not.toHaveBeenCalled(); expect(network).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove(); vi.unstubAllGlobals();
  }
});
