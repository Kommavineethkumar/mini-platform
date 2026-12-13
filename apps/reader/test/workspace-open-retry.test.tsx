// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { hostPath } from "../src/policy";
import { SLICE_BYTES } from "../src/ranged";

const fx = vi.hoisted(() => ({
  context: { account: "fixture-account", workspace: "local:one" },
  listeners: new Set<() => void>(),
  params: { path: "retry.pdf", page: 2 },
  stat: vi.fn(),
  read: vi.fn(),
  cap: vi.fn(),
  download: vi.fn((_bytes: Uint8Array, _name: string) => true),
}));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: fx.context, theme: "light", view: { params: fx.params, slot: "full-page" },
    on: (name: string, callback: () => void) => {
      if (name === "context") fx.listeners.add(callback);
      return () => { fx.listeners.delete(callback); };
    },
    handle: () => () => {}, ui: { setTitle: () => {}, toast: () => {} }, intents: { initial: () => null },
    cap: fx.cap,
    fs: { stat: fx.stat, read: fx.read },
    typed: () => ({ call: async () => ({ documents: [] }) }),
  },
}));
vi.mock("../src/pdf", async importOriginal => ({
  ...await importOriginal<typeof import("../src/pdf")>(),
  openPdf: async () => ({
    numPages: 3, getPageLabels: async () => null, getOutline: async () => null,
    getMetadata: async () => ({ info: {} }), destroy: async () => {},
    getPage: async () => ({ getTextContent: async () => ({ items: [] }), getViewport: () => ({ width: 100, height: 150 }), cleanup: () => {} }),
  }),
}));
vi.mock("../src/view/PageScroller", () => ({ PageScroller: ({ view }: { view: { page: number } }) => <p>Showing page {view.page}</p> }));

vi.mock("../src/view/save", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/view/save")>(),
  saveCopy: fx.download,
}));

const root = document.createElement("div");
const openError = new Error("Workspace storage temporarily unavailable");
const retry = () => [...root.querySelectorAll("button")].find(button => button.textContent?.trim() === "Retry opening PDF");
beforeEach(() => {
  document.body.append(root);
  fx.context.workspace = "local:one";
  fx.params.path = "retry.pdf";
  fx.stat.mockReset().mockResolvedValue({ size: 1, mtime: 1 }).mockRejectedValueOnce(openError);
  fx.read.mockReset().mockResolvedValue("AQ==");
  fx.cap.mockReset();
  fx.download.mockReset().mockReturnValue(true);
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
});

it("retries a failed workspace PDF open at its original requested page", async () => {
  await act(() => render(<App />, root));
  await vi.waitFor(() => expect(root.textContent).toContain(openError.message));
  const button = retry();
  if (!button) throw new Error("missing Retry opening PDF");
  await act(() => { button.click(); button.click(); });
  await vi.waitFor(() => expect(root.textContent).toContain("Showing page 2"));
  expect(fx.stat.mock.calls).toEqual([[hostPath("retry.pdf")], [hostPath("retry.pdf")]]);
  expect(fx.read).toHaveBeenCalledExactlyOnceWith(hostPath("retry.pdf"), { encoding: "base64" });
  expect(root.textContent).not.toContain(openError.message);
});

it("does not retry opening the old path after switching workspaces", async () => {
  fx.params.path = "previous.pdf";
  await act(() => render(<App />, root));
  await vi.waitFor(() => expect(root.textContent).toContain(openError.message));
  const old = retry();
  if (!old) throw new Error("missing Retry opening PDF");
  await act(() => {
    fx.context.workspace = "local:two";
    for (const listener of fx.listeners) listener();
    old.click();
  });
  expect(fx.stat).toHaveBeenCalledOnce();
  expect(fx.read).not.toHaveBeenCalled();
  expect(retry()).toBeUndefined();
});

const total = SLICE_BYTES * 2 + 8;
const changedCopy = "The PDF changed on disk. Close and reopen it before saving a copy.";
const unverifiedCopy = "Could not verify this PDF on disk. Try again or reopen it.";
const rangedStat = (mtime: number) => ({ exists: true, kind: "file", size: total, mtime });
const held = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(ok => { resolve = ok; });
  return { promise, resolve };
};
const exactFile = () => hostPath(fx.params.path);
let copyDoc = 0;
const copyAlert = () => root.querySelector('.notice[role="alert"]')?.textContent;
async function openRangedCopy() {
  fx.params.path = `copy-fixture-${++copyDoc}.pdf`;
  await act(() => render(<App />, root));
  await vi.waitFor(() => {
    expect(root.textContent).toContain("Showing page 2");
    expect(root.querySelector("main")?.getAttribute("aria-label")).toContain(fx.params.path.replace(".pdf", ""));
    expect(fx.cap.mock.calls.map((call) => call[2].offset)).toEqual([0]);
  });
  expect(fx.stat).toHaveBeenCalledExactlyOnceWith(exactFile());
}
async function startCopy() {
  const more = root.querySelector<HTMLButtonElement>('button[aria-label="More"]');
  if (!more) throw new Error("missing Reader More");
  await act(() => more.click());
  const copy = [...root.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(b => b.textContent === "Save a copy");
  if (!copy) throw new Error("missing Save a copy");
  await act(() => copy.click());
}

it.each(["changed on entry", "changed during assembly", "stat unavailable", "timestamp unavailable", "unchanged"] as const)(
  "handles Save a copy of a ranged workspace PDF: %s",
  async scenario => {
    let mtime = 50, byte = 7;
    const middle = held<void>();
    fx.stat.mockReset().mockImplementation(async () => rangedStat(mtime));
    fx.cap.mockImplementation(async (_cap: string, _op: string, input: { path: string; offset: number; length: number }) => {
      if (scenario === "changed during assembly" && input.offset === SLICE_BYTES) await middle.promise;
      return { content: Buffer.alloc(input.length, byte).toString("base64") };
    });
    try {
      await openRangedCopy();
      if (scenario === "changed on entry") { mtime++; byte = 12; }
      if (scenario === "stat unavailable") fx.stat.mockRejectedValueOnce(new Error("Fixture temporary storage refusal"));
      if (scenario === "timestamp unavailable") mtime = 0;
      await startCopy();
      if (scenario === "changed during assembly") {
        await vi.waitFor(() => expect(fx.cap.mock.calls.map((call) => call[2].offset)).toEqual([0, SLICE_BYTES]));
        mtime++; byte = 12;
        await act(async () => { middle.resolve(); await middle.promise; });
      }
      if (scenario === "unchanged") {
        await vi.waitFor(() => expect(fx.download).toHaveBeenCalledExactlyOnceWith(expect.any(Uint8Array), fx.params.path));
        const copied = fx.download.mock.calls[0]![0];
        expect(Buffer.from(copied).equals(Buffer.alloc(total, 7))).toBe(true);
        expect(copyAlert()).toBeUndefined();
      } else {
        const copyFailure = scenario.startsWith("changed") ? changedCopy : unverifiedCopy;
        await vi.waitFor(() => expect(copyAlert() ?? (fx.download.mock.calls.length ? "downloaded" : undefined)).toBe(copyFailure), { timeout: 500 });
        expect(fx.download).not.toHaveBeenCalled();
      }
      const assembled = scenario === "unchanged" || scenario === "changed during assembly";
      expect(fx.cap.mock.calls.map((call) => call[2].offset)).toEqual(assembled ? [0, SLICE_BYTES, 2 * SLICE_BYTES] : [0]);
      if (scenario !== "unchanged") expect(fx.stat.mock.calls).toEqual(Array.from({ length: assembled ? 3 : 2 }, () => [exactFile()]));
      expect(fx.read).not.toHaveBeenCalled();
      expect(root.textContent).toContain("Showing page 2");
    } finally { middle.resolve(); }
  },
);

it.each(["Cancel", "leave the workspace and return"] as const)(
  "retires a ranged copy while its opening source check is held: %s",
  async action => {
    fx.stat.mockReset().mockResolvedValue(rangedStat(50));
    fx.cap.mockImplementation(async (_cap: string, _op: string, input: { length: number }) => (
      { content: Buffer.alloc(input.length, 7).toString("base64") }
    ));
    const check = held<ReturnType<typeof rangedStat>>();
    try {
      await openRangedCopy();
      fx.stat.mockReturnValueOnce(check.promise);
      await startCopy();
      expect(fx.stat.mock.calls).toEqual([[exactFile()], [exactFile()]]);
      if (action === "Cancel") {
        const cancel = root.querySelector<HTMLButtonElement>(".copying button");
        if (!cancel) throw new Error("missing Cancel");
        await act(() => cancel.click());
      } else {
        for (const workspace of ["local:other", "local:one"]) {
          await act(() => {
            fx.context.workspace = workspace;
            for (const listener of fx.listeners) listener();
          });
        }
      }
      await act(async () => { check.resolve(rangedStat(50)); await check.promise; });
      await vi.waitFor(() => expect(root.querySelector(".copying")).toBeNull());
      expect(fx.cap.mock.calls.map(call => call[2].offset)).toEqual([0]);
      expect(fx.stat.mock.calls).toEqual([[exactFile()], [exactFile()]]);
      expect(fx.download).not.toHaveBeenCalled();
      expect(copyAlert()).toBeUndefined();
      expect(root.querySelector(".copying")).toBeNull();
    } finally { check.resolve(rangedStat(50)); }
  },
);
