// @vitest-environment happy-dom
// "Linked items" for a PDF of the workspace: Mini is told which one is open, and a link from another app opens one.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { docKey } from "../src/core";
import type { PdfDocument } from "../src/pdf";

const fx = vi.hoisted(() => ({
  commands: new Set<(data: { name: string; args: unknown }) => void>(), kv: new Map<string, unknown>(),
  linkable: [] as unknown[], shown: [] as unknown[], open: undefined as ((key: string) => unknown) | undefined,
}));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "ws-a" }, theme: "light", view: { params: {}, slot: "full-page" },
    on: (name: string, fn: (data: { name: string; args: unknown }) => void) => { if (name === "command") fx.commands.add(fn); return () => { fx.commands.delete(fn); }; },
    handle: () => () => {}, ui: { setTitle: () => {}, toast: () => {} }, intents: { initial: () => null },
    typed: () => ({ call: async (id: string) => (id === "reader.library.list.v1" ? { documents: [] } : id === "reader.prefs.get.v1" ? { prefs: { view: "page" } } : {}) }),
    fs: { stat: async () => ({ kind: "file", size: 4, mtime: 1 }), read: async () => Buffer.from("%PDF").toString("base64") },
    kv: { get: async (k: string, ws?: string) => fx.kv.get(`${ws}|${k}`), set: async () => {} },
    shared: { show: (i: unknown) => { fx.shown.push(i); }, linkable: (i: unknown) => { fx.linkable.push(i); }, onOpen: (fn: (key: string) => unknown) => { fx.open = fn; return () => {}; }, onInfo: () => () => {}, discuss: () => {} },
  },
}));
vi.mock("../src/view/PageScroller", () => ({ PageScroller: () => <p>Pages</p> }));
vi.mock("../src/pdf", async (load) => ({
  ...await load<typeof import("../src/pdf")>(),
  openPdf: async () => ({
    numPages: 3, getMetadata: async () => ({ info: {} }), getOutline: async () => null, destroy: async () => {},
    getPage: async () => ({ getViewport: () => ({ width: 600, height: 800 }), getTextContent: async () => ({ items: [], styles: {} }), cleanup: () => {} }),
  }) as unknown as PdfDocument,
}));

const host = document.createElement("div");
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 200)); });
const link = async (key: string) => { await act(async () => { fx.open?.(key); }); await settle(); };
const label = () => host.querySelector("main")?.getAttribute("aria-label");
const LEASE = `mine:${docKey("home/lease.pdf")}`;
beforeEach(async () => {
  fx.linkable.length = 0; fx.shown.length = 0;
  fx.kv = new Map([[`ws-a|${docKey("home/lease.pdf")}`, { path: "home/lease.pdf", title: "lease", page: 1, pages: 3 }], [`ws-b|${docKey("other.pdf")}`, { path: "other.pdf" }], [`ws-a|${docKey("a.pdf")}`, { path: "b.pdf" }]]);
  document.body.append(host);
  await act(async () => { render(<App />, host); });
  await settle();
});
afterEach(async () => { await act(async () => { render(null, host); }); host.remove(); fx.commands.clear(); });

it("says so when Reader does not remember the PDF here, and opens nothing", async () => {
  for (const key of [`mine:${docKey("gone.pdf")}`, `mine:${docKey("other.pdf")}`, `mine:${docKey("a.pdf")}`, "mine:reader:prefs"]) {
    await link(key);
    expect(host.textContent).toContain("That PDF is not in Reader’s list any more.");
  }
  expect(fx.linkable.filter(Boolean)).toEqual([]);
});
it("opens the PDF a link names, tells Mini that it can be linked, and tells the team nothing", async () => {
  expect(fx.linkable).toEqual([null]);
  await link(LEASE);
  expect(label()).toBe("lease, pages");
  expect(fx.linkable.at(-1)).toEqual({ key: LEASE, title: "lease" });
  expect(fx.shown.filter(Boolean)).toEqual([]);
});
it("does not name one that was picked from the computer", async () => {
  const input = host.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error("no file input");
  Object.defineProperty(input, "files", { configurable: true, value: [new File(["%PDF"], "salary.pdf", { type: "application/pdf" })] });
  await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
  await settle();
  expect(label()).toBe("salary, pages");
  expect(fx.linkable.at(-1)).toBeNull();
});
