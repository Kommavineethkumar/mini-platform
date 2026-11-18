import { afterEach, describe, expect, it, vi } from "vitest";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { workerScript } from "../src/pdf";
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
