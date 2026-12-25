// @vitest-environment happy-dom
// Code in your notes (Labs, `labsCodeNotes`) through the app: where Save to Notes shows, exactly what it hands to Notes, why it is
// not offered, and the lines a note leads back to.
import { EditorView } from "@codemirror/view";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { codeCapture, keptLines, notKept, partName } from "../src/codenotes/send";

const f = vi.hoisted(() => ({ on: new Map<string, Set<(data: unknown) => void>>(), settings: {} as Record<string, unknown>, openView: vi.fn(), toastError: vi.fn(), write: vi.fn(async () => ({})), apps: vi.fn(async (): Promise<unknown> => [{ id: "dev.mini.notes" }]), files: {} as Record<string, string> }));
vi.mock("@mini/sdk", async (real) => ({ ...(await real<typeof import("@mini/sdk")>()), mini: {
  get settings() { return f.settings; }, context: { workspace: "ws-a" }, handle: () => () => {}, view: {}, request: f.apps,
  fs: {
    list: async () => Object.keys(f.files).map((name) => ({ name, kind: "file" })), read: async (p: string) => f.files[p.split("/").pop() ?? ""] ?? "", write: f.write, watch: async () => () => {},
    stat: async (p: string) => { const text = f.files[p.split("/").pop() ?? ""]; return text === undefined ? { exists: false } : { exists: true, kind: "file", size: text.length, mtime: 1 }; },
  },
  intents: { send: async () => ({ ok: true }) }, ui: { setTitle: () => {}, toast: () => {}, toastError: f.toastError, openView: f.openView },
  on: (event: string, cb: (data: unknown) => void) => { const set = f.on.get(event) ?? new Set(); f.on.set(event, set.add(cb)); return () => { set.delete(cb); }; },
} }));
// happy-dom fires "selectionchange" synchronously while CodeMirror writes the DOM selection (see reopen.test.tsx).
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));

const CODE = 'import { RATE } from "./rates";\n\n/** What a stall costs. */\nexport function priceOf(stall: Stall): number {\n  const base = stall.metres * RATE;\n  return base;\n}\n\nexport const CORNER = 1.2;\n';
let root: HTMLDivElement;
const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const tell = async (event: string, data: unknown) => { await act(async () => { for (const cb of [...(f.on.get(event) ?? [])]) cb(data); }); await flush(); };
const flip = async (on: boolean) => { f.settings = { labsCodeNotes: on }; await tell("settings", f.settings); };
const editor = () => { const el = root.querySelector<HTMLElement>(".cm-editor"), v = el && EditorView.findFromDOM(el); if (!v) throw new Error("no editor"); return v; };
const start = async (name = "prices.ts") => { await act(async () => { render(<App />, root); }); await flush(); await act(async () => { root.querySelector<HTMLElement>(`.trow[title="${name}"]`)?.click(); }); await vi.waitFor(() => expect(root.querySelector(".cm-content")).not.toBeNull(), { timeout: 5_000 }); await flush(); };
/** Select from line `a` to line `b`, starting and ending in the middle of them. */
const select = async (a: number, b: number) => { await act(async () => { const { doc } = editor().state; editor().dispatch({ selection: { anchor: Math.min(doc.line(a).from + 2, doc.line(a).to), head: Math.max(doc.line(b).to - 1, doc.line(b).from) } }); }); await flush(); };
const press = async (el: Element | null | undefined) => { if (!el) throw new Error("nothing to press"); await act(async () => { (el as HTMLElement).click(); }); await flush(); };
const row = async () => { if (!document.querySelector('[role="menuitem"]')) await press(root.querySelector('.phead [aria-label="More"]')); return [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((m) => m.textContent?.startsWith("Save to Notes")); };
const inBar = () => [...root.querySelectorAll(".sel-actions button")].find((b) => b.textContent === "Save to Notes");
const lit = () => [...root.querySelectorAll(".cm-place-lit")].map((l) => l.textContent);
const caret = () => editor().state.doc.lineAt(editor().state.selection.main.head).number;

beforeEach(() => { vi.clearAllMocks(); f.on.clear(); f.settings = { labsCodeNotes: true }; f.files = { "prices.ts": CODE, ".env": "KEY=1\nB=2\n", "read.md": "# Plan\n\nwords\nmore\n" }; root = document.body.appendChild(document.createElement("div")); });
afterEach(() => { act(() => render(null, root)); root.remove(); localStorage.clear(); });

it("off: neither in More nor in the bar; on: both, only while something is selected, and only with Notes there", async () => {
  f.settings = {};
  await start(); await select(4, 7);
  expect([await row(), inBar()]).toEqual([undefined, undefined]);
  await flip(true);
  expect([(await row())?.disabled, inBar()?.tagName, root.querySelector(".sel-actions")?.getAttribute("aria-label")]).toEqual([false, "BUTTON", "Selected lines"]);
  expect(root.querySelectorAll(".sel-actions button").length).toBeLessThanOrEqual(6);
  await act(async () => { editor().dispatch({ selection: { anchor: 0 } }); }); await flush();
  expect([await row(), inBar()]).toEqual([undefined, undefined]);
});

it("one selected line and Markdown have it in More alone, where the bar has other things to offer", async () => {
  await start(); await select(5, 5);
  expect([!!(await row()), inBar()]).toEqual([true, undefined]);
  act(() => render(null, root));
  await start("read.md"); await select(1, 4);
  expect([!!(await row()), inBar()]).toEqual([true, undefined]);
});

it("is not in More where Notes is not installed", async () => {
  f.apps.mockResolvedValue([{ id: "dev.mini.files" }]);
  await start(); await select(4, 7);
  await row(); await flush();
  expect(await row()).toBeUndefined();
  f.apps.mockResolvedValue([{ id: "dev.mini.notes" }]);
});

it("hands Notes the whole lines as they read now, saved or not, and nothing else; nothing is written", async () => {
  await start();
  await act(async () => { editor().dispatch({ changes: { from: CODE.indexOf("RATE;"), insert: "2 * " } }); });
  await select(3, 8);
  await press(inBar());
  expect(f.openView.mock.calls).toEqual([[{
    app: "dev.mini.notes", view: "capture", slot: "pane",
    params: { capture: {
      title: "priceOf in prices.ts", selection: CODE.split("\n").slice(2, 7).join("\n").replace("RATE;", "2 * RATE;"),
      source: { kind: "file", path: "prices.ts", line: 3, to: 7, title: "priceOf" }, lang: "ts", app: "Editor",
    } },
  }]]);
  expect(f.write).not.toHaveBeenCalled();
});

it("says why for a file that may hold passwords, and for one that was never saved", async () => {
  await start(".env"); await select(1, 2);
  expect([(await row())?.disabled, (await row())?.textContent, inBar()]).toEqual([true, "Save to Notes, This file may hold passwords or keys, so it stays out of notes", undefined]);
  await tell("intent", { intent: "share.text", data: { text: "a();\nb();\n", title: "x.ts" } });
  await press(document.body); await select(1, 2);
  expect([(await row())?.disabled, (await row())?.textContent]).toEqual([true, "Save to Notes, Save the file first, so the note can find it again"]);
});

it("a note's way back opens the file with the caret on the first line and the lines lit, until a key is pressed", async () => {
  f.settings = {};
  await start("read.md");
  await tell("command", { name: "view.params", args: { path: "prices.ts", line: 4, to: 7 } });
  await vi.waitFor(() => expect(lit()).toHaveLength(4));
  expect([caret(), lit()[0], lit()[3], editor().state.selection.main.empty]).toEqual([4, "export function priceOf(stall: Stall): number {", "}", true]);
  await act(async () => { editor().contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift", bubbles: true })); });
  expect(lit()).toEqual([]);
  await tell("command", { name: "view.params", args: { path: "prices.ts", line: 9 } });
  expect([caret(), lit()]).toEqual([9, []]);
  await tell("command", { name: "view.params", args: { path: "prices.ts", line: 9, to: 500 } });
  expect([caret(), lit()]).toEqual([9, ["export const CORNER = 1.2;"]]);
});

it("names the part the lines are, the one they are in, or none", async () => {
  const at = (line: number, to: number) => partName("src/prices.ts", CODE, { line, to, text: "" });
  expect(await Promise.all([at(3, 7), at(5, 6), at(9, 9), at(1, 1)])).toEqual(["priceOf", "priceOf", "CORNER", undefined]);
  expect(await partName("a.md", "# Plan\n\nwords", { line: 3, to: 3, text: "" })).toBe("Plan");
  expect(await partName("notes.xyz", "a\nb", { line: 1, to: 2, text: "" })).toBeUndefined();
});

it("takes no more than a note holds, and names no place that is not one", () => {
  const doc = (text: string) => { const lines = text.split("\n"); return { lines: lines.length, line: (n: number) => ({ text: lines[n - 1] ?? "" }), toString: () => text }; };
  expect(keptLines(doc("\n  a\n\n  b\n\n"), 1, 6)).toEqual({ line: 2, to: 4, text: "  a\n\n  b" });
  expect(keptLines(doc("\n \n"), 1, 3)).toBeNull();
  const file = { path: "a.ts" }, long = keptLines(doc("x\n".repeat(3_000)), 1, 3_000);
  expect([notKept(file, long), notKept(file, { line: 1, to: 2, text: "x".repeat(20_001) }), notKept(file, null), notKept(file, { line: 1, to: 1, text: "x" })]).toEqual(["Too much for one note. Select fewer lines", "Too much for one note. Select fewer lines", "The selected lines are empty", null]);
  expect(codeCapture(`${"a/".repeat(600)}a.ts`, { line: 1, to: 1, text: "x" }, "ts")).toBeNull();
  expect(codeCapture("src/a.ts", { line: 1, to: 1, text: "x" }, undefined)?.params).toEqual({ capture: { title: "a.ts", selection: "x", source: { kind: "file", path: "src/a.ts", line: 1, to: 1 }, app: "Editor" } });
});
