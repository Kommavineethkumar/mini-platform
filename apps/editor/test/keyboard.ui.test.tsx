// @vitest-environment happy-dom
// The Editor by keyboard: the file tree and the row of open files are one Tab stop each, the panels over the code hold Tab
// and give the keyboard back, the way out of the code is shown, and no control takes the keyboard away with it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { App } from "../src/App";
import { loadEditorCore } from "../src/editorCoreLazy";
import { FindInFiles } from "../src/FindInFiles";
import { QuickOpen } from "../src/QuickOpen";
import { Tree } from "../src/Tree";

const mocks = vi.hoisted(() => ({ create: vi.fn(), write: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn(), toast: vi.fn() }));
const handlers = vi.hoisted(() => new Map<string, (input: unknown) => unknown>());
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  settings: {}, fs: mocks, kv: { get: async () => undefined, set: async () => {}, delete: async () => {} },
  cap: async () => ({}), context: { workspace: "ws-a" }, view: { params: {} },
  handle: (name: string, fn: (input: unknown) => unknown) => { handlers.set(name, fn); return () => {}; },
  ui: { setTitle: () => {}, toast: mocks.toast }, sidebar: { set: async () => 0, on: () => () => {} }, on: () => () => {},
} }));
// happy-dom fires "selectionchange" synchronously while CodeMirror writes the DOM selection (see reopen.test.tsx).
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));

let root: HTMLElement;
const FILES = ["a.ts", "b.ts", "c.md"];
const flush = async () => { for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const at = () => document.activeElement as HTMLElement;
const press = async (key: string, more: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...more });
  await act(async () => { at().dispatchEvent(e); });
  await flush();
  return e;
};
const push = async (el: HTMLElement | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { el?.focus(); el?.click(); }); await flush(); };
const names = () => [...root.querySelectorAll<HTMLElement>(".tabs .name")];
const buttonNamed = (text: string) => [...root.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent?.trim() === text);
const inCode = () => !!at().closest(".cm-content");
const open = async (...files: string[]) => {
  await act(async () => { render(<App />, root); });
  await flush();
  for (const f of files) {
    await push(root.querySelector<HTMLElement>(`.trow[title="${f}"]`));
    await vi.waitFor(() => expect(root.querySelector(`.tabs .name[title="${f}"]`)).toBeTruthy());
  }
};

beforeEach(() => {
  localStorage.clear(); vi.clearAllMocks(); handlers.clear();
  mocks.list.mockImplementation(async () => FILES.map((name) => ({ name, kind: "file" })));
  mocks.stat.mockImplementation(async () => ({ kind: "file", size: 5, mtime: 1 }));
  mocks.read.mockImplementation(async () => "text\n");
  mocks.write.mockResolvedValue({ mtime: 2 });
  root = document.body.appendChild(document.createElement("div"));
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });

describe("the file tree", () => {
  it("is one Tab stop: the open file's row, then wherever the arrows went", () => {
    const entries = (...n: string[]) => ({ entries: n.map((name) => ({ name, kind: name.includes(".") ? "file" as const : "dir" as const, size: 0, mtime: 1 })) });
    const draw = (active: string | null, expanded: string[]) => act(() => render(<Tree dirs={{ "": entries("docs", "a.ts", "b.ts"), docs: entries("in.md") }} expanded={new Set(expanded)} active={active}
      dirty={new Set()} selectedDir="" onToggle={() => {}} onOpen={() => {}} onSelectDir={() => {}} />, root));
    const stops = () => [...root.querySelectorAll<HTMLElement>(".trow")].filter((r) => r.tabIndex === 0).map((r) => r.dataset.path);
    draw(null, []);
    expect(stops()).toEqual(["docs"]);
    draw("docs/in.md", ["docs"]);
    expect(stops()).toEqual(["docs/in.md"]);
    // The open file's folder is folded: the tree is still reachable, from its first row.
    draw("docs/in.md", []);
    expect(stops()).toEqual(["docs"]);
    draw("b.ts", []);
    act(() => { root.querySelector<HTMLElement>('[data-path="b.ts"]')?.focus(); });
    act(() => { at().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true })); });
    expect(stops()).toEqual(["a.ts"]);
  });
});

describe("the row of open files", () => {
  it("is one Tab stop, and the arrows move along it without opening a file", async () => {
    await open("a.ts", "b.ts", "c.md");
    expect(names().map((n) => n.tabIndex)).toEqual([-1, -1, 0]);
    act(() => names()[2]?.focus());
    await press("ArrowLeft");
    expect(at()).toBe(names()[1]);
    expect(root.querySelector('.tab[data-on="true"]')?.getAttribute("data-tab")).toBe("c.md");
    expect([...root.querySelectorAll<HTMLElement>(".tabs .x")].map((x) => x.tabIndex)).toEqual([-1, 0, -1]);
    await press("Home");
    expect(at()).toBe(names()[0]);
    await press("ArrowLeft");
    expect(at()).toBe(names()[2]);
  });

  it("Delete, or the close button, closes a tab and leaves the keyboard in the row", async () => {
    await open("a.ts", "b.ts", "c.md");
    act(() => names()[0]?.focus());
    await press("Delete");
    expect(names().map((n) => n.textContent)).toEqual(["b.ts", "c.md"]);
    expect(names()).toContain(at());
    await push(root.querySelector<HTMLElement>('[aria-label="Close b.ts"]'));
    expect(names()).toContain(at());
    await push(root.querySelector<HTMLElement>('[aria-label="Close c.md"]'));
    expect(root.contains(at())).toBe(true); // the last file: on to the welcome's own button
    expect(at().textContent).toContain("Open a file");
  });
});

describe("Quick open and Find in files", () => {
  const quick = (onClose = () => {}) => <QuickOpen files={FILES} open={[]} truncated={false} loading={false} onPick={() => {}} onClose={onClose} />;
  const find = (onClose = () => {}) => <FindInFiles run={async () => null} onPick={() => {}} onClose={onClose} />;
  it.each([["Quick open", quick], ["Find in files", find]] as const)("%s holds Tab, and gives the keyboard back to what opened it", async (_name, panel) => {
    const page = (shown: boolean) => act(() => render(<><button type="button" id="opener">Open</button>{shown && panel()}<button type="button">Behind</button></>, root));
    page(false);
    act(() => root.querySelector<HTMLElement>("#opener")?.focus());
    page(true);
    expect(at().tagName).toBe("INPUT");
    const dialog = at().closest('[role="dialog"]');
    act(() => ([...dialog?.querySelectorAll<HTMLElement>("input, button") ?? []].at(-1))?.focus());
    expect((await press("Tab")).defaultPrevented).toBe(true);
    expect(at().tagName).toBe("INPUT");
    page(false);
    expect(at().id).toBe("opener");
  });
});

describe("nothing found has a way on", () => {
  const find = async (text: string) => { const box = root.querySelector<HTMLInputElement>('[role="dialog"] input'); if (!box) throw new Error("no field"); await act(async () => { box.focus(); box.value = text; box.dispatchEvent(new Event("input", { bubbles: true })); }); await flush(); };

  it("Quick open offers to make the file, with the name typed, and nothing is made before Create", async () => {
    mocks.create.mockResolvedValue(undefined);
    await open("a.ts");
    await press("p", { ctrlKey: true, metaKey: true });
    await vi.waitFor(() => expect(root.querySelector('input[aria-label="Go to file"]')).toBeTruthy());
    await find("a.ts:3");
    expect(buttonNamed("New file “a.ts:3”")).toBeUndefined();
    await find("zz/:9");
    expect(root.textContent).toContain("No file matches");
    expect([...root.querySelectorAll("button")].some((b) => b.textContent?.startsWith("New file “"))).toBe(false);
    await find("plans/zz.md");
    const make = buttonNamed("New file “plans/zz.md”");
    const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    make?.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(false); // so the browser presses the button
    await push(make);
    expect(root.querySelector('input[aria-label="Go to file"]')).toBeNull();
    const name = await vi.waitFor(() => { const i = [...document.querySelectorAll<HTMLInputElement>('[role="dialog"] input')].find((x) => x.value === "plans/zz.md"); if (!i) throw new Error("no name yet"); return i; });
    expect(at()).toBe(name);
    expect(mocks.write).not.toHaveBeenCalled();
  });

  it("Find in files offers to search without Match case when that found nothing", async () => {
    const run = vi.fn(async (_q: string, o: { caseSensitive: boolean }) => ({ groups: o.caseSensitive ? [] : [{ path: "a.ts", nameOnly: true, hits: [], more: false }], total: 0, truncated: false, source: "scan" as const }));
    await act(async () => { render(<FindInFiles initial="Needle" run={run} onPick={() => {}} onClose={() => {}} />, root); });
    await push(root.querySelector<HTMLElement>('button[aria-label="Match case"]'));
    await vi.waitFor(() => expect(root.textContent).toContain("No results for “Needle” with Match case on."));
    await push(buttonNamed("Search without Match case"));
    await vi.waitFor(() => expect(root.querySelector('[role="option"]')?.textContent).toContain("a.ts"));
    expect(at().getAttribute("aria-label")).toBe("Find in files");
    expect(buttonNamed("Search without Match case")).toBeUndefined();
  });
});

describe("the code keeps Tab, and says how to leave", () => {
  it("in its description and under Keyboard shortcuts in More, which switches Tab over", async () => {
    await open("a.ts");
    expect(root.querySelector(".cm-content")?.getAttribute("aria-description")).toContain("Escape, then Tab");
    expect(root.querySelector(".cm-content")?.getAttribute("aria-label")).toBe("Contents of a.ts");
    const box = async () => {
      await push(root.querySelector<HTMLElement>('.phead button[aria-label="More"]'));
      const find = (name: string) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((r) => r.textContent?.startsWith(name));
      await push(find("More…"));
      await push(find("Keyboard shortcuts"));
      return vi.waitFor(() => { const b = document.querySelector<HTMLInputElement>(".ed-keys-tab input"); if (!b) throw new Error("not open yet"); return b; });
    };
    const away = async () => { await act(async () => { document.querySelector<HTMLElement>('[role="dialog"] button[aria-label="Close"]')?.click(); }); await flush(); };
    const tab = async () => {
      act(() => root.querySelector<HTMLElement>(".cm-content")?.focus());
      return (await press("Tab", { keyCode: 9 })).defaultPrevented;
    };
    expect(await tab()).toBe(true); // it indents
    const first = await box();
    expect(first.checked).toBe(false);
    await act(async () => { first.click(); });
    await away();
    expect(await tab()).toBe(false); // the browser moves on
    expect((await box()).checked).toBe(true);
  });

  it("from the keyboard with one chord, said in a toast", async () => {
    await open("a.ts");
    const core = await loadEditorCore();
    const content = root.querySelector<HTMLElement>(".cm-content");
    const view = content && core.EditorView.findFromDOM(content);
    if (!view) throw new Error("No code view");
    act(() => content?.focus());
    await press("m", { ctrlKey: true, keyCode: 77 });
    expect(core.tabLeaves(view)).toBe(true);
    expect(mocks.toast).toHaveBeenCalledWith("Tab now leaves the code");
  });
});

describe("a control that goes away hands the keyboard on", () => {
  it("Save, once the file is saved, to the code", async () => {
    await open("a.ts");
    const core = await loadEditorCore();
    const content = root.querySelector<HTMLElement>(".cm-content");
    const view = content && core.EditorView.findFromDOM(content);
    await act(async () => { view?.dispatch({ changes: { from: 0, insert: "x" } }); });
    await flush();
    await push(buttonNamed("Save"));
    await vi.waitFor(() => expect(buttonNamed("Save")).toBeUndefined());
    expect(inCode()).toBe(true);
  });

  it("closing the file list of a narrow pane, to the code", async () => {
    let resize = (_w: number) => {};
    vi.stubGlobal("ResizeObserver", class { constructor(fn: (e: unknown[]) => void) { const was = resize; resize = (w) => { was(w); fn([{ contentRect: { width: w } }]); }; } observe() {} unobserve() {} disconnect() {} });
    await open("a.ts");
    await act(async () => { resize(400); });
    await flush();
    await push(root.querySelector<HTMLElement>('[aria-label="Show files"]'));
    root.querySelector<HTMLElement>(".trow")?.focus();
    await press("Escape");
    expect(root.querySelector(".tree")).toBeNull();
    expect(inCode()).toBe(true);
    vi.unstubAllGlobals();
  });

  it("closing a proposed change, to the code", async () => {
    await open("a.ts");
    await act(async () => { await handlers.get("editor.open.v1")?.({ path: "a.ts", review: { id: "r1", path: "a.ts", diff: "--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-text\n+new\n", runId: "run_1" } }); });
    await flush();
    const close = [...root.querySelectorAll<HTMLElement>(".review button")].find((b) => b.textContent === "Close");
    await push(close);
    expect(root.querySelector(".review")).toBeNull();
    expect(inCode()).toBe(true);
  });
});
