// Finding your way in a long file, the Editor's half: puts ./wayField in the buffer in front, keeps the bookmarks of every file
// (./bookmarks), tells the path bar where the person is, and has the keys. What it draws loads with the first open file.
import type { RefObject } from "preact";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { EditorState, Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { formatShortcut } from "@mini/kit";
import { mini } from "@mini/sdk";
import { loadedEditorCore } from "../editorCoreLazy";
import { maySecret } from "../gitchanges/secrets";
import { movedPath } from "../kinMoves";
import { lineHash, spotNow } from "../sameLine";
import { overviewOn, stickyLinesOn } from "../settings";
import { type Bookmark, BookmarkStore, stepFrom, tidy } from "./bookmarks";
import type { Section } from "./sections";
import type { MarkNow, Place, WayCallbacks } from "./wayField";

export const BOOKMARK_KEY = "Shift+Alt+B", BOOKMARKS_KEY = "Shift+F2", NEXT_BOOKMARK_KEY = "Alt+F2", LAST_BOOKMARK_KEY = "Shift+Alt+F2";

export interface WayParts {
  view: RefObject<EditorView>;
  active: RefObject<string | null>;
  /** The file in front as of this render, when it is text, and what it is called. */
  front: string | null;
  name: string | undefined;
  workspace(): string;
  /** The Editor's storage is taken back: bookmarks are for this view only. */
  held(): boolean;
  stateOf(path: string): EditorState | undefined;
  savedOf(path: string): Text | undefined;
  /** The text of the file in front is on screen. */
  shows: RefObject<boolean>;
  open(path: string, at: { line: number }): Promise<unknown>;
  /** The bookmarks are about to show: the other panels over the text go. */
  clearWay(): void;
}
const NOWHERE: Place = { list: [], chain: [], line: 1, reading: true };
type Field = typeof import("./wayField");

export interface Wayfinding {
  place: { now(): Place; subscribe(fn: () => void): () => void };
  store: BookmarkStore;
  /** The list of every bookmark is open. */
  open: boolean;
  openList(): void;
  closeList(): void;
  toggle(): void;
  step(dir: 1 | -1): void;
  go(path: string, mark: Bookmark): void;
  rename(path: string, id: string, name: string): void;
  remove(path: string, id: string): void;
  /** Bring back what was just removed. */
  restore(path: string, marks: readonly Bookmark[]): void;
  goTo(section: Section): void;
  /** Show a place without going to it; `back` undoes that. */
  peek(pos: number): void;
  peekBack(): void;
  docOf(path: string): Text | undefined;
  /** A file or folder has another name, or a draft became a file. */
  renamed(from: string, to: string): void;
  flush(): void;
}

export function useWayfinding(parts: WayParts, other: boolean): Wayfinding {
  const now = useRef(parts); now.current = parts;
  const field = useRef<Field | null>(null), [loaded, setLoaded] = useState(false), [open, setOpen] = useState(false);
  const settings = useRef({ keep: stickyLinesOn(), overview: overviewOn() }), [turn, setTurn] = useState(0);
  const store = useMemo(() => new BookmarkStore(mini.kv ?? null), []);
  /** Files whose bookmarks were changed from the list while their text was not on screen: the list is right, not the buffer. */
  const ahead = useRef(new Set<string>()), placed = useRef<{ top: number; left: number } | null>(null);

  const place = useMemo(() => {
    let p: Place = NOWHERE;
    const fns = new Set<() => void>();
    return { now: () => p, tell: (next: Place) => { p = next; for (const fn of [...fns]) fn(); }, subscribe: (fn: () => void) => { fns.add(fn); return () => { fns.delete(fn); }; } };
  }, []);

  const api = useMemo(() => {
    const front = (path: string): EditorView | null => { const v = now.current.view.current; return v && now.current.active.current === path && field.current ? v : null; };
    const kept = (path: string, marks: readonly MarkNow[]): Bookmark[] => marks.map((m) => { const hash = maySecret(path) ? undefined : lineHash(m.text); return { id: m.id, line: m.line, ...(hash ? { hash } : {}), ...(m.name ? { name: m.name } : {}) }; });
    const put = (path: string, marks: readonly Bookmark[]) => store.put(path, marks, !now.current.held());
    /** The bookmarks of `path` where they are in its text as it is now. */
    const settled = (path: string, doc: Text | undefined): Bookmark[] => (doc ? tidy(store.of(path).map((m) => ({ ...m, line: spotNow({ line: m.line, column: 1, hash: m.hash }, doc).line }))) : [...store.of(path)]);
    const calls: WayCallbacks = {
      name: () => now.current.name ?? "",
      saved: () => { const p = now.current.active.current; return p === null ? undefined : now.current.savedOf(p); },
      onPlace: (p) => place.tell(p),
      onMarks: (marks) => { const p = now.current.active.current; if (p !== null) put(p, kept(p, marks)); },
      onToggle: () => {},
    };
    const change = (path: string, next: (marks: Bookmark[]) => Bookmark[], inView: (v: EditorView, f: Field) => void) => {
      const v = front(path);
      if (v && field.current) { inView(v, field.current); return; }
      ahead.current.add(path);
      put(path, next(settled(path, now.current.stateOf(path)?.doc)));
    };
    const back = () => { const at = placed.current, v = now.current.view.current; placed.current = null; if (!at || !v) return; const set = () => { v.scrollDOM.scrollTop = at.top; v.scrollDOM.scrollLeft = at.left; }; set(); v.requestMeasure({ read: () => null, write: set }); };
    return {
      calls, settled, kept, put,
      go: (path: string, mark: Bookmark) => {
        setOpen(false);
        const v = front(path), line = v ? v.state.doc.line(Math.min(mark.line, v.state.doc.lines)) : null;
        // Of a file with edits the line is known by now; a file that has to be read first is looked through when it opens.
        void now.current.open(path, { line: line?.number ?? settled(path, now.current.stateOf(path)?.doc).find((m) => m.id === mark.id)?.line ?? mark.line }).then(() => {
          const s = now.current.active.current === path ? now.current.view.current : null, to = s && settled(path, s.state.doc).find((m) => m.id === mark.id)?.line;
          if (s && to && to !== mark.line && s.state.doc.lineAt(s.state.selection.main.head).number !== to) void now.current.open(path, { line: to }).catch(() => {});
        }, () => { /* the Editor says why it did not open */ });
      },
      rename: (path: string, id: string, name: string) => change(path, (marks) => marks.map((m) => { if (m.id !== id) return m; const { name: _, ...rest } = m; return name ? { ...rest, name } : rest; }), (v, f) => f.renameBookmark(v, id, name)),
      remove: (path: string, id: string) => change(path, (marks) => marks.filter((m) => m.id !== id), (v, f) => f.removeBookmark(v, id)),
      restore: (path: string, marks: readonly Bookmark[]) => {
        const v = front(path), all = tidy([...settled(path, now.current.stateOf(path)?.doc), ...marks]);
        put(path, all);
        if (v && field.current) field.current.showBookmarks(v, all); else ahead.current.add(path);
      },
      toggle: () => {
        const v = now.current.view.current, p = now.current.active.current;
        if (!v || p === null || !field.current || !now.current.shows.current) return;
        const first = !store.count(), on = field.current.toggleBookmark(v);
        v.focus();
        if (on && first) mini.ui.toast(`Bookmarked. ${formatShortcut(NEXT_BOOKMARK_KEY)} goes to the next one, ${formatShortcut(BOOKMARKS_KEY)} lists them all`);
      },
      goTo: (s: Section) => { placed.current = null; const v = now.current.view.current; if (v) field.current?.goToSection(v, s); },
      peek: (pos: number) => { const v = now.current.view.current; if (!v || !field.current) return; placed.current ??= { top: v.scrollDOM.scrollTop, left: v.scrollDOM.scrollLeft }; field.current.lookAt(v, pos); },
      peekBack: back,
      docOf: (path: string) => now.current.stateOf(path)?.doc,
      renamed: (from: string, to: string) => store.moved((p) => movedPath(p, from, to)),
      closeList: () => { setOpen(false); now.current.view.current?.focus(); },
      openList: () => { now.current.clearWay(); setOpen(true); },
      flush: () => { void store.flush(); },
    };
  }, []);
  const step = useCallback((dir: 1 | -1) => {
    const p = now.current.active.current, v = now.current.view.current;
    const next = stepFrom(store.all(), { path: p, line: v && p !== null && now.current.shows.current ? v.state.doc.lineAt(v.state.selection.main.head).number : dir > 0 ? 0 : Number.MAX_SAFE_INTEGER }, dir);
    if (!next) { mini.ui.toast(`No bookmarks yet. ${formatShortcut(BOOKMARK_KEY)} marks the line you are on`); return; }
    if (next.path === p && v && next.mark.line === v.state.doc.lineAt(v.state.selection.main.head).number) mini.ui.toast("This is the only bookmark");
    api.go(next.path, next.mark);
  }, [api]);

  // What it draws: its own part of the Editor, with the first file.
  const { front } = parts;
  useEffect(() => {
    if (front === null || field.current) return;
    let here = true;
    void import("./wayField").then((m) => { field.current = m; if (here) setLoaded(true); }, () => { /* the next file tries again */ });
    return () => { here = false; };
  }, [front]);

  /** Bring the bookmarks of the file in front into its buffer. */
  const show = useCallback(() => {
    const v = now.current.view.current, p = now.current.active.current, f = field.current;
    if (!v || !f || p === null) return;
    const marks = api.settled(p, v.state.doc), have = f.marksNow(v.state);
    if (marks.length === have.length && marks.every((m, i) => m.id === have[i]?.id && m.line === have[i]?.line && m.name === have[i]?.name)) return;
    f.showBookmarks(v, marks);
  }, [api]);

  useLayoutEffect(() => {
    const core = loadedEditorCore(), v = parts.view.current, f = field.current;
    if (front === null) { place.tell(NOWHERE); return; }
    if (!core || !v || !f || parts.active.current !== front) return;
    const slot = core.waySlot.get(v.state), has = Array.isArray(slot) ? slot.length > 0 : !!slot, want = `${settings.current.keep}${settings.current.overview}`;
    // Its bookmarks and what was read of the text stay through a change of settings.
    if (!has || f.setUpAs(v.state) !== want) v.dispatch({ effects: core.waySlot.reconfigure(f.wayfinding(api.calls, settings.current, want)) });
    // The text may have changed while it was aside (read again from disk): its buffer moved its bookmarks, unless the list changed them.
    const own = f.marksNow(v.state);
    if (own.length && !ahead.current.has(front)) api.put(front, api.kept(front, own));
    ahead.current.delete(front);
    show();
  }, [front, loaded, turn]);

  useEffect(() => {
    let last = "";
    const read = () => { const ws = now.current.workspace(); if (ws === last || !ws) return; last = ws; ahead.current.clear(); void store.ready(ws).then(show); };
    read();
    const offContext = mini.on("context", () => { queueMicrotask(read); }), offSettings = mini.on("settings", (next) => {
      const to = { keep: stickyLinesOn(next), overview: overviewOn(next) };
      if (to.keep === settings.current.keep && to.overview === settings.current.overview) return;
      settings.current = to; setTurn((n) => n + 1);
    });
    const hidden = () => { if (document.visibilityState === "hidden") api.flush(); };
    document.addEventListener("visibilitychange", hidden);
    const key = (e: KeyboardEvent) => {
      if (e.isComposing || e.ctrlKey || e.metaKey || document.querySelector('[aria-modal="true"]')) return;
      const f2 = e.key === "F2", list = f2 && !e.altKey && e.shiftKey, near = f2 && e.altKey, mark = e.altKey && e.shiftKey && (e.code === "KeyB" || (!e.code && e.key.toLowerCase() === "b"));
      if (!list && !near && !(mark && now.current.shows.current)) return;
      e.preventDefault(); // on a Mac the letter would type a sign
      if (f2) e.stopPropagation();
      if (near) step(e.shiftKey ? -1 : 1);
      else if (e.repeat) return;
      else if (mark) api.toggle();
      else if (document.querySelector(".ed .qo.bm")) api.closeList();
      else api.openList();
    };
    window.addEventListener("keydown", key, true);
    return () => { offContext(); offSettings(); document.removeEventListener("visibilitychange", hidden); window.removeEventListener("keydown", key, true); api.flush(); };
  }, []);
  // Another panel came over the text.
  useEffect(() => { if (other) setOpen(false); }, [other]);

  return { place, store, open, step, ...api };
}
