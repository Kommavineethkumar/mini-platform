// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fx = vi.hoisted(() => ({
  context: { account: "fixture-account", workspace: "local:one" },
  listeners: new Map<string, Set<(v: unknown) => void>>(),
  params: { path: "books/big.pdf" } as { path?: string; page?: number },
  calls: [] as { op: string; path: string; offset?: number }[],
  answer: (() => undefined) as (op: string) => Error | undefined,
  size: 6 * 1024 * 1024,
  source: null as null | { read(b: number, e: number): Promise<Uint8Array> },
  openView: vi.fn(),
}));
const bytes = (n: number) => Buffer.alloc(n, 7).toString("base64");
vi.mock("@mini/sdk", () => ({
  mini: {
    context: fx.context, theme: "light", view: { params: fx.params, slot: "full-page" },
    on: (name: string, callback: (v: unknown) => void) => {
      const set = fx.listeners.get(name) ?? new Set();
      fx.listeners.set(name, set);
      set.add(callback);
      return () => { set.delete(callback); };
    },
    handle: () => () => {}, ui: { setTitle: () => {}, toast: () => {}, openView: fx.openView }, intents: { initial: () => null },
    cap: async (_cap: string, op: string, args: { path: string; offset: number; length: number }) => {
      fx.calls.push({ op, path: args.path, offset: args.offset });
      const e = fx.answer(op);
      if (e) throw e;
      return { content: bytes(args.length) };
    },
    fs: {
      stat: async (path: string) => { fx.calls.push({ op: "stat", path }); const e = fx.answer("stat"); if (e) throw e; return { kind: "file", size: fx.size, mtime: 1 }; },
      read: async (path: string) => { fx.calls.push({ op: "whole", path }); const e = fx.answer("whole"); if (e) throw e; return bytes(fx.size); },
    },
    typed: () => ({ call: async (name: string) => (name === "reader.library.list.v1" ? { documents: [] } : {}) }),
  },
}));
vi.mock("../src/pdf", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/pdf")>(),
  openPdf: async (input: unknown) => {
    if (!(input instanceof Uint8Array)) fx.source = input as typeof fx.source;
    return {
      numPages: 3, getPageLabels: async () => null, getOutline: async () => null, getMetadata: async () => ({ info: {} }), destroy: async () => {},
      getPage: async () => ({ getTextContent: async () => ({ items: [] }), getViewport: () => ({ width: 100, height: 150 }), cleanup: () => {} }),
    };
  },
}));
vi.mock("../src/view/PageScroller", () => ({ PageScroller: ({ view }: { view: { page: number } }) => <p>Showing page {view.page}</p> }));

import { App } from "../src/App";
import { FOLDER_CAP } from "../src/accessTaken";
import { SLICE_BYTES } from "../src/ranged";
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };

const root = document.createElement("div");
const refusal = () => Object.assign(new Error("Reader is not allowed to do that. Allow it in the app's settings."), { code: "capability_not_granted" });
const tell = (name: string, v: unknown) => act(() => { for (const fn of fx.listeners.get(name) ?? []) fn(v); });
const word = (lost: string[], back: string[] = []) => tell("access", { lost, back });
const taken = () => root.querySelector<HTMLElement>("[data-access-taken]");
const button = (text: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
const reads = () => fx.calls.filter((c) => c.op === "read");
const settle = () => act(async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0)); });

let n = 0;
beforeEach(() => {
  document.body.append(root);
  fx.context.workspace = "local:one";
  // A new PDF for each test: the Reader's session outlives one render, and the same path open again would not be read again.
  fx.params.path = `books/big-${++n}.pdf`;
  fx.calls.length = 0; fx.answer = () => undefined; fx.size = 6 * 1024 * 1024; fx.source = null;
  fx.openView.mockReset();
});
afterEach(async () => {
  // The session lives for the module: put the folder back so the next test starts allowed.
  fx.context.workspace = "local:one";
  await word([], [FOLDER_CAP]);
  await act(() => render(null, root));
  root.remove();
  fx.listeners.clear();
});

async function mount() {
  await act(() => render(<App />, root));
  // The Reader's session outlives one render, so the last test's "Showing page 1" can still be on screen: wait for this
  // test's own PDF to be opened (its range source handed to the engine) before trusting the page text.
  await vi.waitFor(() => expect(fx.source).not.toBeNull());
  await vi.waitFor(() => expect(root.textContent).toContain("Showing page 1"));
}

describe("the Reader when its folder is taken back", () => {
  it("keeps the pages on screen under one calm banner with Open in Library, and asks for no more slices", async () => {
    await mount();
    const asked = reads().length;
    await word([FOLDER_CAP]);
    const banner = taken();
    expect(banner?.dataset.accessTaken).toBe("word");
    expect(banner?.textContent).toContain("Reader can no longer read this workspace's folder.");
    expect(banner?.textContent).toContain("The pages already read stay here; the rest of this PDF waits until access comes back.");
    expect(root.querySelectorAll("[data-access-taken]")).toHaveLength(1);
    expect(root.querySelector('[role="alert"]')).toBeNull();
    expect(root.textContent).toContain("Showing page 1");
    void must(fx.source).read(SLICE_BYTES * 2, SLICE_BYTES * 2 + 1);
    await settle();
    expect(reads()).toHaveLength(asked);
    expect(root.textContent).not.toContain("not allowed to do that");
    const open = button("Open in Library");
    expect(open).toBeTruthy();
    await act(() => { must(open).click(); });
    expect(fx.openView).toHaveBeenCalledOnce();
    expect(fx.openView.mock.calls[0]?.[0]).toMatchObject({ app: "core", view: "library", params: { appId: "dev.mini.reader", section: "granted" } });
    expect(fx.calls.filter((c) => c.op === "stat")).toHaveLength(1);
  });

  it("goes on reading where it stopped once put back, with the banner gone", async () => {
    await mount();
    await word([FOLDER_CAP]);
    const asked = reads().length;
    let got: Uint8Array | null = null;
    void must(fx.source).read(SLICE_BYTES * 2, SLICE_BYTES * 2 + 5).then((b) => { got = b; });
    await settle();
    expect(got).toBeNull();
    await word([], [FOLDER_CAP]);
    await settle();
    expect(taken()).toBeNull();
    expect(reads()).toHaveLength(asked + 1);
    expect((got as Uint8Array | null)?.length).toBe(5);
    expect(root.textContent).toContain("Showing page 1");
  });

  it("says calmly that a PDF opened while taken was not opened, and asks the folder nothing", async () => {
    await mount();
    await word([FOLDER_CAP]);
    fx.calls.length = 0;
    await tell("command", { name: "view.params", args: { path: "books/other.pdf" } });
    await settle();
    expect(fx.calls).toEqual([]);
    expect(taken()?.textContent).toContain("other.pdf was not opened. It can be opened once access comes back.");
    expect(root.textContent).toContain("Showing page 1");
    expect(root.querySelector('[role="alert"]')).toBeNull();
  });

  it("says it is not allowed, with no raw error, when the folder is refused from the first look", async () => {
    fx.answer = (op) => (op === "stat" ? refusal() : undefined);
    await act(() => render(<App />, root));
    await vi.waitFor(() => expect(taken()).toBeTruthy());
    expect(taken()?.dataset.accessTaken).toBe("refusal");
    expect(taken()?.textContent).toContain("Reader is not allowed to read this workspace's folder.");
    expect(taken()?.textContent).toContain(`${must(fx.params.path).slice("books/".length)} was not opened.`);
    expect(root.textContent).not.toContain("not allowed to do that");
    expect(root.textContent).not.toContain("needs permission");
    expect(root.querySelector('[role="alert"]')).toBeNull();
    expect(button("Open in Library")).toBeTruthy();
  });

  it("looks again when shown again: refused it says so, allowed the banner goes", async () => {
    await mount();
    await word([FOLDER_CAP]);
    fx.answer = (op) => (op === "stat" ? refusal() : undefined);
    await tell("lifecycle", { state: "active" });
    await settle();
    expect(taken()?.textContent).toMatch(/It looked again at \d\d:\d\d and it is still not allowed\./);
    fx.answer = () => undefined;
    await tell("lifecycle", { state: "active" });
    await settle();
    expect(taken()).toBeNull();
  });

  it("ignores a word about another area, and a word heard in another workspace", async () => {
    await mount();
    await word(["storage.kv", "portal.api"]);
    expect(taken()).toBeNull();
    await word([FOLDER_CAP]);
    expect(taken()).toBeTruthy();
    fx.context.workspace = "local:two";
    await tell("context", {});
    expect(taken()).toBeNull();
    fx.context.workspace = "local:one";
    await tell("context", {});
    expect(taken()).toBeTruthy();
  });

  it("shows one notice at a time: the error first, the banner behind a quiet \"1 more\"", async () => {
    await mount();
    await word([FOLDER_CAP]);
    // A copy cannot be made while the folder is taken, so its error and the banner wait together.
    await act(() => { must(root.querySelector<HTMLButtonElement>('button[aria-label="More"]')).click(); });
    await act(() => { must(button("Save a copy")).click(); });
    await vi.waitFor(() => expect(button("1 more")).toBeTruthy());
    expect(root.querySelector('.notices [role="alert"]')?.textContent).toContain("Could not save a copy");
    expect(taken()).toBeNull();
    await act(() => { must(button("1 more")).click(); });
    expect(root.querySelector('.notices [role="alert"]')).toBeTruthy();
    expect(taken()).toBeTruthy();
    expect(button("1 more")).toBeUndefined();
    // The link is gone, so focus goes on to the notice it brought back.
    expect(document.activeElement).toBe(button("Open in Library"));
    // Once the list changes the notices fold back to one: dismissing the error leaves the banner alone.
    await act(() => { must(root.querySelector<HTMLButtonElement>('.notices button[aria-label="Dismiss"]')).click(); });
    expect(root.querySelector('.notices [role="alert"]')).toBeNull();
    expect(taken()).toBeTruthy();
    expect(button("1 more")).toBeUndefined();
  });
});
