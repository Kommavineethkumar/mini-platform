import { afterEach, expect, it, vi } from "vitest";

interface Script {
  onload?: () => void;
  onerror?: () => void;
}

async function setup() {
  vi.resetModules();
  const scripts: Script[] = [];
  let failWorker: () => void = () => { throw new Error("The worker did not start"); };
  class FakeWorker {
    terminate = vi.fn();
    addEventListener(kind: string, listener: () => void) {
      if (kind === "error") failWorker = listener;
    }
  }
  vi.stubGlobal("Worker", FakeWorker);
  vi.stubGlobal("document", { createElement: (): Script => ({}), head: { append(el: Script) { scripts.push(el); } } });
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:reader-fixture");
  const result = { numPages: 3 };
  let scriptReady = false;
  const getDocument = vi.fn(() => ({
    promise: scriptReady ? Promise.resolve(result) : new Promise<never>(() => {}),
    destroy: async () => {},
  }));
  vi.doMock("../src/pdf-engine", () => ({
    pdfjs: { GlobalWorkerOptions: { workerPort: null }, getDocument },
    workerSource: "var a=1;export{a as WorkerMessageHandler};",
    SourceTransport: class {},

  }));
  return {
    pdf: await import("../src/pdf"), result, scripts, getDocument, failWorker: () => failWorker(),
    load(script: Script) { scriptReady = true; script.onload?.(); },
  };
}

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.doUnmock("../src/pdf-engine"); });

it("waits for the same main-thread parser when multiple opens fall back together", async () => {
  const f = await setup();
  const first = f.pdf.openPdf(new Uint8Array([1]));
  const second = f.pdf.openPdf(new Uint8Array([2]));
  await vi.waitFor(() => expect(f.getDocument).toHaveBeenCalledTimes(2));
  f.failWorker();
  await vi.waitFor(() => expect(f.scripts.length).toBeGreaterThan(0));
  const third = f.pdf.openPdf(new Uint8Array([3]));
  await new Promise(resolve => setTimeout(resolve, 0));
  try {
    expect(f.scripts).toHaveLength(1);
    expect(f.getDocument).toHaveBeenCalledTimes(2);
  } finally {
    for (const script of f.scripts) f.load(script);
  }
  await expect(Promise.all([first, second, third])).resolves.toEqual([f.result, f.result, f.result]);
});

it("retries a refused fallback script on the next open instead of reusing failed startup", async () => {
  const f = await setup();
  const first = f.pdf.openPdf(new Uint8Array([1]));
  const rejected = expect(first).rejects.toThrow("The PDF engine could not start");
  await vi.waitFor(() => expect(f.getDocument).toHaveBeenCalledTimes(1));
  f.failWorker();
  await vi.waitFor(() => expect(f.scripts).toHaveLength(1));
  f.scripts[0]?.onerror?.();
  await rejected;
  const second = f.pdf.openPdf(new Uint8Array([2]));
  try {
    await vi.waitFor(() => expect(f.scripts).toHaveLength(2), { timeout: 300 });
  } finally {
    for (const script of f.scripts) f.load(script);
  }
  await expect(second).resolves.toBe(f.result);
});
