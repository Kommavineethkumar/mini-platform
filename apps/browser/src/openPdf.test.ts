// "Open in Reader" for a PDF in a tab or behind a link: when it shows, what crosses, and the cases that must be refused.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
import { isPdfAddress, mayBePdf } from "./core/pdfPage";

const pages = signal<Record<string, unknown>>({});
const tabs = signal<{ activeId: string; tabs: Record<string, unknown>[] }>({ activeId: "a", tabs: [] });
const list = vi.fn<() => Promise<unknown>>(), openView = vi.fn(), quietToast = vi.fn(), evalIn = vi.fn<(id: string, script: string) => Promise<unknown>>();
const context = { workspace: "w" };
const blockFor = vi.fn<(url: string) => unknown>(() => null);
vi.mock("./pages", () => ({ pages, evalIn }));
vi.mock("./state", () => ({ tabs }));
vi.mock("./live", () => ({ quietToast }));
vi.mock("./orgPolicy", () => ({ blockFor }));
vi.mock("./mini", () => ({ mini: { context, actions: { list }, ui: { openView }, on: () => () => {} }, isVisible: () => true }));
vi.mock("./recipeThis", () => ({ recipesFor: vi.fn() }));
const P = await import("./openPdf");

const PDF = "https://example.org/papers/tides.pdf";
const tab = (over = {}) => ({ id: "a", url: PDF, title: "tides.pdf", private: false, agent: false, ...over });
const show = (over = {}) => { const t = tab(over); tabs.value = { activeId: "a", tabs: [t] }; return t; };
beforeEach(async () => {
  P.resetOpenPdf();
  context.workspace = "w";
  pages.value = { a: { wvId: "wv", loading: false, loadCompletion: 1 } };
  list.mockReset().mockResolvedValue([{ id: "reader.library.list.v1", appId: "dev.mini.reader" }]);
  openView.mockReset(); quietToast.mockReset(); evalIn.mockReset().mockResolvedValue("application/pdf"); blockFor.mockReset().mockReturnValue(null);
  show();
  await P.lookForReader(0);
});

describe("an address that is a PDF", () => {
  it("is told from a page about a file", () => {
    for (const u of [PDF, "http://a.example/x.PDF?v=2#page=3", "https://arxiv.org/pdf/2301.00001", "https://a.example/50%.pdf"]) expect(isPdfAddress(u), u).toBe(true);
    for (const u of [undefined, "", "a.pdf", "file:///a.pdf", "https://a.example/pdf-tools", "https://arxiv.org/abs/2301.00001", "https://github.com/o/r/blob/main/a.pdf", "https://en.wikipedia.org/wiki/File:A.pdf", "https://a.example/?f=a.pdf"]) expect(isPdfAddress(u), String(u)).toBe(false);
    expect(mayBePdf("https://a.example/download?f=a.pdf")).toBe(true);
  });
});

describe("a tab that shows a PDF", () => {
  it("offers Reader, hands over its address and the tab, and then keeps quiet about it", () => {
    const t = show();
    expect(P.pdfNoteFor(t)).toBe(PDF);
    P.openPdfInReader("a");
    expect(openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.reader", view: "main", slot: "pane", params: { web: { url: PDF, at: expect.any(Number) }, kinFrom: "a" } });
    expect(P.pdfNoteFor(t)).toBeNull();
    expect(P.pdfInTab(t)).toBe(PDF);
  });

  it("goes by what the page says it is, when it says", async () => {
    const t = show({ url: "https://a.example/download/pdf?id=4" });
    expect(P.pdfInTab(t)).toBeNull();
    const stop = P.startOpenPdf();
    await vi.waitFor(() => { expect(P.pdfInTab(t)).toBe(t.url); });
    evalIn.mockResolvedValue("text/html");
    const page = show();
    await vi.waitFor(() => { expect(P.pdfInTab(page)).toBeNull(); });
    stop();
  });

  it("asks no page whose address has nothing of a PDF in it", async () => {
    show({ url: "https://a.example/" });
    const stop = P.startOpenPdf();
    await new Promise((r) => setTimeout(r, 5));
    expect(evalIn).not.toHaveBeenCalled();
    stop();
  });

  it("is never offered or handed over from a private tab, and nothing of the page is asked", async () => {
    const t = show({ private: true });
    const stop = P.startOpenPdf();
    await new Promise((r) => setTimeout(r, 5));
    expect([P.pdfInTab(t), P.pdfNoteFor(t), P.pdfInLink(t, PDF)]).toEqual([null, null, null]);
    P.openPdfInReader("a");
    P.openPdfInReader("a", "https://b.example/b.pdf");
    expect(openView).not.toHaveBeenCalled();
    expect(evalIn).not.toHaveBeenCalled();
    expect(quietToast).toHaveBeenCalledWith("Private pages are not shared with other apps.");
    stop();
  });

  it("is not offered in an agent's tab, without Reader, or before the list is of this workspace", async () => {
    expect(P.pdfInTab(show({ agent: true }))).toBeNull();
    P.openPdfInReader("a");
    expect(openView).not.toHaveBeenCalled();
    const t = show();
    context.workspace = "other";
    expect(P.pdfInTab(t)).toBeNull();
    list.mockResolvedValue([{ id: "x", appId: "dev.mini.notes" }]);
    await P.lookForReader(0);
    expect(P.pdfInTab(t)).toBeNull();
    expect(P.pdfInLink(t, PDF)).toBeNull();
  });

  it("hands over nothing the organisation does not allow", () => {
    blockFor.mockReturnValue({ title: "example.org is blocked", text: "Your organisation doesn't allow this site in the Browser." });
    P.openPdfInReader("a");
    expect(openView).not.toHaveBeenCalled();
    expect(quietToast).toHaveBeenCalledWith("example.org is blocked. Your organisation doesn't allow this site in the Browser.");
  });
});

it("a link hands over the link's address, and only a PDF's is offered", () => {
  const t = show({ url: "https://example.org/papers" });
  expect(P.pdfInLink(t, PDF)).toBe(PDF);
  expect(P.pdfInLink(t, "https://example.org/about")).toBeNull();
  P.openPdfInReader("a", PDF);
  expect(openView.mock.calls[0]?.[0].params.web.url).toBe(PDF);
});
