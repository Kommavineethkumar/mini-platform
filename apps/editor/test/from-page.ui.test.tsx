// @vitest-environment happy-dom
// From the page to its code (src/frompage) through the app: a part of a page arrives as view params, over a real folder.
import { EditorView } from "@codemirror/view";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { gitHost } from "./gitHost";

const mocks = vi.hoisted(() => ({
  host: null as unknown as ReturnType<typeof import("./gitHost").gitHost>, kv: new Map<string, unknown>(), toast: vi.fn(), send: vi.fn(), invoke: vi.fn(),
  params: undefined as unknown, heard: new Map<string, Set<(v: unknown) => void>>(),
}));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  get fs() { return mocks.host.fs; }, get git() { return mocks.host.git; }, settings: {}, invoke: mocks.invoke, cap: async () => ({}),
  kv: {
    get: async (k: string) => structuredClone(mocks.kv.get(k)), set: async (k: string, v: unknown) => { mocks.kv.set(k, structuredClone(v)); }, delete: async (k: string) => { mocks.kv.delete(k); },
    list: async (head: string) => [...mocks.kv.keys()].filter((k) => k.startsWith(head)),
  },
  context: { workspace: "w" }, handle: () => () => {}, view: { instance: "v1", get params() { return mocks.params; } }, intents: { send: mocks.send },
  ui: { setTitle: () => {}, toast: mocks.toast, toastError: mocks.toast },
  on: (name: string, fn: (v: unknown) => void) => { const set = mocks.heard.get(name) ?? new Set(); mocks.heard.set(name, set.add(fn)); return () => { set.delete(fn); }; },
} }));
// happy-dom reports a selection change in the middle of a CodeMirror update; browsers do it afterwards (see reopen.test.tsx).
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));
vi.setConfig({ testTimeout: 40_000 });
const soon = (fn: () => unknown) => vi.waitFor(fn, { timeout: 8_000 });

const PAGE = `<main>\n  <h1>Open until six</h1>\n  <button\n    class="send"\n  >\n    Tell me\n  </button>\n</main>\n`;
const BUTTON = { v: 1, url: "http://localhost:8080/", tag: "button", classes: ["send"], text: "Tell me", rect: { x: 0, y: 300, w: 400, h: 40 }, view: { w: 800, h: 600 } };
let root: HTMLDivElement;
const mount = async () => { root = document.createElement("div"); document.body.appendChild(root); await act(async () => { render(<App />, root); }); };
const arrive = async (part: unknown) => { await act(async () => { for (const fn of mocks.heard.get("command") ?? []) fn({ name: "view.params", args: { params: { part } } }); }); };
const card = () => root.querySelector<HTMLElement>(".frompage");
const rows = () => [...root.querySelectorAll<HTMLElement>(".frompage-row")].map((r) => [...r.children].map((c) => c.textContent).join(" "));
const press = async (name: string) => { const b = [...root.querySelectorAll<HTMLElement>(".frompage button")].find((x) => (x.textContent ?? "").includes(name) || x.getAttribute("aria-label") === name); if (!b) throw new Error(`no ${name}`); await act(async () => { b.click(); }); };
const at = () => { const el = root.querySelector<HTMLElement>(".cm-editor"), v = el && EditorView.findFromDOM(el); if (!v) throw new Error("no editor"); return { line: v.state.doc.lineAt(v.state.selection.main.head).number, lit: el.querySelectorAll(".cm-place-lit").length }; };

beforeEach(() => {
  localStorage.clear(); mocks.heard.clear(); mocks.kv.clear(); mocks.params = undefined;
  for (const f of [mocks.toast, mocks.send, mocks.invoke]) f.mockReset();
  mocks.send.mockResolvedValue({ ok: true }); mocks.invoke.mockResolvedValue({ status: "error" });
  const h = gitHost(); mocks.host = h;
  h.put("index.html", PAGE); h.put("site.css", "h1 { margin: 0; }\n.send {\n  color: red;\n}\n");
});
afterEach(() => { act(() => render(null, root)); root.remove(); mocks.host.end(); });

it("opens the lines that draw the part, lit, and says where it is styled", async () => {
  await mount();
  await arrive(BUTTON);
  await soon(() => expect(rows()).toEqual(["Drawn in index.html line 3", "Styled in site.css line 2"]));
  await soon(() => expect(at()).toEqual({ line: 3, lit: 5 }));
  expect(card()?.textContent).toContain("ButtonTell me");
  expect(card()?.querySelector(".frompage-map")).not.toBeNull();
  await press("site.css");
  await soon(() => expect(at()).toEqual({ line: 2, lit: 3 }));
  expect(root.querySelector(".frompage-row[aria-current]")?.textContent).toContain("site.css");
});

it("goes back to the part on its page, in the tab that shows it", async () => {
  await mount();
  await arrive(BUTTON);
  await soon(() => expect(rows()).toHaveLength(2));
  await press("localhost:8080");
  expect(mocks.send).toHaveBeenCalledWith({ intent: "open.url", data: { url: "http://localhost:8080/", again: true, quote: "Tell me" } });
});

it("opens for a part it was started with, and Escape or Close puts the card away", async () => {
  mocks.params = { part: BUTTON };
  await mount();
  await soon(() => expect(rows()).toHaveLength(2));
  await act(async () => { card()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  expect(card()).toBeNull();
  await arrive(BUTTON);
  await soon(() => expect(rows()).toHaveLength(2));
  await press("Close");
  expect(card()).toBeNull();
});

it("says when nothing in the folder looks like it, and offers to search for its words", async () => {
  await mount();
  await arrive({ ...BUTTON, classes: [], text: "Nowhere to be found" });
  await soon(() => expect(card()?.textContent).toContain("No line in this workspace folder looks like it."));
  await press("Find its words in files");
  await soon(() => expect(root.querySelector<HTMLInputElement>('input[placeholder*="ind"]')?.value ?? "").toBe("Nowhere to be found"));
  expect(card()).toBeNull();
});

it("shows nothing for something that is not a part", async () => {
  await mount();
  await arrive({ tag: "<script>", url: "javascript:alert(1)" });
  await act(async () => { await new Promise((r) => setTimeout(r, 60)); });
  expect(card()).toBeNull();
});
