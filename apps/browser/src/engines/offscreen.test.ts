// Frames in, acknowledgements out, input back: the off-screen adapter against fakes.
import { beforeEach, describe, expect, it, vi } from "vitest";

const handlers = new Map<string, (e: any) => void>();
vi.mock("../mini", () => ({ mini: { app: { id: "dev.mini.browser" }, on: (ev: string, fn: (e: any) => void) => { handlers.set(ev, fn); return () => handlers.delete(ev); } } }));
vi.mock("../webview", () => ({ wv: { frameAck: vi.fn(async () => ({})), input: vi.fn(async () => ({})) } }));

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
});

describe("surfaces", () => {
  const ack = vi.fn(async () => ({}));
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
    expect(ack).toHaveBeenCalledWith("wv1", 1);
  });

  it("acknowledges and drops frames for a page that is not open here", async () => {
    const stray = vi.fn(async () => ({}));
    expect(O.onFrame(frame(5, { id: "nope" }), { ack: stray })).toBe(false);
    await tick();
    expect(stray).toHaveBeenCalledWith("nope", 5);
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
