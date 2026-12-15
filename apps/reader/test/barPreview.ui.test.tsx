// @vitest-environment happy-dom
// The bar knows the pane, a dry run in the Reader pane (CONTRACT § 5): when the shell asks through `mini.bar.onPreview`, the
// Reader draws what going to a page, searching, forgetting a recent PDF or switching the view would do from the document it
// already holds, tells the shell what it drew in a sentence with no title or path, takes it away when asked, and reads,
// opens, moves, calls and stores nothing for it.
import type { PdfDocument } from "../src/pdf";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import type { PageScrollerHandle, PageScrollerProps } from "../src/view/PageScroller";
import { synthPdf } from "./synth-pdf";

type Handler = (req: { action: string; input: Record<string, string | number | boolean> }) => { label?: string; end: () => void } | null;
const fx = vi.hoisted(() => ({
  listeners: new Map<string, (data: never) => void>(),
  disk: new Map<string, { bytes: Uint8Array; mtime: number }>(),
  calls: [] as { id: string; input: unknown }[],
  reads: 0,
  sets: 0,
  bar: { handler: null as null | ((req: { action: string; input: Record<string, string | number | boolean> }) => { label?: string; end: () => void } | null) },
}));
const stub = vi.hoisted(() => ({ scrollToPage: vi.fn() }));
vi.mock("@mini/sdk", () => {
  const strip = (p: string) => p.replace(/^\$\{workspace\}\//, "");
  return {
    mini: {
      context: { workspace: "ws-a" }, theme: "light", view: { params: {}, slot: "full-page" },
      on: (name: string, cb: (data: never) => void) => { fx.listeners.set(name, cb); return () => { fx.listeners.delete(name); }; },
      handle: () => () => {},
      ui: { setTitle: () => {}, toast: () => {} },
      intents: { initial: () => null, send: async () => ({ ok: true }) },
      typed: () => ({ call: async (id: string, input: unknown) => {
        fx.calls.push({ id, input });
        return id === "reader.library.list.v1"
          ? { documents: [{ path: "papers/queues.pdf", title: "Durable queues", page: 4, pages: 20, progress: 0.2, updatedAt: 1 }] }
          : id === "reader.prefs.get.v1" ? { prefs: {} } : {};
      } }),
      fs: {
        stat: async (p: string) => {
          fx.reads++;
          const f = fx.disk.get(strip(p));
          if (!f) throw Object.assign(new Error("not found"), { code: "not_found" });
          return { kind: "file", size: f.bytes.byteLength, mtime: f.mtime };
        },
        read: async (p: string) => {
          fx.reads++;
          const f = fx.disk.get(strip(p));
          if (!f) throw Object.assign(new Error("not found"), { code: "not_found" });
          return Buffer.from(f.bytes).toString("base64");
        },
      },
      kv: { get: async () => undefined, set: async () => { fx.sets++; } },
      sidebar: { set: async () => 0, on: () => () => {} },
      bar: { onPreview: (h: Handler) => { fx.bar.handler = h; return () => { if (fx.bar.handler === h) fx.bar.handler = null; }; } },
    },
  };
});
vi.mock("../src/view/PageScroller", async () => {
  const { useLayoutEffect } = await import("preact/hooks");
  return {
    PageScroller: (props: PageScrollerProps) => {
      useLayoutEffect(() => {
        const h: PageScrollerHandle = { scrollToPage: stub.scrollToPage, showMark: () => {}, where: () => ({ page: 1, y: 0 }) };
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

const page = (n: number) => ({ lines: [`Section ${n} on ring buffers, with words of its own for page ${n}.`] });
const host = document.createElement("div");
const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("expected a value"); return x; };
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const strip = () => host.querySelector(".bar-dry");
const status = () => host.querySelector(".reader")?.getAttribute("data-status");
async function open(path: string) {
  await act(async () => { must(fx.listeners.get("command"))({ name: "view.params", args: { path } } as never); });
  await vi.waitFor(() => expect(status()).toBe("ready"), { timeout: 10_000 });
  // The search waits for the whole text, so wait until the Reader has read it. Its reading note shows only while
  // Find is open, so open Find to watch it, then close Find again.
  await act(async () => { must(host.querySelector<HTMLButtonElement>('button[aria-label^="Find in PDF"]')).click(); });
  await vi.waitFor(() => expect(host.querySelector(".findbar")).not.toBeNull());
  await vi.waitFor(() => expect(host.querySelector(".extract")).toBeNull(), { timeout: 10_000 });
  await act(async () => { must(host.querySelector<HTMLButtonElement>('button[aria-label="Close find"]')).click(); });
  await flush();
}
const ask = async (action: string, input: Record<string, string | number | boolean> = {}) => {
  let out: ReturnType<Handler> = null;
  await act(async () => { out = fx.bar.handler?.({ action, input }) ?? null; });
  return out as ReturnType<Handler>;
};

beforeAll(async () => {
  const { openPdf } = await import("../src/pdf");
  await (await openPdf(synthPdf([{ lines: ["Warm-up."] }]))).destroy();
}, 30_000);
beforeEach(async () => {
  fx.calls.length = 0; fx.disk.clear(); fx.reads = 0; fx.sets = 0; stub.scrollToPage.mockClear();
  fx.disk.set("papers/ring.pdf", { bytes: synthPdf([page(1), page(2), page(3), page(4), page(5)]), mtime: 1000 });
  document.body.append(host);
  await act(async () => { render(<App />, host); });
  await flush();
});
afterEach(async () => { await act(async () => { render(null, host); }); host.remove(); fx.listeners.clear(); });

it("with no PDF open, draws a forget from the recent list it already read and a refusal for a search, and takes them away", async () => {
  expect(fx.bar.handler).toBeTypeOf("function");
  const forget = await ask("reader.forget.v1", { path: "papers/queues.pdf" });
  expect(forget?.label).toBe("Would remove one PDF from your recent list; the file stays");
  expect(strip()?.textContent).toContain("Would remove “Durable queues” from your recent PDFs. Nothing has run yet.");
  expect(strip()?.textContent).toContain("The file itself stays where it is.");
  const search = await ask("reader.search.v1", { query: "ring" });
  expect(search?.label).toBe("No PDF is open, so there is nothing to search");
  expect(strip()?.getAttribute("data-refused")).toBe("true");
  await act(async () => { search?.end(); });
  expect(strip()).toBeNull();
  expect(await ask("reader.info.v1")).toBeNull();
  expect(strip()).toBeNull();
});

it("over an open PDF, draws a go to and a search from what the view holds, moving, reading and saving nothing", async () => {
  await open("papers/ring.pdf");
  const reads = fx.reads, calls = fx.calls.length, sets = fx.sets;
  stub.scrollToPage.mockClear();
  const go = await ask("reader.goto.v1", { page: 4 });
  expect(go?.label).toBe("Would go to page 4 of 5, from page 1");
  expect(strip()?.textContent).toContain("Would go to page 4 of 5. Nothing has run yet.");
  expect(strip()?.textContent).toContain("It starts: “Section 4 on ring buffers");
  expect(strip()?.textContent).not.toContain("papers/");
  const found = await ask("reader.search.v1", { query: "Ring Buffers" });
  expect(found?.label).toBe("5 matches for “Ring Buffers” on 5 pages");
  expect([...host.querySelectorAll(".bar-dry-hits li")].map((li) => li.querySelector(".bar-dry-page")?.textContent)).toEqual(["Page 1", "Page 2", "Page 3"]);
  // A new ask replaces the drawing, and the old one's end does not take the new one away.
  await act(async () => { go?.end(); });
  expect(strip()?.textContent).toContain("5 matches");
  await act(async () => { found?.end(); });
  expect(strip()).toBeNull();
  await flush();
  expect(host.querySelector<HTMLInputElement>('input[aria-label="Page, of 5"]')?.value).toBe("1");
  expect(stub.scrollToPage).not.toHaveBeenCalled();
  expect(fx.reads).toBe(reads);
  expect(fx.calls.length).toBe(calls);
  expect(fx.sets).toBe(sets);
});

it("draws a switch of view without switching it", async () => {
  await open("papers/ring.pdf");
  const r = await ask("reader.reflow.toggle.v1");
  expect(r?.label).toBe("Would switch to the reading view, text only");
  expect(host.querySelector(".reader")?.getAttribute("data-view")).toBe("page");
  await act(async () => { r?.end(); });
  await flush();
  expect(host.querySelector(".reader")?.getAttribute("data-view")).toBe("page");
  expect(fx.calls.some((c) => c.id === "reader.prefs.save.v1")).toBe(false);
});
