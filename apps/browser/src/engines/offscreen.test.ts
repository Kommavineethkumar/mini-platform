// Frames in, acknowledgements out, input back: the off-screen adapter against fakes.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";

const handlers = new Map<string, (e: any) => void>();
const pages = signal({ tab1: { adapter: "offscreen", wvId: "wv1" } });
const tabs = signal({ tabs: [{ id: "tab1", title: "Tab" }] });
vi.mock("../pages", () => ({ pages }));
vi.mock("../state", () => ({ tabs }));
vi.mock("../ui/common", () => ({ titleOf: (tab: { title: string }) => tab.title }));
vi.mock("../mini", () => ({ mini: { app: { id: "dev.mini.browser" }, on: (ev: string, fn: (e: any) => void) => { handlers.set(ev, fn); return () => handlers.delete(ev); } } }));
vi.mock("../clipboard", () => ({ copyText: vi.fn(async () => true) }));
vi.mock("../webview", () => ({ wv: { edit: vi.fn(async () => ({ text: "Selected text" })), frameAck: vi.fn(async () => ({})), input: vi.fn(async () => ({})) } }));

const O = await import("./offscreen");
type FrameEvent = import("./offscreen").FrameEvent;

const frame = (seq: number, over: Partial<FrameEvent> = {}): FrameEvent => ({ id: "wv1", seq, mime: "image/jpeg", data: "AAAA", width: 1600, height: 1000, scale: 2, ...over });
const tick = () => new Promise((r) => setTimeout(r, 0));

function fakeCanvas() {
  const drawn: unknown[] = [];
  const ctx = { drawImage: (img: unknown) => drawn.push(img) };
  const el = document.createElement("div") as any;
  el.getContext = () => ctx;
  el.style = el.style ?? {};
  el.getBoundingClientRect = () => ({ left: 100, top: 50, width: 800, height: 500, right: 900, bottom: 550, x: 100, y: 50 });
  Object.defineProperty(el, "clientWidth", { value: 800 }); Object.defineProperty(el, "clientHeight", { value: 500 });
  return { el: el as HTMLCanvasElement, drawn };
}

describe("frame pump", () => {
  it("draws a frame, then acknowledges it", async () => {
    const log: string[] = [];
    const p = new O.FramePump<string>({ decode: async (f) => `img${f.seq}`, draw: (d) => log.push(`draw ${d}`), ack: (s) => log.push(`ack ${s}`) });
    p.push(frame(1));
    await tick();
    expect(log).toEqual(["draw img1", "ack 1"]);
    expect(p.drawn).toBe(1);
    expect(p.idle).toBe(true);
  });

  it("keeps only the newest frame while one is decoding, and acknowledges the ones it skips", async () => {
    const log: string[] = [];
    let open: () => void = () => {};
    const gate = new Promise<void>((r) => { open = r; });
    const p = new O.FramePump<string>({ decode: async (f) => { if (f.seq === 1) await gate; return `img${f.seq}`; }, draw: (d) => log.push(`draw ${d}`), ack: (s) => log.push(`ack ${s}`) });
    p.push(frame(1)); p.push(frame(2)); p.push(frame(3)); p.push(frame(4));
    expect(log).toEqual(["ack 2", "ack 3"]); // replaced while waiting: nothing is left waiting for them
    open();
    await tick(); await tick();
    expect(log).toEqual(["ack 2", "ack 3", "draw img1", "ack 1", "draw img4", "ack 4"]);
    expect(p.dropped).toBe(2);
  });

  it("acknowledges a frame it cannot decode so the stream does not stall", async () => {
    const acks: number[] = [];
    const p = new O.FramePump<string>({ decode: async () => { throw new Error("bad jpeg"); }, draw: () => {}, ack: (s) => acks.push(s) });
    p.push(frame(7));
    await tick();
    expect(acks).toEqual([7]);
    expect(p.failed).toBe(1);
  });

  it("does not let a failing ack break anything", async () => {
    const p = new O.FramePump<string>({ decode: async () => "x", draw: () => {}, ack: () => { throw new Error("host gone"); } });
    p.push(frame(1));
    await tick();
    expect(p.drawn).toBe(1);
  });

  it("coalesces burst paints onto rAF while acking decoded frames immediately so Chromium never stalls", async () => {
    const origRaf = globalThis.requestAnimationFrame;
    const rafs: FrameRequestCallback[] = [];
    globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => { rafs.push(cb); return rafs.length; }) as typeof requestAnimationFrame;
    try {
      const log: string[] = [];
      const closed: number[] = [];
      const p = new O.FramePump<{ seq: number; close: () => void }>({
        coalesceRaf: true,
        decode: async (f) => ({ seq: f.seq, close: () => closed.push(f.seq) }),
        draw: (d) => log.push(`draw ${d.seq}`),
        ack: (s) => log.push(`ack ${s}`),
      });
      p.push(frame(1));
      await tick();
      // Frame 1 paints immediately (0ms latency) and acks immediately.
      expect(log).toEqual(["draw 1", "ack 1"]);
      // Burst frames 2 and 3 arrive before vsync: both ack immediately after decode, frame 2 is superseded & closed.
      p.push(frame(2));
      await tick();
      p.push(frame(3));
      await tick();
      expect(log).toEqual(["draw 1", "ack 1", "ack 2", "ack 3"]);
      expect(closed).toEqual([2]);
      // Next vsync paints only the newest queued frame (3).
      rafs.shift()!(16);
      expect(log).toEqual(["draw 1", "ack 1", "ack 2", "ack 3", "draw 3"]);
    } finally {
      globalThis.requestAnimationFrame = origRaf;
    }
  });

  it("acknowledges before decode completes when earlyAck is enabled so Chromium encodes frame N+1 in parallel", async () => {
    const log: string[] = [];
    let finishDecode!: () => void;
    const p = new O.FramePump<string>({
      earlyAck: true,
      decode: (f) => new Promise((r) => { finishDecode = () => r(`img${f.seq}`); }),
      draw: (d) => log.push(`draw ${d}`),
      ack: (s) => log.push(`ack ${s}`),
    });
    p.push(frame(1));
    // Ack fires on the next microtask, long before async decode finishes!
    await Promise.resolve();
    expect(log).toEqual(["ack 1"]);
    finishDecode();
    await tick();
    expect(log).toEqual(["ack 1", "draw img1"]);
  });

  it("decodes two frames in parallel with earlyAck and closes stale out-of-order frames without drawing backwards", async () => {
    const log: string[] = [];
    const closed: number[] = [];
    const gates = new Map<number, () => void>();
    const p = new O.FramePump<{ seq: number; close: () => void }>({
      earlyAck: true,
      decode: (f) => new Promise((r) => {
        log.push(`start ${f.seq}`);
        gates.set(f.seq, () => r({ seq: f.seq, close: () => closed.push(f.seq) }));
      }),
      draw: (d) => log.push(`draw ${d.seq}`),
      ack: (s) => log.push(`ack ${s}`),
    });
    // Push 3 frames: slots 1 & 2 begin decoding concurrently; frame 3 waits in pending.
    p.push(frame(1, { generation: 1 }));
    p.push(frame(2, { generation: 1 }));
    p.push(frame(3, { generation: 1 }));
    await Promise.resolve();
    expect(log).toEqual(["start 1", "start 2", "ack 1", "ack 2"]);
    // Frame 2 finishes before frame 1 -> draws 2 immediately and starts frame 3 in the freed slot.
    gates.get(2)!();
    await tick();
    expect(log).toContain("draw 2");
    expect(log).toContain("start 3");
    // Late frame 1 finishes after frame 2 already drew -> must be closed and dropped, never drawn.
    gates.get(1)!();
    await tick();
    expect(closed).toEqual([1]);
    expect(log).not.toContain("draw 1");
    expect(p.dropped).toBe(1);
    // Frame 3 finishes -> draws 3 and pump becomes idle.
    gates.get(3)!();
    await tick();
    expect(log).toContain("draw 3");
    expect(p.drawn).toBe(2);
    expect(p.idle).toBe(true);
  });

  it("parses 120Hz binary wire frames with cached tab id and handles tab switches", async () => {
    const { encodeWireFrame, parseWireFrame } = await import("./frameWire");
    const payload = new Uint8Array(64 * 1024);
    const bufA = encodeWireFrame({ id: "wv-tab-alpha", seq: 42, mime: "image/jpeg", data: "", width: 2560, height: 1440, scale: 2, generation: 3 }, payload).buffer;
    const bufB = encodeWireFrame({ id: "wv-tab-beta", seq: 43, mime: "image/jpeg", data: "", width: 2560, height: 1440, scale: 2, generation: 3 }, payload).buffer;
    const fA = parseWireFrame(bufA)!;
    expect(fA.id).toBe("wv-tab-alpha");
    expect(fA.seq).toBe(42);
    expect(fA.generation).toBe(3);
    expect((fA.data as Uint8Array).byteLength).toBe(payload.byteLength);
    // Switching tabs invalidates the 1-entry cache cleanly.
    expect(parseWireFrame(bufB)!.id).toBe("wv-tab-beta");
    expect(parseWireFrame(bufA)!.id).toBe("wv-tab-alpha");
    // Steady-state 120Hz benchmark on active tab (10,000 frames).
    const iters = 10_000;
    const t0 = performance.now();
    let seqSum = 0;
    for (let i = 0; i < iters; i++) seqSum += parseWireFrame(bufA)!.seq;
    const elapsedMs = performance.now() - t0;
    expect(seqSum).toBe(42 * iters);
    const nsPerFrame = (elapsedMs * 1e6) / iters;
    console.log(`[bench] parseWireFrame (cached tab id): ${nsPerFrame.toFixed(0)} ns/frame (${iters} frames in ${elapsedMs.toFixed(2)} ms)`);
    expect(nsPerFrame).toBeLessThan(50_000);
  });

  it("predicts 120Hz scroll immediately and reconciles atomically against real Chrome scrollOffsetY", async () => {
    const { encodeWireFrame, parseWireFrame } = await import("./frameWire");
    // 1. Verify MWF1 FLAG_SCROLL round-trip carries scrollX/scrollY without affecting image bytes.
    const img = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    const wire = encodeWireFrame({ id: "wv-sc", seq: 10, mime: "image/jpeg", data: "", width: 1600, height: 1000, scale: 2, generation: 1, scrollX: 12.5, scrollY: 480.25 }, img);
    const parsed = parseWireFrame(wire.buffer)!;
    expect(parsed.scrollX).toBe(12.5);
    expect(parsed.scrollY).toBe(480.25);
    expect(Array.from(parsed.data as Uint8Array)).toEqual([0xff, 0xd8, 0xff, 0xd9]);

    // 2. Verify ScrollPredictor 120Hz lead, exact reconciliation, clamping, and boundary auto-zeroing.
    const sp = new O.ScrollPredictor();
    // Initial baseline frame at scrollY = 100
    expect(sp.onFrame(0, 100, 1000)).toEqual({ x: 0, y: 0 });
    // Two 120Hz wheel ticks (8.3ms apart) before Chrome's next frame arrives
    expect(sp.onWheel(0, 12, 1008)).toEqual({ x: 0, y: 12 });
    expect(sp.onWheel(0, 12, 1016)).toEqual({ x: 0, y: 24 });
    // Chrome frame arrives having actually scrolled +24px (100 -> 124) -> predY reconciles atomically to 0!
    expect(sp.onFrame(0, 124, 1020)).toEqual({ x: 0, y: 0 });
    // Clamping prevents huge blank strips during heavy stalls
    expect(sp.onWheel(0, 500, 1030).y).toBe(96);
    // Boundary / inner-scroller guard: if Chrome's scrollY does not move after >18ms, prediction snaps to 0
    expect(sp.onFrame(0, 124, 1060)).toEqual({ x: 0, y: 0 });
  });
});

describe("surfaces", () => {
  const ack = vi.fn(async (_id: string, _seq: number, _generation?: number) => ({}));
  const input = vi.fn(async () => ({}));
  const decode = vi.fn(async () => ({ close: vi.fn() }));
  beforeEach(() => { ack.mockClear(); input.mockClear(); decode.mockClear(); O.closeSurface("wv1"); });

  it("paints a frame at its pixel size, learns the viewport and scale, and acknowledges", async () => {
    O.openSurface("wv1", "tab1", { ack, input, decode });
    const c = fakeCanvas();
    O.attachCanvas("wv1", c.el);
    expect(O.onFrame(frame(1, { cursor: "hand" }))).toBe(true);
    await tick();
    expect(c.drawn).toHaveLength(1);
    expect(c.el.width).toBe(1600);
    expect(c.el.height).toBe(1000);
    const s = O.surfaceOf("wv1")!;
    expect(s.scale).toBe(2);
    expect(s.viewport).toEqual({ width: 800, height: 500 }); // CSS pixels: pixels / scale
    expect(c.el.style.cursor).toBe("pointer");
    expect(ack).toHaveBeenCalledWith("wv1", 1, undefined);
  });

  it("does not acknowledge frames owned by another pane", async () => {
    const stray = vi.fn(async () => ({}));
    expect(O.onFrame(frame(5, { id: "nope" }), { ack: stray })).toBe(false);
    await tick();
    expect(stray).not.toHaveBeenCalled();
  });

  it("ignores frames with no picture or no size", () => {
    O.openSurface("wv1", "tab1", { ack, input, decode });
    expect(O.onFrame(frame(1, { width: 0 }))).toBe(false);
    expect(O.onFrame({ ...frame(1), data: undefined as any })).toBe(false);
  });

  it("paints the last frame when the canvas is mounted later (switching back to the tab)", async () => {
    O.openSurface("wv1", "tab1", { ack, input, decode });
    O.onFrame(frame(1));
    await tick();
    const c = fakeCanvas();
    O.attachCanvas("wv1", c.el);
    await tick();
    expect(c.drawn).toHaveLength(1);
  });

  it("acknowledges hidden frames without decoding and paints only the newest on return", async () => {
    const s = O.openSurface("wv1", "tab1", { ack, input, decode });
    for (let seq = 1; seq <= 5; seq++) {
      O.onFrame(frame(seq, { generation: 7, cursor: "hand" }));
      await tick();
    }
    expect(decode).toHaveBeenCalledTimes(0);
    expect(ack.mock.calls.map(([, seq, generation]) => [seq, generation])).toEqual([[1, 7], [2, 7], [3, 7], [4, 7], [5, 7]]);
    expect(s.latest?.seq).toBe(5);
    expect(s.viewport).toEqual({ width: 800, height: 500 });
    const c = fakeCanvas();
    O.attachCanvas("wv1", c.el);
    await tick();
    expect(decode).toHaveBeenCalledTimes(1);
    expect(decode).toHaveBeenCalledWith(expect.objectContaining({ seq: 5 }));
    expect(c.drawn).toHaveLength(1);
    expect(c.el.style.cursor).toBe("pointer");
  });

  it("releases the canvas backing store and an in-flight bitmap when hidden", async () => {
    let finish!: (image: { close: () => void }) => void;
    const close = vi.fn();
    const s = O.openSurface("wv1", "tab1", { ack, input, decode: () => new Promise((resolve) => { finish = resolve; }) });
    const c = fakeCanvas();
    O.attachCanvas("wv1", c.el);
    c.el.width = 1600; c.el.height = 1000;
    O.onFrame(frame(1, { generation: 9 }));
    O.attachCanvas("wv1", null);
    expect([c.el.width, c.el.height]).toEqual([0, 0]);
    finish({ close });
    await tick();
    expect(close).toHaveBeenCalledOnce();
    expect(c.drawn).toHaveLength(0);
    expect(ack).toHaveBeenCalledWith("wv1", 1, 9);
    O.closeSurface("wv1");
    expect(s.latest).toBeNull();
  });

  it("attaches only the visible tab and restores it after switching back", async () => {
    const { OffscreenPages } = await import("../ui/Offscreen");
    const s = O.openSurface("wv1", "tab1", { ack, input, decode });
    const root = document.createElement("div");
    document.body.append(root);
    try {
      await act(async () => render(h(OffscreenPages, { shownId: "tab1" }), root));
      const canvas = root.querySelector("canvas")!;
      expect(s.canvas).toBe(canvas);
      canvas.width = 1600; canvas.height = 1000;
      await act(async () => render(h(OffscreenPages, { shownId: null }), root));
      expect(s.canvas).toBeNull();
      expect([canvas.width, canvas.height]).toEqual([0, 0]);
      O.onFrame(frame(1)); await tick();
      expect(decode).not.toHaveBeenCalled();
      await act(async () => render(h(OffscreenPages, { shownId: "tab1" }), root));
      await tick();
      expect(s.canvas).toBe(canvas);
      expect(decode).toHaveBeenCalledTimes(1);
      expect([canvas.width, canvas.height]).toEqual([1600, 1000]);
    } finally {
      render(null, root); root.remove(); O.closeSurface("wv1");
    }
  });

  it("takes the cursor hint from the host, only a real CSS cursor", () => {
    expect(O.cursorName("hand")).toBe("pointer");
    expect(O.cursorName("IBeam")).toBe("text");
    expect(O.cursorName("url(http://evil/x.png)")).toBe("default");
    expect(O.cursorName(undefined)).toBe("default");
    O.openSurface("wv1", "tab1", { ack, input, decode });
    const c = fakeCanvas();
    O.attachCanvas("wv1", c.el);
    O.setCursor("wv1", "text");
    expect(c.el.style.cursor).toBe("text");
  });

  it("listens to this app's webview.frame events only", async () => {
    O.openSurface("wv1", "tab1", { ack, input, decode });
    const c = fakeCanvas();
    O.attachCanvas("wv1", c.el);
    const stop = O.startFrames();
    handlers.get("webview.frame")!({ ...frame(1), appId: "someone.else" });
    await tick();
    expect(c.drawn).toHaveLength(0);
    handlers.get("webview.frame")!({ ...frame(2), appId: "dev.mini.browser" });
    await tick();
    expect(c.drawn).toHaveLength(1);
    stop();
    expect(handlers.has("webview.frame")).toBe(false);
  });
});

describe("pointer, keyboard, IME and paste", () => {
  const ack = vi.fn(async () => ({}));
  const input = vi.fn(async (_id: string, _events: unknown[]) => ({}));
  const decode = vi.fn(async () => ({ close: vi.fn() }));
  let c: ReturnType<typeof fakeCanvas>;
  let ta: HTMLTextAreaElement;
  let off: () => void;
  const sent = () => input.mock.calls.flatMap((c) => c[1] as any[]);

  beforeEach(async () => {
    input.mockClear();
    O.closeSurface("wv1");
    const s = O.openSurface("wv1", "tab1", { ack, input, decode });
    c = fakeCanvas();
    ta = document.createElement("textarea");
    O.attachCanvas("wv1", c.el);
    O.onFrame(frame(1)); // viewport 800x500 at scale 2
    await tick();
    off = O.bindInput(s, c.el, ta).unbind;
  });

  it("sends a click at page coordinates and moves the keyboard to the textarea", async () => {
    c.el.dispatchEvent(new MouseEvent("mousedown", { clientX: 300, clientY: 150, button: 0, buttons: 1, detail: 1, bubbles: true, cancelable: true }));
    c.el.dispatchEvent(new MouseEvent("mouseup", { clientX: 300, clientY: 150, button: 0, buttons: 0, detail: 1, bubbles: true }));
    await tick(); await tick();
    expect(sent().map((e) => [e.type, e.action, e.x, e.y, e.button])).toEqual([["mouse", "down", 200, 100, "left"], ["mouse", "up", 200, 100, "left"]]);
    expect(input.mock.calls[0]![0]).toBe("wv1");
    expect(ta.style.left).toBe("200px");
    expect(ta.style.top).toBe("100px");
  });

  it("merges a burst of pointer moves", async () => {
    for (let i = 0; i < 20; i++) c.el.dispatchEvent(new MouseEvent("mousemove", { clientX: 100 + i, clientY: 60, bubbles: true }));
    await new Promise((r) => setTimeout(r, 30));
    const moves = sent().filter((e) => e.action === "move");
    expect(moves.length).toBeLessThan(5);
    expect(moves[moves.length - 1].x).toBe(19);
  });

  it("sends AltGr characters as text instead of treating them as tab shortcuts or paste", async () => {
    const key = (type: string, key: string, code: string, altGraph: boolean) => {
      const event = new KeyboardEvent(type, { key, code, altKey: altGraph, ctrlKey: altGraph, bubbles: true, cancelable: true });
      vi.spyOn(event, "getModifierState").mockImplementation(name => name === "AltGraph" && altGraph);
      ta.dispatchEvent(event);
      return event;
    };
    expect(key("keydown", "[", "Digit8", true).defaultPrevented).toBe(true);
    key("keyup", "8", "Digit8", false); // releasing AltGr first must not send an unmatched keyup
    expect(key("keydown", "@", "KeyV", true).defaultPrevented).toBe(true);
    key("keyup", "@", "KeyV", true);
    await tick(); await tick();
    expect(sent()).toEqual([{ type: "text", text: "[" }, { type: "text", text: "@" }]);
  });

  it("forwards the wheel and stops the Browser from scrolling", async () => {
    const e = new WheelEvent("wheel", { deltaY: 100, deltaMode: 0, bubbles: true, cancelable: true });
    Object.defineProperties(e, { clientX: { value: 200 }, clientY: { value: 100 } });
    c.el.dispatchEvent(e);
    await new Promise((r) => setTimeout(r, 15));
    expect(e.defaultPrevented).toBe(true);
    expect(sent()).toEqual([{ type: "wheel", x: 100, y: 50, deltaX: 0, deltaY: 100, modifiers: 0 }]);
  });

  it("types: a printable key goes as text, Enter as a return, and the page gets the key up", async () => {
    const down = new KeyboardEvent("keydown", { key: "h", code: "KeyH", bubbles: true, cancelable: true });
    ta.dispatchEvent(down);
    ta.dispatchEvent(new KeyboardEvent("keyup", { key: "h", code: "KeyH", bubbles: true, cancelable: true }));
    ta.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 15));
    expect(down.defaultPrevented).toBe(true);
    expect(sent().map((e) => [e.action, e.key, e.text])).toEqual([["down", "h", "h"], ["up", "h", undefined], ["down", "Enter", "\r"]]);
  });

  it("leaves the Browser's shortcuts and paste to the Browser", async () => {
    const t = new KeyboardEvent("keydown", { key: "t", metaKey: true, bubbles: true, cancelable: true });
    const v = new KeyboardEvent("keydown", { key: "v", ctrlKey: true, bubbles: true, cancelable: true });
    ta.dispatchEvent(t); ta.dispatchEvent(v);
    await new Promise((r) => setTimeout(r, 15));
    expect(t.defaultPrevented).toBe(false);
    expect(v.defaultPrevented).toBe(false);
    expect(sent()).toEqual([]);
  });

  it("paste sends the text, once", async () => {
    const ev = new Event("paste", { bubbles: true, cancelable: true }) as any;
    ev.clipboardData = { getData: (t: string) => (t === "text/plain" ? "hello wörld" : "") };
    ta.dispatchEvent(ev);
    await tick(); await tick();
    expect(ev.defaultPrevented).toBe(true);
    expect(sent()).toEqual([{ type: "text", text: "hello wörld" }]);
  });

  it("IME: composition updates and a commit, with no key events during composition", async () => {
    const comp = (type: string, data: string) => { const e = new Event(type, { bubbles: true }) as any; e.data = data; ta.dispatchEvent(e); };
    comp("compositionstart", "");
    const during = new KeyboardEvent("keydown", { key: "Process", keyCode: 229, bubbles: true, cancelable: true });
    ta.dispatchEvent(during);
    comp("compositionupdate", "に");
    comp("compositionupdate", "にほ");
    comp("compositionend", "日本");
    ta.value = "stale";
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 40));
    expect(during.defaultPrevented).toBe(false);
    expect(sent().map((e) => [e.type, e.text, e.commit])).toEqual([["ime", "に", undefined], ["ime", "にほ", undefined], ["ime", "日本", true]]);
    expect(ta.value).toBe("");
    // typing works again after the composition
    ta.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 15));
    expect(sent().pop()).toMatchObject({ type: "key", key: "a" });
  });

  it("a cancelled composition is sent as a cancel", async () => {
    const e = new Event("compositionend", { bubbles: true }) as any; e.data = "";
    ta.dispatchEvent(e);
    await tick(); await tick();
    expect(sent()).toEqual([{ type: "ime", text: "" }]);
  });

  it("stops listening when unbound", async () => {
    off();
    c.el.dispatchEvent(new MouseEvent("mousedown", { clientX: 1, clientY: 1, bubbles: true }));
    ta.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
    await new Promise((r) => setTimeout(r, 15));
    expect(sent()).toEqual([]);
  });
});

describe("native Chromium input regressions", () => {
  it.each(["copy", "cut"] as const)("writes %s results to the host clipboard", async (action) => {
    const { wv } = await import("../webview"), { copyText } = await import("../clipboard");
    const s = O.openSurface("clipboard", "a", { ack: () => {}, input: () => {} });
    const c = fakeCanvas(), ta = document.createElement("textarea");
    const binding = O.bindInput(s, c.el, ta);
    ta.dispatchEvent(new KeyboardEvent("keydown", { key: action === "copy" ? "c" : "x", code: action === "copy" ? "KeyC" : "KeyX", metaKey: true, cancelable: true }));
    await tick();
    expect(wv.edit).toHaveBeenCalledWith("clipboard", action);
    expect(copyText).toHaveBeenCalledWith("Selected text", expect.any(Function));
    binding.unbind(); O.closeSurface("clipboard");
  });
  it("keeps the newer copied selection when an older clipboard reply arrives late", async () => {
    const { wv } = await import("../webview"), { copyText } = await import("../clipboard");
    const write = vi.mocked(copyText);
    write.mockClear();
    let finish: (value: { text: string }) => void = () => {};
    vi.mocked(wv.edit)
      .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
      .mockResolvedValueOnce({ text: "New fixture selection" });
    const surface = O.openSurface("copy-order", "a", { ack: () => {}, input: () => {} });
    const ta = document.createElement("textarea");
    const binding = O.bindInput(surface, fakeCanvas().el, ta);
    const copy = () => ta.dispatchEvent(new KeyboardEvent("keydown", { key: "c", code: "KeyC", metaKey: true, cancelable: true }));
    try {
      copy();
      copy();
      await tick();
      finish({ text: "Old fixture selection" });
      await tick();
      expect(write.mock.calls.map(([text]) => text)).toEqual(["New fixture selection"]);
    } finally { finish({ text: "Old fixture selection" }); binding.unbind(); O.closeSurface("copy-order"); }
  });
  it("releases a drag when the mouse leaves the canvas or the window blurs", async () => {
    const input = vi.fn(async (_id: string, _events: unknown[]) => {});
    const s = O.openSurface("drag", "a", { ack: () => {}, input });
    const c = fakeCanvas(), ta = document.createElement("textarea");
    const binding = O.bindInput(s, c.el, ta);
    c.el.dispatchEvent(new MouseEvent("mousedown", { button: 0, buttons: 1 }));
    window.dispatchEvent(new MouseEvent("mouseup", { button: 0, buttons: 0, clientX: 2000 }));
    await tick();
    c.el.dispatchEvent(new MouseEvent("mousedown", { button: 0, buttons: 1 }));
    window.dispatchEvent(new Event("blur")); await tick(); await tick();
    expect(input.mock.calls.flatMap(([, events]) => events).filter((e: any) => e.action === "up")).toHaveLength(2);
    binding.unbind(); O.closeSurface("drag");
  });
  it("does not forward user input while the agent controls the tab", async () => {
    const input = vi.fn(), s = O.openSurface("agent", "a", { ack: () => {}, input });
    const c = fakeCanvas(), ta = document.createElement("textarea");
    const binding = O.bindInput(s, c.el, ta, false);
    c.el.dispatchEvent(new MouseEvent("mousedown", { button: 0, buttons: 1 }));
    c.el.dispatchEvent(new WheelEvent("wheel", { deltaY: 20, cancelable: true }));
    ta.dispatchEvent(new KeyboardEvent("keydown", { key: "a", code: "KeyA" }));
    const paste = new Event("paste") as any; paste.clipboardData = { getData: () => "text" }; ta.dispatchEvent(paste);
    await tick(); expect(input).not.toHaveBeenCalled();
    binding.unbind(); O.closeSurface("agent");
  });
  it("passes frame generation to acknowledgements and never stretches the bitmap", async () => {
    const ack = vi.fn(), s = O.openSurface("generation", "a", { ack, input: () => {}, decode: async () => ({ close() {} }) });
    const c = fakeCanvas(); O.attachCanvas(s.wvId, c.el);
    O.onFrame(frame(9, { id: s.wvId, mime: "image/png", generation: 4 })); await tick();
    expect(ack).toHaveBeenCalledWith(s.wvId, 9, 4);
    expect(c.el.style.width).toBe("800px"); expect(c.el.style.height).toBe("500px");
    O.closeSurface(s.wvId);
  });
  it("never acknowledges a decode that finishes after the pane detached", async () => {
    let finish!: (image: any) => void;
    const ack = vi.fn(), close = vi.fn();
    O.openSurface("detached", "a", { ack, input: () => {}, decode: () => new Promise((r) => { finish = r; }) });
    O.attachCanvas("detached", fakeCanvas().el);
    O.onFrame(frame(1, { id: "detached" })); O.closeSurface("detached");
    finish({ close }); await tick();
    expect(ack).not.toHaveBeenCalled(); expect(close).toHaveBeenCalled();
  });
  it.each(["image/png", "image/jpeg"])("decodes %s frames", async (mime) => {
    const bitmap = vi.fn(async (blob: Blob) => ({ type: blob.type }));
    vi.stubGlobal("createImageBitmap", bitmap);
    expect(await O.decodeFrame(frame(1, { mime }))).toEqual({ type: mime });
    vi.unstubAllGlobals();
  });
  it("decodes a binary frame's bytes as they are, without base64", async () => {
    const atob = vi.fn();
    const got: number[][] = [];
    vi.stubGlobal("atob", atob);
    vi.stubGlobal("createImageBitmap", vi.fn(async (blob: Blob) => { got.push([...new Uint8Array(await blob.arrayBuffer())]); return {}; }));
    await O.decodeFrame(frame(1, { data: new Uint8Array([0xff, 0xd8, 7]) }));
    expect(atob).not.toHaveBeenCalled();
    expect(got[0]).toEqual([0xff, 0xd8, 7]);
    vi.unstubAllGlobals();
  });
  it("routes a binary message from the frame socket to its surface", async () => {
    const { encodeWireFrame } = await import("./frameWire");
    const ack = vi.fn();
    O.openSurface("bin1", "a", { ack, input: () => {}, decode: async () => null });
    O.attachCanvas("bin1", fakeCanvas().el);
    const stop = O.startFrames();
    handlers.get("webview.frame")?.(encodeWireFrame({ id: "bin1", seq: 5, mime: "image/jpeg", data: "", width: 10, height: 10, scale: 1, generation: 2 }, new Uint8Array([1])).buffer);
    await tick(); await tick();
    expect(ack).toHaveBeenCalledWith("bin1", 5, 2);
    stop(); O.closeSurface("bin1");
  });
});

function touchEv(type: string, touches: Array<{ identifier?: number; clientX: number; clientY: number }>, changedTouches = touches) {
  const e = new Event(type, { bubbles: true, cancelable: true }) as any;
  e.touches = touches;
  e.changedTouches = changedTouches;
  return e as Event;
}

describe("mobile touch gestures and soft keyboards", () => {
  const ack = vi.fn(async () => ({}));
  const input = vi.fn(async (_id: string, _events: unknown[]) => ({}));
  const decode = vi.fn(async () => ({ close: vi.fn() }));
  let c: ReturnType<typeof fakeCanvas>;
  let ta: HTMLTextAreaElement;
  let off: () => void;
  const sent = () => input.mock.calls.flatMap((call) => call[1] as any[]);

  beforeEach(async () => {
    input.mockClear();
    O.closeSurface("wv1");
    const s = O.openSurface("wv1", "tab1", { ack, input, decode });
    c = fakeCanvas();
    ta = document.createElement("textarea");
    document.body.append(ta);
    O.attachCanvas("wv1", c.el);
    O.onFrame(frame(1)); // 800x500 CSS viewport at left=100, top=50
    await tick();
    off = O.bindInput(s, c.el, ta).unbind;
  });

  it("turns a single-finger tap into move+down+up, focuses the textarea, supports double-tap, and suppresses synthesized mouse events", async () => {
    c.el.dispatchEvent(touchEv("touchstart", [{ clientX: 300, clientY: 150 }]));
    c.el.dispatchEvent(touchEv("touchend", [], [{ clientX: 300, clientY: 150 }]));
    // Compatibility mouse events a mobile browser might synthesize right after touch
    c.el.dispatchEvent(new MouseEvent("mousedown", { clientX: 300, clientY: 150, button: 0, buttons: 1, bubbles: true }));
    c.el.dispatchEvent(new MouseEvent("mouseup", { clientX: 300, clientY: 150, button: 0, buttons: 0, bubbles: true }));
    await tick(); await tick();
    expect(sent().map((e) => [e.type, e.action, e.x, e.y, e.clickCount])).toEqual([
      ["mouse", "move", 200, 100, 0],
      ["mouse", "down", 200, 100, 1],
      ["mouse", "up", 200, 100, 1],
    ]);
    expect(document.activeElement).toBe(ta);
    expect(ta.style.left).toBe("200px");
    expect(ta.style.top).toBe("100px");

    // Immediate second tap at the same spot sends clickCount: 2
    input.mockClear();
    c.el.dispatchEvent(touchEv("touchstart", [{ clientX: 302, clientY: 151 }]));
    c.el.dispatchEvent(touchEv("touchend", [], [{ clientX: 302, clientY: 151 }]));
    await tick(); await tick();
    expect(sent().filter((e) => e.action === "down")[0]?.clickCount).toBe(2);
    off(); ta.remove();
  });

  it("translates single-finger drag into wheel scroll with inertial momentum, and catching the coast stops it without clicking", async () => {
    vi.useFakeTimers();
    try {
      let now = 1000;
      vi.spyOn(performance, "now").mockImplementation(() => now);
      c.el.dispatchEvent(touchEv("touchstart", [{ clientX: 300, clientY: 300 }]));
      now += 16;
      c.el.dispatchEvent(touchEv("touchmove", [{ clientX: 300, clientY: 260 }])); // drag finger up 40px -> scroll down +40px
      now += 16;
      c.el.dispatchEvent(touchEv("touchmove", [{ clientX: 300, clientY: 200 }])); // drag finger up 60px -> scroll down +60px (vy = +3.75 px/ms)
      await vi.advanceTimersByTimeAsync(10);
      const dragTotal = sent().reduce((acc, e) => acc + (e.type === "wheel" ? e.deltaY : 0), 0);
      expect(dragTotal).toBe(100);
      expect(sent().every((e) => e.type === "wheel" && e.x === 200 && e.y === 250)).toBe(true);

      input.mockClear();
      now += 8;
      c.el.dispatchEvent(touchEv("touchend", [], [{ clientX: 300, clientY: 200 }]));
      await vi.advanceTimersByTimeAsync(64);
      const coastEvents = sent().filter((e) => e.type === "wheel");
      expect(coastEvents.length).toBeGreaterThan(0);
      expect(coastEvents[0]!.deltaY).toBeGreaterThan(0);

      // Touching while coasting stops momentum and releasing immediately does NOT fire a tap click
      input.mockClear();
      c.el.dispatchEvent(touchEv("touchstart", [{ clientX: 300, clientY: 200 }]));
      c.el.dispatchEvent(touchEv("touchend", [], [{ clientX: 300, clientY: 200 }]));
      await vi.advanceTimersByTimeAsync(64);
      expect(sent()).toEqual([]);
    } finally {
      off(); ta.remove();
      vi.restoreAllMocks();
      vi.useRealTimers();
    }
  });

  it("dispatches contextmenu on a 500ms stationary touch hold and cancels it when panning", async () => {
    vi.useFakeTimers();
    try {
      const menus: Array<{ x: number; y: number }> = [];
      c.el.addEventListener("contextmenu", (e) => menus.push({ x: (e as MouseEvent).clientX, y: (e as MouseEvent).clientY }));

      // Stationary hold -> opens contextmenu and suppresses tap on touchend
      c.el.dispatchEvent(touchEv("touchstart", [{ clientX: 250, clientY: 180 }]));
      await vi.advanceTimersByTimeAsync(510);
      expect(menus).toEqual([{ x: 250, y: 180 }]);
      c.el.dispatchEvent(touchEv("touchend", [], [{ clientX: 250, clientY: 180 }]));
      await vi.advanceTimersByTimeAsync(20);
      expect(sent()).toEqual([]);

      // Panning before 500ms cancels long-press
      menus.length = 0;
      c.el.dispatchEvent(touchEv("touchstart", [{ clientX: 250, clientY: 180 }]));
      await vi.advanceTimersByTimeAsync(200);
      c.el.dispatchEvent(touchEv("touchmove", [{ clientX: 250, clientY: 140 }]));
      await vi.advanceTimersByTimeAsync(400);
      expect(menus).toEqual([]);
      c.el.dispatchEvent(touchEv("touchend", [], [{ clientX: 250, clientY: 140 }]));
    } finally {
      off(); ta.remove();
      vi.useRealTimers();
    }
  });

  it("forwards mobile soft-keyboard beforeinput/input (keyCode 229) for text, Return, and Backspace without duplicating", async () => {
    const softBefore = (inputType: string, data: string | null = null) => {
      const e = new Event("beforeinput", { bubbles: true, cancelable: true }) as any;
      e.inputType = inputType; e.data = data; e.isComposing = false;
      ta.dispatchEvent(e);
      return e;
    };
    const softInput = (inputType: string, data: string | null = null) => {
      const e = new Event("input", { bubbles: true }) as any;
      e.inputType = inputType; e.data = data; e.isComposing = false;
      ta.dispatchEvent(e);
    };

    // Android/iOS soft key: keydown 229 -> beforeinput insertText -> input insertText (must send once!)
    ta.dispatchEvent(new KeyboardEvent("keydown", { key: "Unidentified", keyCode: 229, bubbles: true, cancelable: true }));
    const bi = softBefore("insertText", "hi");
    ta.value = "hi";
    softInput("insertText", "hi");
    expect(bi.defaultPrevented).toBe(true);
    expect(ta.value).toBe("");

    // Return & Backspace via beforeinput
    softBefore("insertLineBreak");
    softBefore("deleteContentBackward");

    // Fallback when a mobile WebView skips beforeinput and only fires input
    softInput("insertText", "!");
    await new Promise((r) => setTimeout(r, 20));

    expect(sent()).toEqual([
      { type: "text", text: "hi" },
      expect.objectContaining({ type: "key", action: "down", key: "Enter", keyCode: 13, text: "\r" }),
      expect.objectContaining({ type: "key", action: "up", key: "Enter", keyCode: 13 }),
      expect.objectContaining({ type: "key", action: "down", key: "Backspace", keyCode: 8 }),
      expect.objectContaining({ type: "key", action: "up", key: "Backspace", keyCode: 8 }),
      { type: "text", text: "!" },
    ]);
    off(); ta.remove();
  });
});
