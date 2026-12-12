// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { PdfDocument } from "../src/pdf";
import { usePrint, type PrintInput, type PrintJob } from "../src/view/usePrint";
import * as engine from "../src/view/print";

vi.mock("../src/view/print", async (orig) => {
  const actual = await orig<typeof import("../src/view/print")>();
  return { ...actual, clearPrint: vi.fn(actual.clearPrint) };
});

type Result = "printed" | "cancelled" | "unavailable";
interface Call {
  doc: PdfDocument; pages: number[]; rotation: number;
  o: { onProgress(done: number, total: number): void; cancelled(): boolean };
  resolve: (r: Result) => void; reject: (e: unknown) => void;
}
let calls: Call[];
const print = vi.fn((doc: PdfDocument, pages: number[], rotation: number, o: Call["o"]) =>
  new Promise<Result>((resolve, reject) => { calls.push({ doc, pages, rotation, o, resolve, reject }); }));
const onDone = vi.fn();
const DOC = { numPages: 9 } as unknown as PdfDocument;
const DOC2 = { numPages: 4 } as unknown as PdfDocument;

const host = document.createElement("div");
document.body.append(host);
let out!: PrintJob;
function Probe(p: PrintInput) { out = usePrint(p); return null; }
const base = { doc: DOC, generation: 1, rotation: 0, onDone, print } as PrintInput;
let props: PrintInput;
async function show(p: Partial<PrintInput> = {}) {
  props = { ...props, ...p };
  await act(async () => { render(<Probe {...props} />, host); });
}
const run = (fn: () => void) => act(async () => { fn(); });

beforeEach(async () => {
  calls = [];
  print.mockClear(); onDone.mockClear(); vi.mocked(engine.clearPrint).mockClear();
  props = base;
  await show();
});
afterEach(() => { render(null, host); });

describe("usePrint", () => {
  it("starts idle", () => {
    expect(out.state).toEqual({ phase: "idle" });
  });

  it("cancels the previous PDF's print before the new document paints", async () => {
    await run(() => out.start([9]));
    const old = calls[0];
    await act(async () => {
      render(<Probe {...base} doc={DOC2} generation={2} />, host);
      expect(old.o.cancelled()).toBe(true);
      expect(engine.clearPrint).toHaveBeenCalledTimes(1);
      old.resolve("printed");
    });
    expect(onDone).not.toHaveBeenCalled();
    await run(() => out.start([2]));
    expect(calls[1].doc).toBe(DOC2);
    await run(() => calls[1].resolve("printed"));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("moves done/total as the engine reports progress", async () => {
    await run(() => out.start([1, 2, 3]));
    expect(out.state).toEqual({ phase: "preparing", done: 0, total: 3 });
    await run(() => calls[0].o.onProgress(1, 3));
    expect(out.state).toEqual({ phase: "preparing", done: 1, total: 3 });
    await run(() => calls[0].o.onProgress(3, 3));
    expect(out.state).toEqual({ phase: "preparing", done: 3, total: 3 });
  });

  it("hands the document, the pages and the rotation to the engine as given", async () => {
    await show({ rotation: 270 });
    await run(() => out.start([4, 2, 9]));
    expect(print).toHaveBeenCalledTimes(1);
    expect(calls[0].doc).toBe(DOC);
    expect(calls[0].pages).toEqual([4, 2, 9]);
    expect(calls[0].rotation).toBe(270);
  });

  it("printed ends idle and calls onDone once", async () => {
    await run(() => out.start([1]));
    await run(() => calls[0].resolve("printed"));
    expect(out.state).toEqual({ phase: "idle" });
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("cancelled ends idle and calls onDone once", async () => {
    await run(() => out.start([1]));
    await run(() => calls[0].resolve("cancelled"));
    expect(out.state).toEqual({ phase: "idle" });
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("unavailable stays as a phase, without onDone", async () => {
    await run(() => out.start([1]));
    await run(() => calls[0].resolve("unavailable"));
    expect(out.state).toEqual({ phase: "unavailable" });
    expect(onDone).not.toHaveBeenCalled();
  });

  it("a rejection ends failed, without onDone", async () => {
    await run(() => out.start([1]));
    await run(() => calls[0].reject(new Error("a page failed to draw")));
    expect(out.state).toEqual({ phase: "failed" });
    expect(onDone).not.toHaveBeenCalled();
  });

  it("a throw before the engine returns a promise ends failed", async () => {
    print.mockImplementationOnce(() => { throw new Error("boom"); });
    await run(() => out.start([1]));
    expect(out.state).toEqual({ phase: "failed" });
  });

  it("cancel() goes idle at once and the engine's cancelled() then reads true", async () => {
    await run(() => out.start([1, 2]));
    expect(calls[0].o.cancelled()).toBe(false);
    await run(() => out.cancel());
    expect(out.state).toEqual({ phase: "idle" });
    expect(calls[0].o.cancelled()).toBe(true);
    expect(onDone).not.toHaveBeenCalled();
  });

  it("Cancel removes print output and releases a pending PDF page read", async () => {
    const getPage = vi.fn(() => new Promise(() => {}));
    const doc = { getPage } as unknown as PdfDocument;
    let finished = false;
    const realPrint: typeof engine.printPages = (...args) => engine.printPages(...args).then((result) => {
      finished = result === "cancelled";
      return result;
    });
    await show({ doc, print: realPrint });
    await run(() => out.start([1]));
    expect(getPage).toHaveBeenCalledExactlyOnceWith(1);
    expect(document.querySelector(".print-root")).not.toBeNull();
    await run(() => out.cancel());
    expect(document.querySelector(".print-root")).toBeNull();
    await vi.waitFor(() => expect(finished).toBe(true));
    expect(onDone).not.toHaveBeenCalled();
  });

  it("a second start while preparing is ignored: one engine call", async () => {
    await run(() => out.start([1]));
    await run(() => out.start([2, 3]));
    expect(print).toHaveBeenCalledTimes(1);
    expect(out.state).toEqual({ phase: "preparing", done: 0, total: 1 });
  });

  it("a generation change cancels the job and clears the print", async () => {
    await run(() => out.start([1]));
    await show({ generation: 2 });
    expect(calls[0].o.cancelled()).toBe(true);
    expect(engine.clearPrint).toHaveBeenCalled();
    expect(out.state).toEqual({ phase: "idle" });
  });

  it("the document becoming null cancels the job and clears the print", async () => {
    await run(() => out.start([1]));
    await show({ doc: null });
    expect(calls[0].o.cancelled()).toBe(true);
    expect(engine.clearPrint).toHaveBeenCalled();
    expect(out.state).toEqual({ phase: "idle" });
  });

  it("unmounting cancels the job and clears the print", async () => {
    await run(() => out.start([1]));
    await act(async () => { render(null, host); });
    expect(calls[0].o.cancelled()).toBe(true);
    expect(engine.clearPrint).toHaveBeenCalled();
  });

  it("a late result from the old job changes nothing and does not call onDone", async () => {
    await run(() => out.start([1]));
    await show({ generation: 2, doc: DOC2 });
    await run(() => calls[0].resolve("printed"));
    expect(out.state).toEqual({ phase: "idle" });
    expect(onDone).not.toHaveBeenCalled();
    await run(() => out.start([2]));
    await run(() => calls[0].o.onProgress(1, 1)); // the old job's progress is dropped too
    expect(out.state).toEqual({ phase: "preparing", done: 0, total: 1 });
    await run(() => calls[0].reject(new Error("late")));
    expect(out.state).toEqual({ phase: "preparing", done: 0, total: 1 });
  });

  it("a cancelled job's late result does not touch a newer job", async () => {
    await run(() => out.start([1]));
    await run(() => out.cancel());
    await run(() => out.start([2, 3]));
    await run(() => calls[0].resolve("printed"));
    expect(out.state).toEqual({ phase: "preparing", done: 0, total: 2 });
    expect(onDone).not.toHaveBeenCalled();
  });

  it("reset() leaves unavailable and failed", async () => {
    await run(() => out.start([1]));
    await run(() => calls[0].resolve("unavailable"));
    await run(() => out.reset());
    expect(out.state).toEqual({ phase: "idle" });
    await run(() => out.start([1]));
    await run(() => calls[1].reject(new Error("x")));
    expect(out.state).toEqual({ phase: "failed" });
    await run(() => out.reset());
    expect(out.state).toEqual({ phase: "idle" });
  });

  it("does nothing without a document", async () => {
    await show({ doc: null });
    await run(() => out.start([1]));
    expect(print).not.toHaveBeenCalled();
    expect(out.state).toEqual({ phase: "idle" });
  });

  it("keeps start, cancel and reset the same functions across re-renders and state changes", async () => {
    const { start, cancel, reset } = out;
    await show({ rotation: 90, onDone: vi.fn() });
    expect([out.start, out.cancel, out.reset]).toEqual([start, cancel, reset]);
    expect(out.start).toBe(start);
    expect(out.cancel).toBe(cancel);
    expect(out.reset).toBe(reset);
    await run(() => out.start([1, 2]));
    expect(out.state.phase).toBe("preparing");
    expect([out.start === start, out.cancel === cancel, out.reset === reset]).toEqual([true, true, true]);
    await run(() => calls[0].resolve("unavailable"));
    expect(out.state.phase).toBe("unavailable");
    expect([out.start === start, out.cancel === cancel, out.reset === reset]).toEqual([true, true, true]);
  });

  it("a start through the old functions after the document changed prints the new document with the new rotation", async () => {
    const { start } = out;
    await show({ doc: DOC2, generation: 2, rotation: 180 });
    await run(() => start([3]));
    expect(calls).toHaveLength(1);
    expect(calls[0].doc).toBe(DOC2);
    expect(calls[0].rotation).toBe(180);
    expect(calls[0].pages).toEqual([3]);
  });
});

it("does not start a PDF print from a view that has closed", async () => {
  const retired = out.start;
  await act(async () => { render(null, host); });
  await run(() => retired([1]));
  expect(print).not.toHaveBeenCalled();
  expect(onDone).not.toHaveBeenCalled();
  await show({ doc: DOC2, generation: 2 });
  await run(() => { retired([1]); out.start([2]); });
  expect(print).toHaveBeenCalledTimes(1);
  expect(calls[0].doc).toBe(DOC2);
  expect(calls[0].pages).toEqual([2]);
});
