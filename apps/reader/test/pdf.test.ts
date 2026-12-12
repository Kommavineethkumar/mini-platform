import { afterEach, describe, expect, it, vi } from "vitest";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { pageItemsOf, workerScript, type PdfTextContent } from "../src/pdf";
import { findInItems } from "../src/view/find";
import { openFixture } from "./pdf-node";
import { synthPdf } from "./synth-pdf";
import type { RangeSource } from "../src/ranged";

const vendored = readFileSync(resolve(import.meta.dirname, "../vendor/pdfjs/pdf.worker.min.mjs"), "utf8");

describe("workerScript (the vendored ES-module worker as a classic script)", () => {
  const script = workerScript(vendored);
  it("parses as a classic script: no export left, strict, in its own scope", () => {
    expect(() => new vm.Script(script)).not.toThrow();
    expect(script).not.toMatch(/\bexport\s*\{/);
    expect(script.startsWith('(function(){"use strict";')).toBe(true);
    expect(script.trimEnd().endsWith("})();")).toBe(true);
  });
  it("publishes WorkerMessageHandler on globalThis, so it also works as pdf.js's main-thread fake worker", () => {
    // A main-thread-like global (a `window` exists, so the worker bootstrap must NOT start itself).
    const g: Record<string, unknown> = { TextDecoder, TextEncoder, URL, URLSearchParams, setTimeout, clearTimeout, Promise, console, queueMicrotask, structuredClone, atob, btoa, AbortController, Event, EventTarget, window: {}, navigator: { language: "en" }, self: {} };
    g.globalThis = g;
    vm.runInNewContext(script, g);
    const handler = (g.pdfjsWorker as { WorkerMessageHandler?: { setup?: unknown } }).WorkerMessageHandler;
    expect(typeof handler?.setup).toBe("function");
  });
  it("refuses a worker whose export shape changed, instead of silently hanging later", () => {
    expect(() => workerScript("var a=1;export{a as Other};")).toThrow(/update workerScript/);
    expect(() => workerScript("var a=1;")).toThrow(/update workerScript/);
  });
  it("keeps the licence banner of the vendored build", () => {
    expect(vendored.startsWith("/*! pdf.js v4.5.136")).toBe(true);
    expect(script).toContain("Apache-2.0");
  });
});

// The engine (`pdf-engine.ts`: the vendored pdf.js and its 1.3 MB worker text) is replaced by a fake, so these tests prove WHEN it is
// loaded and how opening reacts to a worker / chunk that fails, not pdf.js itself (range-transport.test.ts runs the real one).
describe("lazy pdf.js engine", () => {
  class FakeWorker {
    static made: FakeWorker[] = [];
    private errorListeners: (() => void)[] = [];
    terminate = vi.fn();
    constructor(readonly url: string) { FakeWorker.made.push(this); }
    addEventListener(type: string, fn: () => void) { if (type === "error") this.errorListeners.push(fn); }
    fail() { this.errorListeners.forEach((fn) => fn()); }
  }
  const doc = { numPages: 3 };
  const resolved = () => ({ promise: Promise.resolve(doc), destroy: vi.fn(async () => {}) });
  const pending = () => ({ promise: new Promise<never>(() => {}), destroy: vi.fn(async () => {}) });

  /** A fresh `pdf.ts` over a fake engine. `engineLoads` counts how often the engine module was actually evaluated. */
  async function setup(getDocument: (o: Record<string, unknown>) => unknown, opts: { failFirstLoad?: boolean } = {}) {
    vi.resetModules();
    FakeWorker.made = [];
    const blobs: Blob[] = [];
    const scripts: { src?: string; onload?: () => void }[] = [];
    vi.stubGlobal("Worker", FakeWorker);
    vi.stubGlobal("document", { createElement: () => ({}), head: { append: (el: { src?: string; onload?: () => void }) => { scripts.push(el); queueMicrotask(() => el.onload?.()); } } });
    vi.spyOn(URL, "createObjectURL").mockImplementation((b) => { blobs.push(b as Blob); return "blob:fake"; });
    const pdfjs = { GlobalWorkerOptions: { workerPort: null as unknown, workerSrc: "" }, getDocument: vi.fn(getDocument) };
    class SourceTransport { constructor(readonly source: unknown, readonly fail: (e: unknown) => void) {} }
    const engine = { pdfjs, SourceTransport, TextLayer: class {}, pdfjsVersion: "test", workerSource: "var a=1;export{a as WorkerMessageHandler};" };
    const state = { engineLoads: 0 };
    vi.doMock("../src/pdf-engine", () => {
      state.engineLoads++;
      if (opts.failFirstLoad && state.engineLoads === 1) throw new Error("chunk 404");
      return engine;
    });
    return { pdf: await import("../src/pdf"), pdfjs, state, blobs, scripts, SourceTransport };
  }
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.doUnmock("../src/pdf-engine"); });

  it("does not load the engine, start a worker or build the worker blob until a PDF is opened", async () => {
    const { pdf, state, blobs } = await setup(resolved);
    expect(state.engineLoads).toBe(0);
    expect(FakeWorker.made).toHaveLength(0);
    expect(blobs).toHaveLength(0);
    expect(pdf.engineMode()).toBe("worker");
    await pdf.openPdf(new Uint8Array([1, 2, 3]));
    expect(state.engineLoads).toBe(1);
    expect(FakeWorker.made.map((w) => w.url)).toEqual(["blob:fake"]);
    expect(await blobs[0]!.text()).toContain("globalThis.pdfjsWorker={WorkerMessageHandler:a}"); // the classic-script form of the worker text
  });

  it("opens a document through the sandbox blob worker, once for many opens, handing pdf.js its own copy of the bytes", async () => {
    const { pdf, pdfjs, state } = await setup(resolved);
    const bytes = new Uint8Array([1, 2, 3]);
    expect(await pdf.openPdf(bytes)).toBe(doc);
    expect(await pdf.openPdf(bytes)).toBe(doc);
    expect(state.engineLoads).toBe(1);
    expect(FakeWorker.made).toHaveLength(1);
    expect(pdfjs.GlobalWorkerOptions.workerPort).toBe(FakeWorker.made[0]);
    const data = pdfjs.getDocument.mock.calls[0]![0].data as Uint8Array;
    expect(data).toEqual(bytes);
    expect(data).not.toBe(bytes); // pdf.js transfers `data` to the worker, so the caller's bytes must survive
    expect(pdf.engineMode()).toBe("worker");
  });

  it("falls back to running the same worker script on the main thread when the worker fails to load, and still opens", async () => {
    let calls = 0;
    const { pdf, pdfjs, scripts, blobs } = await setup(() => (++calls === 1 ? pending() : resolved()));
    const opened = pdf.openPdf(new Uint8Array([1]));
    await vi.waitFor(() => expect(calls).toBe(1));
    FakeWorker.made[0]!.fail(); // pdf.js with a workerPort would hang for ever; openPdf must notice
    expect(await opened).toBe(doc);
    expect(calls).toBe(2);
    expect(FakeWorker.made[0]!.terminate).toHaveBeenCalled();
    expect(pdfjs.GlobalWorkerOptions.workerPort).toBeNull();
    expect(scripts.map((s) => s.src)).toEqual(["blob:fake"]);
    expect(blobs).toHaveLength(1); // one blob serves the Worker and the main-thread script
    expect(pdf.engineMode()).toBe("main");
  });

  it("uses the main thread directly when a Worker cannot even be constructed", async () => {
    const { pdf, scripts } = await setup(resolved);
    vi.stubGlobal("Worker", class { constructor() { throw new Error("blocked"); } });
    expect(await pdf.openPdf(new Uint8Array([1]))).toBe(doc);
    expect(scripts).toHaveLength(1);
    expect(pdf.engineMode()).toBe("main");
  });

  it("turns pdf.js's password exceptions into PdfPasswordError (retry only for a wrong password)", async () => {
    const reject = (code: number) => () => ({ promise: Promise.reject({ name: "PasswordException", code }), destroy: vi.fn(async () => {}) });
    const need = await setup(reject(1));
    await expect(need.pdf.openPdf(new Uint8Array([1]))).rejects.toMatchObject({ retry: false, message: "This PDF is password protected." });
    const wrong = await setup(reject(2));
    const err = await wrong.pdf.openPdf(new Uint8Array([1]), "nope").catch((e) => e);
    expect(err).toBeInstanceOf(wrong.pdf.PdfPasswordError);
    expect(err.retry).toBe(true);
  });

  it("reads a workspace file through the lazily built range transport and surfaces a failed slice instead of waiting for ever", async () => {
    const task = pending();
    const { pdf, pdfjs, SourceTransport } = await setup(() => task);
    const onReadError = vi.fn();
    const source = { length: 10, initial: new Uint8Array(2), read: async () => new Uint8Array(0) } as unknown as RangeSource;
    const opened = pdf.openPdf(source, undefined, onReadError);
    await vi.waitFor(() => expect(pdfjs.getDocument).toHaveBeenCalledTimes(1));
    const range = pdfjs.getDocument.mock.calls[0]![0].range as InstanceType<typeof SourceTransport>;
    expect(range).toBeInstanceOf(SourceTransport);
    const boom = new Error("slice unreadable");
    range.fail(boom);
    await expect(opened).rejects.toBe(boom);
    expect(onReadError).toHaveBeenCalledWith(boom);
    expect(task.destroy).toHaveBeenCalled();
  });

  it("does not remember a failed engine load: the next open fetches it again and succeeds", async () => {
    const { pdf, state } = await setup(resolved, { failFirstLoad: true });
    await expect(pdf.openPdf(new Uint8Array([1]))).rejects.toThrow(/mocking a module/); // vitest's wrapper around the factory's "chunk 404"
    expect(FakeWorker.made).toHaveLength(0);
    expect(await pdf.openPdf(new Uint8Array([1]))).toBe(doc);
    expect(state.engineLoads).toBe(2);
  });
});

describe("synthPdf page specs, read back by the real pdf.js", () => {
  interface Annotation { subtype: string; url?: string; unsafeUrl?: string; dest?: unknown; rect: number[] }
  interface RawPage { rotate: number; getViewport(o: { scale: number }): { width: number; height: number; rotation: number }; getAnnotations(): Promise<Annotation[]>; getTextContent(): Promise<{ items: { str: string }[] }> }
  interface RawDoc { numPages: number; getPage(n: number): Promise<RawPage>; destroy(): Promise<void> }
  const opened: RawDoc[] = [];
  async function open(bytes: Uint8Array): Promise<RawDoc> {
    const pdfjs = (await import("../vendor/pdfjs/pdf.min.mjs")) as unknown as { getDocument(o: Record<string, unknown>): { promise: Promise<RawDoc> }; GlobalWorkerOptions: { workerSrc: string } };
    pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(resolve(import.meta.dirname, "../vendor/pdfjs/pdf.worker.min.mjs")).href;
    const doc = await pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false, useSystemFonts: false, verbosity: 0, useWorkerFetch: false, disableFontFace: true }).promise;
    opened.push(doc);
    return doc;
  }
  afterEach(async () => { await Promise.all(opened.splice(0).map((d) => d.destroy())); });

  it("keeps a number argument working: that many default pages", async () => {
    const doc = await open(synthPdf(3));
    expect(doc.numPages).toBe(3);
    const page = await doc.getPage(2);
    expect(page.getViewport({ scale: 1 })).toMatchObject({ width: 612, height: 792, rotation: 0 });
    expect((await page.getTextContent()).items[0].str).toBe("Page 2 of 3");
  });

  it("reads back each page's size, rotation and text", async () => {
    const doc = await open(synthPdf([{ size: [300, 400], lines: ["small"] }, { size: [792, 612], rotate: 270, lines: ["turned"] }, { rotate: 90 }]));
    const [a, b, c] = await Promise.all([1, 2, 3].map((n) => doc.getPage(n)));
    expect(a.getViewport({ scale: 1 })).toMatchObject({ width: 300, height: 400, rotation: 0 });
    expect(a.rotate).toBe(0);
    expect(b.getViewport({ scale: 1 })).toMatchObject({ width: 612, height: 792, rotation: 270 }); // /Rotate swaps the box
    expect(b.rotate).toBe(270);
    expect(c.getViewport({ scale: 1 })).toMatchObject({ width: 792, height: 612, rotation: 90 });
    expect((await b.getTextContent()).items.map((i) => i.str)).toEqual(["turned"]);
  });

  it("reads back link annotations: external, internal and JavaScript", async () => {
    const bytes = synthPdf([
      { links: [{ rect: [72, 600, 200, 620], uri: "https://example.com/a" }, { rect: [72, 560, 200, 580], destPage: 2 }, { rect: [72, 520, 200, 540], js: "app.alert(1)" }] },
      {},
    ]);
    // The third link really carries a JavaScript action: pdf.js 4.5.136 reports no field for one whose script is not a URL
    // (`recoverJsURL` finds none), so the file is the only place to see it, and a link with no action would fail here.
    expect(new TextDecoder().decode(bytes)).toContain(String.raw`/Rect [72 520 200 540] /Border [0 0 0] /A << /S /JavaScript /JS (app.alert\(1\)) >>`);
    const doc = await open(bytes);
    const annots = await (await doc.getPage(1)).getAnnotations();
    expect(annots.map((a) => a.subtype)).toEqual(["Link", "Link", "Link"]);
    expect(annots.map((a) => a.rect)).toEqual([[72, 600, 200, 620], [72, 560, 200, 580], [72, 520, 200, 540]]);
    expect(annots[0]).toMatchObject({ url: "https://example.com/a", unsafeUrl: "https://example.com/a" });
    expect(annots[1].url).toBeUndefined();
    expect(annots[1].dest).toEqual([{ num: 6, gen: 0 }, { name: "Fit" }]); // page 2 is object 6
    expect(annots[2].url).toBeUndefined(); // a JavaScript action carries no target: there is nothing a reader could follow
    expect(annots[2].dest).toBeUndefined();
    expect(await (await doc.getPage(2)).getAnnotations()).toEqual([]);
  });

  it("makes a broken page fail alone: pdf.js cannot open it and still reads the pages around it", async () => {
    const doc = await open(synthPdf([{ lines: ["before"] }, { broken: true }, { lines: ["after"] }]));
    expect(doc.numPages).toBe(3);
    await expect(doc.getPage(2)).rejects.toThrow(/circular reference/);
    expect((await (await doc.getPage(3)).getTextContent()).items.map((i) => i.str)).toEqual(["after"]);
    expect((await (await doc.getPage(1)).getTextContent()).items.map((i) => i.str)).toEqual(["before"]);
  });

  it("is what the committed fixtures say: viewer-fixture.pdf mixes sizes, a rotation, links and a broken page", async () => {
    const doc = await open(new Uint8Array(readFileSync(resolve(import.meta.dirname, "fixtures/viewer-fixture.pdf"))));
    expect(doc.numPages).toBe(5);
    const sizes: string[] = [];
    for (const n of [1, 2, 3, 5]) { const v = (await doc.getPage(n)).getViewport({ scale: 1 }); sizes.push(`${n}:${v.width}x${v.height}@${v.rotation}`); }
    expect(sizes).toEqual(["1:612x792@0", "2:792x612@0", "3:792x612@90", "5:612x792@0"]);
    await expect(doc.getPage(4)).rejects.toThrow();
    const texts = await Promise.all([1, 2, 3].map(async (n) => (await (await doc.getPage(n)).getTextContent()).items.map((i) => i.str).join(" ")));
    expect(texts).toEqual(["Alpha needle one", "needle two", "needle three"]);
    const annots = await (await doc.getPage(1)).getAnnotations();
    expect(annots.map((a) => a.subtype)).toEqual(["Link", "Link", "Link"]);
    expect(annots[0].url).toBe("https://example.com/a");
    expect(annots[1].dest).toEqual([{ num: 8, gen: 0 }, { name: "Fit" }]); // page 3 is object 8
    // the javascript: link: pdf.js keeps the raw target as `unsafeUrl` and gives no `url` a reader could follow
    expect(annots[2].unsafeUrl).toBe("javascript:alert(1)");
    expect(annots[2].url).toBeUndefined();
    expect(annots[2].dest).toBeUndefined();
  });

  it("is what the committed fixtures say: long-fixture.pdf has 300 pages, each with its number as text", async () => {
    const doc = await open(new Uint8Array(readFileSync(resolve(import.meta.dirname, "fixtures/long-fixture.pdf"))));
    expect(doc.numPages).toBe(300);
    for (const n of [1, 250, 300]) expect((await (await doc.getPage(n)).getTextContent()).items.map((i) => i.str)).toEqual([`Page ${n}`]);
  });
});

describe("pageItemsOf (a page's text items, one per text-layer span)", () => {
  const tc = (items: unknown) => ({ items, styles: {} }) as unknown as PdfTextContent;

  it("keeps the items in order, leaves out those whose str is undefined and keeps empty strings", () => {
    expect(pageItemsOf(tc([{ str: "a" }, { str: undefined }, { str: "" }, {}, { str: "b" }]))).toEqual({ strs: ["a", "", "b"], eol: [false, false, false] });
  });

  it("marks a line end only where hasEOL is exactly true", () => {
    expect(pageItemsOf(tc([{ str: "a", hasEOL: true }, { str: "b", hasEOL: false }, { str: "c" }, { str: "d", hasEOL: "yes" }, { str: "e", hasEOL: 1 }])))
      .toEqual({ strs: ["a", "b", "c", "d", "e"], eol: [true, false, false, false, false] });
  });

  it("keeps a str that is not a string as an empty one, so the indexes stay aligned with the spans", () => {
    expect(pageItemsOf(tc([{ str: 5, hasEOL: true }, { str: null }, { str: { x: 1 } }, { str: "z" }]))).toEqual({ strs: ["", "", "", "z"], eol: [true, false, false, false] });
  });

  it("never throws on a malformed object and returns what it can", () => {
    const empty = { strs: [], eol: [] };
    for (const bad of [null, undefined, 3, "text", {}, { items: null }, { items: "abc" }, { items: { length: 2 } }]) {
      expect(pageItemsOf(bad as unknown as PdfTextContent)).toEqual(empty);
    }
    expect(pageItemsOf(tc([null, 3, "str", undefined, [], { str: "ok", hasEOL: true }]))).toEqual({ strs: ["ok"], eol: [true] });
    const throwing = { get str(): string { throw new Error("boom"); } };
    expect(pageItemsOf(tc([{ str: "a" }, throwing, { str: "b" }]))).toEqual({ strs: ["a"], eol: [false] });
  });

  it("reads the real engine's text content: aligned arrays, the needle found, and the same items on a second read", async () => {
    const doc = await openFixture("viewer-fixture.pdf");
    try {
      const page = await doc.getPage(1);
      const items = pageItemsOf(await page.getTextContent());
      expect(items.strs.length).toBeGreaterThan(0);
      expect(items.eol).toHaveLength(items.strs.length);
      expect(findInItems(items, "needle", { matchCase: false, wholeWord: false }).map((m) => m.ordinal)).toEqual([0]);
      expect(pageItemsOf(await page.getTextContent())).toEqual(items);
      for (const n of [2, 3]) {
        expect(findInItems(pageItemsOf(await (await doc.getPage(n)).getTextContent()), "needle", { matchCase: false, wholeWord: true })).toHaveLength(1);
      }
    } finally { await doc.destroy(); }
  });
});

describe("PDF byte reads after a document is closed", () => {
  it("does not deliver either a range or a read error after transport abort", async () => {
    vi.resetModules();
    const { SourceTransport } = await import("../src/pdf-engine");
    const read = vi.fn<(begin: number, end: number) => Promise<Uint8Array>>();
    let finish!: (bytes: Uint8Array) => void;
    let refuse!: (reason: unknown) => void;
    read.mockReturnValueOnce(new Promise<Uint8Array>((resolve) => { finish = resolve; }));
    read.mockReturnValueOnce(new Promise<Uint8Array>((_, reject) => { refuse = reject; }));
    const fail = vi.fn();
    const transport = new SourceTransport({ length: 8, initial: new Uint8Array([1, 2]), read, reads: 0 }, fail);
    const deliver = vi.spyOn(transport, "onDataRange").mockImplementation(() => {});
    transport.requestDataRange(2, 4);
    transport.requestDataRange(4, 6);
    transport.abort();
    finish(new Uint8Array([3, 4]));
    refuse(new Error("The previous PDF was closed"));
    await Promise.resolve();
    expect(deliver).not.toHaveBeenCalled();
    expect(fail).not.toHaveBeenCalled();
    transport.requestDataRange(6, 8);
    expect(read).toHaveBeenCalledTimes(2);
    deliver.mockRestore();
  });
});
