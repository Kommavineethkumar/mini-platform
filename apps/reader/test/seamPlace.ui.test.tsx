// @vitest-environment happy-dom
// Living seams in the Reader, end to end in the view: a copy out of a workspace PDF names the PDF by a session id and the
// page the selection starts on (`mini.seam.place`, ids and numbers only), and the seam ledger's "Go to where it came from",
// which hands that place back as `view.params`, opens that PDF at that page in this pane. An id from another workspace or
// one this frame never made opens nothing and says so; a PDF picked from the computer names no place.
import type { PdfDocument } from "../src/pdf";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { parseSeamPlace } from "@mini/types/seam";
import { App } from "../src/App";
import { SEAM_CITE, SEAM_GONE } from "../src/seams";
import type { PageScrollerHandle, PageScrollerProps } from "../src/view/PageScroller";
import { synthPdf } from "./synth-pdf";

const fx = vi.hoisted(() => ({
  listeners: new Map<string, (data: never) => void>(),
  disk: new Map<string, { bytes: Uint8Array; mtime: number }>(),
  toasts: [] as string[],
  titles: [] as [string, string | undefined][],
  where: null as null | (() => unknown),
  handlers: new Map<string, (input: unknown) => unknown>(),
}));
const stub = vi.hoisted(() => ({ scrollToPage: vi.fn() }));
vi.mock("@mini/sdk", () => {
  const strip = (p: string) => p.replace(/^\$\{workspace\}\//, "");
  return {
    mini: {
      context: { workspace: "ws-a" }, theme: "light", view: { params: {}, slot: "pane" },
      on: (name: string, cb: (data: never) => void) => { fx.listeners.set(name, cb); return () => { fx.listeners.delete(name); }; },
      handle: (name: string, fn: (input: unknown) => unknown) => { fx.handlers.set(name, fn); return () => { if (fx.handlers.get(name) === fn) fx.handlers.delete(name); }; },
      ui: { setTitle: (t: string, sub?: string) => { fx.titles.push([t, sub]); }, toast: (t: string) => { fx.toasts.push(t); } },
      intents: { initial: () => null, send: async () => ({ ok: true }) },
      typed: () => ({ call: async (id: string) => (id === "reader.library.list.v1" ? { documents: [] } : id === "reader.prefs.get.v1" ? { prefs: {} } : {}) }),
      fs: {
        stat: async (p: string) => {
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
      kv: { get: async () => undefined, set: async () => {} },
      sidebar: { set: async () => 0, on: () => () => {} },
      seam: { place: (fn: () => unknown) => { fx.where = fn; return () => { if (fx.where === fn) fx.where = null; }; } },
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

const page = (n: number) => ({ lines: [`Section ${n} of the paper, with words of its own for page ${n}.`] });
const host = document.createElement("div");
const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("expected a value"); return x; };
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const params = async (args: unknown) => { await act(async () => { must(fx.listeners.get("command"))({ name: "view.params", args } as never); }); };
async function open(path: string) {
  await params({ path });
  await vi.waitFor(() => expect(host.querySelector(".reader")?.getAttribute("data-status")).toBe("ready"), { timeout: 10_000 });
  await flush();
}
const lastTitle = () => must(fx.titles.at(-1));
/** Select words drawn on page `n` of the page view, as a person would before copying. */
function selectOnPage(n: number) {
  const pages = must(host.querySelector(".pages"));
  const el = document.createElement("div");
  el.className = "page"; el.dataset.page = String(n); el.textContent = `Section ${n} of the paper`;
  pages.append(el);
  const range = document.createRange();
  range.setStart(must(el.firstChild), 0); range.setEnd(must(el.firstChild), 7);
  const sel = must(window.getSelection());
  sel.removeAllRanges(); sel.addRange(range);
}

beforeAll(async () => {
  const { openPdf } = await import("../src/pdf");
  await (await openPdf(synthPdf([{ lines: ["Warm-up."] }]))).destroy();
}, 30_000);
beforeEach(async () => {
  fx.toasts.length = 0; fx.titles.length = 0; fx.disk.clear(); stub.scrollToPage.mockClear();
  (mini as { context: unknown }).context = { workspace: "ws-a" };
  fx.disk.set("papers/paper.pdf", { bytes: synthPdf([page(1), page(2), page(3), page(4), page(5)]), mtime: 1000 });
  fx.disk.set("other.pdf", { bytes: synthPdf(2), mtime: 1000 });
  document.body.append(host);
  await act(async () => { render(<App />, host); });
  await flush();
});
afterEach(async () => { await act(async () => { render(null, host); }); host.remove(); fx.listeners.clear(); window.getSelection()?.removeAllRanges(); });

it("names the PDF by an id and the page the selection starts on, never the words or the path", async () => {
  expect(must(fx.where)()).toBeNull(); // nothing open yet
  await open("papers/paper.pdf");
  selectOnPage(3);
  const place = must(fx.where)() as Record<string, unknown>;
  expect(place).toEqual({ docRef: expect.stringMatching(/^d-[a-z0-9]{8,32}$/), page: 3 });
  expect(parseSeamPlace(place)).toEqual(place);
  expect(JSON.stringify(place)).not.toMatch(/paper|Section/);
  // With nothing selected (a drag of something else) the place is the page in front.
  window.getSelection()?.removeAllRanges();
  expect(must(fx.where)()).toEqual({ docRef: place.docRef, page: 1 });
});

it("Go to where it came from opens that PDF at that page in this pane", async () => {
  await open("papers/paper.pdf");
  selectOnPage(4);
  const place = must(fx.where)();
  await open("other.pdf");
  expect(lastTitle()[1]).toContain("of 2");
  stub.scrollToPage.mockClear();
  await params(place);
  await vi.waitFor(() => expect(lastTitle()[1]).toBe("Reader · Page 4 of 5"), { timeout: 10_000 });
  expect(stub.scrollToPage).toHaveBeenLastCalledWith(4);
  expect(fx.toasts).toEqual([]);
});

it("an id from another workspace, or one this frame never made, opens nothing and says so", async () => {
  await open("papers/paper.pdf");
  selectOnPage(2);
  const place = must(fx.where)();
  await open("other.pdf");
  (mini as { context: unknown }).context = { workspace: "ws-b" };
  await params(place);
  await flush();
  expect(fx.toasts).toEqual([SEAM_GONE]);
  expect(lastTitle()[1]).toContain("of 2"); // still the other PDF
  await params({ docRef: "d-0123456789ab", page: 2 });
  await flush();
  expect(fx.toasts).toEqual([SEAM_GONE, SEAM_GONE]);
});

it("a PDF picked from the computer names no place", async () => {
  const input = must(host.querySelector<HTMLInputElement>('input[type="file"]'));
  const file = new File([synthPdf(2) as BlobPart], "picked.pdf", { type: "application/pdf" });
  Object.defineProperty(input, "files", { configurable: true, value: [file] });
  await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
  await vi.waitFor(() => expect(host.querySelector(".reader")?.getAttribute("data-status")).toBe("ready"), { timeout: 10_000 });
  selectOnPage(1);
  expect(must(fx.where)()).toBeNull();
});

it("names the paper and the page a quote comes from when the shell asks, only for the PDF open here (round seventy-two)", async () => {
  await open("papers/paper.pdf");
  selectOnPage(3);
  const place = must(fx.where)();
  const cite = must(fx.handlers.get(SEAM_CITE));
  const got = cite({ place }) as { ok: boolean; title?: string };
  expect(got.ok).toBe(true);
  expect(got.title).toMatch(/^\S.*, p\. 3$/);
  expect(got.title?.length).toBeLessThanOrEqual(120);
  // Asking changes nothing in the view.
  expect(lastTitle()[1]).toContain("of 5");
  // Another PDF in front: the title and labels would be the wrong paper's, so it says why instead.
  await open("other.pdf");
  expect(cite({ place })).toEqual({ ok: false, reason: "That PDF is not open in this pane now." });
  expect(cite({ place: { docRef: "d-0123456789ab", page: 1 } })).toEqual({ ok: false, reason: "The Reader no longer knows which PDF that came from." });
  expect(cite({})).toEqual({ ok: false, reason: "That is not a place in the Reader." });
  expect(fx.toasts).toEqual([]);
});
