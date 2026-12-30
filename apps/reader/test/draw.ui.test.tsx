// @vitest-environment happy-dom
// Draw on the pages, in the whole Reader: its row and its key, the pen and the other tools by pointer and by keyboard, undo, what stays on
// this device, and the saved copy. A real PDF through the real engine; the pages, where things are on screen and the host are stand-ins.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { drawKey } from "../src/draw/key";
import { readMarks, packMark } from "../src/draw/store";
import { shapeOf } from "../src/draw/marks";
import type { PdfDocument, PdfPage } from "../src/pdf";
import { layoutPages } from "../src/view/layout";
import type { PageScrollerProps } from "../src/view/PageScroller";
import { synthPdf } from "./synth-pdf";

type Heard = (data: never) => void;
const fx = vi.hoisted(() => ({
  on: new Map<string, Set<Heard>>(), disk: new Map<string, Uint8Array>(), kv: new Map<string, unknown>(), refuse: false, caps: [] as { op: string; input: { action: string; input: { beside: string; name: string; data: string } } }[],
  went: [] as unknown[], reads: [] as string[], scale: 1, opened: 0,
}));
vi.mock("@mini/sdk", async (load) => {
  const strip = (p: string) => p.replace(/^\$\{workspace\}\//, ""), gone = () => Object.assign(new Error("not found"), { code: "not_found" });
  const no = () => { if (fx.refuse) throw new Error("storage is full"); };
  return {
    ...(await import("../../../sdk/js/src/source")), MiniApiError: (await load<typeof import("@mini/sdk")>()).MiniApiError,
    mini: {
      context: { workspace: "ws-a" }, theme: "light", view: { params: {}, slot: "full-page" }, settings: {},
      on: (name: string, cb: Heard) => { const all = fx.on.get(name) ?? new Set<Heard>(); fx.on.set(name, all.add(cb)); return () => { all.delete(cb); }; },
      handle: () => () => {}, ui: { setTitle: () => {}, toast: () => {}, openView: () => {} },
      cap: async (cap: string, op: string, input: never) => {
        if (cap !== "actions.invoke") throw new Error("unknown");
        if (op === "list") return { actions: [] };
        fx.caps.push({ op, input });
        const { name } = (input as { input: { name: string } }).input;
        return { status: "ok", output: { path: `papers/${name}`, name } };
      },
      call: async () => { throw gone(); },
      intents: { initial: () => null, send: async () => ({ ok: true }) }, typed: () => ({ call: async (id: string) => (id === "reader.library.list.v1" ? { documents: [] } : id === "reader.prefs.get.v1" ? { prefs: {} } : {}) }),
      fs: {
        stat: async (p: string) => { const f = fx.disk.get(strip(p)); if (!f) throw gone(); return { kind: "file", size: f.byteLength, mtime: 1 }; },
        read: async (p: string) => { const f = fx.disk.get(strip(p)); if (!f) throw gone(); return Buffer.from(f).toString("base64"); },
      },
      kv: {
        get: async (k: string) => { if (k.includes("draw")) fx.reads.push(k); return structuredClone(fx.kv.get(k)); }, set: async (k: string, v: unknown) => { no(); fx.kv.set(k, structuredClone(v)); }, delete: async (k: string) => { no(); fx.kv.delete(k); },
        compareExchange: async (k: string, was: unknown, next: unknown) => { no(); if (JSON.stringify(fx.kv.get(k)) !== JSON.stringify(was)) return false; if (next === undefined) fx.kv.delete(k); else fx.kv.set(k, structuredClone(next)); return true; },
        getPrefix: async () => [], list: async () => [],
      }, sidebar: { set: async () => 0, on: () => () => {} },
    },
  };
});
vi.mock("../src/view/PageScroller", async () => {
  const { useLayoutEffect } = await import("preact/hooks");
  return { PageScroller: ({ over, view, handle }: PageScrollerProps) => {
    useLayoutEffect(() => { handle({ scrollToPage: (page, pos) => { fx.went.push([page, pos]); } }); return () => handle(null); }, []);
    const { boxes } = layoutPages({ pages: view.pages, sizes: new Map([[1, { w: 612, h: 792 }]]), rotation: view.rotation, fit: "actual", zoom: fx.scale * 0.75, scroll: "vertical", spread: "none", pane: { w: 1200, h: 800 }, current: 1 });
    return <div class="pages">{boxes.map((b) => <div class="page" data-page={b.page} key={b.page} />)}{boxes.map((b) => over?.(b))}</div>;
  } };
});
vi.mock("../src/pdf", async (load) => {
  const actual = await load<typeof import("../src/pdf")>();
  const [{ pathToFileURL }, { resolve }, vendor] = await Promise.all([import("node:url"), import("node:path"), import("../vendor/pdfjs/pdf.min.mjs")]);
  const pdf = vendor as unknown as { getDocument(o: Record<string, unknown>): { promise: Promise<PdfDocument> }; GlobalWorkerOptions: { workerSrc: string } };
  pdf.GlobalWorkerOptions.workerSrc = pathToFileURL(resolve(import.meta.dirname, "../vendor/pdfjs/pdf.worker.min.mjs")).href;
  return { ...actual, openPdf: async (bytes: Uint8Array) => {
    fx.opened++;
    const doc = await pdf.getDocument({ data: bytes.slice(), isEvalSupported: false, useSystemFonts: false, verbosity: 0, useWorkerFetch: false, disableFontFace: true }).promise, get = doc.getPage.bind(doc);
    doc.getPage = async (n) => { const page = await get(n) as PdfPage; page.render = () => ({ promise: Promise.resolve(), cancel: () => {} }); return page; };
    return doc;
  } };
});

const PATH = "papers/walking.pdf", KEY = drawKey("ws-a", PATH);
const host = document.createElement("div"), words = (e: Element | null | undefined) => (e?.textContent ?? "").replace(/\s+/g, " ").trim();
const must = <T,>(v: T | null | undefined): T => { if (v === null || v === undefined) throw new Error("nothing there"); return v; };
const flush = async (ms = 0) => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, i ? 0 : ms)); }); };
const press = async (e: Element | null | undefined, detail = 1) => { await act(async () => { must(e).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail })); }); await flush(); };
const key = async (k: string, o: KeyboardEventInit = {}, on: Element = document.activeElement ?? document.body) => { await act(async () => { on.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); }); await flush(); };
const all = (s: string) => [...document.querySelectorAll<HTMLElement>(s)], q = (s: string) => document.querySelector<HTMLElement>(s);
const byName = (name: string) => all("button, [role=menuitem]").find((b) => (b.getAttribute("aria-label") ?? words(b)) === name || words(b) === name);
const open = async (path = PATH) => { await act(async () => { for (const cb of fx.on.get("params") ?? []) cb({ path } as never); }); for (let i = 0; i < 200 && host.querySelector(".reader")?.getAttribute("data-status") !== "ready"; i++) await flush(5); await flush(20); };
const wait = async (what: () => unknown) => { for (let i = 0; i < 100 && !what(); i++) await flush(5); if (!what()) throw new Error(`waited for ${what}`); };
const begin = async () => { await key("d"); await wait(() => q(".draw-bar") && q(".draw-catch")); };
type Way = Partial<{ page: number; type: string; id: number; shift: boolean; button: number; end: "pointerup" | "pointercancel" | null }>;
const point = async (kind: string, [x, y]: readonly [number, number], o: Way = {}) => {
  const e = new PointerEvent(kind, { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: o.id ?? 1, pointerType: o.type ?? "mouse", button: o.button ?? 0, shiftKey: o.shift, pressure: 0.5 });
  await act(async () => { must(q(`.draw-page[data-draw-page="${o.page ?? 1}"] .draw-catch`)).dispatchEvent(e); });
};
/** Where a place on page 1 is on screen, unturned. */
const on = (x: number, y: number): [number, number] => { const s = must(q('.draw-page[data-draw-page="1"]')).style; return [Number.parseFloat(s.left) + x * fx.scale, Number.parseFloat(s.top) + y * fx.scale]; };
const drag = async (way: readonly (readonly [number, number])[], o: Way = {}) => {
  await point("pointerdown", must(way[0]), o);
  for (const p of way.slice(1)) await point("pointermove", p, o);
  if (o.end !== null) await point(o.end ?? "pointerup", must(way.at(-1)), o);
  await flush();
};
const kept = () => readMarks(fx.kv.get(KEY));
const settle = () => flush(520);
const boot = async () => { document.body.append(host); await act(async () => { render(<App />, host); }); await flush(); };

beforeEach(async () => {
  fx.disk.set(PATH, synthPdf(3)); fx.kv.clear(); fx.refuse = false; fx.caps = []; fx.went = []; fx.reads = []; fx.scale = 1;
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const s = this.classList.contains("draw-page") ? this.style : null, n = (v: string) => Number.parseFloat(v) || 0;
    return s ? new DOMRect(n(s.left), n(s.top), n(s.width), n(s.height)) : this.classList.contains("stage") ? new DOMRect(0, 0, 1200, 800) : new DOMRect(0, 0, 0, 0);
  });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) { return { canvas: this, measureText: (t: string) => ({ width: t.length * 50 }) } as never; });
  await boot();
});
afterEach(async () => { await act(async () => { render(null, host); }); await flush(); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("finding it and leaving it", () => {
  it("is a row in More for any PDF, and nothing lies over the pages before it is used", async () => {
    await open();
    expect(q(".draw-page")).toBeNull();
    await press(q('button[aria-label="More"]'));
    await press(byName("Draw on the pages"));
    await wait(() => q(".draw-bar"));
    expect(all(".draw-catch")).toHaveLength(3);
    // The bar stays within what a person can take in: three tools, the colour, undo, more, and the way out.
    expect(all(".draw-bar button").map((b) => b.getAttribute("aria-label") ?? words(b))).toEqual(["Pen", "Highlighter", "Eraser", "Colour and width of the pen: Blue, medium", "Undo", "More for drawing", "Done"]);
    await press(byName("Done"));
    expect(q(".draw-bar")).toBeNull(); expect(q(".draw-page")).toBeNull();
  });
  it("D starts it and ends it, Escape ends it, and it is not there while words are typed", async () => {
    await open();
    await begin(); await key("d"); expect(q(".draw-bar")).toBeNull();
    await begin(); await key("Escape"); expect(q(".draw-bar")).toBeNull();
    await key("/"); await flush(); await key("d"); await flush(20); expect(q(".draw-bar")).toBeNull();
  });
  it("shows the pages from the reading view, and other tools over the pages make way", async () => {
    await open(); await key("r");
    expect(q(".reader")?.dataset.view).toBe("reflow");
    await begin();
    expect(q(".reader")?.dataset.view).toBe("page");
    await key("Escape"); expect(q(".reader")?.dataset.view).toBe("reflow");
  });
});

describe("drawing", () => {
  it("leaves ink where the pointer went, keeps it for this PDF, and shows it again next time", async () => {
    await open(); await begin();
    await drag([on(100, 100), on(140, 130), on(200, 100)]);
    expect(all(".draw-ink path")).toHaveLength(1);
    await settle();
    const [m] = kept();
    expect(m).toMatchObject({ kind: "pen", page: 1, colour: "blue" });
    expect((m as unknown as { points: number[] }).points.slice(0, 2)).toEqual([100, 100]);
    await key("Escape");
    expect(all(".draw-ink path")).toHaveLength(1); expect(q(".draw-catch")).toBeNull();
    expect(words(q(".draw-page .sr-only"))).toContain("Your marks on page 1: 1 pen stroke");
    await act(async () => { render(null, host); }); await flush(); await boot(); await open();
    await wait(() => q(".draw-ink path"));
    expect(q(".draw-bar")).toBeNull();
  });
  it.each([0.6, 1, 2.5])("lands on the same place of the page at every zoom and turn (%d)", async (scale) => {
    fx.scale = scale;
    await open(); await begin(); await key("b");
    const at: [number, number][] = [[100, 60], [260, 150]], W = 612 * scale, H = 792 * scale, x = (p: readonly [number, number]) => p[0] * scale, y = (p: readonly [number, number]) => p[1] * scale;
    const turned = [(p: [number, number]) => [x(p), y(p)], (p: [number, number]) => [H - y(p), x(p)], (p: [number, number]) => [W - x(p), H - y(p)], (p: [number, number]) => [y(p), W - x(p)]] as const;
    for (const [i, to] of turned.entries()) {
      const s = must(q('.draw-page[data-draw-page="1"]')).style, px = (p: [number, number]): [number, number] => { const [a, b] = to(p) as [number, number]; return [Number.parseFloat(s.left) + a, Number.parseFloat(s.top) + b]; };
      await drag(at.map(px)); await key("R", { shiftKey: true }); await flush();
      await settle();
      expect(kept()[i], `turn ${i}`).toMatchObject({ kind: "box", x0: expect.closeTo(100, 0), y0: expect.closeTo(60, 0), x1: expect.closeTo(260, 0), y1: expect.closeTo(150, 0) });
    }
  });
  it("keeps what is drawn on a PDF from the computer by its bytes, under any name, and nothing of the name", async () => {
    const pick = async (name: string, bytes = synthPdf(3)) => {
      const input = must(host.querySelector<HTMLInputElement>('input[type="file"]'));
      Object.defineProperty(input, "files", { configurable: true, value: [new File([bytes as BlobPart], name, { type: "application/pdf" })] });
      await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
      await wait(() => host.querySelector(".reader")?.getAttribute("data-status") === "ready"); await flush();
    };
    await pick("Blood test.pdf");
    await begin(); await drag([on(100, 100), on(160, 130), on(220, 110)]); await settle();
    expect(q(".draw-status")).toBeNull();
    await press(byName("Done"));
    const names = [...fx.kv.keys()].filter((k) => k.startsWith("mini.reader.draw.v1:"));
    expect(names).toHaveLength(1); expect(JSON.stringify([...fx.kv])).not.toContain("Blood");
    await open(); expect(q(".draw-ink path")).toBeNull();
    await pick("renamed.pdf"); await wait(() => q(".draw-ink path"));
    await pick("Other.pdf", synthPdf(2)); await flush(20); expect(q(".draw-ink path")).toBeNull();
  });
  it("shows what was drawn before a PDF was renamed beside what is drawn at its new name already", async () => {
    await open(); await begin(); await drag([on(100, 100), on(160, 130)]); await settle(); await press(byName("Done"));
    const was = kept(); expect(was).toHaveLength(1);
    fx.kv.set(drawKey("ws-a", "papers/hills.pdf"), { v: 1, marks: was.map((m) => ({ ...packMark(m), id: "hills" })) });
    fx.disk.set("other.pdf", synthPdf(2)); await open("other.pdf");
    fx.disk.set("papers/hills.pdf", must(fx.disk.get(PATH))); fx.disk.delete(PATH);
    await open("papers/hills.pdf");
    await wait(() => all(".draw-ink path").length === 2);
    expect(readMarks(fx.kv.get(drawKey("ws-a", "papers/hills.pdf")))).toHaveLength(2);
  });
  it("says when another program has replaced the PDF; shown as it is now, the marks are on it still", async () => {
    const back = async () => { await act(async () => { for (const cb of fx.on.get("lifecycle") ?? []) cb({ state: "active" } as never); }); await flush(5); };
    await open(); await begin(); await drag([on(100, 100), on(160, 130)]); await settle(); await press(byName("Done"));
    await back(); expect(byName("Show it as it is now")).toBeUndefined();
    fx.disk.set(PATH, synthPdf(5)); await back();
    expect(words(q(".notices"))).toContain("This PDF was changed by another program.");
    expect(fx.opened).toBeGreaterThan(0); const opened = fx.opened;
    await press(byName("Show it as it is now"));
    await wait(() => fx.opened === opened + 1 && host.querySelector(".reader")?.getAttribute("data-status") === "ready"); await wait(() => q(".draw-ink path"));
    expect(all(".page")).toHaveLength(5); expect(byName("Show it as it is now")).toBeUndefined();
    // Put away, it is not said again of the same version.
    fx.disk.set(PATH, synthPdf(2)); await back(); await press(byName("Dismiss")); await back();
    expect(byName("Show it as it is now")).toBeUndefined();
    // Opened anew by the person, or changed once more, it is.
    await open(); await flush(5); expect(byName("Show it as it is now")).toBeDefined();
    fx.disk.set(PATH, synthPdf(3)); const again = fx.opened; await press(byName("Show it as it is now")); await wait(() => fx.opened > again); await flush(20);
  });
  it("undoes and does again with the keys, and the eraser takes one swipe in one step", async () => {
    await open(); await begin(); await key("l");
    for (const y of [100, 200, 300]) await drag([on(100, y), on(300, y)]);
    expect(all(".draw-ink path")).toHaveLength(3);
    await key("z", { ctrlKey: true }); expect(all(".draw-ink path")).toHaveLength(2);
    await key("Z", { ctrlKey: true, shiftKey: true }); expect(all(".draw-ink path")).toHaveLength(3);
    await key("e"); await drag([on(200, 50), on(200, 240)]); expect(all(".draw-ink path")).toHaveLength(1);
    await press(byName("Undo")); expect(all(".draw-ink path")).toHaveLength(3);
  });
  it("two fingers move the page and leave nothing; after a pen, one does", async () => {
    await open(); await begin();
    const stage = must(q(".stage")), by = vi.fn(); stage.scrollBy = by as never;
    await point("pointerdown", on(100, 100), { type: "touch", id: 5 }); await point("pointermove", on(100, 103), { type: "touch", id: 5 });
    await point("pointerdown", on(200, 100), { type: "touch", id: 6 }); await point("pointermove", on(200, 80), { type: "touch", id: 6 });
    expect(by).toHaveBeenLastCalledWith(0, 10);
    await point("pointerup", on(200, 80), { type: "touch", id: 6 }); await point("pointerup", on(100, 103), { type: "touch", id: 5 }); await flush();
    expect(all(".draw-ink path")).toHaveLength(0);
    await drag([on(50, 50), on(90, 90)], { type: "touch", id: 7 }); expect(all(".draw-ink path")).toHaveLength(1);
    await drag([on(50, 150), on(90, 190)], { type: "pen", id: 8 }); expect(all(".draw-ink path")).toHaveLength(2);
    await drag([on(50, 250), on(90, 290)], { type: "touch", id: 9 }); expect(all(".draw-ink path")).toHaveLength(2);
    expect(by).toHaveBeenLastCalledWith(-40, -40);
  });
  it("a hand resting on the page neither draws nor breaks the line the pen makes", async () => {
    await open(); await begin();
    const by = vi.fn(); must(q(".stage")).scrollBy = by as never;
    await point("pointerdown", on(300, 400), { type: "touch", id: 3 }); await point("pointermove", on(302, 410), { type: "touch", id: 3 });
    await point("pointerdown", on(100, 100), { type: "pen", id: 4 }); await point("pointermove", on(150, 120), { type: "pen", id: 4 });
    await point("pointerdown", on(320, 420), { type: "touch", id: 5 }); await point("pointermove", on(330, 440), { type: "touch", id: 5 });
    await point("pointermove", on(200, 100), { type: "pen", id: 4 }); await point("pointerup", on(200, 100), { type: "pen", id: 4 });
    for (const id of [3, 5]) await point("pointerup", on(330, 440), { type: "touch", id });
    await settle();
    expect(by).not.toHaveBeenCalled(); expect(kept()).toHaveLength(1);
    expect((kept()[0] as unknown as { points: number[] }).points.slice(0, 2)).toEqual([100, 100]);
  });
  it("the highlighter lies in its own layer, blended with the page, and the middle button is left to the pages", async () => {
    await open(); await begin(); await key("h");
    await drag([on(80, 100), on(300, 101)]);
    expect(all(".draw-wash path")).toHaveLength(1); expect(all(".draw-ink path")).toHaveLength(0);
    await drag([on(80, 200), on(300, 200)], { button: 1 }); expect(all(".draw-wash path")).toHaveLength(1);
  });
});

describe("notes, and changing what is there", () => {
  it("writes a note where the page is pressed; Escape ends it, and a press opens it again", async () => {
    await open(); await begin(); await key("n");
    await drag([on(200, 300)]);
    const area = () => must(q(".draw-writing") as HTMLTextAreaElement | null);
    await act(async () => { area().value = "Ask Mira"; area().dispatchEvent(new Event("input", { bubbles: true })); });
    await key("d", {}, area()); expect(q(".draw-bar")).not.toBeNull(); // a letter, not the way out
    await key("Escape", {}, area());
    expect(q(".draw-writing")).toBeNull(); expect(words(q(".draw-words"))).toBe("Ask Mira");
    await settle(); expect(kept()).toMatchObject([{ kind: "note", text: "Ask Mira" }]);
    await press(document.activeElement, 0); // it is picked up and has the keyboard, so Enter opens it
    await act(async () => { area().value = "Ask Mira on Monday"; area().dispatchEvent(new Event("input", { bubbles: true })); });
    await key("Escape", {}, area()); await settle();
    expect(kept()).toMatchObject([{ text: "Ask Mira on Monday" }]);
  });
  it("picks up, moves, recolours and deletes with the pointer", async () => {
    await open(); await begin(); await key("l"); await drag([on(100, 100), on(300, 100)]); await drag([on(100, 200), on(300, 200)]);
    await key("v"); await drag([on(200, 101), on(210, 131)]); await settle();
    expect(kept()[0]).toMatchObject({ x0: 110, y0: 130, x1: 310, y1: 130 });
    await press(must(q(".draw-style"))); await press(byName("Red")); await settle();
    expect(kept().map((m) => m.colour)).toEqual(["red", "blue"]);
        await drag([on(60, 60), on(400, 260)]); // round both
    expect(all(".draw-stop[aria-pressed=true]")).toHaveLength(2);
    await press(byName("Delete 2 marks")); await settle();
    expect(kept()).toEqual([]); expect(fx.kv.has(KEY)).toBe(false);
  });
  it("without a pointer: a shape from More, the arrow keys, Tab to a mark, Delete", async () => {
    await open(); await begin();
    await press(byName("More for drawing")); await press(byName("Arrow A") ?? all('[role="menuitem"]').find((b) => words(b).startsWith("Arrow")), 0);
    const stop = must(q(".draw-stop"));
    expect(document.activeElement).toBe(stop); expect(stop.getAttribute("aria-label")).toBe("Blue arrow");
    await settle(); const [was] = kept() as unknown as [{ x0: number; y1: number; x1: number }];
    await key("ArrowRight"); await key("ArrowDown", { shiftKey: true }); await settle();
    expect(kept()[0]).toMatchObject({ x0: was.x0 + 4, x1: was.x1 + 4, y1: was.y1 + 4 });
    await key("Delete"); expect(q(".draw-stop")).toBeNull();
    await key("ArrowRight"); // with nothing picked up it is the next page again
    expect(fx.went.length).toBeGreaterThan(0);
  });
});

describe("what is kept, and the copy", () => {
  it("lists the marked pages and goes to one", async () => {
    fx.kv.set(KEY, { v: 1, marks: [packMark(shapeOf("box", 3, { colour: "red", width: 2 }, { x: 50, y: 400 }, { x: 90, y: 440 }))] });
    await open(); await begin();
    await press(byName("More for drawing")); await press(all('[role="menuitem"]').find((b) => words(b) === "Marked pages…"));
    const row = must(q(".draw-pages button")); expect(words(row)).toBe("Page 31 box");
    fx.went = []; await press(row);
    expect(fx.went[0]).toMatchObject([3, { x: 0 }]);
  });
  it("saves a new PDF beside the original through Files, and nothing else", async () => {
    await open(); await begin(); await drag([on(100, 100), on(200, 140), on(300, 100)]);
    await press(byName("More for drawing")); await press(all('[role="menuitem"]').find((b) => words(b) === "Save a marked copy…"));
    await wait(() => all("button").some((b) => words(b) === "Save a marked copy" && !(b as HTMLButtonElement).disabled));
    await press(byName("Save a marked copy")); await wait(() => fx.caps.length && byName("Open the copy"));
    expect(fx.caps).toHaveLength(1);
    const { action, input } = must(fx.caps[0]).input;
    expect([action, input.beside, input.name]).toEqual(["files.pdf.keep.v1", PATH, "walking (marked).pdf"]);
    const out = Buffer.from(input.data, "base64"), before = must(fx.disk.get(PATH));
    expect(out.subarray(0, before.length).equals(Buffer.from(before))).toBe(true); expect(out.length).toBeGreaterThan(before.length);
  });
  it("says which marks are on pages the PDF no longer has: they are kept and listed, and not in the copy", async () => {
    const box = (page: number) => packMark(shapeOf("box", page, { colour: "red", width: 2 }, { x: 50, y: 400 }, { x: 90, y: 440 }));
    fx.kv.set(KEY, { v: 1, marks: [box(1), box(500)] });
    await open(); await begin();
    await press(byName("More for drawing")); await press(all('[role="menuitem"]').find((b) => words(b) === "Marked pages…"));
    expect(all(".draw-pages button").map((b) => [words(b), (b as HTMLButtonElement).disabled])).toEqual([["Page 11 box", false], ["Page 5001 box · this PDF no longer has this page", true]]);
    await press(all(".draw-dialog button").find((b) => words(b) === "Done"));
    await press(byName("More for drawing")); await press(all('[role="menuitem"]').find((b) => words(b) === "Save a marked copy…"));
    await wait(() => words(q(".draw-dialog")).includes("no longer has"));
    expect(words(q(".draw-dialog"))).toContain("1 mark on 1 page");
    expect(words(q(".draw-dialog"))).toContain("One mark is on a page this PDF no longer has. It is kept, but is not in the copy.");
    expect(kept()).toHaveLength(2);
  });
  it("says so when storage refuses, and the marks are still there", async () => {
    await open(); await begin(); fx.refuse = true;
    await drag([on(100, 100), on(200, 140)]); await settle();
    expect(words(q(".reader"))).toContain("could not be kept on this device");
    expect(words(q(".draw-status"))).toBe("Kept while this PDF is open"); expect(all(".draw-ink path")).toHaveLength(1);
    fx.refuse = false; await drag([on(100, 200), on(200, 240)]); await settle();
    expect(kept()).toHaveLength(2); expect(q(".draw-status")).toBeNull();
  });
});
