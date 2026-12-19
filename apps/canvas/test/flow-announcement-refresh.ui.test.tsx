// @vitest-environment happy-dom
import { render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import type { Doc, Shape, ShapeId } from "../src/model";
import { createSnapper } from "../src/snap";
import { Layout } from "../src/spatial";
import { useDrawLoop, type DrawLoopHost } from "../src/useDrawLoop";
import { connector, FIXED_PALETTE, recorder, rect } from "./fixtures/boards";

it("announces a changed flow summary while the same shape stays selected", async () => {
  const a = "f:1" as ShapeId, b = "f:2" as ShapeId, c = "f:3" as ShapeId, ab = "f:4" as ShapeId, bc = "f:5" as ShapeId;
  const link = (from: ShapeId, to: ShapeId) => connector({ from: { shape: from, side: "auto" }, to: { shape: to, side: "auto" } });
  const first: Doc = new Map<ShapeId, Shape>([
    [a, rect({ x: 50, y: 80, parent: { id: "root", pos: "T" } })],
    [b, rect({ x: 230, y: 80, parent: { id: "root", pos: "U" } })],
    [c, rect({ x: 410, y: 80, parent: { id: "root", pos: "V" } })],
    [ab, link(a, b)],
  ]);
  const more = new Map(first);
  more.set(bc, link(b, c));

  const into = document.createElement("div"), canvas = document.createElement("canvas"), stage = document.createElement("div");
  document.body.append(into, stage);
  stage.append(canvas);
  Object.defineProperties(stage, { clientWidth: { value: 800 }, clientHeight: { value: 600 } });
  let picture = recorder();
  const context = vi.spyOn(canvas, "getContext").mockImplementation((() => {
    picture = recorder();
    return picture.g;
  }) as unknown as typeof canvas.getContext);
  const labels = () => picture.calls.filter(call => call.op === "fillText").map(call => call.args[0]);
  const selection = [a], spoken: string[] = [];
  let alternateScene: "present" | "history" | null = null;
  const host: DrawLoopHost = {
    roomRef: { current: null }, store: { current: new Layout(first) }, mode: { current: { kind: "idle" } },
    vpRef: { current: { x: 0, y: 0, zoom: 1 } }, selRef: { current: selection }, snapper: createSnapper(),
    canvasRef: { current: canvas }, stageRef: { current: stage }, annotPinsRef: { current: null }, palette: { current: FIXED_PALETTE },
    canvasRect: { current: null }, frameReq: { current: 0 }, dirty: { current: true }, mindOver: () => null, deps: [],
    flowRef: { current: true }, flowSpeechQuiet: () => alternateScene !== null,
  };
  let api: ReturnType<typeof useDrawLoop>;
  function Probe() {
    const [said, setSaid] = useState("");
    host.sayFlow = text => { spoken.push(text); setSaid(text); };
    api = useDrawLoop(host);
    return <span role="status" aria-live="polite">{said}</span>;
  }
  let counter = 0;
  const frames = new Map<number, FrameRequestCallback>();
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => { frames.set(++counter, cb); return counter; });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => { frames.delete(id); });
  const media = window.matchMedia.bind(window);
  const print = { matches: false };
  vi.stubGlobal("matchMedia", (query: string) => query === "print" ? print : media(query));
  const outer = document.documentElement, previousMotion = outer.getAttribute("data-motion");
  outer.setAttribute("data-motion", "reduced"); // Show all flow steps without waiting for animation.
  const paint = () => act(async () => {
    const due = [...frames.values()];
    frames.clear();
    for (const cb of due) cb(0);
  });
  const show = async (doc: Doc) => {
    host.store.current.update(doc);
    act(() => api.invalidate());
    await paint();
  };
  const status = () => into.querySelector('[role="status"]')?.textContent;
  try {
    act(() => render(<Probe />, into));
    await paint();
    expect(labels()).toContain("1");
    expect(labels()).not.toContain("2");
    expect(status()).toBe("Leads to 1 shape.");

    await show(more); // Replacement of the synthetic snapshot, not an action or change to the selection.
    expect(host.selRef.current).toBe(selection);
    expect(labels()).toContain("2");
    const statusAfterChange = status(), saidAfterChange = [...spoken];
    await show(new Map(more)); // An equivalent refresh must not speak again.
    expect(labels()).toContain("2");
    expect(spoken).toEqual(saidAfterChange);

    print.matches = true;
    await show(new Map(first));
    expect(labels()).not.toContain("1");
    expect(labels()).not.toContain("2");
    expect(spoken).toEqual(saidAfterChange);
    print.matches = false;

    alternateScene = "present";
    await show(new Map(first));
    expect(labels()).not.toContain("2");
    expect(spoken).toEqual(saidAfterChange);
    alternateScene = "history";
    await show(new Map(more));
    expect(labels()).toContain("2");
    expect(spoken).toEqual(saidAfterChange);
    alternateScene = null;
    await show(new Map(more)); // No delayed announcement when the overlay gives the live board back.
    expect(spoken).toEqual(saidAfterChange);

    host.selRef.current = [];
    await show(new Map(more));
    expect(labels()).not.toContain("2");
    expect(spoken).toEqual(saidAfterChange);

    expect(statusAfterChange).toBe("Leads to 2 shapes in 2 steps.");
    expect(spoken).toEqual(["Leads to 1 shape.", "Leads to 2 shapes in 2 steps."]);

    host.selRef.current = [a];
    await show(new Map(more)); // An explicit fresh selection still speaks even when the text repeats.
    expect(spoken).toEqual(["Leads to 1 shape.", "Leads to 2 shapes in 2 steps.", "Leads to 2 shapes in 2 steps."]);
  } finally {
    act(() => render(null, into));
    into.remove();
    stage.remove();
    context.mockRestore();
    vi.unstubAllGlobals();
    if (previousMotion === null) outer.removeAttribute("data-motion");
    else outer.setAttribute("data-motion", previousMotion);
  }
});
