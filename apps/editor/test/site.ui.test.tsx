// @vitest-environment happy-dom
// Your page, checked as you save (Labs, `labsYourPage`) through the app, with a fake Browser at the other end of the link.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import type { Site } from "@mini/sdk/site";
import { App } from "../src/App";
import { WORKSPACE } from "../src/paths";
import { WAS_MS } from "../src/site/SavedCard";
import { GOOD_MS } from "../src/site/SiteStatus";

const m = vi.hoisted(() => ({
  stat: vi.fn(), read: vi.fn(), list: vi.fn(), write: vi.fn(), settings: {} as Record<string, unknown>, heard: new Map<string, Set<(v: unknown) => void>>(),
  consumed: [] as { id: string; range: string }[], subs: new Map<string, (v: unknown) => void>(), closed: 0, call: vi.fn(async (_n: string, _a: unknown): Promise<unknown> => ({ ok: true })), send: vi.fn(async (_: unknown) => ({ ok: true })), toast: vi.fn(), asks: [] as { action: string; answer(v: unknown): void }[],
}));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  fs: m, context: { workspace: "ws-run" }, handle: () => () => {}, view: {}, ui: { setTitle: () => {}, toast: m.toast, toastError: m.toast }, intents: { send: m.send },
  get settings() { return m.settings; },
  link: { consume: (id: string, o: { range: string }) => { if (id !== "coding.page") return { on: () => () => {}, call: async () => ({}), close: () => {} }; m.consumed.push({ id, range: o.range }); return { on: (e: string, fn: (v: unknown) => void) => { m.subs.set(e, fn); return () => { m.subs.delete(e); }; }, call: m.call, close: () => { m.closed++; } }; } },
  on: (name: string, fn: (v: unknown) => void) => { const set = m.heard.get(name) ?? new Set(); m.heard.set(name, set.add(fn)); return () => { set.delete(fn); }; },
  capabilities: async () => ({ "host.pty": { available: true } }), actions: { list: async () => [{ appId: "dev.mini.terminal", id: "terminal.task.run.v1" }] },
  call: (action: string) => new Promise((answer) => { m.asks.push({ action, answer }); }),
  kv: { get: async () => undefined, set: async () => {}, delete: async () => {}, list: async () => [] },
} }));

const CART = Array.from({ length: 20 }, (_, i) => (i === 10 ? "  const n: number = name;" : i === 16 ? "  return totl;" : `// ${i + 1}`)).join("\n");
const FILES: Record<string, string> = { "cart.ts": CART, "price.ts": "export {};\nfoo(\"a b\");\n", "same.ts": "a\nb\n", "package.json": '{ "scripts": { "typecheck": "tsc" } }' };
const slow = { timeout: 5000 };
let root: HTMLDivElement, mtime = 1000;
const O = "localhost:5173";
const site = (o: Partial<Site> = {}): Site => ({ id: "t1", address: O, title: "Shop", at: Date.now(), busy: false, errors: [], total: 0, ...o });
const broken = (o: Partial<Site> = {}): Site => site({ total: 3, errors: [{ words: "totl is not defined", path: "/src/cart.ts", line: 17 }, { words: "foo is not a function", path: "/home/pat/shop/price.ts", line: 2, column: 1 }, { words: "Load failed", times: 2 }], ...o });
const tell = async (...sites: Site[]) => { await act(async () => { m.subs.get("status")?.({ state: "up" }); m.subs.get("state")?.({ v: 1, sites }); await new Promise((x) => setTimeout(x, 60)); }); };
const flip = async (on: boolean) => { m.settings = { labsYourPage: on }; await act(async () => { for (const fn of [...(m.heard.get("settings") ?? [])]) fn(m.settings); }); };
const mount = async () => { root = document.createElement("div"); document.body.appendChild(root); await act(async () => { render(<App />, root); }); };
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 40)); root.querySelector<HTMLElement>(".cm-content")?.blur(); });
const front = (name: string) => vi.waitFor(() => expect(root.querySelector(`.tabs [data-on="true"][title="${name}"]`)).not.toBeNull(), slow);
const open = async (name: string) => {
  const row = () => root.querySelector<HTMLElement>(`.trow[title="${name}"]`);
  await vi.waitFor(() => expect(row()).not.toBeNull(), slow);
  await act(async () => { row()?.click(); });
  await front(name); await settle();
};
const editor = () => { const el = root.querySelector<HTMLElement>(".cm-editor"), v = el && EditorView.findFromDOM(el); if (!v) throw new Error("no editor"); return v; };
const marks = () => [...root.querySelectorAll(".cm-lastrun-mark")].map((e) => e.textContent);
const item = () => root.querySelector<HTMLElement>(".ed-lastrun");
const said = () => root.querySelector(".ed-problem p")?.textContent;
const caret = () => { const v = editor(); return v.state.doc.lineAt(v.state.selection.main.head).number; };
const press = async (el: Element | null | undefined) => { if (!el) throw new Error("nothing to press"); await act(async () => { (el as HTMLElement).click(); }); await settle(); };
const key = async (k: string, more: KeyboardEventInit = {}) => { await act(async () => { editor().contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); }); await settle(); };
const rows = () => [...document.querySelectorAll('[role="menuitem"]')];
const row = (words: string) => rows().find((e) => e.textContent?.includes(words));

beforeEach(() => {
  m.heard.clear(); m.subs.clear(); m.consumed = []; m.closed = 0; mtime = 1000;
  for (const f of [m.call, m.send, m.toast, m.write]) f.mockClear();
  vi.spyOn(EditorView.prototype, "focus").mockImplementation(() => {});
  m.settings = { labsYourPage: true };
  m.list.mockResolvedValue(Object.keys(FILES).map((name) => ({ name, kind: "file" })));
  m.stat.mockImplementation(async (p: string) => {
    if (p === WORKSPACE) return { exists: true, kind: "dir", name: "shop", size: 1, mtime: 1 };
    if (p.startsWith("/")) throw new Error("outside");
    return { exists: true, kind: "file", size: 1, mtime };
  });
  m.read.mockImplementation(async (p: string) => FILES[p.replace(`${WORKSPACE}/`, "")]);
});
afterEach(() => { act(() => render(null, root)); root.remove(); document.body.replaceChildren(); vi.restoreAllMocks(); });


const type = async (text: string) => { const v = editor(); await act(async () => { v.dispatch({ changes: { from: 0, insert: text } }); }); };
const save = async () => { await key("s", { ctrlKey: true }); await vi.waitFor(() => expect(m.write).toHaveBeenCalled(), slow); await settle(); };
/** The folder is looked through once a page names a file, so the first words take a moment. */
const words = async (text: string) => { for (let i = 0; i < 50 && item()?.textContent !== text; i++) await settle(); expect(item()?.textContent).toBe(text); };
const asked = () => m.call.mock.calls.filter(([name]) => name === "check").map(([, a]) => a as { save: string; files: string[] });

it("off: the Browser is not asked; switched on it is, and switched off everything goes", async () => {
  m.settings = {};
  await mount(); await open("cart.ts");
  expect(m.consumed).toEqual([]);
  await flip(true);
  expect(m.consumed).toEqual([{ id: "coding.page", range: "^1.0.0" }]);
  await tell(broken()); await words("3 errors on your page"); await settle();
  expect(marks()).toHaveLength(1);
  await flip(false); await settle();
  expect(marks()).toEqual([]); expect(item()).toBeNull(); expect(m.closed).toBe(1);
}, 20_000);

it("marks the lines a page's errors come from, and a press goes from one to the next, also across files", async () => {
  await mount(); await open("cart.ts"); await tell(broken());
  await words("3 errors on your page");
  await press(item()?.querySelector("button"));
  expect(caret()).toBe(17); expect(said()).toBe("totl is not defined");
  expect(root.querySelector(".ed-lastrun-from")?.textContent).toBe("From your page");
  await key("F8"); await front("price.ts"); await settle();
  expect(said()).toBe("foo is not a function");
  await press(root.querySelector(".ed-lastrun-more"));
  expect(rows().map((r) => r.textContent)).toEqual(expect.arrayContaining([expect.stringContaining("Line 17"), expect.stringContaining("Said 2 times")]));
  await press(row("Ask the Agent"));
  const sent = m.send.mock.calls[0]?.[0] as unknown as { intent: string; data: { attachments: { title: string; text: string }[] } };
  expect(sent.intent).toBe("ask.agent");
  expect(sent.data.attachments[0]?.text).toContain("cart.ts:17 totl is not defined");
  expect(sent.data.attachments.map((a) => a.title)).toContainEqual(expect.stringMatching(/^cart\.ts:12/));
}, 20_000);

it("another app's page on this computer is left alone, until it takes in a save made here", async () => {
  await mount(); await open("cart.ts");
  await tell(site({ total: 1, errors: [{ words: "Load failed" }] }));
  expect(item()).toBeNull();
  await type("// x\n"); await save();
  const [ask] = asked();
  expect(ask?.files).toEqual([expect.stringMatching(/cart\.ts$/)]);
  await tell(site({ total: 1, errors: [{ words: "Load failed" }], after: { save: ask?.save ?? "", what: "same" } }));
  expect(item()).toBeNull();
  await tell(site({ total: 1, errors: [{ words: "Load failed" }], after: { save: ask?.save ?? "", what: "updated" } }));
  expect(item()?.textContent).toBe("1 error on your page");
}, 20_000);

it("after a save it says that it checks, then that the page is fine, and only for a moment", async () => {
  await mount(); await open("cart.ts"); await tell(broken()); await words("3 errors on your page");
  await type("// x\n"); await save();
  const id = asked()[0]?.save ?? "";
  await tell(broken({ busy: true }));
  expect(item()?.textContent).toBe("Checking your page");
  await tell(site({ after: { save: id, what: "updated" } }));
  expect(item()?.textContent).toBe("Page updated, no errors"); expect(marks()).toEqual([]);
  await press(item()?.querySelector("button"));
  expect(m.call).toHaveBeenLastCalledWith("show", { id: "t1" });
  await act(async () => { await new Promise((r) => setTimeout(r, GOOD_MS + 100)); });
  expect(item()).toBeNull();
  await tell(site({ after: { save: id, what: "waits" } }));
  expect(item()?.textContent).toBe("Reload your page to see this"); // it stays until the next save
}, 20_000);

it("shows what the save changed while the page is out of sight, before and now, and says when nothing looks otherwise", async () => {
  const shot = "data:image/jpeg;base64,AAAA";
  m.call.mockImplementation(async (name: string) => (name === "picture" ? { before: shot, after: `${shot}BBBB`, w: 400, h: 240, all: false, spot: { x: 0.1, y: 0.2, w: 0.3, h: 0.1 } } : { ok: true }));
  m.write.mockImplementation(async (_p: string, text: string) => { FILES["cart.ts"] = text; });
  await mount(); await open("cart.ts"); await tell(site());
  await type("// x\n");
  expect(m.call.mock.calls.map(([n]) => n)).toEqual(["before"]); // once, as the person begins
  await type("// y\n"); await save();
  expect(m.call.mock.calls.map(([n]) => n)).toEqual(["before", "check"]);
  const id = asked()[0]?.save ?? "", card = () => root.querySelector(".pageshot");
  await tell(site({ after: { save: id, what: "updated", look: "changed", sight: true } }));
  expect(card()).toBeNull(); // it is marked on the page itself
  await tell(site({ after: { save: id, what: "updated", look: "changed" } }));
  await vi.waitFor(() => expect(card()).not.toBeNull(), slow);
  expect(card()?.querySelector(".mini-pageshot")?.getAttribute("data-side")).toBe("was");
  await act(async () => { await new Promise((r) => setTimeout(r, WAS_MS + 100)); });
  expect(card()?.querySelector(".mini-pageshot")?.getAttribute("data-side")).toBe("now");
  await press([...(card()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Before"));
  expect(card()?.querySelector(".mini-pageshot")?.getAttribute("data-side")).toBe("was");
  await press(card()?.querySelector('[aria-label="Close"]'));
  expect(card()).toBeNull();
  await type("// z\n"); await save(); await vi.waitFor(() => expect(asked()).toHaveLength(2), slow);
  await tell(site({ after: { save: asked()[1]?.save ?? "", what: "updated", look: "same" } }));
  expect(item()?.textContent).toBe("Page updated, looks the same");
  m.call.mockImplementation(async () => ({ ok: true })); m.write.mockImplementation(() => {}); FILES["cart.ts"] = CART;
}, 20_000);
