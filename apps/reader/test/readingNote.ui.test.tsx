// @vitest-environment happy-dom
// "Take notes beside this" in the Reader: the note a PDF has is named to Mini's card for words selected on its pages only, the
// press hands over the words with the page they are on, and a PDF with no path is never offered (src/notebook).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const sdk = vi.hoisted(() => ({ workspace: "w", from: null as null | ((s: { editable: boolean }) => unknown), handlers: new Map<string, () => Promise<unknown>>(), call: vi.fn(), ui: { openView: vi.fn(), toast: vi.fn(), toastError: vi.fn() } }));
vi.mock("@mini/sdk", async (real) => ({
  ...(await real<typeof import("@mini/sdk")>()),
  mini: { get context() { return { workspace: sdk.workspace }; }, call: sdk.call, on: () => () => {}, handle: (n: string, fn: () => Promise<unknown>) => { sdk.handlers.set(n, fn); return () => {}; }, ui: { ...sdk.ui, selectionFrom: (fn: typeof sdk.from) => { sdk.from = fn; return () => { sdk.from = null; }; } } },
}));
import { SELECTION_ADD } from "@mini/sdk";
import { paragraphsOf, readingFor, useReadingNote, type Chosen, type ReadingDoc, type ReadingNoteRows } from "../src/notebook/useReadingNote";

let rows: ReadingNoteRows = {}, chosen: Chosen | null = null, menu = false;
function Probe({ doc }: { doc: ReadingDoc }) { rows = useReadingNote(doc, () => chosen, menu); return null; }
const host = document.createElement("div");
const mount = async (doc: ReadingDoc) => { await act(async () => { render(<Probe doc={doc} />, host); }); await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); };
const DOC = { path: "papers/tides.pdf", title: "Tides", page: 1, web: "https://h.org/tides.pdf" };
beforeEach(() => {
  vi.clearAllMocks(); chosen = null; menu = false;
  sdk.call.mockImplementation(async (a: string, i: { key?: string }) => (a === "notes.beside.find.v1" ? { keys: ["document:papers/tides.pdf"], ...(i.key ? { note: { id: "n1", title: "Harbour", team: "Design" } } : {}) } : { status: "added", note: { id: "n1", title: "Harbour" } }));
});
afterEach(() => { act(() => render(null, host)); });

it("names the note, and that it is shared, for words of the PDF and nothing else", async () => {
  await mount(DOC);
  expect(sdk.from?.({ editable: false })).toBeNull();
  // Opening a PDF, or selecting something else in the Reader, tells Notes nothing.
  expect(sdk.call).not.toHaveBeenCalled();
  chosen = { text: "6.4 metres", from: 2 };
  // The first selection asks, and is told again once the answer is here.
  const again = vi.fn(); document.addEventListener("selectionchange", again);
  expect(sdk.from?.({ editable: false })).toBeNull();
  await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
  expect(again).toHaveBeenCalledOnce();
  document.removeEventListener("selectionchange", again);
  expect(sdk.from?.({ editable: false })).toEqual({ addTo: { name: "Harbour", shared: true } });
  expect(sdk.from?.({ editable: true })).toBeNull();
  expect(rows.add?.words).toBe("Add to “Harbour” (shared)");
});
it("asks for a menu that is open on selected words", async () => {
  menu = true; await mount(DOC);
  expect(rows.add?.words).toBe("Add to “Harbour” (shared)");
});
it("says nothing in another workspace of what was chosen in the last one", async () => {
  menu = true; await mount(DOC);
  expect(rows.add).toBeDefined();
  sdk.workspace = "other"; sdk.call.mockResolvedValue({ keys: [] }); menu = false;
  await mount(DOC);
  expect(rows.add).toBeUndefined();
});
it("hands over the selected words in paragraphs, with the page they are on", async () => {
  await mount(DOC);
  expect(await sdk.handlers.get(SELECTION_ADD)?.()).toEqual({ ok: false });
  chosen = { text: "The spring tide\nwas high.\n\nThen it\nfell.", from: 2 };
  expect(await sdk.handlers.get(SELECTION_ADD)?.()).toEqual({ ok: true });
  expect(sdk.call).toHaveBeenLastCalledWith("notes.beside.add.v1", { reading: { path: "papers/tides.pdf", page: 2, title: "Tides", web: "https://h.org/tides.pdf" }, text: "The spring tide was high.\n\nThen it fell." });
  expect(paragraphsOf(" \n\n ")).toBe("");
});
it("opens the note beside the PDF, and offers nothing for one picked from the computer", async () => {
  await mount(DOC);
  rows.open?.();
  expect(sdk.ui.openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.notes", view: "beside", slot: "pane", params: { path: "papers/tides.pdf", page: 1, web: "https://h.org/tides.pdf", title: "Tides", at: expect.any(Number) } });
  sdk.call.mockClear();
  act(() => render(null, host));
  chosen = { text: "x", from: 1 };
  await mount({ ...DOC, path: "" });
  expect(rows).toEqual({});
  expect(sdk.from?.({ editable: false })).toBeNull();
  expect(sdk.call).not.toHaveBeenCalled();
  expect(readingFor({ ...DOC, path: "" })).toBeNull();
});
