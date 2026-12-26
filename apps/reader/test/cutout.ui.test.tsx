// @vitest-environment happy-dom
// Cut out a figure (Labs: `labsCutOut`) in the whole Reader: the scissors, the frame, the slip, and exactly what leaves the Reader.
// A real PDF through the real engine; the drawn pages, the drawing of a cut and the host are stand-ins.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { parseCapture, createInput, defaultMode, captureModes } from "../../notes/src/capture/capture";
import { App } from "../src/App";
import { MOST } from "../src/cutout/CutOut";
import type { PdfDocument, PdfPage } from "../src/pdf";
import type { PageScrollerProps } from "../src/view/PageScroller";
import { synthPdf } from "./synth-pdf";

type Heard = (data: never) => void;
interface Drew { page: number; w: number; h: number; scale: number; rotation: number; dx: number; dy: number }
const fx = vi.hoisted(() => ({
  context: { workspace: "ws-a" } as Record<string, string>, settings: {} as Record<string, unknown>, on: new Map<string, Set<Heard>>(), disk: new Map<string, Uint8Array>(),
  here: [] as string[], lists: 0, caps: [] as { op: string; input: Record<string, unknown> }[], calls: [] as string[], kept: 0, keep: null as null | (() => unknown),
  opened: [] as unknown[], openFails: false, drew: [] as Drew[], drawFails: false, gate: null as null | Promise<void>, textReads: 0,
}));
vi.mock("@mini/sdk", async (load) => {
  const strip = (p: string) => p.replace(/^\$\{workspace\}\//, "");
  const gone = () => Object.assign(new Error("not found"), { code: "not_found" });
  return {
    ...(await import("../../../sdk/js/src/source")), MiniApiError: (await load<typeof import("@mini/sdk")>()).MiniApiError,
    mini: {
      get context() { return fx.context; }, theme: "light", view: { params: {}, slot: "full-page" }, get settings() { return fx.settings; },
      on: (name: string, cb: Heard) => { const all = fx.on.get(name) ?? new Set<Heard>(); fx.on.set(name, all.add(cb)); return () => { all.delete(cb); }; },
      handle: () => () => {}, ui: { setTitle: () => {}, toast: () => {}, openView: (o: unknown) => { if (fx.openFails) throw new Error("no such app"); fx.opened.push(o); } },
      cap: async (cap: string, op: string, input: Record<string, unknown>) => {
        if (cap !== "actions.invoke") throw new Error("unknown");
        if (op === "list") { fx.lists++; return { actions: fx.here.map((id) => ({ id })) }; }
        fx.caps.push({ op, input });
        if (fx.keep) return fx.keep();
        return { status: "ok", output: { path: `Pictures/${(input.input as { name: string }).name}${fx.kept++ ? ` ${fx.kept}` : ""}.png`, name: "x", bytes: 4 } };
      },
      call: async (id: string) => { fx.calls.push(id); throw gone(); },
      intents: { initial: () => null, send: async () => ({ ok: true }) }, typed: () => ({ call: async (id: string) => (id === "reader.library.list.v1" ? { documents: [] } : id === "reader.prefs.get.v1" ? { prefs: {} } : {}) }),
      fs: {
        stat: async (p: string) => { const f = fx.disk.get(strip(p)); if (!f) throw gone(); return { kind: "file", size: f.byteLength, mtime: 1 }; },
        read: async (p: string) => { const f = fx.disk.get(strip(p)); if (!f) throw gone(); return Buffer.from(f).toString("base64"); },
      },
      kv: { get: async () => undefined, set: async () => {}, getPrefix: async () => [] }, sidebar: { set: async () => 0, on: () => () => {} },
    },
  };
});
vi.mock("../src/view/PageScroller", async () => {
  const { useLayoutEffect, useRef } = await import("preact/hooks");
  function Page({ n, over }: { n: number; over: PageScrollerProps["overDrawn"] }) {
    const page = useRef<HTMLDivElement>(null);
    return <div class="page" data-page={n} ref={page}>{over?.({ page: n, height: 800, el: () => page.current, text: null, textless: false })}</div>;
  }
  return { PageScroller: ({ overDrawn, handle }: PageScrollerProps) => {
    useLayoutEffect(() => { handle({ scrollToPage: () => {} }); return () => handle(null); }, []);
    return <div class="pages"><Page n={1} over={overDrawn} /><Page n={2} over={overDrawn} /></div>;
  } };
});
vi.mock("../src/pdf", async (load) => {
  const actual = await load<typeof import("../src/pdf")>();
  const [{ pathToFileURL }, { resolve }, vendor] = await Promise.all([import("node:url"), import("node:path"), import("../vendor/pdfjs/pdf.min.mjs")]);
  const pdf = vendor as unknown as { getDocument(o: Record<string, unknown>): { promise: Promise<PdfDocument> }; GlobalWorkerOptions: { workerSrc: string } };
  pdf.GlobalWorkerOptions.workerSrc = pathToFileURL(resolve(import.meta.dirname, "../vendor/pdfjs/pdf.worker.min.mjs")).href;
  return { ...actual, openPdf: async (bytes: Uint8Array) => {
    const doc = await pdf.getDocument({ data: bytes.slice(), isEvalSupported: false, useSystemFonts: false, verbosity: 0, useWorkerFetch: false, disableFontFace: true }).promise, get = doc.getPage.bind(doc);
    doc.getPage = async (n) => {
      const page = await get(n) as PdfPage;
      page.render = ({ canvasContext: { canvas }, viewport, transform }) => {
        fx.drew.push({ page: n, w: canvas.width, h: canvas.height, scale: viewport.scale, rotation: viewport.rotation, dx: transform?.[4] ?? 0, dy: transform?.[5] ?? 0 });
        return { promise: (fx.gate ?? Promise.resolve()).then(() => { if (fx.drawFails) throw new Error("no drawing"); }), cancel: () => {} };
      };
      return page;
    };
    return doc;
  } };
});

const PATH = "papers/secret plans/walking.pdf", FILES = "files.picture.keep.v1";
// Lines stand 24 points apart from 92 down on a page of 612 by 792; the empty ones leave the space a figure is in.
const TEXT = "People walk to work far less than they said they did when they were asked about it.";
const SPACE = Array.from({ length: 9 }, () => "");
const PAGES = [[TEXT, TEXT, ...SPACE, "Figure 3: How far people walk", ...["", ""], TEXT, TEXT, TEXT], [TEXT, TEXT, ...SPACE, "Table 2. [Costs](https://x.example) by town"]];
const host = document.createElement("div");
const must = <T,>(x: T | null | undefined, what = "a value"): T => { if (x == null) throw new Error(`expected ${what}`); return x; };
const flush = async (ms = 10) => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const tell = (name: string, data: unknown) => act(async () => { for (const cb of [...fx.on.get(name) ?? []]) cb(data as never); });
const ready = async () => { await vi.waitFor(() => expect(host.querySelector(".reader")?.getAttribute("data-status")).toBe("ready"), { timeout: 10_000 }); await flush(); };
const open = async () => { await tell("params", { path: PATH }); await ready(); };
const words = (el: Element) => (el.textContent ?? "").replace(/\s+/g, " ").trim();
const buttons = (within: string) => [...host.querySelectorAll<HTMLElement>(`${within} button`)];
const byText = (within: string, text: string) => must(buttons(within).find((b) => words(b) === text), `the button “${text}”`);
const press = async (el: Element | null | undefined) => { await act(async () => { must(el as HTMLElement).click(); }); await flush(); };
const key = async (k: string, more: KeyboardEventInit = {}) => { await act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); }); await flush(1); };
const sheet = (n = 1) => host.querySelector<HTMLElement>(`.page[data-page="${n}"] .cut-sheet`);
const found = () => [...host.querySelectorAll<HTMLElement>(".cut-find")];
const line = () => host.querySelector<HTMLElement>(".cut-frame");
const style = (el: HTMLElement | null) => { const s = must(el).style; return [s.left, s.top, s.width, s.height].map((v) => Math.round(Number.parseFloat(v) * 10) / 10); };
const point = async (type: string, x: number, y: number, el: Element | null = sheet(), more: PointerEventInit = {}) => { await act(async () => { must(el).dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, pointerId: 1, pointerType: "mouse", clientX: x, clientY: y, ...more })); }); };
const drag = async (from: [number, number], to: [number, number], el?: Element | null) => { const on = el ?? sheet(); await point("pointerdown", ...from, on); await point("pointermove", (from[0] + to[0]) / 2, (from[1] + to[1]) / 2, on); await point("pointermove", ...to, on); await point("pointerup", ...to, on); await point("click", ...to, on); await flush(1); };
const scissors = async () => { await key("x"); await flush(50); };
const landed = () => vi.waitFor(() => expect(host.querySelector(".cut-pic")).not.toBeNull());
const cutFirst = async () => { await scissors(); await press(found()[0]); await landed(); await flush(); };
const caption = () => must(host.querySelector<HTMLInputElement>(".cut-caption"));
const type = (value: string) => act(async () => { const f = caption(); f.value = value; f.dispatchEvent(new Event("input", { bubbles: true })); });
const said = () => words(must(host.querySelector(".cut-said")));
const acts = () => buttons(".cut-acts").map(words);

beforeAll(async () => {
  await import("../src/cutout/CutOut");
  const { openPdf } = await import("../src/pdf");
  await (await openPdf(synthPdf([{ lines: ["Warm-up."] }]))).destroy();
}, 30_000);
beforeEach(async () => {
  Object.assign(fx, { context: { workspace: "ws-a" }, settings: { labsCutOut: true }, here: [FILES], lists: 0, kept: 0, keep: null, openFails: false, drawFails: false, gate: null });
  for (const l of [fx.caps, fx.calls, fx.opened, fx.drew]) l.length = 0;
  fx.on.clear(); fx.disk.clear();
  fx.disk.set(PATH, synthPdf(PAGES.map((lines) => ({ lines }))));
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.matches('.page[data-page="2"], .page[data-page="2"] *')) return new DOMRect(0, 800, 600, 800);
    return this.matches(".page, .cut-sheet, .stage") ? new DOMRect(0, 0, 600, 800) : new DOMRect(0, 0, 0, 0);
  });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) { return { canvas: this } as never; });
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb) => { cb(new Blob([new Uint8Array([80, 78, 71, 33])], { type: "image/png" })); });
  document.body.append(host);
  await act(async () => { render(<App />, host); });
  await flush();
});
const close = async () => {
  if (host.querySelector(".reader")?.getAttribute("data-status") !== "ready") return;
  if (!document.querySelector('[role="menuitem"]')) await press(host.querySelector('button[aria-label="More"]'));
  await press([...document.querySelectorAll('[role="menuitem"]')].find((b) => words(b) === "Close PDF"));
};
afterEach(async () => { fx.gate = null; await close(); await act(async () => { render(null, host); }); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("the switch", () => {
  it("off: the key and the menu have nothing, and nothing is read, asked or drawn", async () => {
    fx.settings = {};
    await tell("settings", fx.settings);
    await open();
    await scissors();
    await press(host.querySelector('button[aria-label="More"]'));
    expect([...document.querySelectorAll('[role="menuitem"]')].map(words)).not.toContain("Cut out a figure");
    expect(host.querySelector("[class^='cut-'], [class*=' cut-']")).toBeNull();
    expect([fx.lists, fx.caps.length, fx.drew.length]).toEqual([0, 0, 0]);
  });
  it("on: nothing is asked or drawn until the scissors are taken up, from More too", async () => {
    await open();
    expect(host.querySelector("[class^='cut-']")).toBeNull();
    expect(fx.lists).toBe(0);
    await press(host.querySelector('button[aria-label="More"]'));
    await press([...document.querySelectorAll('[role="menuitem"]')].find((b) => words(b) === "Cut out a figure"));
    expect(sheet(1)).not.toBeNull(); expect(sheet(2)).not.toBeNull();
    expect(words(must(host.querySelector(".cut-bar")))).toContain("Press a figure, or drag around what you want.");
    // Turned off in the middle, all of it goes.
    fx.settings = {};
    await tell("settings", fx.settings);
    expect(host.querySelector("[class^='cut-']")).toBeNull();
  });
  it("leaves with Escape, X or Cancel, and is not there while words are typed or in the reading view", async () => {
    await open();
    for (const leave of [() => key("Escape"), () => key("x"), () => press(byText(".cut-bar", "Cancel"))]) {
      await key("x"); expect(sheet()).not.toBeNull();
      await leave(); expect(sheet()).toBeNull();
    }
    await key("x"); await key("r"); await flush();
    expect(host.querySelector(".cut-bar")).toBeNull();
    await key("x"); expect(host.querySelector(".cut-bar")).toBeNull();
    await key("r"); await flush();
    expect(sheet()).toBeNull();
    await key("/"); await flush();
    await key("x");
    expect(sheet()).toBeNull();
  });
});

describe("the cut line", () => {
  it("offers the figures by their captions, and one press takes one", async () => {
    await open();
    await scissors();
    expect(found().map((f) => f.getAttribute("aria-label"))).toEqual(["Cut out Figure 3: How far people walk, page 1", "Cut out Table 2. [Costs](https://x.example) by town, page 2"]);
    await press(found()[0]);
    await landed();
    expect(sheet()).toBeNull();
    expect(host.querySelector(".cut-gone")).not.toBeNull();
    expect(caption().value).toBe("Figure 3: How far people walk");
    const [d] = fx.drew;
    expect(d).toMatchObject({ page: 1, scale: 3, rotation: 0 });
    // From under the second line of text (116 points down) to over the caption (356).
    expect(-(d?.dy ?? 0) / 3).toBeGreaterThan(116); expect(-(d?.dy ?? 0) / 3).toBeLessThan(125);
    expect((-(d?.dy ?? 0) + (d?.h ?? 0)) / 3).toBeCloseTo(344, 0);
  });
  it("goes from figure to figure with Tab, round the tool's own buttons, and Enter takes one", async () => {
    await open();
    await scissors();
    const at = () => document.activeElement?.getAttribute("aria-label") ?? words(must(document.activeElement));
    const seen: string[] = [];
    for (let i = 0; i < 5; i++) { await key("Tab"); seen.push(at().slice(0, 16)); }
    expect(seen).toEqual(["Cut out Figure 3", "Cut out Table 2.", "Place a frame", "Cancel", "Cut out Figure 3"]);
    await key("Tab", { shiftKey: true });
    expect(at()).toBe("Cancel");
  });
  it("draws one with a drag, moves and stretches it, and cuts exactly that", async () => {
    await open();
    await scissors();
    await drag([60, 80], [300, 240]);
    expect(style(line())).toEqual([10, 10, 40, 20]);
    expect(found()).toEqual([]);
    await drag([200, 200], [260, 480], line());
    expect(style(line())).toEqual([20, 45, 40, 20]);
    await drag([360, 520], [420, 600], line()?.querySelector('[data-grip="1,1"]'));
    expect(style(line())).toEqual([20, 45, 50, 30]);
    await press(byText(".cut-frame", "Cut out"));
    await landed();
    // 612 by 792 points, three times over.
    expect(fx.drew.at(-1)).toMatchObject({ page: 1, w: 918, h: 713, scale: 3 });
    expect(fx.drew.at(-1)?.dx).toBeCloseTo(-367.2); expect(fx.drew.at(-1)?.dy).toBeCloseTo(-1069.2);
    expect(caption().value).toBe("From “walking”, p. 1");
  });
  it("moves with the arrow keys, stretches with Shift, lets go with Escape and only then leaves", async () => {
    await open();
    await scissors();
    await press(byText(".cut-bar", "Place a frame"));
    expect(style(line())).toEqual([20, 25, 60, 50]);
    expect(document.activeElement?.className).toBe("cut-do");
    for (let i = 0; i < 3; i++) await key("ArrowRight");
    await key("ArrowUp");
    expect(style(line())).toEqual([22, 24.5, 60, 50]);
    await key("ArrowDown", { shiftKey: true });
    expect(style(line())).toEqual([22, 24.5, 60, 50.5]);
    await key("Escape");
    expect(line()).toBeNull(); expect(sheet()).not.toBeNull();
    await key("Escape");
    expect(sheet()).toBeNull();
  });
  it("lets a found figure be fitted from the keyboard, keeping its caption", async () => {
    await open();
    await scissors();
    await key("Tab"); await key("ArrowDown"); await key("ArrowDown", { shiftKey: true });
    await press(byText(".cut-frame", "Cut out"));
    await landed();
    expect(caption().value).toBe("Figure 3: How far people walk");
  });
  it("takes a slip of the hand for nothing, and a drag that starts on a figure for a drag", async () => {
    await open();
    await scissors();
    await drag([100, 100], [107, 107]);
    expect(line()).toBeNull();
    const [f] = found();
    await point("pointerdown", 100, 300, f); await point("pointermove", 200, 320, f); await point("pointermove", 400, 340); await point("pointerup", 400, 340);
    await act(async () => { must(sheet()).click(); }); // where the browser sends the click after such a drag
    expect(line()).not.toBeNull(); expect(fx.drew).toEqual([]);
  });
  it("moves the pages with two fingers and cuts nothing", async () => {
    await open();
    await scissors();
    const by = vi.fn();
    (must(host.querySelector(".stage")) as HTMLElement).scrollBy = by as never;
    const touch = (id: number) => ({ pointerId: id, pointerType: "touch" });
    await point("pointerdown", 100, 300, sheet(), touch(1)); await point("pointermove", 100, 320, sheet(), touch(1));
    await point("pointerdown", 200, 300, sheet(), touch(2)); await point("pointermove", 200, 260, sheet(), touch(2));
    expect(by).toHaveBeenLastCalledWith(0, 20);
    await point("pointerup", 200, 260, sheet(), touch(2)); await point("pointerup", 100, 320, sheet(), touch(1));
    expect(line()).toBeNull();
  });
});

describe("the slip", () => {
  it("offers only what is here, and each piece can be removed", async () => {
    await open();
    await cutFirst();
    expect(acts()).toEqual(["Notes", "Copy", "Save picture", "Cut another"]);
    expect(document.activeElement && words(document.activeElement)).toBe("Notes");
    fx.here = [];
    await tell("visibility", true); await flush();
    expect(acts()).toEqual(["Copy", "Save picture", "Cut another"]);
    await press(host.querySelector('[aria-label="Remove this piece"]'));
    expect(host.querySelector(".cut-tray")).toBeNull();
  });
  it("holds several, shows the one chosen, and stops at its limit", async () => {
    await open();
    await cutFirst();
    for (let i = 1; i < MOST; i++) { await press(byText(".cut-acts", "Cut another")); await drag([60, 80], [300, 200 + i * 10]); await press(byText(".cut-frame", "Cut out")); await flush(); }
    expect(buttons(".cut-pile")).toHaveLength(MOST);
    expect(acts()).not.toContain("Cut another");
    await press(buttons(".cut-pile")[0]);
    expect(caption().value).toBe("Figure 3: How far people walk");
    await key("x");
    expect(sheet()).toBeNull();
    expect(said()).toBe(`The tray holds ${MOST} pieces. Remove one to cut out another.`);
  });
  it("says so when a piece cannot be drawn, and lets go of the pieces with the PDF", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const let_go = vi.spyOn(URL, "revokeObjectURL");
    await open();
    fx.drawFails = true;
    await scissors(); await press(found()[0]); await flush();
    expect(said()).toBe("This piece could not be cut out. Try again, or draw a smaller frame.");
    fx.drawFails = false;
    await cutFirst();
    let_go.mockClear();
    await close();
    expect(let_go).toHaveBeenCalled();
    await open();
    expect(host.querySelector(".cut-tray")).toBeNull();
  });
  it("a cut still being drawn when the PDF is closed goes nowhere", async () => {
    let done = () => {};
    fx.gate = new Promise<void>((r) => { done = r; });
    await open();
    await scissors(); await press(found()[0]);
    expect(words(must(host.querySelector(".cut-tray")))).toBe("Cutting it out…");
    await close(); done(); await flush();
    expect(host.querySelector(".cut-tray")).toBeNull();
  });
});

describe("what leaves the Reader", () => {
  const PNG = Buffer.from([80, 78, 71, 33]).toString("base64");
  const capture = () => must(parseCapture((fx.opened.at(-1) as { params: unknown }).params), "a capture Notes reads");

  it("nothing by cutting; then to Files the picture, and to Notes its place, the caption, the title, path and page", async () => {
    await open();
    await cutFirst();
    expect([fx.caps, fx.opened, fx.calls.filter((c) => !c.startsWith("reader."))]).toEqual([[], [], []]);
    await press(byText(".cut-acts", "Notes"));
    expect(fx.caps).toEqual([{ op: "invoke", input: { action: FILES, input: { name: "Figure 3: How far people walk", mediaType: "image/png", data: PNG }, waitMs: 0 } }]);
    expect(fx.opened).toEqual([{ app: "dev.mini.notes", view: "capture", slot: "pane", params: { capture: {
      title: "walking", path: PATH, page: 1, app: "Reader",
      picture: { path: "Pictures/Figure 3: How far people walk.png", title: "Figure 3: How far people walk" }, selection: "Figure 3: How far people walk",
    } } }]);
    expect(said()).toBe("The picture is in your Pictures folder. Press Save in Notes to keep the note.");
    // Pressed again, the picture is not kept twice.
    await press(byText(".cut-acts", "Notes"));
    expect([fx.caps.length, fx.opened.length]).toEqual([1, 2]);
  });
  it("Notes' own sheet reads it as a quote with its picture, and cites the page", async () => {
    fx.keep = () => ({ status: "ok", output: { path: "Pictures/Figure 3 How far people walk.png" } });
    await open();
    await cutFirst();
    await press(byText(".cut-acts", "Notes"));
    const c = capture();
    expect(defaultMode(c)).toBe("clip");
    expect(createInput(c, "clip", "").text).toBe(`walking\n\n![Figure 3: How far people walk](Pictures/Figure%203%20How%20far%20people%20walk.png)\n\n> Figure 3: How far people walk\n\n> — Source: walking · ${PATH}, page 1 · via Reader`);
  });
  it("the person's own words go as their words, and a piece with none as its picture alone", async () => {
    fx.keep = () => ({ status: "ok", output: { path: "Pictures/a.png" } });
    await open();
    await cutFirst();
    await type("Use this\u202e one in the talk");
    await press(byText(".cut-acts", "Notes"));
    expect(createInput(capture(), defaultMode(capture()), "").text).toBe(`walking\n\n![Use this one in the talk](Pictures/a.png)\n\nUse this one in the talk\n\n> — Source: walking · ${PATH}, page 1 · via Reader`);
    await press(byText(".cut-acts", "Cut another"));
    await drag([60, 80], [300, 240]); await press(byText(".cut-frame", "Cut out")); await flush();
    await press(byText(".cut-acts", "Notes"));
    expect(fx.caps.at(-1)?.input).toMatchObject({ input: { name: "walking, p. 1" } });
    expect(captureModes(capture())).toEqual(["bookmark"]);
    expect(createInput(capture(), "bookmark", "").text).toBe(`walking\n\n![walking, p. 1](Pictures/a.png)\n\n> — Source: walking · ${PATH}, page 1 · via Reader`);
  });
  it("several go together, each with its caption and page, and words of the PDF make no link", async () => {
    let n = 0;
    fx.keep = () => ({ status: "ok", output: { path: `Pictures/p (${++n}).png` } });
    await open();
    await cutFirst();
    await scissors(); await press(found()[1]); await flush();
    expect(acts()).toContain("All 2 to Notes");
    await press(byText(".cut-acts", "All 2 to Notes"));
    expect(fx.caps).toHaveLength(2);
    const c = capture();
    expect(defaultMode(c)).toBe("page");
    expect(c).toMatchObject({ title: "walking", doc: { path: PATH, page: 1 } });
    expect(c.pageText).toBe("![Figure 3: How far people walk](Pictures/p%20%281%29.png)\n\n> Figure 3: How far people walk (p. 1)\n\n![Table 2. Costs (https://x.example) by town](Pictures/p%20%282%29.png)\n\n> Table 2. [\u2060Costs]\u2060(https:\u2060//x.example) by town (p. 2)");
  });
  it("a PDF picked from the computer has no path to give, so the title says the page", async () => {
    const input = must(host.querySelector<HTMLInputElement>('input[type="file"]'));
    Object.defineProperty(input, "files", { configurable: true, value: [new File([must(fx.disk.get(PATH)) as Uint8Array<ArrayBuffer>], "mine.pdf", { type: "application/pdf" })] });
    await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
    await ready();
    await cutFirst();
    await press(byText(".cut-acts", "Notes"));
    const { params } = fx.opened.at(-1) as { params: { capture: Record<string, unknown> } };
    expect(params.capture).toMatchObject({ title: "mine, p. 1", app: "Reader" });
    expect(params.capture).not.toHaveProperty("path");
  });
  it("waits for the person's OK where their rules ask, and a no opens nothing", async () => {
    const answers = [{ status: "pending", request: "r1" }, { status: "denied" }];
    fx.keep = () => answers.shift();
    await open();
    await cutFirst();
    await press(byText(".cut-acts", "Notes"));
    expect(fx.caps.map((c) => c.op)).toEqual(["invoke", "wait"]);
    expect(said()).toBe("The picture could not be kept in your files. You said no to it.");
    expect(fx.opened).toEqual([]);
  });
  it("opens nothing in a workspace the person went to meanwhile, and says where the picture is", async () => {
    let answer = (_: unknown) => {};
    fx.keep = () => new Promise((r) => { answer = r; });
    await open();
    await cutFirst();
    await press(byText(".cut-acts", "Notes"));
    fx.context = { workspace: "ws-b" };
    await act(async () => { answer({ status: "ok", output: { path: "Pictures/a.png" } }); });
    await flush();
    expect(fx.opened).toEqual([]);
    expect(said()).toBe("The picture is in the Pictures folder of the workspace you left. Notes was not opened.");
  });
  it("says so when Notes cannot be opened, or Files answers with nothing of use", async () => {
    fx.openFails = true;
    await open();
    await cutFirst();
    await press(byText(".cut-acts", "Notes"));
    expect(said()).toBe("Notes could not be opened. Check that Notes is installed. The picture is in your Pictures folder.");
    await press(host.querySelector('[aria-label="Remove this piece"]'));
    fx.openFails = false; fx.keep = () => ({ status: "ok", output: { path: 7 } });
    await cutFirst();
    await press(byText(".cut-acts", "Notes"));
    expect(said()).toBe("The picture could not be kept in your files.");
    expect(fx.opened).toEqual([]);
  });
  it("copies the picture where the window may, and says what to do where it may not", async () => {
    await open();
    await cutFirst();
    vi.stubGlobal("ClipboardItem", undefined);
    await press(byText(".cut-acts", "Copy"));
    expect(said()).toBe("The picture could not be copied here. Try Save picture instead.");
    const write = vi.fn(async (_: unknown[]) => {});
    vi.stubGlobal("ClipboardItem", class { constructor(readonly items: Record<string, Blob>) {} });
    vi.stubGlobal("navigator", { clipboard: { write }, userAgent: "", platform: "" });
    await press(byText(".cut-acts", "Copy"));
    expect(said()).toBe("Picture copied");
    const [[item]] = write.mock.calls[0] as unknown as [[{ items: Record<string, Blob> }]];
    expect(Object.keys(item.items)).toEqual(["image/png"]);
    expect(fx.caps).toEqual([]);
  });
  it("saves the picture with Files, and as a download without it or without a folder", async () => {
    const got: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { got.push(this.download); });
    await open();
    await cutFirst();
    await press(byText(".cut-acts", "Save picture"));
    expect(said()).toBe("Saved as Pictures/Figure 3: How far people walk.png");
    expect(got).toEqual([]);
    await press(host.querySelector('[aria-label="Remove this piece"]'));
    fx.keep = () => ({ status: "denied", error: { code: "internal", detail: { reason: "no_workspace_folder" } } });
    await cutFirst();
    await press(byText(".cut-acts", "Save picture"));
    expect(said()).toBe("Saving Figure 3 How far people walk.png");
    fx.here = []; await tell("visibility", true); await flush();
    await press(byText(".cut-acts", "Save picture"));
    expect(got).toEqual(["Figure 3 How far people walk.png", "Figure 3 How far people walk.png"]);
  });
});
