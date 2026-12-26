// @vitest-environment happy-dom
// The note as a file, from the editor's More menu: export as Markdown or as a web page, slides. Importing and
// all notes at once: bring.ui.test.tsx.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const NOTE = { id: "n_1", text: "# Plan\nsaved text #work", title: "Plan", pinned: false, kind: "note", createdAt: Date.UTC(2026, 0, 2), updatedAt: Date.UTC(2026, 0, 3) };
const apiMocks = vi.hoisted(() => ({
  list: vi.fn(async () => [] as unknown[]), search: vi.fn(async () => []), create: vi.fn(), update: vi.fn(), remove: vi.fn(),
  revisions: vi.fn(async () => [] as unknown[]), restoreRevision: vi.fn(),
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

/** What the frame's downloads were handed. */
function downloads() {
  const got: { name: string; type: string; text: Promise<string> }[] = [];
  let last: Blob | undefined;
  vi.spyOn(URL, "createObjectURL").mockImplementation((b) => { last = b as Blob; return "blob:notes-test"; });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { if (last) got.push({ name: this.download, type: last.type, text: last.text() }); });
  return got;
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
