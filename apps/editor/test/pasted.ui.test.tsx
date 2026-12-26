// @vitest-environment happy-dom
// "Paste an error" through the app: a trace pasted into Quick open or the welcome screen's field, and a selection from Terminal,
// become a list of places in this folder to walk through.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";
import { WORKSPACE } from "../src/paths";

const m = vi.hoisted(() => ({ stat: vi.fn(), read: vi.fn(), list: vi.fn(), write: vi.fn(), heard: new Map<string, Set<(v: unknown) => void>>(), send: vi.fn(async (_: unknown) => ({ ok: true })), toast: vi.fn() }));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  fs: m, context: { workspace: "ws-paste" }, handle: () => () => {}, view: {}, ui: { setTitle: () => {}, toast: m.toast, toastError: m.toast }, intents: { send: m.send }, settings: {},
  on: (name: string, fn: (v: unknown) => void) => { const set = m.heard.get(name) ?? new Set(); m.heard.set(name, set.add(fn)); return () => { set.delete(fn); }; },
  kv: { get: async () => undefined, set: async () => {}, delete: async () => {}, list: async () => [] },
} }));

const FILES: Record<string, string> = { "cart.ts": Array.from({ length: 20 }, (_, i) => `// ${i + 1}`).join("\n"), "price.ts": "a\nb\nc\n" };
const LOG = [
  "cart.ts(11,3): error TS2322: Type 'number' is not assignable to type 'string'.",
  "/home/runner/work/shop/shop/price.ts:2:1 - error TS2304: Cannot find name 'b'.",
  "cart.ts(17,3): error TS2304: Cannot find name 'totl'.",
  "lib/gone.ts(1,1): error TS1: Gone.", "    at x (/home/runner/work/shop/shop/node_modules/z/i.js:1:1)",
].join("\n");
const slow = { timeout: 5000 };
let root: HTMLDivElement;
const editor = () => { const el = root.querySelector<HTMLElement>(".cm-editor"), v = el && EditorView.findFromDOM(el); if (!v) throw new Error("no editor"); return v; };
const caret = () => { const v = editor(); return `${root.querySelector('.tabs [data-on="true"]')?.getAttribute("title")}:${v.state.doc.lineAt(v.state.selection.main.head).number}`; };
const at = (place: string) => vi.waitFor(() => expect(caret()).toBe(place), slow);
const button = (words: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.includes(words) || b.getAttribute("aria-label") === words);
const press = async (words: string) => { const b = button(words); if (!b) throw new Error(`no ${words}`); await act(async () => { b.click(); }); };
const key = async (k: string, more: KeyboardEventInit = {}, on: EventTarget = document.activeElement ?? window) => { await act(async () => { on.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); }); };
const paste = async (el: Element | null, text: string) => {
  if (!el) throw new Error("nowhere to paste");
  const e = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(e, "clipboardData", { value: { getData: () => text } });
  await act(async () => { el.dispatchEvent(e); });
  return e;
};
const panel = () => root.querySelector(".qo.pasted");
const rows = () => [...root.querySelectorAll('.pasted [role="option"]')].map((r) => r.getAttribute("aria-label"));
const listed = () => vi.waitFor(() => expect(rows().length).toBeGreaterThan(0), slow);
const quick = async () => { await press("Open a file"); await vi.waitFor(() => expect(root.querySelector(".qo-in input")).not.toBeNull(), slow); return root.querySelector(".qo-in input"); };
const status = () => root.querySelector(".ed-places")?.textContent ?? "";

beforeEach(async () => {
  m.heard.clear();
  m.list.mockImplementation(async () => Object.keys(FILES).map((name) => ({ name, kind: "file" })));
  m.stat.mockImplementation(async (p: string) => { if (p === WORKSPACE) return { exists: true, kind: "dir", name: "shop" }; if (p.startsWith("/")) throw new Error("outside"); return { exists: true, kind: "file", size: 1, mtime: 1 }; });
  m.read.mockImplementation(async (p: string) => FILES[p.replace(`${WORKSPACE}/`, "")]);
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(button("Paste an error")).toBeTruthy(), slow);
});
afterEach(() => { act(() => render(null, root)); root.remove(); document.body.replaceChildren(); });

it("a trace pasted into Quick open is a list of the places that are here, file by file, and the rest is counted", async () => {
  await paste(await quick(), LOG);
  await listed();
  expect(rows()).toEqual([
    "cart.ts, line 11: Type 'number' is not assignable to type 'string'. (TS2322)", "cart.ts, line 17: Cannot find name 'totl'. (TS2304)", "price.ts, line 2: Cannot find name 'b'. (TS2304)",
  ]);
  expect(panel()?.querySelector("h2")?.textContent).toBe("3 places from pasted text");
  expect(panel()?.querySelector(".pasted-notes")?.textContent).toBe("1 more in packages. 1 place names a file that is not in this folder. The text names files by another folder, so they were matched by the end of their path.");
  await key("ArrowDown"); await key("Enter");
  await at("cart.ts:17");
  expect(panel()).toBeNull();
  expect(status()).toContain("2 of 3: Cannot find name 'totl'.");
  await key("F8", {}, window); await at("price.ts:2");
  await key("F8", {}, window); await at("cart.ts:11");
  await key("F8", { shiftKey: true }, window); await at("price.ts:2");
  await key("F8", { altKey: true }, editor().contentDOM); await at("cart.ts:11");
  // The words open the list again, on the one that was opened last; × is done with it.
  await press("1 of 3"); expect(root.querySelector('.pasted [aria-selected="true"]')?.textContent).toContain("Opened");
  await key("Escape"); expect(panel()).toBeNull(); expect(status()).toContain("1 of 3");
  await press("Close this list"); expect(root.querySelector(".ed-places")).toBeNull();
  await key("F8", {}, window); expect(caret()).toBe("cart.ts:11");
});

it("one pasted line, and lines that name no place, stay in Quick open as before", async () => {
  const input = await quick();
  expect((await paste(input, "cart.ts:3")).defaultPrevented).toBe(false);
  expect((await paste(input, "hello\nthere")).defaultPrevented).toBe(false);
  expect(panel()).toBeNull();
});

it("the welcome screen asks for the text, and says when nothing of it is here", async () => {
  await press("Paste an error");
  await vi.waitFor(() => expect(root.querySelector(".pasted textarea")).not.toBeNull(), slow);
  await paste(root.querySelector(".pasted textarea"), "other/x.py:3: boom\nnope");
  await vi.waitFor(() => expect(panel()?.textContent).toContain("None of the files it names is in this folder."), slow);
  await press("Paste something else");
  const field = root.querySelector<HTMLTextAreaElement>(".pasted textarea");
  if (!field) throw new Error("no field");
  await act(async () => { field.value = "see price.ts:3"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  await press("Find the places"); await listed();
  expect(rows()).toEqual(["price.ts, line 3: see"]);
  await key("Escape"); expect(status()).toContain("1 place from pasted text");
});

it("a selection from Terminal opens the same list, under its own name", async () => {
  await act(async () => { for (const fn of m.heard.get("intent") ?? []) fn({ intent: "open.places", data: { text: LOG, cwd: "/home/pat/shop" } }); });
  await listed();
  expect(panel()?.querySelector("h2")?.textContent).toBe("3 places from Terminal");
});

it("a line past the end of the file is said, because the text may be from another version", async () => {
  m.toast.mockClear();
  await paste(await quick(), "price.ts:90:1\ncart.ts:2:1"); await listed();
  await key("Enter");
  await vi.waitFor(() => expect(m.toast).toHaveBeenCalledWith("price.ts has only 4 lines here, so line 90 is not in it. The text may be from another version."), slow);
  m.toast.mockClear(); await press("Next place"); await at("cart.ts:2"); expect(m.toast).not.toHaveBeenCalled();
});

it("another panel takes its place, and the status bar brings it back", async () => {
  await paste(await quick(), LOG); await listed();
  await key("Escape"); await quick();
  expect(panel()).toBeNull(); expect(status()).toContain("3 places from pasted text");
});
