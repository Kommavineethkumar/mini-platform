// @vitest-environment happy-dom
// Replace in every file (Labs, `labsReplaceFiles`) through the app: off, on, flipped while open, and what reaches the disk.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { undo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";
import type { PatternAsk } from "../src/pattern/model";

const mocks = vi.hoisted(() => ({
  write: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn(), toast: vi.fn(), watch: vi.fn(),
  settings: {} as Record<string, unknown>, heard: new Map<string, Set<(v: unknown) => void>>(),
}));
vi.mock("../src/pattern/run", async (load) => {
  const { compile, patternIn } = await import("../src/pattern/model");
  return { ...(await load<typeof import("../src/pattern/run")>()), lookFor: async (ask: PatternAsk) => ({ found: new Map(ask.files.map((f) => [f.path, patternIn(f.path, f.text, compile(ask.source, ask.caseSensitive), ask, ask.perFile)])), cut: false }) }; // the thread itself is in pattern.test.ts
});
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  fs: mocks, context: { workspace: "ws-replace" }, handle: () => () => {}, view: {}, ui: { setTitle: () => {}, toast: mocks.toast, toastError: () => {} },
  invoke: async () => ({ status: "error" }),
  get settings() { return mocks.settings; },
  on: (name: string, fn: (v: unknown) => void) => { const set = mocks.heard.get(name) ?? new Set(); mocks.heard.set(name, set.add(fn)); return () => { set.delete(fn); }; },
} }));

let root: HTMLDivElement, disk: Map<string, string>, mtime: number;
const rel = (p: string) => p.split("/").pop() ?? p;
const flip = async (on: boolean) => { mocks.settings = { labsReplaceFiles: on }; await act(async () => { for (const fn of [...(mocks.heard.get("settings") ?? [])]) fn(mocks.settings); }); };
const mount = async () => { root = document.createElement("div"); document.body.appendChild(root); await act(async () => { render(<App />, root); }); };
const q = <T extends HTMLElement>(sel: string): T => { const el = root.querySelector<T>(sel); if (!el) throw new Error(`missing ${sel}`); return el; };
const open = async (name: string) => {
  await vi.waitFor(() => expect(root.querySelector(`.trow[title="${name}"]`)).not.toBeNull());
  await act(async () => { q(`.trow[title="${name}"]`).click(); });
  await vi.waitFor(() => expect(root.querySelector(`.tabs [data-on="true"][title="${name}"]`)).not.toBeNull());
  await new Promise((r) => { requestAnimationFrame(r); });
  root.querySelector<HTMLElement>(".cm-content")?.blur();
};
const editor = () => { const v = EditorView.findFromDOM(q(".cm-editor")); if (!v) throw new Error("no editor is mounted"); return v; };
const press = async (el: Element | null | undefined) => { if (!el) throw new Error("nothing to press"); await act(async () => { (el as HTMLElement).click(); }); };
const type = async (sel: string, value: string) => { await act(async () => { const el = q<HTMLInputElement>(sel); el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const button = (label: string) => [...root.querySelectorAll(".fif button")].find((b) => b.textContent?.trim() === label);
const find = async (words: string) => {
  await vi.waitFor(() => expect(root.querySelector(".trow")).not.toBeNull());
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "f", ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true })); });
  await vi.waitFor(() => expect(root.querySelector(".fif")).not.toBeNull());
  await type('.fif [aria-label="Find in files"]', words);
  await vi.waitFor(() => expect(root.querySelector(".fif-hit")).not.toBeNull());
};
const replace = async (words: string) => {
  await press(button("Replace"));
  await vi.waitFor(() => expect(root.querySelector(".rep-in")).not.toBeNull());
  await type('[aria-label="Replace with"]', words);
};
const main = () => q<HTMLButtonElement>(".rep-main");
const go = async () => { await press(main()); await vi.waitFor(() => expect(root.querySelector(".rep-end")).not.toBeNull()); return q(".rep-sum span").textContent; };

beforeEach(() => {
  mtime = 1;
  disk = new Map([["a.txt", "one stall\r\ntwo Stall\r\n"], ["b.txt", "stall b\n"], ["c.txt", "stall c\n"]]);
  mocks.settings = { labsReplaceFiles: true }; mocks.heard.clear();
  mocks.list.mockImplementation(async () => [...disk].map(([name, text]) => ({ name, kind: "file", size: text.length, mtime })));
  mocks.stat.mockImplementation(async (p: string) => ({ exists: disk.has(rel(p)), kind: "file", size: 9, mtime }));
  mocks.read.mockImplementation(async (p: string) => { const text = disk.get(rel(p)); if (text === undefined) throw Object.assign(new Error("gone"), { code: "not_found" }); return text; });
  mocks.write.mockImplementation(async (p: string, text: string) => { disk.set(rel(p), text); });
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.clearAllMocks(); localStorage.clear(); });

it("off: nothing new; flipped on and off while the panel is open, the search stays", async () => {
  mocks.settings = {};
  await mount(); await find("stall");
  expect(button("Replace")).toBeUndefined();
  await flip(true);
  await vi.waitFor(() => expect(button("Replace")).toBeDefined());
  await replace("booth");
  await vi.waitFor(() => expect(main().textContent).toBe("Replace 4 in 3 files"));
  await flip(false);
  expect(root.querySelector(".rep-in, .rep-foot")).toBeNull();
  expect(q<HTMLInputElement>('.fif [aria-label="Find in files"]').value).toBe("stall");
  await vi.waitFor(() => expect(root.querySelector(".fif-hit")).not.toBeNull());
  expect(mocks.write).not.toHaveBeenCalled();
});

it("writes only what is ticked, keeps the line endings, skips a file that changed, and undoes the lot", async () => {
  await mount(); await find("stall"); await replace("booth");
  await vi.waitFor(() => expect(root.querySelectorAll(".rep-hit").length).toBe(4));
  await press(root.querySelectorAll(".rep-hit")[1]);
  expect(root.querySelector('[role="option"][aria-checked="mixed"]')?.getAttribute("aria-label")).toContain("a.txt, 1 of 2 ticked");
  expect(main().textContent).toBe("Replace 3 in 3 files");
  disk.set("c.txt", "stall c, edited\n");
  expect(await go()).toBe("Replaced 2 in 2 files. c.txt changed in the meantime, so it was left as it is.");
  expect([...disk.values()]).toEqual(["one booth\r\ntwo Stall\r\n", "booth b\n", "stall c, edited\n"]);
  disk.set("b.txt", "booth b, and more\n");
  await press(button("Undo"));
  await vi.waitFor(() => expect(q(".rep-sum span").textContent).toBe("Put back 1 file. b.txt changed in the meantime, so it was left as it is."));
  expect(disk.get("a.txt")).toBe("one stall\r\ntwo Stall\r\n");
  expect(disk.get("b.txt")).toBe("booth b, and more\n");
});

it("open files change as one Undo step: a clean one is saved, one with edits is left unsaved", async () => {
  await mount(); await open("b.txt"); await open("a.txt");
  await act(async () => { editor().dispatch({ changes: { from: 0, insert: "My edit. " } }); });
  await find("stall"); await replace("booth");
  await vi.waitFor(() => expect(main().textContent).toBe("Replace 4 in 3 files"));
  expect(q(".fif-file .odd").textContent).toContain("unsaved edits");
  expect(await go()).toBe("Replaced 4 in 3 files. a.txt had unsaved edits, so it is changed in its tab and not saved.");
  expect(disk.get("a.txt")).toBe("one stall\r\ntwo Stall\r\n");
  expect(disk.get("b.txt")).toBe("booth b\n");
  expect(editor().state.doc.toString()).toBe("My edit. one booth\ntwo booth\n");
  await act(async () => { undo(editor()); });
  expect(editor().state.doc.toString()).toBe("My edit. one stall\ntwo Stall\n");
  await press(button("Done"));
  await open("b.txt");
  expect(editor().state.doc.toString()).toBe("booth b\n");
  expect(root.querySelector(".status .unsaved")).toBeNull();
  await act(async () => { undo(editor()); });
  expect(editor().state.doc.toString()).toBe("stall b\n");
});

it("an open file keeps its line endings on disk", async () => {
  await mount(); await open("a.txt"); await find("stall"); await replace("booth");
  await vi.waitFor(() => expect(main().textContent).toBe("Replace 4 in 3 files"));
  await go();
  expect(disk.get("a.txt")).toBe("one booth\r\ntwo booth\r\n");
  await press(button("Undo"));
  await vi.waitFor(() => expect(disk.get("a.txt")).toBe("one stall\r\ntwo Stall\r\n"));
  expect(editor().state.doc.toString()).toBe("one stall\ntwo Stall\n");
});

it("Undo after a file with edits was saved keeps the line endings it has on disk", async () => {
  await mount(); await open("a.txt");
  await act(async () => { editor().dispatch({ changes: { from: 0, insert: "My edit. " } }); });
  await find("stall"); await replace("booth");
  await vi.waitFor(() => expect(main().textContent).toBe("Replace 4 in 3 files"));
  expect(await go()).toContain("a.txt had unsaved edits");
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true, cancelable: true })); });
  await vi.waitFor(() => expect(disk.get("a.txt")).toBe("My edit. one booth\r\ntwo booth\r\n"));
  await vi.waitFor(() => expect(root.querySelector(".status .unsaved")).toBeNull());
  await press(button("Undo"));
  await vi.waitFor(() => expect(disk.get("a.txt")).toBe("My edit. one stall\r\ntwo Stall\r\n"));
  expect(editor().state.doc.toString()).toBe("My edit. one stall\ntwo Stall\n");
});

it("Stop leaves the rest untouched, and a write that fails is said", async () => {
  let let_go = () => {};
  mocks.write.mockImplementationOnce(() => new Promise((_, no) => { let_go = () => no(new Error("disk full")); }));
  await mount(); await find("stall"); await replace("booth");
  await vi.waitFor(() => expect(main().textContent).toBe("Replace 4 in 3 files"));
  await press(main());
  await vi.waitFor(() => expect(button("Stop")).toBeDefined());
  expect(q(".rep-sum").textContent).toContain("0 of 3 files");
  await press(button("Stop"));
  await act(async () => { let_go(); });
  await vi.waitFor(() => expect(root.querySelector(".rep-end")).not.toBeNull());
  expect(q(".rep-sum span").textContent).toBe("Stopped. Nothing was changed. a.txt could not be saved. 2 files were not touched.");
  expect(button("Undo")).toBeUndefined();
});

it("a result lights its line in the file, and a file of prose says how many words it has", async () => {
  disk.set("c.ts", "const a = 1;\n");
  await mount(); await find("two Stall");
  await press(root.querySelector(".fif-hit"));
  await vi.waitFor(() => expect([...root.querySelectorAll(".cm-place-lit")].map((l) => l.textContent)).toEqual(["two Stall"]));
  const said = () => [...root.querySelectorAll(".status .sb.lines")].map((s) => s.textContent);
  expect(said()).toEqual(["3 lines", "4 words"]);
  await new Promise((r) => { requestAnimationFrame(r); });
  root.querySelector<HTMLElement>(".cm-content")?.blur();
  await act(async () => { editor().dispatch({ changes: { from: 0, insert: "and " } }); });
  await vi.waitFor(() => expect(said()).toEqual(["3 lines", "5 words"]));
  await open("c.ts");
  expect(said()).toEqual(["2 lines"]);
});

it("replaces what a pattern finds with what its groups caught, and Undo puts it all back", async () => {
  await mount(); await find("stall"); await replace("$2 $1s");
  await press(root.querySelector('button[aria-label="Regex"]'));
  await type('.fif [aria-label="Find in files"]', "(stall) (\\w)");
  await vi.waitFor(() => expect(main().textContent).toBe("Replace 2 in 2 files"));
  expect(q('[aria-label="Replace with"]').getAttribute("placeholder")).toBe("Replace with ($1 is what the first ( ) caught)");
  expect([...root.querySelectorAll(".rep-hit ins")].map((i) => i.textContent)).toEqual(["b stalls", "c stalls"]);
  expect(await go()).toBe("Replaced 2 in 2 files.");
  expect([disk.get("a.txt"), disk.get("b.txt"), disk.get("c.txt")]).toEqual(["one stall\r\ntwo Stall\r\n", "b stalls\n", "c stalls\n"]);
  await press(button("Undo"));
  await vi.waitFor(() => expect([disk.get("b.txt"), disk.get("c.txt")]).toEqual(["stall b\n", "stall c\n"]));
});
