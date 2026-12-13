// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { ReadAllOptions } from "../src/session";
import { useSaveCopy, type SaveCopy, type SaveCopyInput } from "../src/view/useSaveCopy";

// A stand-in for the session's `bytes`: each call is held until the test settles it, and keeps what it was asked with.
interface Call { opts: ReadAllOptions; resolve: (b: Uint8Array) => void; reject: (e: unknown) => void }
let calls: Call[];
const read = vi.fn((opts: ReadAllOptions) => new Promise<Uint8Array>((resolve, reject) => { calls.push({ opts, resolve, reject }); }));
const save = vi.fn((_bytes: Uint8Array, _name: string) => true);
const onStarted = vi.fn();
const onFailed = vi.fn();
const abortError = () => Object.assign(new Error("The copy was cancelled."), { name: "AbortError" });

const host = document.createElement("div");
document.body.append(host);
let out!: SaveCopy;
let renders = 0;
function Probe(p: SaveCopyInput) { out = useSaveCopy(p); renders++; return null; }
const base: SaveCopyInput = { read, name: "docs/report.pdf", ranged: true, generation: 1, onStarted, onFailed, save };
let props: SaveCopyInput;
async function show(p: Partial<SaveCopyInput> = {}) {
  props = { ...props, ...p };
  await act(async () => { render(<Probe {...props} />, host); });
}
const run = (fn: () => void) => act(async () => { fn(); });
const BYTES = new Uint8Array([1, 2, 3]);

beforeEach(async () => {
  calls = [];
  for (const f of [read, save, onStarted, onFailed]) f.mockClear();
  save.mockImplementation(() => true);
  props = base;
  await show();
});
afterEach(() => { render(null, host); });

describe("useSaveCopy", () => {
  it("saves a file read whole at once, under its copy name, with no strip", async () => {
    await show({ ranged: false });
    await run(() => out.start());
    expect(out.preparing).toBeNull();
    expect(calls[0].opts.onProgress).toBeUndefined();
    await run(() => calls[0].resolve(BYTES));
    expect(save).toHaveBeenCalledWith(BYTES, "report.pdf");
    expect(onStarted).toHaveBeenCalledWith("report.pdf");
    expect(onFailed).not.toHaveBeenCalled();
    expect(out.preparing).toBeNull();
  });

  it("shows a ranged read's percent as it goes, then saves and the strip goes", async () => {
    await run(() => out.start());
    expect(out.preparing).toBe(0);
    await run(() => calls[0].opts.onProgress?.(1, 3));
    expect(out.preparing).toBe(33);
    await run(() => calls[0].opts.onProgress?.(3, 3));
    expect(out.preparing).toBe(100);
    expect(save).not.toHaveBeenCalled();
    await run(() => calls[0].resolve(BYTES));
    expect(out.preparing).toBeNull();
    expect(save).toHaveBeenCalledWith(BYTES, "report.pdf");
    expect(onStarted).toHaveBeenCalledWith("report.pdf");
  });

  it("Cancel stops the read: the strip goes, nothing is saved and nothing is reported", async () => {
    await run(() => out.start());
    await run(() => out.cancel());
    expect(calls[0].opts.signal?.aborted).toBe(true);
    expect(out.preparing).toBeNull();
    await run(() => calls[0].reject(abortError()));
    expect(save).not.toHaveBeenCalled();
    expect(onStarted).not.toHaveBeenCalled();
    expect(onFailed).not.toHaveBeenCalled();
    await run(() => out.start()); // and a new copy can be started
    expect(calls).toHaveLength(2);
  });

  it("drops a prepared ranged copy when its original scope has retired before browser handoff", async () => {
    let current = true;
    await show({ canDownload: () => current });
    await run(() => out.start());
    current = false;
    await run(() => calls[0].resolve(BYTES));
    expect(save).not.toHaveBeenCalled();
    expect(onStarted).not.toHaveBeenCalled();
    expect(onFailed).not.toHaveBeenCalled();
    expect(out.preparing).toBeNull();
  });

  it("another document while preparing does the same as Cancel, even if the old read still answers", async () => {
    await run(() => out.start());
    await show({ generation: 2, name: "other.pdf" });
    expect(calls[0].opts.signal?.aborted).toBe(true);
    expect(out.preparing).toBeNull();
    await run(() => calls[0].resolve(BYTES));
    await run(() => calls[0].opts.onProgress?.(3, 3));
    expect(out.preparing).toBeNull();
    expect(save).not.toHaveBeenCalled();
    expect(onStarted).not.toHaveBeenCalled();
    expect(onFailed).not.toHaveBeenCalled();
  });

  it("does not start a copy of the replacement from the old PDF's Save control", async () => {
    const oldStart = out.start;
    await show({ generation: 2, name: "replacement.pdf" });
    await run(oldStart);
    expect(read).not.toHaveBeenCalled();
    await run(() => out.start());
    await run(() => calls[0].resolve(BYTES));
    expect(save).toHaveBeenCalledExactlyOnceWith(BYTES, "replacement.pdf");
  });

  it("does not cancel the replacement's copy from the old PDF's Cancel control", async () => {
    const oldCancel = out.cancel;
    await show({ generation: 2, name: "replacement.pdf" });
    await run(() => out.start());
    await run(oldCancel);
    expect(calls[0].opts.signal?.aborted).toBe(false);
    await run(() => calls[0].resolve(BYTES));
    expect(save).toHaveBeenCalledExactlyOnceWith(BYTES, "replacement.pdf");
  });

  it("does not cancel a new copy of the same PDF with an old Cancel control", async () => {
    await run(() => out.start());
    const cancelFirst = out.cancel;
    await run(() => cancelFirst());
    expect(calls[0].opts.signal?.aborted).toBe(true);
    await run(() => out.start());
    await run(cancelFirst);
    expect(calls[1].opts.signal?.aborted).toBe(false);
    expect(out.preparing).toBe(0);
    await run(() => calls[1].resolve(BYTES));
    expect(save).toHaveBeenCalledExactlyOnceWith(BYTES, "report.pdf");
  });

  it("a failed read: the strip goes and the failure is reported, nothing is saved", async () => {
    await run(() => out.start());
    await run(() => calls[0].reject(new Error("host.fs read failed")));
    expect(out.preparing).toBeNull();
    expect(onFailed).toHaveBeenCalledTimes(1);
    expect(save).not.toHaveBeenCalled();
    expect(onStarted).not.toHaveBeenCalled();
  });

  it("a read that throws before returning a promise ends like a failed read, and a second start runs", async () => {
    read.mockImplementationOnce(() => { throw new Error("No document is open."); });
    await run(() => out.start());
    expect(out.preparing).toBeNull();
    expect(onFailed).toHaveBeenCalledTimes(1);
    expect(save).not.toHaveBeenCalled();
    await run(() => out.start());
    expect(read).toHaveBeenCalledTimes(2);
    expect(calls).toHaveLength(1);
    expect(out.preparing).toBe(0);
    await run(() => calls[0].resolve(BYTES));
    expect(onStarted).toHaveBeenCalledWith("report.pdf");
  });

  it("after Cancel and a new start, the first read's late progress and answer change nothing", async () => {
    await run(() => out.start());
    await run(() => out.cancel());
    await run(() => out.start());
    await run(() => calls[1].opts.onProgress?.(1, 4));
    expect(out.preparing).toBe(25);
    await run(() => calls[0].opts.onProgress?.(3, 4));
    expect(out.preparing).toBe(25);
    await run(() => calls[0].resolve(new Uint8Array([9])));
    expect(out.preparing).toBe(25);
    expect(save).not.toHaveBeenCalled();
    await run(() => calls[1].resolve(BYTES));
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith(BYTES, "report.pdf");
    expect(onStarted).toHaveBeenCalledTimes(1);
    expect(onFailed).not.toHaveBeenCalled();
  });

  it("a refused download is reported as a failure, not as started", async () => {
    save.mockImplementation(() => false);
    await run(() => out.start());
    await run(() => calls[0].resolve(BYTES));
    expect(onFailed).toHaveBeenCalledTimes(1);
    expect(onStarted).not.toHaveBeenCalled();
  });

  it("a second start while preparing is ignored", async () => {
    await run(() => out.start());
    await run(() => out.start());
    expect(read).toHaveBeenCalledTimes(1);
    await run(() => calls[0].resolve(BYTES));
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("unmounting while preparing aborts the read and sets no state", async () => {
    await run(() => out.start());
    await act(async () => { render(null, host); });
    const before = renders;
    expect(calls[0].opts.signal?.aborted).toBe(true);
    await run(() => { calls[0].opts.onProgress?.(2, 3); calls[0].resolve(BYTES); });
    expect(renders).toBe(before);
    expect(save).not.toHaveBeenCalled();
    expect(onStarted).not.toHaveBeenCalled();
    expect(onFailed).not.toHaveBeenCalled();
  });
});
