// @vitest-environment happy-dom
// Review notes on the page (Labs) in the real Reader: marks in the pages and in the reading view, from a mark to its
// comment and back. The page scroller is a stand-in that draws one page's text; its own layout has browser tests.
import { createHash } from "node:crypto";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import type { PdfDocument } from "../src/pdf";
import type { Note, RevisionPages, ReviewView } from "../src/review";
import type { PageScrollerProps } from "../src/view/PageScroller";
import { synthPdf } from "./synth-pdf";

const must = <T,>(v: T | undefined | null, what = "value"): T => {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
};
const fx = vi.hoisted(() => ({
  context: { account: "acct", workspace: "acct/ws", org: "org", project: "prj" } as Record<string, string>,
  settings: {} as Record<string, unknown>,
  request: vi.fn(), fresh: vi.fn(), showMark: vi.fn(),
  on: new Map<string, (data: unknown) => void>(),
}));
vi.mock("@mini/sdk", async (load) => ({
  MiniApiError: (await load<typeof import("@mini/sdk")>()).MiniApiError,
  mini: {
    context: fx.context, theme: "light", view: { params: {}, slot: "full-page" }, get settings() { return fx.settings; },
    on: (name: string, cb: (data: unknown) => void) => { fx.on.set(name, cb); return () => { fx.on.delete(name); }; },
    handle: () => () => {}, ui: { setTitle: () => {}, toast: () => {} },
    portal: { request: fx.request }, request: fx.fresh, intents: { initial: () => null },
    typed: () => ({ call: () => new Promise(() => {}) }),
  },
}));
const LINES = ["The launch is on Monday.", "The budget is agreed.", "Ravi signs the contract."];
vi.mock("../src/view/PageScroller", async () => {
  const { useLayoutEffect, useRef, useState } = await import("preact/hooks");
  return { PageScroller: ({ overDrawn, handle }: PageScrollerProps) => {
    const page = useRef<HTMLDivElement>(null);
    const [text, setText] = useState<{ items: { strs: string[]; eol: boolean[] }; divs: HTMLElement[] } | null>(null);
    useLayoutEffect(() => {
      handle({ scrollToPage: () => {}, showMark: fx.showMark });
      setText({ items: { strs: LINES, eol: LINES.map(() => true) }, divs: [...must(page.current).querySelectorAll<HTMLElement>("span[data-line]")] });
      return () => handle(null);
    }, []);
    return <div class="pages"><div class="page" data-page="1" ref={page}>
      {LINES.map((l) => <span key={l} data-line="">{l}</span>)}
      {overDrawn?.({ page: 1, height: 800, el: () => page.current, text, textless: false })}
    </div></div>;
  } };
});
vi.mock("../src/pdf", async (load) => {
  const actual = await load<typeof import("../src/pdf")>();
  const [{ pathToFileURL }, { resolve }, vendor] = await Promise.all([import("node:url"), import("node:path"), import("../vendor/pdfjs/pdf.min.mjs")]);
  const pdf = vendor as unknown as { getDocument(o: Record<string, unknown>): { promise: Promise<PdfDocument> }; GlobalWorkerOptions: { workerSrc: string } };
  pdf.GlobalWorkerOptions.workerSrc = pathToFileURL(resolve(import.meta.dirname, "../vendor/pdfjs/pdf.worker.min.mjs")).href;
  return { ...actual, openPdf: (bytes: Uint8Array) => pdf.getDocument({ data: bytes.slice(), isEvalSupported: false, useSystemFonts: false, verbosity: 0, useWorkerFetch: false, disableFontFace: true }).promise };
});

const bytes = synthPdf([{ lines: LINES }, { lines: ["The second page."] }]);
const hash = createHash("sha256").update(bytes).digest("hex");
const blob: RevisionPages = {
  revision: { revision: 1, fileName: "plan.pdf", sha256: hash, bytes: bytes.byteLength, pages: 2, textPages: 2, readable: true, createdAt: 0, createdBy: { id: "ravi", name: "Ravi" } },
  pages: [{ page: 1, text: LINES.join(" "), hasText: true }, { page: 2, text: "The second page.", hasText: true }], textLayer: true, pdf: Buffer.from(bytes).toString("base64"),
};
const note = (id: string, by: string, quote: string | null, page = 1): Note => ({
  id, revision: 1, contentHash: hash, body: `${id} says`, author: { id: by, name: by }, createdAt: 1, outdated: false,
  anchor: { kind: quote ? "passage" : "page", page, quote, prefix: null, suffix: null }, onLatest: { revision: 1, state: "current", pages: [page] },
  cites: { revision: 1, contentHash: hash, page, quote, text: `Revision 1, page ${page}` }, reference: { reviewId: "review", revision: 1, page, ...(quote ? { quote } : {}) }, replies: [],
});
const portal: ReviewView = {
  review: { id: "review", title: "Plan", orgId: "org", workspaceId: "ws", projectId: "prj", latestRevision: 1, canRevise: false }, revisions: [blob.revision],
  comments: [note("contract", "Asha", "signs the contract"), note("budget", "Asha", "budget is agreed"), note("budget2", "Ravi", "budget is agreed"), note("lost", "Ravi", "words that are gone")],
};
const host = document.createElement("div");
beforeAll(async () => {
  await Promise.all([import("../src/ReviewPanel"), import("../src/reviewMarks/PageMarks")]);
  const { openPdf } = await import("../src/pdf");
  await (await openPdf(synthPdf([{ lines: ["Warm-up."] }]))).destroy();
}, 30_000);
beforeEach(() => {
  document.body.append(host);
  fx.settings = { labsReviewMarks: true };
  fx.showMark.mockClear();
  fx.request.mockReset().mockImplementation(async (_a: string, _m: string, path: string) => (path.includes("?pdf=1") ? blob : portal));
  // Lines 20 px high from 100 px down, in a page of 400 by 800.
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) { return this.classList.contains("page") ? new DOMRect(0, 0, 400, 800) : new DOMRect(0, 0, 0, 0); });
  vi.spyOn(Range.prototype, "getClientRects").mockImplementation(function (this: Range) {
    const line = LINES.indexOf(this.startContainer.textContent ?? "");
    return [new DOMRect(40 + this.startOffset * 5, 100 + line * 20, (this.endOffset - this.startOffset) * 5, 16)] as unknown as DOMRectList;
  });
});
afterEach(async () => { await act(async () => { render(null, host); }); host.remove(); fx.on.clear(); vi.restoreAllMocks(); });

async function open() {
  await act(async () => { render(<App />, host); });
  await act(async () => { must(fx.on.get("command"))({ name: "view.params", args: { review: { reviewId: "review", revision: 1, page: 1 } } }); });
  await vi.waitFor(() => expect(host.querySelector(".rev-line")).not.toBeNull(), { timeout: 8000 });
}
const markers = (within = ".stage") => [...host.querySelectorAll<HTMLButtonElement>(`${within} button.note-marker`)];
const press = (el: Element | null | undefined) => act(async () => { must(el as HTMLElement).click(); });
const LOST = "Mark 1, comment from Ravi on page 1", BUDGET = "Mark 2, 2 comments from Asha and Ravi: “budget is agreed”", CONTRACT = "Mark 3, comment from Asha: “signs the contract”";

it("marks nothing until its switch is on, and follows the switch", async () => {
  fx.settings = {};
  await open();
  expect(markers()).toEqual([]);
  expect(host.querySelector(".note-marker")).toBeNull();
  await act(async () => { fx.on.get("settings")?.({ labsReviewMarks: true }); });
  await vi.waitFor(() => expect(markers()).toHaveLength(3));
});

it("underlines passages on the page and puts one marker for each, in reading order", async () => {
  await open();
  await vi.waitFor(() => expect(markers().map((m) => m.getAttribute("aria-label"))).toEqual([LOST, BUDGET, CONTRACT]));
  expect(markers().map((m) => m.textContent)).toEqual(["1", "2×2", "3"]);
  // Two passages, a line each. The one that cannot be found has its marker at the top, and no line.
  expect([...host.querySelectorAll<HTMLElement>(".note-line")].map((l) => l.style.top)).toEqual(["15%", "17.5%"]);
  expect(markers().map((m) => m.style.top)).toEqual(["6px", "120px", "144px"]);
  expect(host.querySelector(".note-line")?.getAttribute("aria-hidden")).toBe("true");
});

it("opens the comment from its marker, or a click on its words, also when the panel is closed", async () => {
  await open();
  await vi.waitFor(() => expect(markers()).toHaveLength(3));
  await press(markers()[2]);
  const row = () => document.activeElement?.closest("li")?.getAttribute("data-note");
  expect(row()).toBe("contract");
  expect(host.querySelectorAll("li[data-shown]")).toHaveLength(1);
  expect(must(markers()[2]).hasAttribute("data-current")).toBe(true);
  await press(host.querySelector('button[aria-label="Close review"]'));
  expect(host.querySelector(".side.review")).toBeNull();
  // On the budget line, 60 px in.
  await act(async () => { must(host.querySelector(".page span")).dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 90, clientY: 125 })); });
  await vi.waitFor(() => expect(row()).toBe("budget"));
  expect(host.querySelectorAll("li[data-shown]")).toHaveLength(2); // both comments on that passage
  // A click elsewhere on the page changes nothing.
  await act(async () => { must(host.querySelector(".page span")).dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 90, clientY: 500 })); });
  expect(row()).toBe("budget");
});

it("shows a comment's mark when the comment is chosen, by the number they share", async () => {
  await open();
  await vi.waitFor(() => expect(markers()).toHaveLength(3));
  const go = must(host.querySelector('button[aria-label="Go to Revision 1, page 1, mark 3"]'));
  expect(go.querySelector(".note-marker")?.textContent).toBe("3");
  await press(go);
  expect(fx.showMark).toHaveBeenLastCalledWith(1, "note");
  expect(host.querySelector(".note-marks [data-current] .note-line")).not.toBeNull();
  expect(markers().map((m) => m.hasAttribute("data-current"))).toEqual([false, false, true]);
});

it("marks the reading view: words underlined, markers before their paragraph", async () => {
  await open();
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "r", bubbles: true, cancelable: true })); });
  await vi.waitFor(() => expect(host.querySelector(".reflow")).not.toBeNull(), { timeout: 8000 });
  await vi.waitFor(() => expect(markers(".reflow").map((m) => m.getAttribute("aria-label"))).toEqual([LOST, BUDGET, CONTRACT]));
  expect([...host.querySelectorAll(".note-words")].map((w) => w.textContent)).toEqual(["budget is agreed", "signs the contract"]);
  const text = [...host.querySelectorAll(".reflow [data-block-id]")].map((b) => b.textContent).join(" ");
  for (const line of LINES) expect(text).toContain(line); // not a word is lost
  await press(markers(".reflow")[1]);
  expect(host.querySelector(".note-words[data-current]")?.textContent).toBe("budget is agreed");
  expect(document.activeElement?.closest("li")?.getAttribute("data-note")).toBe("budget");
  expect(fx.showMark).not.toHaveBeenCalled();
});

it("draws hostile words as words", async () => {
  fx.request.mockImplementation(async (_a: string, _m: string, path: string) => (path.includes("?pdf=1") ? blob : { ...portal, comments: [note("x", "<img src=x>\u202e", null), { ...note("y", "Eve", null), anchor: { kind: "passage", page: 1e9, quote: 4 } }] }));
  await open();
  await vi.waitFor(() => expect(markers().map((m) => m.title)).toEqual(["Mark 1, comment from <img src=x> on page 1"]));
  expect(host.querySelector("img")).toBeNull();
});
