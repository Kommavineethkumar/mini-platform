// @vitest-environment happy-dom
// Going to a match while typing in the find bar, the words of a file of prose, how long the file is in Go to line, the line of a
// result, and Preview opening where the text was being read.
import { act } from "preact/test-utils";
import { render } from "preact";
import { closeSearchPanel, findNext, getSearchQuery, openSearchPanel, replaceAll, SearchQuery, setSearchQuery } from "@codemirror/search";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { goToLine } from "../src/cm";
import { countWords, WORDS_MAX, wordsLabel } from "../src/counts";
import { findBar, NEAR_MS, openFind } from "../src/findNear";
import { usePreviewPlace } from "../src/previewPlace";

const views: EditorView[] = [];
const editor = (doc: string, head = 0) => {
  const v = new EditorView({ parent: document.body, state: EditorState.create({ doc, selection: { anchor: head }, extensions: findBar }) });
  views.push(v);
  return v;
};
afterEach(() => { for (const v of views.splice(0)) v.destroy(); document.body.innerHTML = ""; vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("the find bar goes to a match while you type", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  const type = (v: EditorView, text: string, name = "search") => {
    const field = v.dom.querySelector<HTMLInputElement>(`.cm-search [name=${name}]`);
    if (!field) throw new Error("no find bar");
    field.focus();
    field.value = text;
    field.dispatchEvent(new KeyboardEvent("keyup", { key: text.slice(-1) }));
    vi.advanceTimersByTime(NEAR_MS);
  };
  const at = (v: EditorView) => { const { from, to } = v.state.selection.main; return [from, to]; };

  it("the first one from where you are, then narrower as more is typed", () => {
    const v = editor("cat car cart cat", 5);
    openSearchPanel(v);
    type(v, "ca");
    expect(at(v)).toEqual([8, 10]);
    type(v, "cat");
    expect(at(v)).toEqual([13, 16]);
  });
  it("from the top when there is none further down", () => {
    const v = editor("one two", 5);
    openSearchPanel(v);
    type(v, "one");
    expect(at(v)).toEqual([0, 3]);
  });
  it("goes back to where you were when nothing matches, or nothing is left to look for", () => {
    const v = editor("one two three", 4);
    openSearchPanel(v);
    type(v, "th");
    expect(at(v)).toEqual([8, 10]);
    type(v, "thx");
    expect(at(v)).toEqual([4, 4]);
    type(v, "th");
    type(v, "");
    expect(at(v)).toEqual([4, 4]);
  });
  it("after Next, goes on from the match you are at", () => {
    const v = editor("ab abc ab abd");
    openSearchPanel(v);
    type(v, "ab");
    findNext(v); findNext(v);
    expect(at(v)).toEqual([7, 9]);
    type(v, "abd");
    expect(at(v)).toEqual([10, 13]);
    type(v, "x");
    expect(at(v)).toEqual([7, 9]);
  });
  it("leaves the text alone for the word to replace with, for a search set elsewhere, and once the bar is closed", () => {
    const v = editor("one two two", 0);
    openSearchPanel(v);
    type(v, "two");
    v.dispatch({ selection: { anchor: 0 } });
    type(v, "2", "replace");
    expect(getSearchQuery(v.state).replace).toBe("2");
    expect(at(v)).toEqual([0, 0]);
    v.focus();
    v.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search: "one" })) });
    vi.advanceTimersByTime(NEAR_MS);
    expect(at(v)).toEqual([0, 0]);
    const field = v.dom.querySelector<HTMLInputElement>(".cm-search [name=search]");
    field?.focus();
    if (field) { field.value = "two"; field.dispatchEvent(new KeyboardEvent("keyup", { key: "o" })); }
    closeSearchPanel(v);
    vi.advanceTimersByTime(NEAR_MS);
    expect(at(v)).toEqual([0, 0]);
  });
  it("an unfinished pattern moves nothing, and one that matches nothing at all is no match", () => {
    const v = editor("abc 12", 1);
    openSearchPanel(v);
    v.dom.querySelector<HTMLInputElement>(".cm-search [name=re]")?.click();
    type(v, "(");
    expect(at(v)).toEqual([1, 1]);
    type(v, "z*");
    expect(at(v)).toEqual([1, 1]);
    type(v, "\\d+");
    expect(at(v)).toEqual([4, 6]);
  });
});

describe("the find bar takes words as they are", () => {
  const field = (v: EditorView, name: string) => v.dom.querySelector<HTMLInputElement>(`.cm-search [name=${name}]`) as HTMLInputElement;
  const type = (v: EditorView, name: string, text: string) => { const f = field(v, name); f.value = text; f.dispatchEvent(new Event("change")); };
  const found = (v: EditorView) => [...{ [Symbol.iterator]: () => getSearchQuery(v.state).getCursor(v.state) as Iterator<{ from: number; to: number }> }].map((r) => v.state.sliceDoc(r.from, r.to));

  const leave = () => { (document.activeElement as HTMLElement | null)?.blur(); };

  it("a backslash is a backslash, in what is looked for and in what goes in; in a pattern it has its meaning", () => {
    const v = editor("open C:\\new\\table\nprint('\\n')\n");
    openFind(v);
    type(v, "search", "C:\\new\\t");
    expect(found(v)).toEqual(["C:\\new\\t"]);
    type(v, "search", "\\n");
    expect(found(v)).toEqual(["\\n", "\\n"]);
    type(v, "search", "open");
    type(v, "replace", "D:\\n");
    replaceAll(v);
    expect(v.state.doc.line(1).text).toBe("D:\\n C:\\new\\table");
    field(v, "re").click();
    type(v, "search", "\\n");
    expect(found(v)).toEqual(["\n", "\n"]);
  });
  it("opened on a selection, that is looked for as it stands and the words to replace with stay", () => {
    const v = editor("a\\tb f(x) fx\ntwo");
    openFind(v);
    type(v, "replace", "new");
    leave();
    v.dispatch({ selection: { anchor: 0, head: 4 } });
    openFind(v);
    expect([field(v, "search").value, field(v, "replace").value, found(v)]).toEqual(["a\\tb", "new", ["a\\tb"]]);
    field(v, "re").click();
    leave();
    v.dispatch({ selection: { anchor: 5, head: 9 } });
    openFind(v);
    expect(found(v)).toEqual(["f(x)"]);
    // Two lines are no words to find: the field has one line.
    leave();
    v.dispatch({ selection: { anchor: 10, head: 16 } });
    openFind(v);
    expect(found(v)).toEqual(["f(x)"]);
  });
});

it("Go to line says how many lines there are, once", () => {
  const v = editor("a\nb\nc");
  goToLine(v); goToLine(v);
  expect([...v.dom.querySelectorAll(".cm-goto-line .of")].map((x) => x.textContent)).toEqual(["of 3"]);
  expect(v.dom.querySelector(".cm-goto-line label")?.textContent).toContain("of 3");
});

it("words are counted as they are read: marks and the address of a link are not words", () => {
  expect(countWords("# The plan\n\n- See [the *old* one](https://example.com/a/b \"Old plan\") first\n")).toBe(7);
  expect(countWords("")).toBe(0);
  expect(countWords({ length: WORDS_MAX + 1, toString: () => { throw new Error("read"); } })).toBeUndefined();
  expect([wordsLabel(1), wordsLabel(2)]).toEqual(["1 word", "2 words"]);
});

describe("Preview opens where the text was read", () => {
  // Ten lines of source, a block each, 100 px tall on the page.
  let grow = () => {}, place: ReturnType<typeof usePreviewPlace>;
  const rect = (top: number, height: number) => ({ top, bottom: top + height, height, left: 0, right: 0, width: 0, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
  const Page = ({ path, view }: { path: string | null; view?: EditorView }) => {
    place = usePreviewPlace({ path, lines: 10, topOf: (p) => (p === "left.md" ? 6 : undefined), view: () => view ?? null });
    return path ? <div ref={place.page} class="page"><div>{Array.from({ length: 10 }, (_, i) => <p key={i} data-line={i + 1} data-end={i + 1} />)}</div></div> : null;
  };
  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", class { constructor(fn: () => void) { grow = fn; } observe() {} disconnect() {} });
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(200);
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(1000);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const scroller = this.closest<HTMLElement>(".page"), n = Number(this.dataset.line);
      return n ? rect((n - 1) * 100 - (scroller?.scrollTop ?? 0), 100) : rect(0, 200);
    });
  });
  afterEach(() => { act(() => render(null, document.body)); vi.restoreAllMocks(); });
  const mount = (path: string | null, view?: EditorView) => { act(() => render(<Page path={path} view={view} />, document.body)); return document.querySelector<HTMLElement>(".page"); };

  it("a file not shown in the text yet opens at the lines it was left at, and the next file at its own", () => {
    expect(mount("left.md")?.scrollTop).toBe(500);
    expect(mount("new.md")?.scrollTop).toBe(0);
  });
  it("stays in place as pictures arrive, until you move it", () => {
    const el = mount("left.md");
    if (!el) throw new Error("no page");
    el.scrollTop = 480; // the page got shorter for a moment
    grow();
    expect(el.scrollTop).toBe(500);
    el.dispatchEvent(new Event("wheel"));
    el.scrollTop = 120;
    grow();
    expect(el.scrollTop).toBe(120);
  });
  it("Edit goes to what was read on the page, and stays put when the page was not moved", async () => {
    const text = document.createElement("div");
    const lineOf = (n: number) => ({ from: n - 1, to: n - 1, top: (n - 1) * 20, height: 20 });
    // A stand-in for the editor: ten lines of 20 px, one character each.
    Object.defineProperties(text, { clientHeight: { value: 40 }, scrollHeight: { value: 200 } });
    const v = { scrollDOM: text, documentPadding: { top: 0 }, lineBlockAt: (pos: number) => lineOf(pos + 1), lineBlockAtHeight: (y: number) => lineOf(Math.min(10, Math.floor(y / 20) + 1)),
      state: { doc: { lines: 10, line: (n: number) => ({ from: n - 1 }), lineAt: (pos: number) => ({ number: pos + 1 }) } } } as unknown as EditorView;
    text.scrollTop = 80; // half way: line 6 is what is read
    mount(null, v);
    place.leaveText("a.md");
    const el = mount("a.md", v);
    expect(el?.scrollTop).toBe(400);
    const rest = () => new Promise((r) => { requestAnimationFrame(() => requestAnimationFrame(r)); });
    place.leavePage("a.md");
    text.scrollTop = 7;
    await rest();
    expect(text.scrollTop).toBe(7);
    if (el) { el.scrollTop = 800; el.dispatchEvent(new Event("scroll")); }
    await rest();
    place.leavePage("a.md");
    await rest();
    expect(text.scrollTop).toBe(160);
  });
});
