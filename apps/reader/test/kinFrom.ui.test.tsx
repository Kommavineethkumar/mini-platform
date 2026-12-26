// @vitest-environment happy-dom
// Kin in the Reader: a PDF opened from a Browser download (the `open.file` intent the Browser sends, its sender stamped by
// the host as `from`) carries `opened` from the tab it was downloaded in, once it is pinned (only a pinned PDF is a row).
// A hand-off without a stamped sender, or a download from a private tab, carries none.
import type { PdfDocument } from "../src/pdf";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { checkEntryKin } from "@mini/types";
import { WORKSPACE } from "../src/policy";
import type { PageScrollerHandle, PageScrollerProps } from "../src/view/PageScroller";
import { synthPdf } from "./synth-pdf";

const fx = vi.hoisted(() => ({
  context: { workspace: "ws-a" },
  documents: [] as { path: string; page: number; pages: number; title: string; progress: number; updatedAt: number }[],
  onProgress: undefined as ((input: unknown) => Promise<void>) | undefined,
  listeners: new Map<string, (data: never) => void>(),
  disk: new Map<string, { bytes: Uint8Array; mtime: number }>(),
  toasts: [] as string[],
  handled: [] as string[],
  calls: [] as { id: string; input: unknown }[],
  sent: [] as { intent: string; data: unknown }[],
  opened: [] as unknown[],
  beforeStat: undefined as ((path: string) => Promise<void> | undefined) | undefined,
}));
const kvHost = vi.hoisted(() => {
  const data = new Map<string, unknown>();
  return {
    data,
    get: vi.fn(async (k: string, ws?: string) => data.get(`${ws}|${k}`)),
    set: vi.fn(async (k: string, v: unknown, ws?: string) => { data.set(`${ws}|${k}`, structuredClone(v)); }),
  };
});
const sidebar = vi.hoisted(() => ({
  handlers: new Map<string, (args: { id: string; action?: string }) => unknown>(),
  set: vi.fn(async (_entries: unknown[]) => 0),
}));
const stub = vi.hoisted(() => ({
  at: { page: 1, y: 0 } as { page: number; y: number; x?: number },
  props: null as PageScrollerProps | null,
  scrollToPage: vi.fn(),
}));
vi.mock("@mini/sdk", async () => {
  const strip = (p: string) => p.replace(/^\$\{workspace\}\//, "");
  return {
    ...(await import("../../../sdk/js/src/source")),
    mini: {
      context: fx.context, theme: "light", view: { params: {}, slot: "full-page" },
      on: (name: string, cb: (data: never) => void) => { fx.listeners.set(name, cb); return () => { fx.listeners.delete(name); }; },
      handle: (id: string) => { fx.handled.push(id); return () => {}; },
      ui: { setTitle: () => {}, toast: (t: string) => { fx.toasts.push(t); }, openView: (target: unknown) => { fx.opened.push(target); } },
      intents: { initial: () => null, send: async (req: { intent: string; data: unknown }) => { fx.sent.push(req); return { ok: true, handler: "dev.mini.browser/main" }; } },
      typed: () => ({ call: async (id: string, input: unknown) => {
        fx.calls.push({ id, input });
        if (id === "reader.progress.save.v1") await fx.onProgress?.(input);
        return id === "reader.library.list.v1" ? { documents: fx.documents } : id === "reader.prefs.get.v1" ? { prefs: {} } : {};
      } }),
      fs: {
        stat: async (p: string) => {
          const wait = fx.beforeStat?.(strip(p));
          if (wait) await wait;
          const f = fx.disk.get(strip(p));
          if (!f) throw Object.assign(new Error("not found"), { code: "not_found" });
          return { kind: "file", size: f.bytes.byteLength, mtime: f.mtime };
        },
        read: async (p: string) => {
          const f = fx.disk.get(strip(p));
          if (!f) throw Object.assign(new Error("not found"), { code: "not_found" });
          return Buffer.from(f.bytes).toString("base64");
        },
      },
      kv: kvHost,
      sidebar: { set: sidebar.set, on: (cmd: string, fn: (args: { id: string; action?: string }) => unknown) => { sidebar.handlers.set(cmd, fn); return () => { sidebar.handlers.delete(cmd); }; } },
    },
  };
});
vi.mock("../src/view/PageScroller", async () => {
  const { useLayoutEffect } = await import("preact/hooks");
  return {
    PageScroller: (props: PageScrollerProps) => {
      stub.props = props;
      useLayoutEffect(() => {
        const h: PageScrollerHandle = { scrollToPage: stub.scrollToPage, showMark: () => {}, where: () => ({ ...stub.at }) };
        props.handle(h);
        return () => props.handle(null);
      }, []);
      return <div class="pages" />;
    },
  };
});
vi.mock("../src/pdf", async (load) => {
  const actual = await load<typeof import("../src/pdf")>();
  const [{ pathToFileURL }, { resolve }, vendor] = await Promise.all([import("node:url"), import("node:path"), import("../vendor/pdfjs/pdf.min.mjs")]);
  const pdf = vendor as unknown as { getDocument(o: Record<string, unknown>): { promise: Promise<PdfDocument> }; GlobalWorkerOptions: { workerSrc: string } };
  pdf.GlobalWorkerOptions.workerSrc = pathToFileURL(resolve(import.meta.dirname, "../vendor/pdfjs/pdf.worker.min.mjs")).href;
  return { ...actual, openPdf: (bytes: Uint8Array) => pdf.getDocument({ data: bytes.slice(), isEvalSupported: false, useSystemFonts: false, verbosity: 0, useWorkerFetch: false, disableFontFace: true }).promise };
});

const QUEUES = "Durable queues keep every audit write until the batch is flushed to the store, even across a restart.";
const page = (n: number) => ({ lines: [`Section ${n} of the paper, with words of its own for page ${n}.`] });
const PAPER = [page(1), page(2), { lines: [QUEUES] }, page(4), page(5)];

const host = document.createElement("div");
const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("expected a value"); return x; };
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const lastRows = () => must(sidebar.set.mock.calls.at(-1))[0] as { id: string; title: string; subtitle?: string; actions: { id: string }[] }[];
async function open(path: string, page?: number) {
  await act(async () => { must(fx.listeners.get("command"))({ name: "view.params", args: { path, page } } as never); });
  await vi.waitFor(() => expect(host.querySelector(".reader")?.getAttribute("data-status")).toBe("ready"), { timeout: 10_000 });
  await flush();
}
// Opens the More menu and its More… fold, where the place and Notes rows live.
const more = async () => {
  await act(async () => { must(host.querySelector<HTMLButtonElement>('button[aria-label="More"]')).click(); });
  const fold = [...host.querySelectorAll<HTMLButtonElement>('[role="menu"] button')].find((b) => b.textContent === "More…");
  if (fold) await act(async () => { fold.click(); });
};
const item = (text: string) => [...host.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent?.includes(text));
async function press(text: string) {
  if (!item(text)) await more();
  await act(async () => { must(item(text)).click(); });
  await flush();
}

beforeAll(async () => {
  const { openPdf } = await import("../src/pdf");
  await (await openPdf(synthPdf([{ lines: ["Warm-up."] }]))).destroy();
}, 30_000);
beforeEach(async () => {
  kvHost.data.clear(); sidebar.handlers.clear(); sidebar.set.mockClear(); stub.scrollToPage.mockClear();
  fx.beforeStat = undefined;
  fx.context.workspace = "ws-a"; fx.documents = []; fx.onProgress = undefined; fx.calls.length = 0;
  fx.toasts.length = 0; fx.sent.length = 0; fx.opened.length = 0; fx.disk.clear(); stub.at = { page: 1, y: 0 };
  fx.disk.set("papers/paper.pdf", { bytes: synthPdf(PAPER), mtime: 1000 });
  fx.disk.set("other.pdf", { bytes: synthPdf(2), mtime: 1000 });
  document.body.append(host);
  await act(async () => { render(<App />, host); });
  await flush();
});
afterEach(async () => { await act(async () => { render(null, host); }); host.remove(); fx.listeners.clear(); });

const BROWSER = "dev.mini.browser";
/** What the Browser's "Open in Reader" sends for a download from tab t7 (`downloadOpenData`, tested in the Browser). */
const fromTab = { path: `${WORKSPACE}/papers/paper.pdf`, mime: "application/pdf", kinFrom: "t7" };
const fromPrivateTab = { path: `${WORKSPACE}/papers/paper.pdf`, mime: "application/pdf" };
/** The intent as the host hands it to the Reader's view (`{intent, data, from}`, crates/mini-host/src/intents.rs). */
async function delivered(data: unknown, from?: string) {
  await act(async () => { must(fx.listeners.get("intent"))({ intent: "open.file", data, ...(from ? { from } : {}) } as never); });
  await vi.waitFor(() => expect(host.querySelector(".reader")?.getAttribute("data-status")).toBe("ready"), { timeout: 10_000 });
  await flush();
}
const rowFrom = () => (lastRows()[0] as { from?: unknown }).from;

it("a pinned PDF opened from a Browser download carries opened from its tab, and the host's check keeps it", async () => {
  await delivered(fromTab, BROWSER);
  expect(sidebar.set).not.toHaveBeenCalled(); // not pinned: no row, so nothing new shows
  await press("Pin to the sidebar");
  const row = lastRows()[0] as { id: string; from?: unknown };
  expect(row).toMatchObject({ id: "papers/paper.pdf", from: [{ rel: "opened", id: "t7", appId: BROWSER }] });
  expect(checkEntryKin(row)).toEqual({ ok: true, from: [{ rel: "opened", id: "t7", appId: BROWSER }] });
});

it("an already pinned PDF republishes when it is opened from a download", async () => {
  await open("papers/paper.pdf");
  await press("Pin to the sidebar");
  expect(rowFrom()).toBeUndefined();
  await delivered(fromTab, BROWSER);
  await vi.waitFor(() => expect(rowFrom()).toEqual([{ rel: "opened", id: "t7", appId: BROWSER }]));
});

it("does not give a replacement PDF the Browser tab from a superseded open", async () => {
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  const download = "fresh-download.pdf";
  fx.disk.set(download, { bytes: synthPdf(2), mtime: 1000 });
  const stat = vi.fn((path: string) => path === download ? hold : undefined);
  fx.beforeStat = stat;
  try {
    await act(async () => { must(fx.listeners.get("intent"))({ intent: "open.file", data: { ...fromTab, path: `${WORKSPACE}/${download}` }, from: BROWSER } as never); });
    expect(stat).toHaveBeenCalledWith(download);
    await open("other.pdf");
    await press("Pin to the sidebar");
    expect(must(lastRows()[0]).id).toBe("other.pdf");
    expect(rowFrom()).toBeUndefined();
    await act(async () => { release(); await hold; });
    await flush();
    expect(must(lastRows()[0]).id).toBe("other.pdf");
    expect(rowFrom()).toBeUndefined();
  } finally { release(); }
});

it("carries nothing without a stamped sender, or for a download from a private tab", async () => {
  await delivered(fromTab); // no `from`: whose row t7 is is unknown
  await delivered(fromPrivateTab, BROWSER);
  await press("Pin to the sidebar");
  expect(rowFrom()).toBeUndefined();
});

// The other way: a web link followed in a pinned PDF names the PDF's row, so the Browser's new tab reads "Opened from" it.
const follow = async (url: string) => { await act(async () => { must(stub.props).onLink({ kind: "url", url }); }); await flush(); };

it("a link followed in a pinned PDF names its row in open.url; an unpinned one names nothing", async () => {
  await open("papers/paper.pdf");
  await follow("https://queues.example/paper");
  expect(fx.sent.at(-1)).toEqual({ intent: "open.url", data: { url: "https://queues.example/paper" } });
  await press("Pin to the sidebar");
  await follow("https://queues.example/paper");
  expect(fx.sent.at(-1)).toEqual({ intent: "open.url", data: { url: "https://queues.example/paper", kinFrom: "papers/paper.pdf" } });
  expect(must(lastRows()[0]).id).toBe("papers/paper.pdf"); // the id named is the row's own
  await open("other.pdf");
  await follow("https://other.example/");
  expect(fx.sent.at(-1)).toEqual({ intent: "open.url", data: { url: "https://other.example/" } });
});

it("cannot copy a citation from a dismissed More menu and copies once after reopening", async () => {
  await open(`${WORKSPACE}/papers/paper.pdf`);
  const oldClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  const writeText = vi.fn(async (_text: string) => {});
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  try {
    await more();
    const old = must(item("Copy citation"));
    await act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      old.click();
    });
    expect(writeText).not.toHaveBeenCalled();
    await more();
    const current = must(item("Copy citation"));
    await act(() => { old.click(); current.click(); current.click(); });
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0]?.[0]).toContain("paper");
  } finally {
    if (oldClipboard) Object.defineProperty(navigator, "clipboard", oldClipboard);
    else Reflect.deleteProperty(navigator, "clipboard");
  }
});

it.each(["current page", "other page", "outside stage"])(
  "quotes only the current Reader page in Copy citation (%s)", async location => {
    await open("papers/paper.pdf");
    const oldClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    const writeText = vi.fn(async (_text: string) => {});
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    const page = document.createElement("div");
    page.className = "page";
    page.dataset.page = location === "other page" ? "2" : "1";
    page.textContent = location === "current page" ? "Section 1 of the paper" : "An unrelated passage";
    (location === "outside stage" ? document.body : must(host.querySelector(".pages"))).append(page);
    const selection = must(window.getSelection());
    try {
      const range = document.createRange();
      range.selectNodeContents(must(page.firstChild));
      selection.removeAllRanges();
      selection.addRange(range);
      expect(String(selection)).toBe(page.textContent);
      await press("Copy citation");
      expect(writeText).toHaveBeenCalledExactlyOnceWith(location === "current page"
        ? "“Section 1 of the paper”\npaper (p. 1). (n.d.)." : "paper. (n.d.).");
    } finally {
      selection.removeAllRanges();
      page.remove();
      if (oldClipboard) Object.defineProperty(navigator, "clipboard", oldClipboard);
      else Reflect.deleteProperty(navigator, "clipboard");
    }
  },
);

it.each([
  ["Ask the Agent", "ask.agent"],
  ["to Notes", "share.text"],
])("sends nothing from a dismissed Reader handoff (%s)", async (label, intent) => {
  await open(`${WORKSPACE}/papers/paper.pdf`);
  await more();
  const old = must(item(label));
  await act(() => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    old.click();
  });
  expect(fx.sent).toHaveLength(0);

  await more();
  const current = must(item(label));
  await act(() => { old.click(); current.click(); current.click(); });
  expect(fx.sent).toHaveLength(1);
  expect(fx.sent[0]?.intent).toBe(intent);
  expect(JSON.stringify(fx.sent[0]?.data)).toContain("paper");
});

it.each(["Escape", "PDF switch"])("keeps the current PDF open after a stale Close action (%s)", async change => {
  await open(`${WORKSPACE}/papers/paper.pdf`);
  await more();
  const old = must(item("Close PDF"));
  if (change === "Escape") {
    await act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      old.click();
    });
  } else {
    await open(`${WORKSPACE}/other.pdf`);
    await act(() => old.click());
  }
  expect(host.querySelector(".reader")?.getAttribute("data-status")).toBe("ready");

  await press("Close PDF");
  expect(host.querySelector(".reader")?.getAttribute("data-status")).toBe("idle");
});

it.each(["idle", "idle with outside focus", "another PDF", "another workspace"] as const)(
  "refreshes Continue reading after closing and saving only in the original idle view (%s)", async next => {
    let release!: () => void;
    const hold = new Promise<void>(resolve => { release = resolve; });
    const path = "review-recent-close.pdf";
    fx.disk.set(path, { bytes: synthPdf(PAPER), mtime: 1000 });
    fx.onProgress = async input => {
      const record = input as { path: string; page: number; pages: number; title: string };
      if (record.path !== path) return;
      await hold;
      fx.documents = [{ ...record, progress: (record.page - 1) / (record.pages - 1), updatedAt: 1 }];
    };
    const reads = () => fx.calls.filter(({ id }) => id === "reader.library.list.v1").length;
    const outside = document.createElement("button");
    document.body.append(outside);
    try {
      await open(path, 3);
      const didRead = reads();
      await more();
      const close = must(item("Close PDF"));
      const focus = next === "idle with outside focus" ? outside : close;
      focus.focus();
      expect(document.activeElement).toBe(focus);
      await act(() => close.click());
      const pathField = must(host.querySelector<HTMLInputElement>('input[aria-label="Workspace PDF path"]'));
      expect(document.activeElement).toBe(next === "idle with outside focus" ? outside : pathField);
      expect(host.querySelector(".reader")?.getAttribute("data-status")).toBe("idle");
      expect(host.querySelector(".recent")).toBeNull();
      expect(reads()).toBe(didRead);
      expect(fx.calls.filter(({ id, input }) => id === "reader.progress.save.v1" &&
        (input as { path: string }).path === path).map(({ input }) => input)).toMatchObject([{ path, page: 3 }]);
      if (next === "another PDF") await open("other.pdf");
      if (next === "another workspace") await act(async () => {
        fx.context.workspace = "ws-b";
        must(fx.listeners.get("context"))(undefined as never);
      });
      if (next === "idle") outside.focus();
      const beforeRelease = reads();
      await act(async () => { release(); await hold; });
      await flush();
      if (next === "idle" || next === "idle with outside focus") {
        expect(host.querySelector(".recent")?.textContent ?? "").toContain("Page 3 of 5");
        expect(reads()).toBe(beforeRelease + 1);
        expect(document.activeElement).toBe(outside);
      } else {
        expect(host.querySelector(".reader")?.getAttribute("data-status")).toBe(next === "another PDF" ? "ready" : "idle");
        expect(host.querySelector(".recent")).toBeNull();
        expect(reads()).toBe(beforeRelease);
      }
    } finally { release(); outside.remove(); }
  },
);

// Where a note saved from the Reader came from: "Save … to Notes" opens Notes' capture sheet naming the workspace PDF and the
// page on screen, "Save PDF to Notes" offers the document itself, and "Where you used this PDF" opens Notes' panel for it.
it("Save page to Notes hands Notes' capture sheet the page with the PDF's path and page", async () => {
  await open("papers/paper.pdf");
  await press("Save page to Notes");
  expect(fx.sent).toEqual([{ intent: "share.text", to: "dev.mini.notes", data: { text: "Section 1 of the paper, with words of its own for page 1.", title: "paper", sourceTitle: "paper", app: "Reader", path: "papers/paper.pdf", page: 1 } }]);
  // Nothing is saved until the person presses Save in Notes, so nothing claims it was.
  expect(fx.toasts).toEqual([]);
});

it("Save PDF to Notes and Where you used this PDF open Notes' own views for the open document", async () => {
  await open("papers/paper.pdf");
  await press("Save PDF to Notes");
  await press("Where you used this PDF");
  expect(fx.opened).toEqual([
    { app: "dev.mini.notes", view: "capture", slot: "pane", params: { capture: { title: "paper", path: "papers/paper.pdf", page: 1, app: "Reader", prefer: "bookmark" } } },
    { app: "dev.mini.notes", view: "about", slot: "sidebar-panel", params: { path: "papers/paper.pdf", page: 1, title: "paper" } },
  ]);
  expect(fx.sent).toEqual([]);
});

it("Copy file path puts the open PDF's workspace path on the clipboard", async () => {
  await open("papers/paper.pdf");
  const oldClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  const writeText = vi.fn(async (_text: string) => {});
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  try {
    await press("Copy file path");
    expect(writeText.mock.calls).toEqual([["papers/paper.pdf"]]);
    expect(fx.toasts).toContain("File path copied");
  } finally {
    if (oldClipboard) Object.defineProperty(navigator, "clipboard", oldClipboard);
    else Reflect.deleteProperty(navigator, "clipboard");
  }
});
