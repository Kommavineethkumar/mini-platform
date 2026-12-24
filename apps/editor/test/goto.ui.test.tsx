// @vitest-environment happy-dom
// Back and forward (no switch), and "Go to where a name is defined" (Labs, `labsGoTo`), through the whole app.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { gotoLine } from "@codemirror/search";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";
import { WORKSPACE } from "../src/paths";

const mocks = vi.hoisted(() => ({ read: vi.fn(), toast: vi.fn(), settings: {} as Record<string, unknown>, heard: new Map<string, Set<(v: unknown) => void>>(), asked: new Map<string, (input: unknown) => Promise<unknown>>() }));
const FILES: Record<string, string> = {
  "src/cart.ts": "import { price } from \"./price\";\nimport { useState } from \"preact/hooks\";\n\nexport function total(items: number[]): number {\n  let sum = 0;\n  for (const n of items) sum += n;\n  return sum;\n}\nexport const receipt = () => price(total([1]));\nconst sold = () => shopName();\nconst at = (x: unknown) => x.refresh();\n",
  "src/price.ts": "/** 1250 becomes \"12.50\". */\nexport function price(cents: number): string {\n  return (cents / 100).toFixed(2);\n}\nconst pricey = 1;\n",
  "src/name.ts": "export function shopName(): string {\n  return \"Corner shop\";\n}\n",
  "src/a.ts": "export class A {\n  refresh() {}\n}\n", "src/b.ts": "export class B {\n  refresh() {}\n}\n",
  "notes.md": "# price\n", "long.txt": Array.from({ length: 80 }, (_, i) => `line ${i + 1}`).join("\n"),
};
const rel = (p: string) => p.replace(WORKSPACE, "").replace(/^\//, "");
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  fs: {
    list: async (p: string) => { const at = rel(p) ? `${rel(p)}/` : ""; return [...new Set(Object.keys(FILES).filter((x) => x.startsWith(at)).map((x) => x.slice(at.length).split("/")[0] ?? ""))].map((name) => ({ name, kind: FILES[at + name] === undefined ? "dir" : "file", size: 10 })); },
    stat: async (p: string) => { const t = FILES[rel(p)]; return t === undefined ? { exists: false } : { exists: true, kind: "file", size: t.length, mtime: 1 }; },
    read: mocks.read, write: async () => ({}), watch: async () => () => {},
  },
  context: { workspace: "ws-goto" }, view: {}, ui: { setTitle: () => {}, toast: mocks.toast }, intents: { send: async () => ({}) }, invoke: async () => ({ status: "error" }),
  handle: (name: string, fn: (input: unknown) => Promise<unknown>) => { mocks.asked.set(name, fn); return () => {}; },
  get settings() { return mocks.settings; },
  on: (name: string, fn: (v: unknown) => void) => { const set = mocks.heard.get(name) ?? new Set(); mocks.heard.set(name, set.add(fn)); return () => { set.delete(fn); }; },
  kv: { get: async () => undefined, set: async () => {}, delete: async () => {}, list: async () => [] },
} }));
// happy-dom fires "selectionchange" synchronously while CodeMirror writes the DOM selection (see reopen.test.tsx).
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));

const slow = { timeout: 5000 };
let root: HTMLDivElement;
const editor = () => { const el = root.querySelector<HTMLElement>(".cm-editor"), v = el && EditorView.findFromDOM(el); if (!v) throw new Error("no editor"); return v; };
const front = () => root.querySelector('.tabs [data-on="true"]')?.getAttribute("title") ?? null;
/** "src/cart.ts:9": the file in front and the caret's line. */
const place = () => `${front()}:${editor().state.doc.lineAt(editor().state.selection.main.head).number}`;
const open = async (path: string, line?: number, column?: number) => {
  await act(async () => { await mocks.asked.get("editor.open.v1")?.({ path, line, column }); });
  await vi.waitFor(() => expect(front()).toBe(path), slow);
};
const key = async (k: string, more: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent("keydown", { key: k, code: k, bubbles: true, cancelable: true, ...more });
  await act(async () => { editor().contentDOM.dispatchEvent(e); await new Promise((r) => { setTimeout(r, 0); }); });
  return e;
};
/** Puts the caret on the first `name` after `from` in the file in front, as the arrows would. */
const caretOn = async (name: string, from = "") => { const v = editor(), t = v.state.doc.toString(), at = t.indexOf(name, t.indexOf(from)); await act(async () => { v.dispatch({ selection: { anchor: at + 1 }, userEvent: "select" }); }); };
const back = () => key("ArrowLeft", { altKey: true }), forward = () => key("ArrowRight", { altKey: true });
const pause = (ms: number) => act(async () => { await new Promise((r) => { setTimeout(r, ms); }); });
const more = async () => { await act(async () => { root.querySelector<HTMLElement>('.phead button[aria-label="More"]')?.click(); }); return [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]; };
const flip = async (on: boolean) => { mocks.settings = { labsGoTo: on }; await act(async () => { for (const fn of [...(mocks.heard.get("settings") ?? [])]) fn(mocks.settings); }); };

beforeEach(async () => {
  mocks.heard.clear(); mocks.settings = {}; mocks.toast.mockClear();
  mocks.read.mockReset().mockImplementation(async (p: string) => { const t = FILES[rel(p)]; if (t === undefined) throw Object.assign(new Error("gone"), { code: "not_found" }); return t; });
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(root.querySelector(".trow")).not.toBeNull(), slow);
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

it("Back returns to where the person was before each jump, and Forward goes on again", async () => {
  await open("src/cart.ts", 9);
  await open("src/price.ts", 3);
  await open("long.txt", 60);
  await back(); expect(place()).toBe("src/price.ts:3");
  await back(); expect(place()).toBe("src/cart.ts:9");
  expect((await back()).defaultPrevented).toBe(true); // nowhere to go: the page does not go back either
  expect(place()).toBe("src/cart.ts:9");
  await forward(); await forward(); expect(place()).toBe("long.txt:60");
});
it("a jump inside a file counts, moving the caret does not; the place follows edits above it", async () => {
  await open("long.txt", 5);
  await act(async () => { editor().dispatch({ selection: { anchor: editor().state.doc.line(9).from }, userEvent: "select" }); });
  await pause(450);
  await act(async () => { gotoLine(editor()); });
  const field = root.querySelector<HTMLInputElement>(".cm-goto-line input");
  if (!field) throw new Error("no Go to line");
  await act(async () => { field.value = "70"; field.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  await vi.waitFor(() => expect(place()).toBe("long.txt:70"), slow);
  await act(async () => { editor().dispatch({ changes: { from: 0, insert: "new\nnew\n" } }); });
  await back();
  expect(place()).toBe("long.txt:11");
});
it("a closed file opens again, and More has the rows only when there is somewhere to go", async () => {
  await open("src/cart.ts", 9);
  expect((await more()).map((r) => r.textContent).filter((t) => /^(Back|Forward)/.test(t ?? ""))).toEqual([]);
  await act(async () => { document.querySelector<HTMLElement>('.phead button[aria-label="More"]')?.click(); });
  await open("src/price.ts", 3);
  await act(async () => { root.querySelector<HTMLElement>('[aria-label="Close cart.ts"]')?.click(); });
  expect(root.querySelectorAll(".tabs .tab").length).toBe(1);
  const row = (await more()).find((r) => r.textContent?.startsWith("Back"));
  expect(row?.textContent).toContain("cart.ts, line 9");
  await act(async () => { row?.click(); });
  await vi.waitFor(() => expect(place()).toBe("src/cart.ts:9"), slow);
});
it("the side buttons of a mouse go back and forward", async () => {
  await open("src/cart.ts", 9); await open("src/price.ts", 3);
  const press = (button: number) => act(async () => { for (const type of ["mousedown", "mouseup"]) editor().contentDOM.dispatchEvent(new MouseEvent(type, { button, bubbles: true, cancelable: true })); await new Promise((r) => { setTimeout(r, 0); }); });
  await press(3); expect(place()).toBe("src/cart.ts:9");
  await press(4); expect(place()).toBe("src/price.ts:3");
});

it("off: F12 and the pressed name are left alone, and More says nothing of names", async () => {
  await open("src/cart.ts"); await caretOn("price", "receipt");
  expect((await key("F12")).defaultPrevented).toBe(false);
  expect((await more()).some((r) => /defined|used/.test(r.textContent ?? ""))).toBe(false);
  expect(place()).toBe("src/cart.ts:9");
});
it("F12 follows the import, reading no other file, and Back returns to the name", async () => {
  await flip(true); await open("src/cart.ts"); await caretOn("price", "receipt");
  mocks.read.mockClear();
  await key("F12");
  await vi.waitFor(() => expect(place()).toBe("src/price.ts:2"), slow);
  expect(new Set(mocks.read.mock.calls.map((c) => rel(c[0] as string)))).toEqual(new Set(["src/price.ts"]));
  expect(root.querySelector(".status")?.textContent).not.toContain("guess");
  await back(); expect(place()).toBe("src/cart.ts:9");
});
it("F12 on a name of the same file goes up to it, and Back down again", async () => {
  await flip(true); await open("src/cart.ts"); await caretOn("total", "receipt");
  await key("F12");
  await vi.waitFor(() => expect(place()).toBe("src/cart.ts:4"), slow);
  await back(); expect(place()).toBe("src/cart.ts:9");
});
it("a name found by its text is called a best guess; several are listed, and one is picked with the keys", async () => {
  await flip(true); await open("src/cart.ts"); await caretOn("shopName");
  await key("F12");
  await vi.waitFor(() => expect(place()).toBe("src/name.ts:1"), slow);
  await vi.waitFor(() => expect(root.querySelector(".status")?.textContent).toContain("Best guess for “shopName”"), slow);
  await back(); await caretOn("refresh");
  await key("F12");
  await vi.waitFor(() => expect(root.querySelectorAll(".goto-row").length).toBe(2), slow);
  expect(root.querySelector(".goto .fif-status")?.textContent).toBe("2 places. These are best guesses, the likeliest first.");
  expect(root.querySelector(".goto-row")?.textContent).toContain("refresh() {}");
  const list = root.querySelector(".goto [role=listbox]");
  await act(async () => { list?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })); });
  await act(async () => { list?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  await vi.waitFor(() => expect(place()).toBe("src/b.ts:2"), slow);
  expect(root.querySelector(".goto")).toBeNull();
});
it("none: says so in words and stays", async () => {
  await flip(true); await open("src/cart.ts"); await caretOn("useState");
  await key("F12");
  await vi.waitFor(() => expect(mocks.toast).toHaveBeenCalledWith("“useState” comes from preact/hooks, which is not in your workspace folder."), slow);
  expect(front()).toBe("src/cart.ts");
});
it("on the definition itself, and with Shift, it shows where the name is used: whole words, this kind of file", async () => {
  await flip(true); await open("src/price.ts"); await caretOn("price", "function");
  await key("F12");
  await vi.waitFor(() => expect(root.querySelectorAll(".fif-hit").length).toBeGreaterThan(0), slow);
  expect(root.querySelector<HTMLInputElement>(".fif input")?.value).toBe("price");
  expect([...root.querySelectorAll(".fif-hit")].map((h) => h.getAttribute("aria-label")?.split(":")[0])).toEqual(["src/cart.ts line 1", "src/cart.ts line 9", "src/price.ts line 2"]);
  expect(root.querySelector(".fif-scope")?.textContent).toBe("Only the whole word, in TypeScript and JavaScript filesLook everywhere");
  await act(async () => { root.querySelector<HTMLElement>(".fif-scope button")?.click(); });
  await vi.waitFor(() => expect(root.querySelector(".fif")?.textContent).toContain("const pricey"), slow);
  expect(root.querySelector(".fif")?.textContent).toContain("notes.md");
  expect(root.querySelector(".fif-scope")).toBeNull();
});
it("Alt+F12 shows the first lines beside the name; Escape puts them away, Enter goes there", async () => {
  await flip(true); await open("src/cart.ts"); await caretOn("price", "receipt");
  await key("F12", { altKey: true });
  await vi.waitFor(() => expect(root.querySelector(".ed-peek")).not.toBeNull(), slow);
  expect(root.querySelector(".ed-peek-w")?.textContent).toBe("src/price.ts, line 2");
  expect([...root.querySelectorAll(".ed-peek .l")].map((l) => l.textContent)).toEqual(["2export function price(cents: number): string {", "3  return (cents / 100).toFixed(2);", "4}"]);
  await key("Escape");
  expect(root.querySelector(".ed-peek")).toBeNull();
  expect(place()).toBe("src/cart.ts:9");
  await key("F12", { altKey: true });
  await vi.waitFor(() => expect(root.querySelector(".ed-peek")).not.toBeNull(), slow);
  await key("Enter");
  await vi.waitFor(() => expect(place()).toBe("src/price.ts:2"), slow);
  expect(editor().state.doc.toString()).toBe(FILES["src/price.ts"]);
});
it("switched off while in use, it is gone from the text and the menu", async () => {
  await flip(true); await open("src/cart.ts"); await caretOn("price", "receipt");
  expect((await more()).map((r) => r.textContent).join()).toMatch(/Where it is defined, price.*Where it is used/);
  await flip(false);
  expect((await key("F12")).defaultPrevented).toBe(false);
});
