// @vitest-environment happy-dom
// Every key in "Keyboard shortcuts" does what the list says, through CodeMirror's own key handling, on a Mac and elsewhere.
import { EditorView, runScopeHandlers } from "@codemirror/view";
import { EditorState } from "@codemirror/state";
import { undo } from "@codemirror/commands";
import { afterEach, expect, it, vi } from "vitest";
import { shellKeyOf } from "@mini/types/shellKeys";
import { baseExtensions, langCompartment } from "../src/cm";
import { indentExtension } from "../src/indent/indentField";
import { CODING_KEYS } from "../src/keys/coding";
import { EDIT_KEYS, type KeyRow, MARKDOWN_KEYS } from "../src/keys/list";
import { writing } from "../src/writing/field";
import { writingSlot } from "../src/writing/slot";
import { bindings, canonical, type Os } from "../../../ui/shell/src/state/shortcutsModel";
import { loadColours } from "../src/langs/load";
import type { Lang } from "../src/paths";

// happy-dom fires "selectionchange" synchronously while CodeMirror writes the DOM selection (see reopen.test.tsx).
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));

const views: EditorView[] = [];
const calls = { onChange: vi.fn(), onSelection: vi.fn(), onSave: vi.fn(), onQuickOpen: vi.fn(), onNoComment: vi.fn(), onTabOut: vi.fn(), onFilled: vi.fn(), onTurned: vi.fn() };
afterEach(() => { for (const v of views.splice(0)) v.destroy(); document.body.innerHTML = ""; for (const f of Object.values(calls)) f.mockClear(); });

const make = async (doc: string, lang: Lang = "javascript", at = 0, tabs = false, size = 2): Promise<EditorView> => {
  const v = new EditorView({ parent: document.body, state: EditorState.create({ doc, selection: { anchor: at }, extensions: baseExtensions(calls, { indent: indentExtension({ indent: { tabs, size }, lang }) }) }) });
  v.dispatch({ effects: langCompartment.reconfigure((await loadColours(lang)) ?? []) });
  views.push(v);
  return v;
};
const CODES: Record<string, [key: string, code: number]> = { Up: ["ArrowUp", 38], Down: ["ArrowDown", 40], Tab: ["Tab", 9], Enter: ["Enter", 13], Esc: ["Escape", 27], F2: ["F2", 113], F10: ["F10", 121], "/": ["/", 191], "\\": ["|", 220], "[": ["{", 219], "]": ["}", 221] };
/** A chord as a keyboard sends it here (not a Mac: `Mod` is Ctrl). */
const press = (v: EditorView, chord: string): { taken: boolean; event: KeyboardEvent } => {
  const parts = chord.split("+"), k = parts[parts.length - 1] ?? "", shift = parts.includes("Shift"), [key, keyCode] = CODES[k] ?? [shift ? k : k.toLowerCase(), k.charCodeAt(0)];
  const event = new KeyboardEvent("keydown", { key, keyCode, shiftKey: shift, altKey: parts.includes("Alt"), ctrlKey: parts.includes("Mod") || parts.includes("Ctrl"), bubbles: true, cancelable: true });
  return { taken: runScopeHandlers(v, event, "editor"), event };
};
const DOC = "one two\n  two(three)\none two\n";

it("moves, copies, deletes and adds lines", async () => {
  const v = await make(DOC, "javascript", 2);
  const now = () => v.state.doc.toString();
  const back = () => v.dispatch({ selection: { anchor: 2 } });
  press(v, "Alt+Down"); expect(now()).toBe("  two(three)\none two\none two\n");
  press(v, "Alt+Up"); expect(now()).toBe(DOC);
  press(v, "Shift+Alt+Down"); expect(now()).toBe(`one two\n${DOC}`);
  press(v, "Mod+Shift+K"); expect(now()).toBe(DOC);
  back(); press(v, "Shift+Alt+Up"); expect(now()).toBe(`one two\n${DOC}`);
  undo(v); expect(now()).toBe(DOC);
  back();
  press(v, "Mod+Enter"); expect(now()).toBe("one two\n\n  two(three)\none two\n");
  expect(v.state.selection.main.head).toBe(8);
});

it("a comment goes on and off, says so where there is none, and leaves the key alone in plain text", async () => {
  const py = await make("def f():\n    pass\n", "python", 12);
  press(py, "Mod+/"); expect(py.state.doc.toString()).toBe("def f():\n    # pass\n");
  press(py, "Mod+/"); expect(py.state.doc.toString()).toBe("def f():\n    pass\n");
  const json = await make('{ "a": 1 }', "json");
  expect(press(json, "Mod+/").taken).toBe(true);
  expect(calls.onNoComment).toHaveBeenCalledOnce();
  const plain = await make("hello", null), pressed = press(plain, "Mod+/");
  expect(pressed.taken).toBe(false);
  expect(shellKeyOf(pressed.event, false)).toBe("Mod+/"); // and Mini's own list opens
});

it("selects the next one, every one, and types in several lines", async () => {
  const v = await make(DOC, "javascript", 1);
  press(v, "Mod+D"); expect(v.state.sliceDoc(v.state.selection.main.from, v.state.selection.main.to)).toBe("one");
  press(v, "Mod+D"); expect(v.state.selection.ranges.length).toBe(2);
  press(v, "Esc"); expect(v.state.selection.ranges.length).toBe(1);
  v.dispatch({ selection: { anchor: 5 } }); // in "two", nothing selected
  press(v, "Mod+F2");
  expect(v.state.selection.ranges.map((r) => v.state.sliceDoc(r.from, r.to))).toEqual(["two", "two", "two"]);
  expect(v.state.selection.main.from).toBe(4);
  v.dispatch(v.state.replaceSelection("2")); expect(v.state.doc.toString()).toBe("one 2\n  2(three)\none 2\n");
  const many = await make("a ".repeat(1_500), "javascript", 0);
  press(many, "Mod+F2"); expect(many.state.selection.ranges.length).toBe(1); // more than the editor can hold: none, not some
});

it("goes to the matching bracket", async () => {
  const v = await make("f(a, b)", "javascript", 1);
  press(v, "Mod+Shift+\\"); expect(v.state.selection.main.head).toBe(7);
});

it("every key listed for a Markdown file does its work there, and leaves code alone", async () => {
  const host = { path: () => "a.md", files: async () => [], read: async () => "", keepPicture: async () => ({ path: "", link: "" }), state: () => undefined, change: () => {}, say: () => {}, look: () => {}, toBar: vi.fn(() => true) };
  const page = async (doc: string, at: number) => { const v = await make(doc, "markdown", at); v.dispatch({ effects: writingSlot.reconfigure(writing(host)) }); return v; };
  const now = (v: EditorView) => v.state.doc.toString();
  const said: [chord: string, from: string, at: number, to: string][] = [
    ["Mod+Alt+1", "a", 1, "# a"], ["Mod+Alt+2", "a", 1, "## a"], ["Mod+Alt+3", "a", 1, "### a"], ["Mod+Alt+4", "a", 1, "#### a"], ["Mod+Alt+0", "## a", 4, "a"],
    ["Mod+Shift+8", "a", 1, "- a"], ["Mod+Shift+7", "a", 1, "1. a"], ["Mod+Shift+9", "a", 1, "- [ ] a"], ["Shift+Alt+X", "- [ ] a", 7, "- [x] a"], ["Shift+Alt+Q", "a", 1, "> a"], ["Shift+Alt+K", "a", 1, "```\na\n```"],
    ["Shift+Alt+L", "", 0, "[[]]"], ["Tab", "- a\n- b", 7, "- a\n  - b"], ["Shift+Tab", "- a\n  - b", 9, "- a\n- b"], ["Enter", "1. a\n2. b", 4, "1. a\n2. \n3. b"], ["Alt+Up", "1. a\n2. b", 9, "1. b\n2. a"], ["Alt+Down", "1. a\n2. b", 4, "1. b\n2. a"],
    ["Mod+Shift+K", "1. a\n2. b\n3. c", 9, "1. a\n2. c"],
    ["Tab", "|a|b|\n|-|-|\n|1|2|", 1, "| a   | b   |\n| --- | --- |\n| 1   | 2   |"], ["Tab", "|a|\n|-|\n|1|", 9, "| a   |\n| --- |\n| 1   |\n|     |"], ["Enter", "|a|\n|-|\n|1|", 9, "| a   |\n| --- |\n| 1   |\n|     |"],
    ["Enter", "| a   |\n| --- |\n|     |", 18, "| a   |\n| --- |\n\n"], ["Alt+Up", "| a |\n| - |\n| 1 |\n| 2 |", 20, "| a   |\n| --- |\n| 2   |\n| 1   |"],
  ];
  for (const [chord, from, at, to] of said) {
    const v = await page(from, at);
    expect(press(v, chord).taken, chord).toBe(true);
    expect(now(v), `${chord} on ${from}`).toBe(to);
    undo(v);
    expect(now(v), `${chord} undone`).toBe(from);
  }
  const v = await page("a", 1);
  press(v, "Alt+F10"); expect(host.toBar).toHaveBeenCalledOnce();
  const tried = new Set([...said.map(([chord]) => chord), "Alt+F10", "Mod+B", "Mod+I"]); // the last two: textMarks.ui.test.tsx
  expect(MARKDOWN_KEYS.flatMap((r) => r.keys.split(" ")).filter((k) => !tried.has(k))).toEqual([]);
  // In a block of code they are the keys of any code.
  const code = await page("```\n- a\n```", 7);
  press(code, "Enter"); expect(now(code)).toBe("```\n- a\n\n```");
});

it("no key in the list is one that only Mini's window would get", async () => {
  const text = "x\nf({\n  a\n})\nx\nx\n", v = await make(text, "javascript", 4), own = new Set(["Shift+Alt+R", "Mod+Shift+F", "Mod+Alt+Up", "Mod+Alt+Down", "Alt+Left", "Alt+Right", "Alt+F8", "Shift+Alt+F8", "F8", "Shift+F8", "Ctrl+PageDown", "Ctrl+PageUp", "Ctrl+Shift+PageDown", "Ctrl+Shift+PageUp", "Shift+Alt+B", "Shift+Alt+P", "Shift+F2", "Alt+F2", "Shift+Alt+F2"]);
  for (const [, rows] of EDIT_KEYS) for (const r of rows) for (const chord of r.keys.split(" ")) if (!own.has(chord) && chord !== "Esc") {
    if (!chord.endsWith("]") && r.does !== "Redo") v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: text }, selection: { anchor: 4 } });
    expect(press(v, chord).taken, `${r.does}: ${chord}`).toBe(true);
  }
});

it.each<Os>(["mac", "windows", "linux"])("no coding key is one that Mini's window or the text has on %s", (os) => {
  const keysOf = (rows: readonly KeyRow[]) => rows.flatMap((r) => ((os === "mac" && r.mac) || r.keys).split(" ").map((k) => canonical(k.replace(/(?<!Page)(Down|Up)/, "Arrow$1"), os)));
  const minis = new Set(bindings({}, { os, hyper: false }).map((b) => b.chord)), text = new Set(keysOf(EDIT_KEYS.flatMap(([, rows]) => rows.filter((r) => !r.does.startsWith("Next merge conflict"))))) // F8 is shared on purpose;
  // These work anywhere in the Editor. The others are for the list, which stands over the text.
  const coding = new Set(keysOf(CODING_KEYS)), typed = new Set(keysOf(MARKDOWN_KEYS.filter((r) => /^(?:Item|Next item|Move|Bold)/.test(r.does)))); // these stand in for the text's own
  for (const chord of keysOf(MARKDOWN_KEYS)) if (!typed.has(chord)) expect(minis.has(chord ?? "") || coding.has(chord) || text.has(chord), `${chord} is taken`).toBe(false);
  for (const chord of keysOf(CODING_KEYS)) {
    expect(minis.has(chord ?? ""), `${chord} is Mini's`).toBe(false);
    if (chord !== canonical("Alt+ArrowDown", os) && chord !== canonical("Alt+ArrowUp", os) && chord !== canonical("Mod+Enter", os)) expect(text.has(chord), `${chord} is the text's`).toBe(false);
  }
});

it("Tab and Enter write the file's own indentation", async () => {
  const go = await make("func f() {\n", "go", 11, true, 4);
  press(go, "Tab"); expect(go.state.doc.toString()).toBe("func f() {\n\t");
  const py = await make("def f():", "python", 8, false, 4);
  press(py, "Enter"); expect(py.state.doc.toString()).toBe("def f():\n    ");
});
