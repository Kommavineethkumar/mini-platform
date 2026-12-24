// @vitest-environment happy-dom
// The note as a file, from the editor's More menu: export as Markdown or as a web page, import Markdown files and see what
// was skipped. The picker is also a row of the empty editor's menu, for a library with no note to open.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { ImportFile, ImportReport } from "../src/portable";

const NOTE = { id: "n_1", text: "# Plan\nsaved text #work", title: "Plan", pinned: false, kind: "note", createdAt: Date.UTC(2026, 0, 2), updatedAt: Date.UTC(2026, 0, 3) };
const apiMocks = vi.hoisted(() => ({
  list: vi.fn(async () => [] as unknown[]), search: vi.fn(async () => []), create: vi.fn(), update: vi.fn(), remove: vi.fn(),
  revisions: vi.fn(async () => [] as unknown[]), restoreRevision: vi.fn(),
  importFiles: vi.fn(async (_files: ImportFile[], _duplicates?: "keep", _ws?: string): Promise<ImportReport> => ({ imported: [], skipped: [] })),
}));
const sdk = vi.hoisted(() => ({ toast: vi.fn(async () => {}), toastError: vi.fn(), params: { noteId: "n_1" } as Record<string, string> }));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view: { get params() { return sdk.params; }, slot: "pane" },
    on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {} },
    ui: { setTitle: vi.fn(), toast: sdk.toast, toastError: sdk.toastError, openView: vi.fn() },
  },
}));
import { App } from "../src/App";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
afterEach(() => { render(null, host); vi.clearAllMocks(); vi.restoreAllMocks(); sdk.params = { noteId: "n_1" }; });
const tick = async (n = 6) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
async function mount(notes: unknown[] = [NOTE]) { apiMocks.list.mockResolvedValue(notes); await act(async () => { render(<App />, host); }); await tick(); }
const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("missing"); return x; };
const more = () => must(host.querySelector<HTMLButtonElement>('.editor .bar [aria-label="More"]'));
const menuRow = (menu: string, name: string) => [...document.querySelectorAll<HTMLButtonElement>(`[role="menu"][aria-label="${menu}"] [role="menuitem"]`)].find((b) => b.querySelector(".t")?.firstChild?.textContent === name);
const press = async (el: HTMLElement) => { await act(async () => { el.click(); }); await tick(); };
/** The menu with the rows "More…" keeps, when it is long enough to have one. */
const openMore = async () => { await press(more()); const rest = menuRow("More", "More…"); if (rest) await press(rest); };
const pickRow = async (name: string) => { await openMore(); await press(must(menuRow("More", name))); };
const picker = () => must(host.querySelector<HTMLInputElement>('input[type="file"][data-notes-import]'));
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"], [role="alertdialog"]');
const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === name);

/** What the frame's downloads were handed. */
function downloads() {
  const got: { name: string; type: string; text: Promise<string> }[] = [];
  let last: Blob | undefined;
  vi.spyOn(URL, "createObjectURL").mockImplementation((b) => { last = b as Blob; return "blob:notes-test"; });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { if (last) got.push({ name: this.download, type: last.type, text: last.text() }); });
  return got;
}

const enc = new TextEncoder();
const file = (name: string, text: string) => { const bytes = enc.encode(text); return { name, size: bytes.byteLength, arrayBuffer: vi.fn(async () => bytes.buffer as ArrayBuffer) }; };
/** The person picked these in the file picker. */
async function pick(files: unknown[]) {
  const el = picker();
  Object.defineProperty(el, "files", { configurable: true, value: files });
  await act(async () => { el.dispatchEvent(new Event("change", { bubbles: true })); });
  await tick(10);
}

describe("exporting the open note from More", () => {
  it("Export as Markdown saves the text on screen as a file named after the note, with its title and tags", async () => {
    const got = downloads();
    await mount();
    await pickRow("Export as Markdown");
    expect(got.map((d) => [d.name, d.type])).toEqual([["Plan.md", "text/markdown;charset=utf-8"]]);
    expect(await got[0]?.text).toBe('---\ntitle: "Plan"\ntags: [work]\ncreated: 2026-01-02T00:00:00.000Z\nupdated: 2026-01-03T00:00:00.000Z\n---\n\n# Plan\nsaved text #work\n');
    expect(sdk.toast).toHaveBeenCalledWith("Saving as Plan.md");
  });

  it("Export as web page saves one HTML file with the note's text escaped", async () => {
    const got = downloads();
    await mount([{ ...NOTE, text: "# Plan <script>x()</script>\n<b>bold</b>", title: "Plan <script>x()</script>" }]);
    await pickRow("Export as web page");
    expect(got.map((d) => [d.name, d.type])).toEqual([["Plan scriptx()script.html", "text/html;charset=utf-8"]]);
    const html = await got[0]?.text;
    expect(html).toContain("<h1>Plan &lt;script&gt;x()&lt;/script&gt;</h1>");
    expect(html).toContain("<p>&lt;b&gt;bold&lt;/b&gt;</p>");
    expect(html).not.toMatch(/<script|<b>/);
    expect(sdk.toast).toHaveBeenCalledWith("Saving as Plan scriptx()script.html");
  });

  it("Export as slides saves each heading as a slide, and is offered only for a note with sections or a table", async () => {
    const got = downloads();
    await mount();
    await press(more());
    expect(menuRow("More", "Export as slides")).toBeUndefined();
    await act(async () => { render(null, host); });
    await mount([{ ...NOTE, text: "# Plan\n\nWhat we do.\n\n## First\n\n- one <b>\n\n## Then\n\nmore", title: "Plan" }]);
    await pickRow("Export as slides");
    await vi.waitFor(() => expect(got).toHaveLength(1));
    expect(got[0]?.name).toBe("Plan.pptx");
    const file = await got[0]?.text;
    for (const part of ["ppt/slides/slide3.xml", "<a:t>First</a:t>", "<a:t>one &lt;b&gt;</a:t>"]) expect(file).toContain(part);
    expect(file).not.toContain("ppt/slides/slide4.xml");
    expect(sdk.toast).toHaveBeenCalledWith("Saving as Plan.pptx");
  });

  it("says so when this frame cannot save a file, and points at the copy", async () => {
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => { throw new Error("refused"); });
    await mount();
    await pickRow("Export as Markdown");
    expect(sdk.toast).not.toHaveBeenCalled();
    expect(sdk.toastError).toHaveBeenCalledWith("Could not save a file here. Use Copy as Markdown instead.");
  });
});

describe("importing Markdown files from More", () => {
  it("opens a picker for several .md files", async () => {
    await mount();
    const el = picker();
    expect([el.multiple, el.accept, el.hidden]).toEqual([true, ".md,.markdown,text/markdown", true]);
    const opened = vi.spyOn(el, "click").mockImplementation(() => {});
    await pickRow("Import Markdown files…");
    expect(opened).toHaveBeenCalledTimes(1);
    expect(menuRow("More", "Import Markdown files…")).toBeUndefined();
  });

  it("imports the picked files in this workspace, shows them in the list and says how many", async () => {
    await mount();
    const made = { ...NOTE, id: "n_2", text: "# Brought in", title: "Brought in", updatedAt: NOTE.updatedAt + 1 };
    apiMocks.importFiles.mockImplementation(async (files) => { apiMocks.list.mockResolvedValue([made, NOTE]); return { imported: files.map((f, i) => ({ file: f.name, id: `n_${i + 2}`, title: f.name })), skipped: [] }; });
    await pick([file("a.md", "# Brought in"), file("b.md", "# Other")]);
    expect(apiMocks.importFiles).toHaveBeenCalledTimes(1);
    expect(apiMocks.importFiles).toHaveBeenCalledWith([{ name: "a.md", text: "# Brought in" }, { name: "b.md", text: "# Other" }], undefined, "local:ws_1");
    expect(sdk.toast).toHaveBeenCalledWith("Imported 2 notes");
    expect(dialog()).toBeNull();
    expect(host.querySelector(".list")?.textContent).toContain("Brought in");
    // Ready for the next pick, the same file included.
    expect(picker().value).toBe("");
  });

  it("reports files it skipped and why, a 50 MB file among them, and never reads that one", async () => {
    await mount();
    const huge = { name: "huge.md", size: 50 * 1024 * 1024, arrayBuffer: vi.fn(async () => { throw new Error("must not be read"); }) };
    apiMocks.importFiles.mockResolvedValue({ imported: [{ file: "good.md", id: "n_9", title: "Good" }], skipped: [{ file: "blank.md", code: "empty", reason: "The file is empty" }] });
    await pick([file("good.md", "# Good"), huge, file("photo.png", "x"), file("blank.md", " \n")]);
    expect(huge.arrayBuffer).not.toHaveBeenCalled();
    expect(apiMocks.importFiles.mock.calls[0]?.[0].map((f) => f.name)).toEqual(["good.md", "blank.md"]);
    const d = must(dialog());
    expect(d.textContent).toContain("Imported 1 note");
    expect(d.textContent).toContain("3 files were skipped");
    expect([...d.querySelectorAll(".import-skipped li")].map((li) => [li.querySelector(".import-file")?.textContent, li.querySelector(".muted")?.textContent])).toEqual([
      ["huge.md", "Too long: a note holds up to 200,000 characters"],
      ["photo.png", "Not a Markdown file (.md)"],
      ["blank.md", "The file is empty"],
    ]);
    expect(sdk.toast).not.toHaveBeenCalled();
    expect(button("Import 1 as a copy")).toBeUndefined();
    await press(must(button("Done")));
    expect(dialog()).toBeNull();
  });

  it("importing the same file twice does not silently duplicate: it says the note is already here and offers a copy", async () => {
    await mount();
    apiMocks.importFiles.mockResolvedValueOnce({ imported: [], skipped: [{ file: "plan.md", code: "duplicate", reason: "Already in Notes as “Plan”", existing: { id: "n_1", title: "Plan" } }] });
    await pick([file("plan.md", "# Plan\nsaved text #work")]);
    const d = must(dialog());
    expect(d.textContent).toContain("No notes were imported");
    expect(d.textContent).toContain("Already in Notes as “Plan”");
    apiMocks.importFiles.mockResolvedValueOnce({ imported: [{ file: "plan.md", id: "n_3", title: "Plan" }], skipped: [] });
    await press(must(button("Import 1 as a copy")));
    expect(apiMocks.importFiles).toHaveBeenLastCalledWith([{ name: "plan.md", text: "# Plan\nsaved text #work" }], "keep", "local:ws_1");
    expect(dialog()).toBeNull();
    expect(sdk.toast).toHaveBeenCalledWith("Imported 1 note");
  });

  it("names every file as not saved when the import fails, in the person's words", async () => {
    await mount();
    apiMocks.importFiles.mockRejectedValue(new Error("Workspace changed; return to the original workspace to save."));
    await pick([file("a.md", "# A")]);
    expect(must(dialog()).textContent).toContain("No notes were imported");
    expect(must(dialog()).textContent).toContain("Not saved: Workspace changed; return to the original workspace to save.");
  });

  it("is a row of the empty editor's menu too, so a library with no notes can be filled", async () => {
    sdk.params = {};
    await mount([]);
    const opened = vi.spyOn(picker(), "click").mockImplementation(() => {});
    await press(must(button("Start from a template…")));
    await press(must(menuRow("Templates", "Import Markdown files…")));
    expect(opened).toHaveBeenCalledTimes(1);
  });
});
