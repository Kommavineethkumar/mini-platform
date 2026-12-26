// The find bar goes to a match while the person is still typing: the first one from where they were, so a match further down a long
// file shows itself without a press of Next. Taking letters away again, or a text that is not in the file, goes back to that place.
// Only what is typed or ticked in the bar itself moves the text, never a search that something else set.
import { getSearchQuery, search, searchPanelOpen } from "@codemirror/search";
import { EditorSelection, type Extension, type StateEffect } from "@codemirror/state";
import { EditorView, type ViewUpdate, ViewPlugin } from "@codemirror/view";

/** Long enough that a word typed at speed moves the text once or twice, not at every letter. */
export const NEAR_MS = 90;
/** Lines kept in sight around a match (px), so it never lands on the very edge. */
const AROUND = 96;

/** Whether the bar is where the person is typing. */
export const findingIn = (view: EditorView): boolean => {
  const bar = view.dom.querySelector(".cm-search"), at = view.dom.ownerDocument.activeElement;
  return !!bar && !!at && bar.contains(at);
};

const near = ViewPlugin.fromClass(class {
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** Where the person was before the bar moved them: the cursor, and what was on screen. */
  private from: { head: number; anchor: number; seen: StateEffect<unknown> | null } | null = null;
  private own = false;
  constructor(private view: EditorView) {}
  update(u: ViewUpdate) {
    if (!searchPanelOpen(u.state)) { clearTimeout(this.timer); this.from = null; return; }
    if (u.docChanged && this.from) this.from = { head: u.changes.mapPos(this.from.head), anchor: u.changes.mapPos(this.from.anchor), seen: null };
    // Next, Previous, a press in the text: from there on, that is where the person is.
    if (u.selectionSet && !this.own) { clearTimeout(this.timer); this.from = null; }
    const now = getSearchQuery(u.state), was = getSearchQuery(u.startState);
    if (!searchPanelOpen(u.startState) || (now.search === was.search && now.caseSensitive === was.caseSensitive && now.regexp === was.regexp && now.wholeWord === was.wholeWord)) return;
    if (!findingIn(this.view)) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.go(), NEAR_MS);
  }
  private go() {
    const { view } = this, { state } = view, query = getSearchQuery(state), main = state.selection.main;
    if (!searchPanelOpen(state)) return;
    this.from ??= { head: main.head, anchor: main.anchor, seen: view.scrollSnapshot() };
    const from = this.from, start = Math.min(from.head, from.anchor);
    const hit = query.search && query.valid ? this.first(start) ?? this.first(0) : null;
    const selection = hit ? EditorSelection.single(hit.from, hit.to) : EditorSelection.single(from.anchor, from.head);
    if (selection.main.eq(main)) return;
    this.own = true;
    // `select.search`, as Next has it: a search is not a jump to go back from.
    try { view.dispatch({ selection, effects: hit ? toMatch(selection.main) : from.seen ?? [], userEvent: "select.search" }); } finally { this.own = false; }
  }
  private first(at: number): { from: number; to: number } | null {
    const cursor = getSearchQuery(this.view.state).getCursor(this.view.state, at);
    for (let r = cursor.next(); !r.done; r = cursor.next()) if (r.value.to > r.value.from) return { from: r.value.from, to: r.value.to };
    return null;
  }
  destroy() { clearTimeout(this.timer); }
});

const toMatch = (range: Parameters<typeof EditorView.scrollIntoView>[0]) => EditorView.scrollIntoView(range, { y: "nearest", yMargin: AROUND });

/** The find bar over the text, for both the text being written and text only read. */
export const findBar: Extension = [search({ top: true, scrollToMatch: toMatch }), near];
