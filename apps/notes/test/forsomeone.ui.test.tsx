// @vitest-environment happy-dom
// "A page for someone" from a note's More menu: what is on the page, what can be left out, copy, a web page, a note of it, and
// that no note is changed.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const mocks = vi.hoisted(() => ({
  save: vi.fn((_file: { text: string; fileName: string }) => true), toast: vi.fn(),
  api: { list: vi.fn(), get: vi.fn(), update: vi.fn(), create: vi.fn(), search: vi.fn(async () => []), remove: vi.fn(), restore: vi.fn(), trash: vi.fn(async () => []), revisions: vi.fn(async () => []), restoreRevision: vi.fn(), ink: vi.fn(async () => null) },
}));
vi.mock("../src/api", () => ({ api: mocks.api, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("../src/noteFiles", () => ({ saveTextFile: mocks.save }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view: { params: { noteId: "n_1" }, slot: "pane" },
    on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {} }, ui: { setTitle: vi.fn(), toast: mocks.toast, toastError: vi.fn(), openView: vi.fn() },
  },
}));
import { App } from "../src/App";

globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const writeText = vi.fn(async (_t: string) => {});
let copied = "";
const tick = async (n = 12) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const wait = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); await tick(); };
const TRIP = "Lisbon\n\nSee [[Places]].\n\n- [ ] Book\n- [x] Fly", PLACES = "Places\n#eat\n\n## Lunch\nTaberna\n\n## Dinner\nAlfama";
const start = async (text = TRIP) => {
  mocks.api.list.mockResolvedValue([{ id: "n_1", text, title: "Lisbon", pinned: false, createdAt: 1, updatedAt: 5 }, { id: "n_2", text: PLACES, title: "Places", pinned: false, createdAt: 1, updatedAt: 4 }]);
  await act(async () => { render(<App />, host); }); await tick();
};
const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("missing"); return x; };
const press = async (el: Element | null | undefined) => { await act(async () => { (must(el) as HTMLElement).click(); }); await tick(); };
const sheet = () => document.querySelector<HTMLElement>('.mini-sheet[aria-label="A page for someone"]');
const button = (name: string) => [...(sheet()?.querySelectorAll("button") ?? [])].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name);
const box = (label: string) => [...(sheet()?.querySelectorAll("label") ?? [])].find((l) => l.textContent === label)?.querySelector("input");
const paper = () => sheet()?.querySelector(".fs-paper")?.textContent;
const open = async () => {
  await press(host.querySelector('.editor .bar [aria-label="More"]'));
  await press([...document.querySelectorAll('[role="menuitem"]')].find((b) => b.textContent === "Make a page for someone…"));
  await wait();
};

beforeEach(() => {
  vi.clearAllMocks();
  copied = "";
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  document.execCommand = vi.fn(() => { const e = new Event("copy", { bubbles: true }); Object.defineProperty(e, "clipboardData", { value: { setData: (type: string, v: string) => { if (type === "text/plain") copied = v; } } }); document.dispatchEvent(e); return true; });
  mocks.api.create.mockImplementation(async (text: string) => ({ id: "n_3", note: { id: "n_3", text, title: "Lisbon", pinned: false, createdAt: 9, updatedAt: 9 } }));
});
afterEach(() => { render(null, host); });

describe("a page for someone", () => {
  it("puts the linked note under the open one, without tags and finished to-dos, and copies it", async () => {
    await start(); await open();
    expect(paper()).toContain("See Places.");
    expect(paper()).toContain("Taberna");
    expect(paper()).not.toMatch(/#eat|Fly|\[\[/);
    await press(button("Copy"));
    expect(copied).toContain("Alfama");
    expect(copied).not.toContain("Fly");
    expect(sheet()?.querySelector('[role="status"]')?.textContent).toBe("Copied, ready to paste.");
    expect(mocks.api.update).not.toHaveBeenCalled();
  });
  it("leaves out a part, a note and open to-dos, and brings finished ones", async () => {
    await start(); await open();
    await press(button("Choose parts of Places"));
    await press(box("Dinner"));
    expect(paper()).not.toContain("Alfama");
    expect(button("Choose parts of Places")?.textContent).toBe("1 of 2 parts");
    await press(box("Finished to-dos")); await press(box("Open to-dos"));
    expect(paper()).toContain("Fly");
    expect(paper()).not.toContain("Book");
    await press(box("Places"));
    expect(paper()).not.toContain("Taberna");
  });
  it("with nothing chosen says so, and its buttons wait", async () => {
    await start(); await open();
    await press(box("Lisbon")); await press(box("Places"));
    expect(paper()).toBeUndefined();
    expect(sheet()?.textContent).toContain("Nothing is left for the page.");
    expect((button("Copy") as HTMLButtonElement).disabled).toBe(true);
  });
  it("saves a web page, and says when no file can be saved here", async () => {
    await start(); await open();
    await press(button("Save as web page"));
    expect(mocks.save.mock.calls[0]?.[0].text).toContain("Taberna");
    mocks.save.mockReturnValueOnce(false);
    await press(button("Save as web page"));
    expect(sheet()?.querySelector('[role="status"]')?.textContent).toContain("Could not save a file here.");
  });
  it("goes on as a new note, and names a linked note that is not there", async () => {
    await start("Lisbon\n\nSee [[Nowhere]]."); await open();
    expect(sheet()?.textContent).toContain("There is no note named “Nowhere” in your list");
    await press(button("Edit as a new note")); await wait();
    expect(sheet()).toBeNull();
    expect(host.querySelector<HTMLTextAreaElement>("textarea.body")?.value).toBe("# Lisbon (page)\n\nSee Nowhere.");
    expect(mocks.api.update).not.toHaveBeenCalled();
  });
});
