// @vitest-environment happy-dom
// Suggestions as you write (Labs, `labsFinishLine`) through the app: off, words that are here, the keys, a model only once it is picked,
// asking once a pause, a key that ends the question, the count, files of secrets, and a model that does not answer.
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { undo } from "@codemirror/commands";
import { App } from "../src/App";
import { WORKSPACE } from "../src/paths";

type Req = { system: string; maxTokens: number; tools: unknown[]; textOnly: boolean; messages: { content: string }[] };
const mocks = vi.hoisted(() => ({
  stat: vi.fn(), read: vi.fn(), list: vi.fn(), write: vi.fn(), toast: vi.fn(), openView: vi.fn(), settings: {} as Record<string, unknown>,
  heard: new Map<string, Set<(v: unknown) => void>>(), context: { workspace: "ws-say" }, kv: new Map<string, unknown>(),
  models: [] as unknown[], asked: [] as { req: Req; signal: AbortSignal; push(c: unknown): void }[],
}));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  fs: mocks, context: mocks.context, handle: () => () => {}, view: {}, ui: { setTitle: () => {}, toast: mocks.toast, toastError: mocks.toast, openView: mocks.openView },
  intents: { send: async () => ({ ok: true }) }, invoke: async () => ({ status: "error" }), actions: { list: async () => [] }, capabilities: async () => ({}),
  get settings() { return mocks.settings; },
  on: (name: string, fn: (v: unknown) => void) => { const set = mocks.heard.get(name) ?? new Set(); mocks.heard.set(name, set.add(fn)); return () => { set.delete(fn); }; },
  kv: { get: async (k: string) => mocks.kv.get(k), set: async (k: string, v: unknown) => { mocks.kv.set(k, v); }, delete: async () => {}, list: async () => [] },
  model: {
    catalog: async () => ({ models: mocks.models, textOnlyOnce: true }),
    complete: (req: Req, { signal }: { signal: AbortSignal }) => {
      const waiting: unknown[] = []; let wake = () => {};
      mocks.asked.push({ req, signal, push: (c) => { waiting.push(c); wake(); } });
      return (async function* () { for (;;) { while (waiting.length) { const c = waiting.shift() as { type: string }; yield c; if (c.type === "done") return; } await new Promise<void>((ok, no) => { wake = ok; signal.addEventListener("abort", () => no(new Error("aborted"))); }); } })();
    },
  },
} }));
vi.setConfig({ testTimeout: 20_000 });
document.addEventListener("selectionchange", (e) => e.stopImmediatePropagation(), true);

const slow = { timeout: 6000 };
const CART = "app.use(json());\napp.use(json());\nconst customerName = 1;\n\n";
let FILES: Record<string, string> = {}, root: HTMLDivElement;
const $ = <T extends HTMLElement = HTMLElement>(sel: string) => root.querySelector<T>(sel);
const settle = (ms = 30) => act(async () => { await new Promise((r) => { setTimeout(r, ms); }); });
const editor = () => { const v = EditorView.findFromDOM($(".cm-host .cm-editor") as HTMLElement); if (!v) throw new Error("no editor"); return v; };
const text = () => editor().state.doc.toString();
const open = async (path: string) => {
  await vi.waitFor(() => expect($(`.trow[title="${path}"]`)).not.toBeNull(), slow);
  await act(async () => { $(`.trow[title="${path}"]`)?.click(); });
  await vi.waitFor(() => expect($('.tabs [data-on="true"]')?.title).toBe(path), slow);
  await settle(80);
};
/** Typed at the end, letter by letter, as a person does. */
const type = async (t: string) => { await act(async () => { editor().focus(); for (const c of t) { const at = editor().state.selection.main.head; editor().dispatch({ changes: { from: at, insert: c }, selection: { anchor: at + 1 }, userEvent: "input.type" }); } }); };
const toEnd = () => act(async () => { editor().focus(); editor().dispatch({ selection: { anchor: editor().state.doc.length } }); });
const key = async (k: string, more: KeyboardEventInit = {}) => { await act(async () => { editor().contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); }); };
const ghost = () => $(".cm-finish")?.textContent ?? null;
const until = (fn: () => void) => vi.waitFor(async () => { await act(async () => {}); fn(); }, slow);
const last = () => { const a = mocks.asked.at(-1); if (!a) throw new Error("nothing asked"); return a; };
const answer = async (t: string) => { const a = last(); for (let i = 0; i < t.length; i += 3) a.push({ type: "text", text: t.slice(i, i + 3) }); a.push({ type: "done", stopReason: "max_tokens" }); await settle(); };
const item = () => $<HTMLButtonElement>(".status .finish");
const rows = () => [...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')];
const pick = async (name: string) => { await act(async () => { item()?.click(); }); await until(() => expect(rows().some((r) => r.textContent?.includes(name))).toBe(true)); await act(async () => { rows().find((r) => r.textContent?.includes(name))?.click(); }); await settle(); };
const mount = async (settings: Record<string, unknown> = { labsFinishLine: true }) => { mocks.settings = settings; root = document.createElement("div"); document.body.appendChild(root); await act(async () => { render(<App />, root); }); };
const flip = async (s: Record<string, unknown>) => { mocks.settings = s; await act(async () => { for (const fn of [...(mocks.heard.get("settings") ?? [])]) fn(s); }); await settle(); };

beforeAll(async () => { await import("../src/finishline/load"); }, 60_000);
beforeEach(() => {
  FILES = { "cart.js": CART, ".env": "TOKEN=abcdefghij\nTOKEN=abcdefghij\n" };
  mocks.models = [{ provider: "p", id: "small-1", name: "Small", kind: "openai_compatible", default: true }];
  mocks.asked.length = 0; mocks.kv.clear(); mocks.toast.mockClear(); mocks.heard.clear();
  const rel = (p: string) => p.replace(`${WORKSPACE}/`, "");
  mocks.list.mockImplementation(async (p: string) => (p === WORKSPACE ? Object.entries(FILES).map(([name, t]) => ({ name, kind: "file", size: t.length, mtime: 1 })) : []));
  mocks.stat.mockImplementation(async (p: string) => { const f = FILES[rel(p)]; if (f === undefined) throw Object.assign(new Error("no such file"), { code: "not_found" }); return { kind: "file", exists: true, size: f.length, mtime: 1 }; });
  mocks.read.mockImplementation(async (p: string) => FILES[rel(p)] ?? "");
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); });

it("off, nothing of it; on, words that are here, and the keys that take them or put them away", async () => {
  await mount({}); await open("cart.js"); await toEnd(); await type("app.us"); await settle(250);
  expect(ghost()).toBeNull(); expect(item()).toBeNull();
  await flip({ labsFinishLine: true }); await until(() => expect(item()?.textContent).toBe("Suggestions: words here"));
  await type("e"); await until(() => expect(ghost()).toBe("(json());")); expect(text()).toBe(`${CART}app.use`);
  await type("("); expect(ghost()).toBe("json());"); // typed as it says: it goes on
  await key("ArrowRight", { ctrlKey: true }); expect(text().endsWith("app.use(json")).toBe(true); expect(ghost()).toBe("());");
  await key("Tab"); expect(text()).toBe(`${CART}app.use(json());`); expect(ghost()).toBeNull();
  await act(async () => { undo(editor()); }); expect(text().length).toBeLessThan(`${CART}app.use(json());`.length);
  await toEnd(); await key("Enter"); await type("return custo"); await until(() => expect(ghost()).toBe("merName")); await key("Escape"); expect(ghost()).toBeNull();
  await key("Tab"); expect(text()).not.toContain("customerNamecust"); expect(mocks.asked).toHaveLength(0);
  await flip({}); expect(item()).toBeNull();
});

it("asks a model only once one is picked, once a pause, and no more once a key is pressed", async () => {
  await mount(); await open("cart.js"); await until(() => expect(item()).not.toBeNull());
  await pick("Small"); await until(() => expect(item()?.textContent).toBe("Suggestions: Small")); expect(mocks.kv.get("mini.editor.finish.v1")).toMatchObject({ model: "p/small-1" });
  await toEnd(); await type("const total = "); await settle(150); await type("ad"); expect(mocks.asked).toHaveLength(0);
  await until(() => expect(mocks.asked).toHaveLength(1)); expect(JSON.parse(last().req.messages[0]?.content ?? "{}")).toMatchObject({ line: "const total = ad", file: "cart.js" });
  await type("d"); expect(last().signal.aborted).toBe(true); await until(() => expect(mocks.asked).toHaveLength(2));
  await answer("add(1, 2);\nmore();"); await until(() => expect(ghost()).toBe("(1, 2);"));
  await key("Escape"); await act(async () => { const h = editor().state.doc.length; editor().dispatch({ changes: { from: h - 1, to: h }, userEvent: "delete.backward" }); }); await type("d"); await until(() => expect(ghost()).toBe("(1, 2);")); expect(mocks.asked).toHaveLength(2); // remembered
  await act(async () => { item()?.click(); }); await until(() => expect(document.body.textContent).toContain("Asked 2 times today.")); expect(document.body.textContent).toContain("40 lines above the caret");
});

it("never in a file of secrets, and rests after three questions with no answer", async () => {
  mocks.kv.set("mini.editor.finish.v1", { model: "p/small-1" });
  await mount(); await open(".env"); await until(() => expect(item()?.textContent).toBe("Suggestions: Small")); await toEnd(); await type("TOK"); await settle(700); expect(mocks.asked).toHaveLength(0); expect(ghost()).toBeNull();
  await open("cart.js"); await toEnd();
  for (let i = 1; i <= 3; i++) { await type("abc "); await type("d"); await until(() => expect(mocks.asked).toHaveLength(i)); last().push({ type: "error", message: "out of order" }); await settle(); }
  await until(() => expect(item()?.textContent).toBe("Suggestions paused")); await type("x"); await settle(700); expect(mocks.asked).toHaveLength(3);
  await pick("Try again"); await until(() => expect(item()?.textContent).toBe("Suggestions: Small")); await type("y"); await until(() => expect(mocks.asked).toHaveLength(4));
});

it("a picked model that is gone is not replaced by another one", async () => {
  mocks.kv.set("mini.editor.finish.v1", { model: "p/old" }); await mount(); await open("cart.js"); await until(() => expect(item()?.textContent).toBe("Suggestions: words here")); await toEnd(); await type("const a = b"); await settle(600); expect(mocks.asked).toHaveLength(0);
});
