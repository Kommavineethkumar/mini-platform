// @vitest-environment happy-dom
// The first document (src/sample/): the sample opens from the start screen or a hand-off, once, never in the place of a PDF
// that is open, and PDFs already in the workspace folder are one press away while there is nothing to go on reading.
import type { PdfDocument } from "../src/pdf";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { WORKSPACE } from "../src/policy";

const fx = vi.hoisted(() => ({
  listeners: new Map<string, Set<(data: never) => void>>(), params: {} as Record<string, unknown>, opened: [] as unknown[],
  library: [] as object[], settings: {} as Record<string, unknown>, listed: [] as string[], opens: 0,
}));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "ws-a" }, theme: "light", get settings() { return fx.settings; },
    get view() { return { params: fx.params, slot: "full-page", instance: "v1" }; },
    on: (name: string, fn: (data: never) => void) => { const set = fx.listeners.get(name) ?? new Set(); fx.listeners.set(name, set.add(fn)); return () => { set.delete(fn); }; },
    handle: () => () => {}, ui: { setTitle: () => {}, toast: () => {}, openView: (v: unknown) => { fx.opened.push(v); } }, intents: { initial: () => null },
    typed: () => ({ call: async (id: string) => (id === "reader.library.list.v1" ? { documents: fx.library } : id === "reader.prefs.get.v1" ? { prefs: { view: "page" } } : {}) }),
    fs: {
      list: async (p: string) => { fx.listed.push(p); return p === WORKSPACE ? [{ name: "lease.pdf", kind: "file", size: 4, mtime: 1 }] : []; },
      stat: async () => ({ kind: "file", size: 4, mtime: 1 }), read: async () => Buffer.from("%PDF").toString("base64"),
    },
    kv: { get: async () => undefined, set: async () => {} },
  },
}));
vi.mock("../src/view/PageScroller", () => ({ PageScroller: () => <p>Pages</p> }));
vi.mock("../src/pdf", async (load) => ({
  ...await load<typeof import("../src/pdf")>(),
  openPdf: async () => {
    fx.opens++;
    return {
      numPages: 4, getMetadata: async () => ({ info: {} }), getOutline: async () => null, destroy: async () => {},
      getPage: async () => ({ getViewport: () => ({ width: 600, height: 800 }), getTextContent: async () => ({ items: [], styles: {} }), cleanup: () => {} }),
    } as unknown as PdfDocument;
  },
}));

const host = document.createElement("div");
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 200)); });
const button = (t: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === t);
const press = async (t: string) => { const b = button(t); if (!b) throw new Error(`no ${t}`); await act(async () => { b.click(); }); await settle(); };
const arrive = async (args: object) => { await act(async () => { for (const fn of [...fx.listeners.get("command") ?? []]) fn({ name: "view.params", args } as never); }); await settle(); };
const label = () => host.querySelector("main")?.getAttribute("aria-label");
const mount = async () => { await act(async () => { render(<App />, host); }); await settle(); };

beforeEach(() => { fx.params = {}; fx.library = []; fx.settings = {}; fx.opened.length = 0; fx.listed.length = 0; fx.opens = 0; document.body.append(host); });
afterEach(async () => {
  if (host.querySelector(".reader")?.getAttribute("data-status") === "ready") {
    await act(async () => { host.querySelector<HTMLButtonElement>('button[aria-label="More"]')?.click(); });
    await press("Close PDF");
  }
  await act(async () => { render(null, host); });
  fx.listeners.clear(); host.remove();
});

it("opens the sample from the start screen, once however often it is asked for", async () => {
  await mount();
  await press("Try the sample document");
  await vi.waitFor(() => expect(label()).toBe("Reading in Mini, pages"), { timeout: 5000 });
  await arrive({ startWith: "sample" });
  expect([fx.opens, fx.opened.length]).toEqual([1, 0]);
});

it("opens it from a hand-off, and beside a PDF that is already open", async () => {
  fx.params = { startWith: "sample" };
  await mount();
  await vi.waitFor(() => expect(label()).toBe("Reading in Mini, pages"), { timeout: 5000 });
  await arrive({ path: "lease.pdf" });
  await vi.waitFor(() => expect(label()).toBe("lease, pages"), { timeout: 5000 });
  await arrive({ startWith: "sample" });
  await vi.waitFor(() => expect(label()).toBe("lease, pages"), { timeout: 5000 });
  expect(fx.opened).toEqual([{ view: "main", newInstance: true, params: { startWith: "sample" } }]);
});

it("lists the workspace folder's PDFs before there is anything to go on reading", async () => {
  await mount();
  await settle(); // the folder is looked at once the recent PDFs are known
  await vi.waitFor(() => expect(host.querySelector('[aria-label="In your workspace folder"]')).not.toBeNull(), { timeout: 5000 });
  expect(host.querySelector('[aria-label="In your workspace folder"]')?.textContent).toContain("lease");
  await press("lease");
  await vi.waitFor(() => expect(label()).toBe("lease, pages"), { timeout: 5000 });
});

it("keeps the folder's other PDFs in reach of someone with PDFs to go on reading, and the sample under More options", async () => {
  fx.library = [{ path: "a.pdf", title: "A", page: 1, pages: 3, progress: 0.3 }];
  await mount();
  await settle();
  expect(button("Try the sample document")).toBeUndefined();
  await vi.waitFor(() => expect(host.querySelector('[aria-label="In your workspace folder"]')?.textContent).toBe("Also in your folderlease"), { timeout: 5000 });
  expect(host.querySelector("details.more-opts")?.textContent).toContain("Open the sample document");
});

it("keeps excerpts of the sample in Study, though it is no file of the workspace", async () => {
  fx.settings = { labsStudy: true };
  await mount();
  await press("Try the sample document");
  await act(async () => { host.querySelector<HTMLButtonElement>('button[aria-label="More"]')?.click(); });
  await press("Start studying this PDF");
  expect(host.querySelector('[aria-label="Study"]')?.textContent).toContain("Select words on a page");
});
