import { describe, expect, it } from "vitest";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { workerScript } from "../src/pdf";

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
