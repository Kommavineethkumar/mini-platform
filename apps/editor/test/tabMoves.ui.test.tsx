// @vitest-environment happy-dom
// The keys and the pointer in the row of open files and in the file list: go to the next file, move a tab, type to find a name, Delete, and closing every folder.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";
import { gapAt, movedTo } from "../src/tabMoves";
import { WORKSPACE } from "../src/paths";

const mocks = vi.hoisted(() => ({ write: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn() }));
const call = vi.hoisted(() => vi.fn());
const listeners = vi.hoisted(() => new Map<string, (data: unknown) => void>());
const toast = vi.hoisted(() => vi.fn());
const langs = vi.hoisted(() => vi.fn(async (_lang: unknown) => null));
const kvHost = vi.hoisted(() => {
  const data = new Map<string, unknown>();
  return { data, get: vi.fn(async (k: string) => data.get(k)), set: vi.fn(async (k: string, v: unknown) => { data.set(k, structuredClone(v)); }), delete: vi.fn(async (k: string) => { data.delete(k); }) };
});
vi.mock("../src/lang", () => ({ loadLang: langs }));
vi.mock("@mini/sdk", () => ({ mini: {
  settings: {}, fs: mocks, kv: kvHost, cap: vi.fn(), call, context: { workspace: "ws-a" }, view: { params: {} }, handle: () => () => {},
  ui: { setTitle: () => {}, toast, toastError: () => {} },
  on: (event: string, cb: (data: unknown) => void) => { listeners.set(event, cb); return () => { listeners.delete(event); }; },
} }));

// happy-dom fires "selectionchange" synchronously while CodeMirror writes the DOM selection (see reopen.test.tsx).
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));

let root: HTMLDivElement;
let disk: Record<string, string>;
const rel = (p: string) => p.replace(WORKSPACE, "").replace(/^\//, "");
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const press = async (el: HTMLElement | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { el?.click(); }); await flush(); };
const click = (selector: string) => press(root.querySelector<HTMLElement>(selector));
const tabs = () => [...root.querySelectorAll<HTMLElement>(".tab:not([data-exit])")].map((t) => t.getAttribute("title"));
const front = () => root.querySelector('.tab[data-on="true"]')?.getAttribute("title");
const view = (): EditorView => {
  const dom = root.querySelector<HTMLElement>(".cm-editor"), v = dom && EditorView.findFromDOM(dom);
  if (!v) throw new Error("the editor is not on screen");
  return v;
};
const open = async (path: string) => { await click(`.trow[data-path="${path}"]`); await vi.waitFor(() => expect(front()).toBe(path), { timeout: 8000 }); };
const rows = () => [...root.querySelectorAll<HTMLElement>(".trow")].map((r) => r.dataset.path);
const answer = async (action: string) => { await act(async () => { listeners.get("command")?.({ name: "toast.action", args: { action } }); }); await flush(); };

beforeEach(async () => {
  localStorage.clear(); listeners.clear(); vi.clearAllMocks(); kvHost.data.clear();
  disk = { ".mini-trash/x/old.txt": "gone", "a.txt": "a\n", "docs/b.md": "# B\n", "docs/c.md": "# C\n" };
  mocks.list.mockImplementation(async (p: string) => {
    const dir = rel(p), at = dir ? `${dir}/` : "";
    const names = new Set(Object.keys(disk).filter((f) => f.startsWith(at)).map((f) => f.slice(at.length).split("/")[0] ?? ""));
    return [...names].map((n) => ({ name: n, kind: disk[at + n] === undefined ? "dir" : "file" }));
  });
  mocks.stat.mockImplementation(async (p: string) => {
    const f = disk[rel(p)];
    if (f === undefined) throw Object.assign(new Error("not found"), { code: "not_found" });
    return { kind: "file", size: f.length, mtime: 1 };
  });
  mocks.read.mockImplementation(async (p: string) => disk[rel(p)] ?? "");
  mocks.write.mockImplementation(async (p: string, text: string) => { disk[rel(p)] = text; });
  // What the Files app does (apps/files/src/worker.ts).
  let bin: Record<string, string> = {};
  call.mockImplementation(async (id: string, input: { path: string }) => {
    if (id === "files.trash.v1") {
      bin = Object.fromEntries(Object.entries(disk).filter(([f]) => f === input.path || f.startsWith(`${input.path}/`)));
      for (const f of Object.keys(bin)) delete disk[f];
      return { item: { id: "t1", from: input.path } };
    }
    if (id === "files.trash.restore.v1") { Object.assign(disk, bin); return { path: Object.keys(bin)[0]?.startsWith("docs/") ? "docs" : Object.keys(bin)[0] }; }
    throw new Error(`Unexpected ${id}`);
  });
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(<App />, root); }); await flush();
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

const key = async (el: Element | null | undefined, k: string, more: KeyboardEventInit = {}) => { expect(el).toBeTruthy(); await act(async () => { el?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); }); await flush(); };
const row = (path: string) => root.querySelector<HTMLElement>(`.trow[data-path="${path}"]`);
const tab = (path: string) => root.querySelector<HTMLElement>(`.tab[data-tab="${path}"]:not([data-exit])`);
const three = async () => { await click('.trow[data-path="docs"]'); await open("a.txt"); await open("docs/b.md"); await open("docs/c.md"); };

it("finds the gap by the middle of each tab, and leaves a list alone when nothing moves", () => {
  const boxes = [{ left: 0, right: 100 }, { left: 100, right: 160 }];
  expect([10, 60, 140, 900].map((x) => gapAt(boxes, x))).toEqual([0, 1, 2, 2]);
  const list = [{ path: "a" }, { path: "b" }, { path: "c" }], order = (gap: number, p = "a") => movedTo(list, p, gap).map((t) => t.path).join("");
  expect([order(0), order(1), order(2), order(3), order(0, "c")]).toEqual(["abc", "abc", "bac", "bca", "cab"]);
  expect(movedTo(list, "a", 1)).toBe(list);
  expect(movedTo(list, "gone", 0)).toBe(list);
});

it("goes to the next open file and the one before, round the ends", async () => {
  await three();
  const text = () => view().contentDOM;
  await key(text(), "PageDown", { ctrlKey: true }); expect(front()).toBe("a.txt");
  await key(text(), "PageUp", { ctrlKey: true }); expect(front()).toBe("docs/c.md");
  await key(text(), "PageUp", { ctrlKey: true }); expect(front()).toBe("docs/b.md");
  await key(text(), "PageUp"); expect(front()).toBe("docs/b.md"); // a page of the text, as ever
});

it("Quick open begins with the file you were in before, so Enter goes back and forth between two", async () => {
  await three();
  const quickEnter = async () => {
    await key(document.body, "p", { ctrlKey: true });
    const names = await vi.waitFor(() => { const all = [...root.querySelectorAll<HTMLElement>('.qo [role="option"]')].map((r) => r.title); expect(all.length).toBeGreaterThan(2); return all; }, { timeout: 8000 });
    await key(root.querySelector(".qo input"), "Enter");
    return names;
  };
  await open("a.txt");
  expect((await quickEnter()).slice(0, 3)).toEqual(["docs/c.md", "docs/b.md", "a.txt"]);
  await vi.waitFor(() => expect(front()).toBe("docs/c.md"));
  expect((await quickEnter())[0]).toBe("a.txt");
  await vi.waitFor(() => expect(front()).toBe("a.txt"));
});

it("Mod+F opens the find bar from the file list and from Preview too", async () => {
  await three();
  const bar = () => root.querySelector<HTMLInputElement>(".cm-search [name=search]");
  row("a.txt")?.focus();
  await key(row("a.txt"), "f", { ctrlKey: true });
  expect(bar()).toBeTruthy();
  expect(document.activeElement).toBe(bar());
  await key(bar(), "Escape");
  expect(bar()).toBeNull();
  await press([...root.querySelectorAll<HTMLElement>('[aria-label="View"] [role="tab"]')].find((b) => b.textContent === "Preview"));
  await key(root.querySelector(".ed-pane .md"), "f", { ctrlKey: true });
  await vi.waitFor(() => expect(document.activeElement).toBe(bar()));
  expect(view().dom.closest("[hidden]")).toBeNull();
});

it("moves a tab with the keyboard, says where it went, keeps the keyboard on it and remembers the order", async () => {
  await three();
  await key(view().contentDOM, "PageUp", { ctrlKey: true, shiftKey: true });
  expect(tabs()).toEqual(["a.txt", "docs/c.md", "docs/b.md"]);
  expect(front()).toBe("docs/c.md");
  expect(root.textContent).toContain("Moved c.md to 2 of 3");
  const name = () => tab("a.txt")?.querySelector<HTMLElement>("button.name");
  name()?.focus();
  await key(name(), "PageUp", { ctrlKey: true, shiftKey: true }); expect(tabs()[0]).toBe("a.txt"); // already first
  await key(name(), "PageDown", { ctrlKey: true, shiftKey: true });
  expect(tabs()).toEqual(["docs/c.md", "a.txt", "docs/b.md"]);
  expect(document.activeElement).toBe(name());
  expect(front()).toBe("docs/c.md"); // moving is not opening
  await vi.waitFor(() => expect(JSON.stringify([...kvHost.data.values(), ...Object.values({ ...localStorage })])).toMatch(/docs\/c\.md.{1,12}a\.txt.{1,12}docs\/b\.md/));
});

const drag = async (path: string, xs: number[], end: "up" | "escape" = "up") => {
  [...root.querySelectorAll<HTMLElement>(".tab:not([data-exit])")].forEach((t, i) => { t.getBoundingClientRect = () => ({ left: i * 100, right: i * 100 + 100, top: 0, bottom: 34, width: 100, height: 34, x: i * 100, y: 0, toJSON: () => ({}) }); });
  const strip = root.querySelector<HTMLElement>(".tabs")!;
  strip.getBoundingClientRect = () => ({ left: 0, right: 600, top: 0, bottom: 34, width: 600, height: 34, x: 0, y: 0, toJSON: () => ({}) });
  const at = tab(path)?.querySelector("button.name"), pointer = (type: string, clientX: number) => new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, pointerId: 1, pointerType: "mouse", clientX });
  await act(async () => { at?.dispatchEvent(pointer("pointerdown", xs[0] ?? 0)); for (const x of xs.slice(1)) window.dispatchEvent(pointer("pointermove", x)); });
  const line = root.querySelector<HTMLElement>(".tab-line")?.style.left;
  if (end === "escape") await key(document.body, "Escape");
  await act(async () => { window.dispatchEvent(pointer("pointerup", xs[xs.length - 1] ?? 0)); if (line) at?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })); });
  await flush();
  return line;
};

it("drags a tab to its place, with a line where it goes, and Escape leaves it", async () => {
  await three();
  expect(await drag("a.txt", [50, 52])).toBeUndefined(); // a press that shakes is a press
  expect(tabs()).toEqual(["a.txt", "docs/b.md", "docs/c.md"]);
  expect(await drag("a.txt", [50, 80, 180], "escape")).toBe("200px");
  expect(tabs()).toEqual(["a.txt", "docs/b.md", "docs/c.md"]);
  expect(await drag("a.txt", [50, 80, 290])).toBe("300px");
  expect(tabs()).toEqual(["docs/b.md", "docs/c.md", "a.txt"]);
  expect(front()).toBe("docs/c.md"); // letting go is not a press on the tab
  expect(root.querySelector(".tab-line, [data-lifted]")).toBeNull();
});

it("types to a name in the file list", async () => {
  await click('.trow[data-path="docs"]');
  row("docs")?.focus();
  await key(row("docs"), "c"); expect(document.activeElement).toBe(row("docs/c.md"));
  await new Promise((r) => setTimeout(r, 550));
  await key(document.activeElement, "a"); expect(document.activeElement).toBe(row("a.txt"));
  await new Promise((r) => setTimeout(r, 550));
  await key(document.activeElement, "z"); expect(document.activeElement).toBe(row("a.txt"));
  await key(document.activeElement, "p", { ctrlKey: true }); expect(root.querySelector(".qo")).toBeTruthy(); // a shortcut stays one
});

it("Delete in the file list moves the row to Trash, with the way back", async () => {
  row("a.txt")?.focus();
  await key(row("a.txt"), "Delete", { shiftKey: true }); expect(row("a.txt")).toBeTruthy();
  await key(row("a.txt"), "Delete");
  await vi.waitFor(() => expect(row("a.txt")).toBeNull());
  expect(call).toHaveBeenCalledWith("files.trash.v1", { path: "a.txt" });
  await answer("Put back");
  await vi.waitFor(() => expect(row("a.txt")).toBeTruthy());
});

it("closes every open folder with one press, and offers it only while one is open", async () => {
  const fold = () => root.querySelector<HTMLElement>('[aria-label="Collapse all folders"]');
  expect(fold()).toBeNull();
  await click('.trow[data-path="docs"]');
  expect(rows()).toEqual(["docs", "docs/b.md", "docs/c.md", "a.txt"]);
  fold()?.focus();
  await press(fold());
  expect(rows()).toEqual(["docs", "a.txt"]);
  expect(fold()).toBeNull();
  expect(document.activeElement?.closest(".tree")).toBeTruthy();
});
