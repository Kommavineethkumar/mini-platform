// @vitest-environment happy-dom
// See a value when it runs (Labs, `labsSeeValue`) through the app, with a fake Terminal at the other end of the link: the line goes in
// and out by its key and by a right-click, what Terminal says stands beside it as text, and all of them come out, with Undo.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { undo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";
import { WORKSPACE } from "../src/paths";

const m = vi.hoisted(() => ({
  stat: vi.fn(), read: vi.fn(), list: vi.fn(), write: vi.fn(), settings: {} as Record<string, unknown>, heard: new Map<string, Set<(v: unknown) => void>>(),
  consumed: [] as string[], subs: new Map<string, (v: unknown) => void>(), closed: 0, call: vi.fn(async (_n: string, _a: unknown): Promise<unknown> => ({ ok: true, values: ["3", "2", "<b>1</b>"] })), toast: vi.fn(), send: vi.fn(async (_: unknown) => ({ ok: true })),
}));
vi.mock("@mini/sdk", () => ({ mini: {
  fs: m, context: { workspace: "ws-seen" }, handle: () => () => {}, view: {}, ui: { setTitle: () => {}, toast: m.toast, toastError: m.toast }, intents: { send: m.send },
  get settings() { return m.settings; },
  link: { consume: (id: string) => { if (id !== "coding.values") return { on: () => () => {}, call: async () => ({}), close: () => {} }; m.consumed.push(id); return { on: (e: string, fn: (v: unknown) => void) => { m.subs.set(e, fn); return () => { m.subs.delete(e); }; }, call: m.call, close: () => { m.closed++; } }; } },
  on: (name: string, fn: (v: unknown) => void) => { const set = m.heard.get(name) ?? new Set(); m.heard.set(name, set.add(fn)); return () => { set.delete(fn); }; },
  capabilities: async () => ({}), actions: { list: async () => [] }, call: async () => { throw new Error("not there"); }, invoke: async () => ({ status: "error" }),
  kv: { get: async () => undefined, set: async () => {}, delete: async () => {}, list: async () => [] },
} }));

const CART = "function total(list) {\n  let sum = 0;\n  return sum;\n}\n";
const slow = { timeout: 8000 };
let root: HTMLDivElement, disk: Record<string, string>, mtime = 1000;
const mount = async () => { root = document.createElement("div"); document.body.appendChild(root); await act(async () => { render(<App />, root); }); };
const settle = (ms = 40) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const open = async (name: string) => {
  const row = () => root.querySelector<HTMLElement>(`.trow[title="${name}"]`);
  await vi.waitFor(() => expect(row()).not.toBeNull(), slow);
  await act(async () => { row()?.click(); });
  await vi.waitFor(() => expect(root.querySelector(`.tabs [data-on="true"][title="${name}"]`)).not.toBeNull(), slow);
  await settle();
};
const editor = () => { const el = root.querySelector<HTMLElement>(".cm-editor"), v = el && EditorView.findFromDOM(el); if (!v) throw new Error("no editor"); return v; };
const text = () => editor().state.doc.toString();
const at = async (word: string, n = 0) => { let i = -1; for (let k = 0; k <= n; k++) i = text().indexOf(word, i + 1); await act(async () => { editor().dispatch({ selection: { anchor: i + 1 } }); }); };
const key = async () => { await act(async () => { editor().contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: "V", code: "KeyV", altKey: true, shiftKey: true, bubbles: true, cancelable: true })); }); await settle(); };
/** The key, pressed until the part that loads with the switch and the language's own are there. */
const add = async (word: string, n = 0) => { const was = text(); await vi.waitFor(async () => { await at(word, n); await key(); expect(text()).not.toBe(was); }, slow); };
const notes = () => [...root.querySelectorAll<HTMLElement>(".ed-value")];
const beside = () => notes().map((e) => [...e.children].map((c) => c.textContent).join(" | "));
const tell = async (state: unknown) => { await act(async () => { m.subs.get("state")?.(state); }); await settle(); };
const press = async (el: Element | null | undefined) => { if (!el) throw new Error("nothing to press"); await act(async () => { (el as HTMLElement).click(); }); await settle(); };
const row = (words: string) => [...document.querySelectorAll('[role="menuitem"]')].find((e) => e.textContent?.includes(words));
const save = async () => { await act(async () => { editor().contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: "s", code: "KeyS", keyCode: 83, ctrlKey: true, bubbles: true, cancelable: true })); }); await settle(80); };
const idIn = (t: string, n = 0) => [...t.matchAll(/mini:([a-z0-9]{4})/g)][n]?.[1] ?? "";
const ran = (o: object = {}) => ({ id: "r1", command: "node cart.js", folder: "/home/pat/shop", startedAt: 5e12, endedAt: 5e12 + 100, exit: 0, ...o });

beforeEach(() => {
  // A real focus has happy-dom move the selection in the middle of an update.
  vi.spyOn(EditorView.prototype, "focus").mockImplementation(() => {});
  m.heard.clear(); m.subs.clear(); m.consumed = []; m.closed = 0; mtime = 1000;
  disk = { "cart.js": CART, "other.py": "a = 1\nprint(\"mini:zzzz a =\", repr(a))\nprint(a)\n", ".env": "A=1\n", "secrets.json": "{}" };
  for (const f of [m.call, m.toast, m.write]) f.mockClear();
  m.settings = { labsSeeValue: true };
  m.list.mockImplementation(async () => Object.keys(disk).map((name) => ({ name, kind: "file", size: disk[name]?.length ?? 0 })));
  m.stat.mockImplementation(async (p: string) => { if (p === WORKSPACE || p === "/home/pat/shop") return { exists: true, kind: "dir", name: "shop", size: 1, mtime: 1 }; if (p.startsWith("/")) throw new Error("outside"); return { exists: true, kind: "file", size: 1, mtime }; });
  m.read.mockImplementation(async (p: string) => disk[p.replace(`${WORKSPACE}/`, "")]);
  m.write.mockImplementation(async (p: string, t: string) => { disk[p.replace(`${WORKSPACE}/`, "")] = t; mtime = 4e12; });
});
afterEach(() => { act(() => render(null, root)); root.remove(); document.body.replaceChildren(); vi.restoreAllMocks(); });

it("off: no key, nobody asked; switched off again, all of it goes", async () => {
  m.settings = {};
  await mount(); await open("cart.js"); await at("sum"); await key();
  expect(text()).toBe(CART);
  expect(m.consumed).toEqual([]);
  m.settings = { labsSeeValue: true };
  await act(async () => { for (const fn of [...(m.heard.get("settings") ?? [])]) fn(m.settings); });
  await add("sum");
  expect(m.consumed).toEqual(["coding.values"]);
  expect(notes()).toHaveLength(1);
  m.settings = {};
  await act(async () => { for (const fn of [...(m.heard.get("settings") ?? [])]) fn(m.settings); });
  await settle();
  expect([notes().length, m.closed]).toEqual([0, 1]);
}, 20_000);

it("the key puts one line in, and on that line takes it out; Undo is one step", async () => {
  await mount(); await open("cart.js"); await add("sum");
  const id = idIn(text());
  expect(text()).toBe(`function total(list) {\n  let sum = 0;\n  console.log("mini:${id}", { sum });\n  return sum;\n}\n`);
  expect(beside()).toEqual(["save the file, then run it"]);
  act(() => { undo(editor()); });
  expect(text()).toBe(CART);
  await add("list");
  await at("console"); await key();
  expect(text()).toBe(CART);
  // Where it can't go: nothing changes, and it says why.
  await at("function"); await key();
  expect(text()).toBe(CART);
  expect(m.toast.mock.lastCall?.[0]).toMatch(/^Put the cursor on a variable/);
}, 20_000);

it("what Terminal says stands beside the line, as text; a press lists the last ones", async () => {
  await mount(); await open("cart.js"); await add("sum"); await save();
  const id = idIn(text());
  expect(beside()).toEqual(["not run yet"]);
  await tell({ v: 1, runs: [ran({ endedAt: null })], places: [{ id, run: "r1", n: 12, last: "<img src=x onerror=alert(1)>" }, { id: "none", run: "r1", n: 1, last: "of no line" }] });
  expect(beside()).toEqual(["<img src=x onerror=alert(1)> | ran 12 times"]);
  expect(root.querySelector(".ed-value img")).toBeNull();
  expect(root.querySelector(".ed-values")?.textContent).toBe("1 value shown");
  await act(async () => { notes()[0]?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true })); }); await settle();
  expect(m.call).toHaveBeenLastCalledWith("list", { id, run: "r1" });
  expect([...document.querySelectorAll(".ed-values-list li")].map((e) => e.textContent)).toEqual(["3", "2", "<b>1</b>"]);
  expect(document.querySelector(".ed-values-note")?.textContent).toContain("Ran 12 times in “node cart.js”, still running.");
  await press(row("Take this line out"));
  expect(text()).toBe(CART);
}, 20_000);

it("a command that ended without it: did not run; an answer that can't be read is none", async () => {
  await mount(); await open("cart.js"); await add("sum"); await save();
  await tell({ v: 1, runs: [ran()], places: [] });
  expect(beside()).toEqual(["did not run"]);
  await tell({ v: 1, runs: "x", places: [{ id: "../x" }] });
  expect(beside()).toEqual(["not run yet"]);
}, 20_000);

it("takes them all out of the project, exactly those lines, and puts them back", async () => {
  const other = disk["other.py"];
  await mount(); await open("cart.js"); await add("sum"); await save();
  const mine = text();
  await press(root.querySelector(".ed-values"));
  await vi.waitFor(() => expect(row("Take them all out of the project")?.textContent).toContain("2 lines in 2 files"), slow);
  await press(row("Take them all out of the project"));
  await vi.waitFor(() => expect(m.toast.mock.lastCall).toEqual(["Took out 2 lines in 2 files.", "Put them back"]), slow);
  expect(disk["other.py"]).toBe("a = 1\nprint(a)\n");
  expect([text(), disk["cart.js"]]).toEqual([CART, CART]);
  await act(async () => { for (const fn of [...(m.heard.get("command") ?? [])]) fn({ name: "toast.action", args: { action: "Put them back" } }); });
  await vi.waitFor(() => expect(disk["other.py"]).toBe(other), slow);
  expect([text(), disk["cart.js"]]).toEqual([mine, mine]);
}, 20_000);
