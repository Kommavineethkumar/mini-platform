// @vitest-environment happy-dom
// Change code by saying so (Labs, `labsSayEdit`) through the app: off, the question before the first time, an answer in odd pieces,
// keeping all or a part, lines that change meanwhile, no model, a cancel, a fix with what a check said, and the switch flipped.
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

const slow = { timeout: 6000 }, YES = { change: true };
const CART = "import { rate } from \"./tax\";\n\nexport function total(xs) {\n  let sum = 0;\n  for (const x of xs) sum += x;\n  return sum;\n}\n\nconst KEY = \"sk-live-4f9a8b7c6d5e4f3a2b1c0d9e\";\n";
let FILES: Record<string, string> = {}, root: HTMLDivElement;
const $ = <T extends HTMLElement = HTMLElement>(sel: string) => root.querySelector<T>(sel);
const settle = (ms = 30) => act(async () => { await new Promise((r) => { setTimeout(r, ms); }); });
const editor = () => { const v = EditorView.findFromDOM($(".cm-host .cm-editor") as HTMLElement); if (!v) throw new Error("no editor"); return v; };
const text = () => editor().state.doc.toString();
const open = async (path: string) => {
  await vi.waitFor(() => expect($(`.trow[title="${path}"]`)).not.toBeNull(), slow);
  await act(async () => { $(`.trow[title="${path}"]`)?.click(); });
  await vi.waitFor(() => expect($('.tabs [data-on="true"]')?.title).toBe(path), slow);
  await settle(60);
};
const caret = (line: number, to?: number) => act(async () => { const { doc } = editor().state; editor().dispatch({ selection: { anchor: doc.line(line).from, head: to ? doc.line(to).to : doc.line(line).from } }); });
const key = async (k: string, more: KeyboardEventInit = {}, at: Element = document.activeElement ?? document.body) => { await act(async () => { at.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); }); await settle(); };
const say = () => key("I", { code: "KeyI", ctrlKey: true, shiftKey: true }, $(".cm-content") as Element);
const panel = () => $(".say-panel"), field = () => $<HTMLInputElement>(".say-field input");
const words = async (w: string) => { await act(async () => { const f = field() as HTMLInputElement; f.value = w; f.dispatchEvent(new Event("input", { bubbles: true })); }); };
const press = async (name: string) => { const b = [...root.querySelectorAll("button")].find((x) => x.textContent?.startsWith(name) || x.getAttribute("aria-label") === name); expect(b, name).toBeTruthy(); await act(async () => { b?.click(); }); await settle(); };
const until = (fn: () => void) => vi.waitFor(async () => { await act(async () => {}); fn(); }, slow);
const says = (w: string) => until(() => expect(panel()?.textContent).toContain(w));
const last = () => { const a = mocks.asked.at(-1); if (!a) throw new Error("nothing asked"); return a; };
const sent = () => JSON.parse(last().req.messages[0]?.content ?? "{}");
const answer = async (t: string, stop = "stop") => { const a = last(); for (let i = 0; i < t.length; i += 5) a.push({ type: "text", text: t.slice(i, i + 5) }); a.push({ type: "done", stopReason: stop }); await settle(); };
const added = () => [...root.querySelectorAll(".cm-say-line")].map((l) => l.textContent), gone = () => [...root.querySelectorAll(".cm-say-del")].map((l) => l.textContent);
const mount = async (settings: Record<string, unknown> = { labsSayEdit: true }) => { mocks.settings = settings; root = document.createElement("div"); document.body.appendChild(root); await act(async () => { render(<App />, root); }); };
const flip = async (s: Record<string, unknown>) => { mocks.settings = s; await act(async () => { for (const fn of [...(mocks.heard.get("settings") ?? [])]) fn(s); }); await settle(); };

// Read once ahead of the checks: making it ready takes longer than one of them may wait.
beforeAll(async () => { await import("../src/sayedit/load"); }, 60_000);
beforeEach(() => {
  FILES = { "cart.js": CART, "data.json": '{\n  "a": 1,\n  "b": 2,,\n  "c": 3\n}\n', ".env": "TOKEN=abcdefghij\n", "note.txt": "hello\n" };
  mocks.models = [{ provider: "p", id: "small-1", name: "Small", kind: "openai_compatible", default: true }];
  mocks.asked.length = 0; mocks.kv.clear(); mocks.kv.set("mini.editor.ask.v1", { ...YES }); mocks.toast.mockClear(); mocks.heard.clear(); mocks.openView.mockClear();
  const rel = (p: string) => p.replace(`${WORKSPACE}/`, "");
  mocks.list.mockImplementation(async (p: string) => (p === WORKSPACE ? Object.entries(FILES).map(([name, t]) => ({ name, kind: "file", size: t.length, mtime: 1 })) : []));
  mocks.stat.mockImplementation(async (p: string) => { const f = FILES[rel(p)]; if (f === undefined) throw Object.assign(new Error("no such file"), { code: "not_found" }); return { kind: "file", exists: true, size: f.length, mtime: 1 }; });
  mocks.read.mockImplementation(async (p: string) => FILES[rel(p)] ?? "");
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); });

it("off, there is nothing of it; on, the bar over a selection has it", async () => {
  await mount({}); await open("cart.js"); await caret(4, 5);
  expect(root.textContent).not.toContain("Change…");
  await say(); expect(panel()).toBeNull();
  await flip({ labsSayEdit: true }); await settle(60);
  await press("Change…"); await until(() => expect(panel()).not.toBeNull()); expect(panel()).not.toBeNull(); expect(document.activeElement).toBe(field());
  await words("x"); await key("Enter"); expect(mocks.asked).toHaveLength(1);
  await flip({}); expect(panel()).toBeNull(); expect(last().signal.aborted).toBe(true); expect(text()).toBe(CART);
});

it("asks before the first time, sends little and nothing secret, shows the lines, and keeps them as one Undo step", async () => {
  mocks.kv.clear();
  await mount(); await open("cart.js"); await caret(5); await say();
  await says("Lines 3 to 7, total. Asks Small");
  await words("use reduce"); await key("Enter");
  await says("Before the first time"); expect(mocks.asked).toHaveLength(0);
  await press("Send to Small");
  expect(mocks.kv.get("mini.editor.ask.v1")).toMatchObject({ change: true });
  expect(document.activeElement).toBe(field());
  const { req } = last();
  expect(req).toMatchObject({ tools: [], textOnly: true }); expect(JSON.stringify(req)).not.toContain("sk-live"); expect(sent()).toMatchObject({ request: "use reduce", file: "cart.js" });
  await answer("```js\nexport function total(xs) {\n  return xs.reduce((a, x) => a + x, 0);\n}\n```");
  await says("3 lines removed, 1 added");
  expect(added()).toEqual(["  return xs.reduce((a, x) => a + x, 0);"]); expect(gone()).toHaveLength(3); expect(text()).toBe(CART);
  await key("Enter", { ctrlKey: true });
  const done = CART.replace(/ {2}let sum[\s\S]*?return sum;/, "  return xs.reduce((a, x) => a + x, 0);");
  expect(text()).toBe(done); expect(panel()).toBeNull(); expect(mocks.write).not.toHaveBeenCalled();
  expect([...root.querySelectorAll('[role="status"]')].some((r) => r.textContent === "Kept: 3 lines removed, 1 added. Not saved yet.")).toBe(true);
  await act(async () => { undo(editor()); }); expect(text()).toBe(CART);
});

it("is in the menu beside the file too, and says less of saving when files save themselves", async () => {
  await mount({ labsSayEdit: true, autosave: true }); await open("note.txt"); await caret(1);
  await press("Ask the Agent about the selection"); await act(async () => { [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent?.includes("Change it here"))?.click(); }); await settle();
  expect(document.activeElement).toBe(field()); await words("bye"); await key("Enter"); await answer("bye"); await says("1 line removed, 1 added"); await press("Keep");
  expect(text()).toBe("bye\n"); expect([...root.querySelectorAll('[role="status"]')].some((r) => r.textContent === "Kept: 1 line removed, 1 added.")).toBe(true);
});

it("puts a value that was taken out back in, where the answer has its mark", async () => {
  await mount(); await open("cart.js"); await caret(9); await say(); await words("name it API_KEY"); await key("Enter");
  expect(sent().lines).toBe('const KEY = "[hidden-1]";');
  await answer('const API_KEY = "[hidden-1]";'); await says("1 line removed, 1 added"); await key("Enter", { ctrlKey: true });
  expect(text()).toContain('const API_KEY = "sk-live-4f9a8b7c6d5e4f3a2b1c0d9e";');
});

it("leaves a change out, refines, and goes back to the earlier one", async () => {
  await mount(); await open("cart.js"); await caret(4, 6); await say(); await words("clearer"); await key("Enter");
  await answer("  let all = 0;\n  for (const x of xs) sum += x;\n  return all;"); await says("2 lines removed, 2 added");
  expect(root.querySelectorAll(".cm-say-acts button")).toHaveLength(0); // one line between them: they belong together
  await words("other names"); await key("Enter");
  expect(sent().previous).toEqual({ requests: ["clearer"], answer: "  let all = 0;\n  for (const x of xs) sum += x;\n  return all;" });
  await answer("  // Adds them all.\n  let sum = 0;\n  for (const x of xs) sum += x;\n\n  return sum;"); await says("2 lines added");
  await says("2 of 2");
  const acts = () => [...root.querySelectorAll<HTMLButtonElement>(".cm-say-acts button")]; expect(acts()).toHaveLength(2);
  await act(async () => { acts()[1]?.click(); }); await says("1 left out"); expect(acts()[1]?.textContent).toBe("Put back in");
  await key("ArrowUp", {}, field() as Element); await says("1 of 2"); await key("ArrowDown", {}, field() as Element); await says("1 left out");
  await press("Keep"); expect(text()).toBe(CART.replace("  let sum", "  // Adds them all.\n  let sum"));
});

it("says when the lines changed meanwhile, asks again for how they are, and leaves typing elsewhere alone", async () => {
  await mount(); await open("cart.js"); await caret(4, 6); await say(); await words("shorter"); await key("Enter");
  await act(async () => { editor().dispatch({ changes: { from: 0, insert: "// top\n" } }); });
  await answer("  return xs.length;"); await says("3 lines removed, 1 added");
  const at = text().indexOf("let sum");
  await act(async () => { editor().dispatch({ changes: { from: at, insert: "/* a */ " } }); }); await says("These lines changed since you asked"); expect(added()).toEqual([]);
  await act(async () => { editor().dispatch({ changes: { from: at, to: at + 8 } }); }); await says("3 lines removed, 1 added"); // as they were again
  await act(async () => { editor().dispatch({ changes: { from: at, insert: "/* b */ " } }); });
  await press("Ask again for how they are now"); expect(sent().lines).toContain("/* b */"); expect(sent().request).toBe("shorter"); expect(sent().previous).toBeUndefined();
  await answer("  return 1;"); await says("3 lines removed, 1 added"); await press("Keep"); expect(text()).toContain("// top\n"); expect(text()).toContain("{\n  return 1;\n}");
});

it("keeps its place when the whole text is read again from the disk", async () => {
  await mount(); await open("cart.js"); await caret(4, 6); await say(); await words("shorter"); await key("Enter"); await answer("  return 3;"); await says("3 lines removed, 1 added");
  await act(async () => { const { length } = editor().state.doc; editor().dispatch({ changes: { from: 0, to: length, insert: `// new\n${CART}// end\n` } }); });
  await says("3 lines removed, 1 added"); await press("Keep"); expect(text()).toBe(`// new\n${CART.replace(/ {2}let sum[\s\S]*?return sum;/, "  return 3;")}// end\n`);
});

it("writes at an empty line; Escape puts one thing away at a time and stops the question", async () => {
  await mount(); await open("cart.js"); await caret(8); await say(); expect(field()?.placeholder).toBe("What should be here?"); expect($(".say-chips")).toBeNull();
  await words("a label"); await key("Enter"); expect(sent()).not.toHaveProperty("lines");
  await key("Escape"); expect(last().signal.aborted).toBe(true); expect(field()?.value).toBe("a label");
  await key("Enter"); await answer("export const label = 1;"); await says("1 line added"); await key("Escape"); expect(panel()).toBeNull(); expect(text()).toBe(CART); expect(editor().hasFocus).toBe(true);
});

it("what was typed at the empty line meanwhile is a line to change, never written over unseen", async () => {
  await mount(); await open("cart.js"); await caret(8); await say(); await words("a label"); await key("Enter");
  await act(async () => { editor().dispatch({ changes: { from: editor().state.doc.line(8).from, insert: "const mine = 1;" } }); });
  await answer("const label = 2;"); await says("These lines changed since you asked"); await press("Ask again for how they are now"); await settle();
  expect(sent().lines).toBe("const mine = 1;"); await answer("const mine = 1;\nconst label = 2;"); await says("1 line added"); await press("Keep"); expect(text()).toContain("const mine = 1;\nconst label = 2;\nconst KEY");
});

it("says what went wrong, and offers nothing of an answer that was cut off", async () => {
  await mount(); await open("cart.js"); await caret(4); await say(); await words("x"); await key("Enter");
  await answer("export function total() {\n  return 1;\n", "max_tokens"); await says("cut off before the end"); expect(added()).toEqual([]);
  await press("Try again"); await answer("CANNOT: it is short already."); await says("it is short already.");
  await press("Try again"); await answer(CART.split("\n").slice(2, 7).join("\n")); await says("left the lines as they are"); expect(text()).toBe(CART);
});

it("with no model, a coding agent only, or a file of secrets, says so and sends nothing", async () => {
  mocks.models = []; await mount(); await open("cart.js"); await caret(4); await say(); await says("Choose a model in Settings › Models"); await press("Open Settings › Models"); expect(mocks.openView).toHaveBeenCalled();
  await key("Escape", {}, field() as Element); mocks.models = [{ provider: "c", id: "cc", kind: "claude_code", default: true }]; await say(); await says("coding agents"); await key("Escape", {}, field() as Element);
  mocks.models = [{ provider: "p", id: "small-1", kind: "openai", default: true }]; await open(".env"); await say(); await says("nothing from it is sent"); await words("x"); await key("Enter"); expect(mocks.asked).toHaveLength(0);
});

it("offers to fix what a check says is wrong there, and sends what it says", async () => {
  await mount({ labsSayEdit: true, labsProblems: true }); await open("data.json");
  await until(() => expect($(".cm-problem")).not.toBeNull());
  await caret(3); await say(); await press("Fix the problem on this line"); expect(sent().problem).toMatch(/^Line 3: /); expect(sent().lines).toBe('  "b": 2,,');
  await answer('  "b": 2,'); await says("“Fix the problem here”"); await press("Keep"); expect(text()).toContain('"b": 2,\n');
});

it("another file and back: the question goes on and waits there; closing the file ends it", async () => {
  await mount(); await open("cart.js"); await caret(4, 6); await say(); await words("x"); await key("Enter");
  await open("note.txt"); expect(panel()).toBeNull();
  await answer("  return 2;"); expect(mocks.toast).toHaveBeenCalledWith("The change to cart.js is ready to look at");
  await act(async () => { $('.tabs .name[title="cart.js"]')?.click(); }); await settle(60); await says("3 lines removed, 1 added"); expect(added()).toEqual(["  return 2;"]);
  await say(); await words("y"); await key("Enter"); const { signal } = last(); await press("Close cart.js"); await until(() => expect(signal.aborted).toBe(true));
});
