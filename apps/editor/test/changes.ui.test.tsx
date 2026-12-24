// @vitest-environment happy-dom
// See what you changed (Labs, `labsChanges`) through the app: off, on, and flipped while a file is open.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { undo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";

const mocks = vi.hoisted(() => ({
  write: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn(), toast: vi.fn(), watch: vi.fn(),
  settings: {} as Record<string, unknown>, heard: new Map<string, Set<(v: unknown) => void>>(),
}));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  fs: mocks, context: { workspace: "ws-changes" }, handle: () => () => {}, view: {}, ui: { setTitle: () => {}, toast: mocks.toast, toastError: () => {} },
  get settings() { return mocks.settings; },
  on: (name: string, fn: (v: unknown) => void) => { const set = mocks.heard.get(name) ?? new Set(); mocks.heard.set(name, set.add(fn)); return () => { set.delete(fn); }; },
} }));

const TEXT = "one\ntwo\nthree\nfour\nfive\n";
let root: HTMLDivElement, disk = TEXT, mtime = 1;
const say = async (name: string, v: unknown) => { await act(async () => { for (const fn of [...(mocks.heard.get(name) ?? [])]) fn(v); }); };
const flip = async (on: boolean) => { mocks.settings = { labsChanges: on }; await say("settings", mocks.settings); };
const mount = async () => { root = document.createElement("div"); document.body.appendChild(root); await act(async () => { render(<App />, root); }); };
const open = async (name: string) => {
  const row = () => root.querySelector<HTMLElement>(`.trow[title="${name}"]`);
  await vi.waitFor(() => expect(row()).not.toBeNull());
  await act(async () => { row()?.click(); });
  await vi.waitFor(() => expect(root.querySelector(`.tabs [aria-selected="true"][title="${name}"]`)).not.toBeNull());
  // happy-dom reports a selection change in the middle of a CodeMirror update, which a focused editor refuses.
  await new Promise((r) => { requestAnimationFrame(r); });
  root.querySelector<HTMLElement>(".cm-content")?.blur();
};
const editor = () => { const el = root.querySelector<HTMLElement>(".cm-editor"); const v = el && EditorView.findFromDOM(el); if (!v) throw new Error("no editor is mounted"); return v; };
const put = async (from: string, to: string) => { const v = editor(), at = v.state.doc.toString().indexOf(from); await act(async () => { v.dispatch({ changes: { from: at, to: at + from.length, insert: to } }); }); };
const count = () => root.querySelector(".ed-changes-count")?.textContent ?? null;
const counts = async (want: string | null) => { await vi.waitFor(() => expect(count()).toBe(want)); };
const card = () => document.querySelector<HTMLElement>(".ed-was");
const press = async (el: Element | null | undefined) => { if (!el) throw new Error("nothing to press"); await act(async () => { (el as HTMLElement).click(); }); };
const key = async (shiftKey = false) => { await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "F5", altKey: true, shiftKey, cancelable: true })); }); };
const button = (label: string) => [...(card()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === label || b.getAttribute("aria-label") === label);

beforeEach(() => {
  localStorage.clear(); // no draft kept by the test before
  disk = TEXT; mtime = 1; mocks.heard.clear(); mocks.toast.mockClear();
  mocks.list.mockResolvedValue([{ name: "plan.txt", kind: "file" }, { name: "other.txt", kind: "file" }]);
  mocks.stat.mockImplementation(async () => ({ kind: "file", size: 1, mtime }));
  mocks.read.mockImplementation(async () => disk);
  mocks.write.mockImplementation(async (_p: string, text: string) => { disk = text; mtime++; });
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

it("off: no margin, no count, no rows, and Alt+F5 is left alone", async () => {
  mocks.settings = {};
  await mount(); await open("plan.txt"); await put("two", "TWO");
  await new Promise((r) => { setTimeout(r, 200); });
  expect(root.querySelector(".cm-changes")).toBeNull();
  expect(count()).toBeNull();
  const e = new KeyboardEvent("keydown", { key: "F5", altKey: true, cancelable: true });
  window.dispatchEvent(e);
  expect(e.defaultPrevented).toBe(false);
});

it("on: counts what changed, keeps it across a save, and puts one part back as one Undo step", async () => {
  mocks.settings = { labsChanges: true };
  await mount(); await open("plan.txt");
  expect(root.querySelector(".cm-changes")).not.toBeNull();
  expect(count()).toBeNull();
  await put("two", "TWO"); await put("five\n", "five\nsix\n");
  await counts("2 changes");
  await act(async () => { root.querySelector<HTMLElement>(".phead .btn.primary")?.click(); });
  await vi.waitFor(() => expect(mocks.write).toHaveBeenCalled());
  await counts("2 changes");
  await press(root.querySelector(".ed-changes-count"));
  await vi.waitFor(() => expect(card()?.querySelector("h2")?.textContent).toBe("Line 2 changed"));
  expect(card()?.querySelector("pre")?.textContent).toBe("two");
  await key();
  await vi.waitFor(() => expect(card()?.querySelector("h2")?.textContent).toBe("Line 6 added"));
  await key(true);
  await vi.waitFor(() => expect(card()?.querySelector("h2")?.textContent).toBe("Line 2 changed"));
  await act(async () => { root.querySelector<HTMLElement>(".cm-content")?.blur(); });
  await press(button("Put it back"));
  expect(card()).toBeNull();
  const v = editor();
  expect(v.state.doc.toString()).toBe("one\ntwo\nthree\nfour\nfive\nsix\n");
  await counts("1 change");
  v.contentDOM.blur();
  await act(async () => { undo(v); });
  expect(v.state.doc.toString()).toBe("one\nTWO\nthree\nfour\nfive\nsix\n");
  await counts("2 changes");
});

it("puts back removed lines, at the top too, and takes added ones out", async () => {
  mocks.settings = { labsChanges: true };
  await mount(); await open("plan.txt");
  for (const [from, to, label] of [["one\n", "", "Put it back"], ["three\nfour\n", "", "Put it back"], ["two\n", "two\nnew\n", "Remove this line"]] as const) {
    await put(from, to);
    await counts("1 change");
    await key();
    await vi.waitFor(() => expect(card()).not.toBeNull());
    root.querySelector<HTMLElement>(".cm-content")?.blur();
    await press(button(label));
    expect(editor().state.doc.toString()).toBe(TEXT);
    await counts(null);
    editor().contentDOM.blur();
  }
});

it("starts again on Start again from here, and when the file is read again from disk", async () => {
  mocks.settings = { labsChanges: true };
  await mount(); await open("plan.txt"); await put("two", "TWO");
  await counts("1 change");
  await press(root.querySelector('[aria-label="More"]'));
  await press([...document.querySelectorAll('[role="menuitem"]')].find((r) => r.textContent?.includes("Start again from here")));
  await counts(null);
  await put("TWO", "two");
  await counts("1 change");
  await act(async () => { root.querySelector<HTMLElement>(".phead .btn.primary")?.click(); });
  await vi.waitFor(() => expect(root.querySelector(".sb.saved")).not.toBeNull());
  disk = `${TEXT}from someone else\n`; mtime = 99;
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  await vi.waitFor(() => expect(editor().state.doc.toString()).toBe(disk));
  await counts(null);
});

it("flipped while open: marks since the file was opened appear and go, and the text stays; each file has its own", async () => {
  mocks.settings = {};
  await mount(); await open("plan.txt"); await put("two", "TWO");
  const v = editor(), text = v.state.doc.toString();
  await flip(true);
  await counts("1 change");
  await open("other.txt");
  expect(root.querySelector(".cm-changes")).not.toBeNull();
  await counts(null);
  await open("plan.txt");
  await counts("1 change");
  await flip(false);
  expect(root.querySelector(".cm-changes")).toBeNull();
  expect(count()).toBeNull();
  await open("other.txt");
  expect(root.querySelector(".cm-changes")).toBeNull();
  await open("plan.txt");
  expect(editor().state.doc.toString()).toBe(text);
});
