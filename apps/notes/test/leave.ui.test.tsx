// @vitest-environment happy-dom
// A note with sources on its way out of Notes, in the real view: the window with the choice and the page under it, what each
// row then saves, copies or prints, what is kept, and that the note is left alone. A note without sources leaves as before.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const mocks = vi.hoisted(() => ({
  store: new Map<string, unknown>(), invoke: vi.fn(), org: undefined as string | undefined,
  api: { list: vi.fn(), get: vi.fn(), update: vi.fn(), create: vi.fn(), search: vi.fn(async () => []), remove: vi.fn(), revisions: vi.fn(async () => []), restoreRevision: vi.fn() },
  ui: { setTitle: vi.fn(), toast: vi.fn(async () => {}), toastError: vi.fn(), openView: vi.fn() }, publish: vi.fn(),
}));
vi.mock("../src/api", () => ({ api: mocks.api, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    get context() { return { workspace: "local:ws_1", org: mocks.org }; }, settings: { labsPrint: true }, view: { params: { noteId: "n_1" }, slot: "pane" }, invoke: mocks.invoke, invokeOrWait: mocks.publish,
    kv: { get: async (k: string) => mocks.store.get(k), set: async (k: string, v: unknown) => { mocks.store.set(k, v); }, delete: async () => {} },
    on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {} }, ui: mocks.ui,
  },
}));
import { App } from "../src/App";
import { PublishPage } from "../src/ui/PublishPage";

globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const NOTE = "Reading\n\n> one\n\n> — Source: Attention · papers/attention.pdf, page 3 · via Reader\n\n> two\n\n> — Source: [Ring buffers](https://docs.example/ring) · via Browser";
const host = document.createElement("div");
document.body.append(host);
const tick = async (n = 10) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const start = async (text = NOTE) => { mocks.api.list.mockResolvedValue([{ id: "n_1", text, title: "Reading", pinned: false, createdAt: 1, updatedAt: 5 }]); await act(async () => { render(<App />, host); }); await tick(); };
const must = <T,>(x: T | null | undefined, what = "missing"): T => { if (x == null) throw new Error(what); return x; };
const press = async (el: Element) => { await act(async () => { (el as HTMLElement).click(); }); await tick(); };
const row = (name: string) => [...document.querySelectorAll('[role="menuitem"]')].find((b) => b.querySelector(".t")?.firstChild?.textContent === name);
const choose = async (name: string) => { await press(must(host.querySelector('.editor .bar [aria-label="More"]'))); if (!row(name)) await press(must(row("More…"))); await press(must(row(name), name)); };
const dialog = () => document.querySelector<HTMLElement>(".mini-dialog.leave");
const page = () => must(dialog()?.querySelector(".leave-page > div")?.shadowRoot);
const button = (name: string) => must([...must(dialog()).querySelectorAll("button")].find((b) => b.textContent === name), name);
const radio = (name: string) => must([...document.querySelectorAll('[role="radio"]')].find((b) => b.textContent === name), name);
/** Until what is loaded when it is first asked for has come. */
const until = async <T,>(what: () => T | null | undefined | false): Promise<void> => { await vi.waitFor(async () => { await tick(1); if (!what()) throw new Error("not yet"); }, { timeout: 8000 }); await tick(); };
/** A row of More for a note with sources: its window. */
const leaveBy = async (name: string) => { await choose(name); await until(dialog); };
function downloads() {
  const got: { name: string; text: Promise<string> }[] = [];
  let last: Blob | undefined;
  vi.spyOn(URL, "createObjectURL").mockImplementation((b) => { last = b as Blob; return "blob:x"; });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { if (last) got.push({ name: this.download, text: last.text() }); });
  return got;
}
beforeEach(() => {
  vi.clearAllMocks(); mocks.store.clear(); mocks.org = undefined;
  mocks.invoke.mockImplementation(async (action: string) => (action === "reader.cite.details.v1" ? { status: "ok", output: { documents: [{ path: "papers/attention.pdf", details: { title: "Attention is all you need", authors: ["Ashish Vaswani"], year: "2017" } }] } } : { status: "denied" }));
});
afterEach(async () => { await act(async () => { render(null, host); }); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("a note with sources", () => {
  it("is shown as it will be, in the style of References, and saved like that; the note is left alone", async () => {
    mocks.store.set("references", { style: "chicago", wrote: ["abc"] });
    const got = downloads();
    await start();
    await leaveBy("Export as Markdown");
    expect(got).toEqual([]);
    expect(page().textContent).toContain("> one[^1]");
    expect(page().textContent).toContain("[^1]: Vaswani, Ashish. 2017. “Attention is all you need.” p. 3.");
    expect(mocks.invoke).toHaveBeenCalledWith("reader.cite.details.v1", { paths: ["papers/attention.pdf"] }, expect.anything());
    await press(button("Export"));
    expect(dialog()).toBeNull();
    expect(got.map((d) => d.name)).toEqual(["Reading.md"]);
    const text = await must(got[0]).text;
    expect(text).toContain('title: "Reading"'); expect(text).toContain("> two[^2]"); expect(text).not.toContain("papers/");
    expect(mocks.api.update).not.toHaveBeenCalled();
    expect(must(host.querySelector<HTMLTextAreaElement>("textarea.body")).value).toBe(NOTE);
  });

  it("keeps the choice on this device, for every way out", async () => {
    const got = downloads();
    await start();
    await leaveBy("Export as web page");
    expect(page().querySelectorAll("sup.cited")).toHaveLength(2); expect(page().querySelector("a[href]")).toBeNull();
    await press(radio("In the text"));
    expect(page().textContent).toContain("one (Vaswani, 2017, p. 3)");
    expect(mocks.store.get("sourcesOut")).toBe("inText");
    await press(button("Cancel"));
    expect(got).toEqual([]);
    await leaveBy("Export as web page");
    expect(radio("In the text").getAttribute("aria-checked")).toBe("true");
    await press(radio("As they are"));
    expect(page().textContent).toContain("Source: Attention · page 3"); expect(document.querySelector('[aria-label="Citation style"]')).toBeNull();
    await press(radio("As footnotes")); await press(button("Export"));
    const html = await must(got[0]).text;
    expect(html).toContain('<a href="#note-1" id="mark-1"'); expect(html).toContain(".endnotes"); expect(html).not.toContain("papers/");
  });

  it("copies raised numbers and links with formatting, and [1] where only words go; Copy as Markdown has footnotes", async () => {
    const write = vi.fn(async (_: unknown[]) => {}), writeText = vi.fn(async (_: string) => {});
    vi.stubGlobal("ClipboardItem", class { constructor(readonly parts: Record<string, Blob>) {} });
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { write, writeText } });
    await start();
    await leaveBy("Copy with formatting"); await press(button("Copy"));
    const parts = must(write.mock.calls[0]?.[0][0] as { parts: Record<string, Blob> } | undefined).parts, html = await must(parts["text/html"]).text(), text = await must(parts["text/plain"]).text();
    expect(html).toContain('one<sup class="cited">1</sup>'); expect(html).toContain('href="https://docs.example/ring"');
    expect(text).toContain("two[2]"); expect(text).toContain("[1] Vaswani, A. (2017). Attention is all you need (p. 3).");
    expect(mocks.ui.toast).toHaveBeenCalledWith("Copied with its formatting");
    await leaveBy("Copy as Markdown"); await press(button("Copy"));
    expect(writeText.mock.calls[0]?.[0]).toContain("> one[^1]");
    Reflect.deleteProperty(navigator, "clipboard");
  });

  it("prints what was shown, also with Ctrl+P, and the window is gone before it does", async () => {
    let paper = "", open = true;
    vi.stubGlobal("print", () => { window.dispatchEvent(new Event("beforeprint")); paper = document.querySelector(".note-print")?.shadowRoot?.innerHTML ?? ""; open = !!dialog(); });
    window.print = globalThis.print;
    await start();
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "p", ctrlKey: true, bubbles: true, cancelable: true })); }); await until(dialog);
    expect(paper).toBe("");
    await press(button("Print"));
    expect(open).toBe(false);
    expect(paper).toContain('one<sup class="cited">1</sup>'); expect(paper).toContain("<h1>Reading</h1>"); expect(paper).toContain('<ol class="endnotes">');
    window.dispatchEvent(new Event("afterprint"));
  });

  it("saves a Word document", async () => {
    const got = downloads();
    await start();
    await leaveBy("Export as Word document"); await press(button("Export")); await until(() => got.length);
    expect(got.map((d) => d.name)).toEqual(["Reading.docx"]);
    expect(await must(got[0]).text).toContain("footnoteReference");
  });
});

it("a note without sources leaves at once, a Word document too", async () => {
  const got = downloads();
  await start("Reading\n\n> one");
  await choose("Export as Markdown"); await choose("Export as Word document"); await until(() => got.length > 1);
  expect(dialog()).toBeNull();
  expect(got.map((d) => d.name)).toEqual(["Reading.md", "Reading.docx"]);
});

it("an organisation's page has the sources as chosen, and never a PDF's place; another choice can be published", async () => {
  mocks.org = "acct_1/org_9";
  mocks.publish.mockResolvedValue({ status: "ok", output: { pageId: "s1", revision: 1 } });
  await act(async () => { render(<PublishPage note={{ id: "n_1", title: "Reading", text: NOTE, org: mocks.org ?? "", workspace: "local:ws_1" }} onClose={() => {}} announce={() => {}} />, host); }); await tick();
  const named = (name: string) => must([...document.querySelectorAll("button")].find((b) => b.textContent === name), name);
  await press(named("Publish"));
  const sent = mocks.publish.mock.calls[0]?.[1] as { content: string };
  expect(sent.content).toContain("> one¹"); expect(sent.content).toContain("## Notes\n\n1. Vaswani"); expect(sent.content).not.toContain("papers/");
  expect(named("Publish changes").disabled).toBe(true);
  await press(radio("As they are"));
  await press(named("Publish changes"));
  expect(must(mocks.publish.mock.calls[1]?.[1] as { content: string } | undefined).content).toContain("> — Source: Attention · page 3 · via Reader");
});
