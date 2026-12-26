// See what you changed (Labs, `labsChanges`), the Editor's half: each open file's starting text, the marks of the file in
// front (changesField.ts), going from one change to the next, and the card that is open. Nothing here is stored: the starting
// text is the file as it was opened in this session, and it goes when the file is closed. With Changes since your last commit
// on (`labsGitChanges`, ../gitchanges), the starting text is the file as it was in the last commit, where that is known.
import type { RefObject } from "preact";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { mini } from "@mini/sdk";
import { copyText } from "@mini/kit/src/copyText";
import { loadedEditorCore } from "../editorCoreLazy";
import { useLabSwitch } from "../labSwitch";
import type { ChangesCallbacks, Placed } from "./changesField";
import { type Change, stepTo } from "./model";

/** The open card: the change, what its lines said before, which of how many it is, and where it is drawn. */
export interface ChangeCard { change: Change; before: string[]; index: number; total: number; x: number; y: number; /** Drawn above `y`, because there is no room below. */ up: boolean }

/** The last commit's texts (../gitchanges/useGitChanges.ts). `get`: undefined until it is known, null when there is none, and then `says` why. */
export interface CommitTexts { on: boolean; version: number; get(path: string): Text | null | undefined; says(path: string): string | undefined }

export interface Changes {
  on: boolean;
  /** The marks of the file in front count from the last commit, not from when it was opened. */
  fromCommit(): boolean;
  /** `path` starts here: just opened, read again from disk, or saved to a file for the first time. */
  begin(path: string, start: Text): void;
  end(path: string): void;
  /** `from` is called `to` now: its starting text goes with it. */
  renamed(from: string, to: string): void;
  clear(): void;
  /** "Start again from here", for the file in front. */
  beginHere(): void;
  step(dir: 1 | -1): void;
  card: ChangeCard | null;
  closeCard(): void;
  putBack(): void;
  copy(): void;
  count: { now(): number; subscribe(fn: (n: number) => void): () => void };
}

/** `front`: the file in front; `showing`: whether its text is on screen, so the keys and the rows may act on it. */
export function useChanges(view: RefObject<EditorView>, active: RefObject<string | null>, front: string | null, showing: RefObject<boolean>, commit?: CommitTexts): Changes {
  const own = useLabSwitch("labsChanges"), on = own || !!commit?.on;
  const starts = useRef(new Map<string, Text>());
  const [card, paintCard] = useState<ChangeCard | null>(null);
  const cardRef = useRef<ChangeCard | null>(null);
  const setCard = useCallback((c: ChangeCard | null) => { cardRef.current = c; paintCard(c); }, []);
  const onRef = useRef(on);
  onRef.current = on;
  const commitRef = useRef(commit);
  commitRef.current = commit;
  const ownRef = useRef(own);
  ownRef.current = own;
  /** What the file `path` is compared with. While the last commit's text is still on its way there is nothing, so the marks never mean one thing and then another. */
  const startOf = useCallback((path: string): Text | null => {
    const c = commitRef.current, text = c?.on ? c.get(path) : null;
    return text === undefined ? null : text ?? (ownRef.current ? starts.current.get(path) ?? null : null);
  }, []);

  const count = useMemo(() => {
    let n = 0;
    const fns = new Set<(n: number) => void>();
    return {
      now: () => n,
      tell: (next: number) => { if (next !== n) { n = next; for (const fn of fns) fn(n); } },
      subscribe: (fn: (n: number) => void) => { fns.add(fn); return () => { fns.delete(fn); }; },
    };
  }, []);

  const show = useCallback((v: EditorView, placed: Placed, at?: { top: number; bottom: number }) => {
    const core = loadedEditorCore();
    if (!core) return;
    const list = core.changesNow(v), index = list.findIndex((p) => p === placed || (p.change.now === placed.change.now && p.change.was === placed.change.was));
    if (index < 0) return;
    // Under the pressed line, or under the last line of the change that is in sight, a little in from the margin.
    const box = v.scrollDOM.getBoundingClientRect(), end = at ?? v.coordsAtPos(placed.to, -1) ?? { top: box.top, bottom: box.top + 40 };
    const x = v.contentDOM.getBoundingClientRect().left;
    const before = core.linesBefore(v, placed.change), tall = 110 + (before.length ? Math.min(220, 40 + before.length * 20) : 0);
    const below = Math.min(end.bottom, box.bottom) + 4;
    // Above the first line of the change when it would cover it otherwise.
    const first = v.coordsAtPos(placed.from, 1)?.top ?? end.top, up = below + tall > window.innerHeight && first - 4 - tall > 0;
    setCard({ change: placed.change, before, index, total: list.length, x: Math.max(8, x), y: up ? first - 4 : below, up });
  }, [setCard]);

  const calls = useMemo<ChangesCallbacks>(() => ({
    onPress: (v, placed, line) => {
      const top = v.documentTop + line.top;
      v.focus(); // the card gives the focus back to where it was: the text
      show(v, placed, { top, bottom: top + line.height });
    },
    onCount: count.tell,
  }), [count, show]);

  const apply = useCallback(() => {
    const v = view.current, core = loadedEditorCore(), path = active.current;
    if (!v || !core || !path) { count.tell(0); return; }
    core.markChangesFrom(v, onRef.current ? startOf(path) : null, calls);
  }, [view, active, count, calls, startOf]);
  // Before the paint, so a file that opens does so with its margin in place.
  useLayoutEffect(() => { setCard(null); apply(); }, [on, own, commit?.version, front, apply, setCard]);

  const begin = useCallback((path: string, start: Text) => {
    starts.current.set(path, start);
    if (active.current === path) { setCard(null); apply(); }
  }, [active, apply, setCard]);
  const end = useCallback((path: string) => { starts.current.delete(path); }, []);
  const renamed = useCallback((from: string, to: string) => {
    const start = starts.current.get(from);
    if (start) { starts.current.delete(from); starts.current.set(to, start); }
  }, []);
  const clear = useCallback(() => { starts.current.clear(); setCard(null); count.tell(0); }, [count, setCard]);
  const beginHere = useCallback(() => {
    const v = view.current, path = active.current;
    if (!v || !path || !starts.current.has(path)) return;
    begin(path, v.state.doc);
    mini.ui.toast("Changes are now counted from here");
  }, [view, active, begin]);

  const fromCommit = useCallback(() => { const path = active.current, c = commitRef.current; return !!path && !!c?.on && !!c.get(path); }, [active]);

  const step = useCallback((dir: 1 | -1) => {
    const v = view.current, core = loadedEditorCore(), path = active.current;
    if (!v || !core || !path || !onRef.current || !showing.current) return;
    if (!startOf(path)) { const why = commitRef.current?.says(path); if (why) mini.ui.toast(why); return; }
    const list = core.changesNow(v), open = cardRef.current;
    if (!list.length) { mini.ui.toast(fromCommit() ? "Nothing has changed here since your last commit" : "Nothing has changed here so far"); return; }
    const next = open ? (open.index + dir + list.length) % list.length : stepTo(list, v.state.selection.main.head, dir), placed = list[next];
    if (!placed) return;
    v.dispatch({ selection: core.EditorSelection.cursor(placed.from), effects: core.EditorView.scrollIntoView(placed.from, { y: "center" }) });
    if (!open) v.focus();
    // Once the text has moved, so the card lands under the lines it is about.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (view.current !== v || active.current !== path || !showing.current || !onRef.current) return;
      const now = core.changesNow(v)[next];
      if (now && now.change.now === placed.change.now) show(v, now);
    }));
  }, [view, active, showing, show, startOf, fromCommit]);

  useEffect(() => {
    if (!on) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== "F5" || !e.altKey || e.ctrlKey || e.metaKey || !showing.current) return;
      e.preventDefault();
      e.stopPropagation();
      step(e.shiftKey ? -1 : 1);
    };
    // Ahead of the open card's own keys, so the same two keys go on from it.
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [on, showing, step]);

  const closeCard = useCallback(() => setCard(null), [setCard]);
  const putBack = useCallback(() => {
    const v = view.current, core = loadedEditorCore(), c = cardRef.current;
    setCard(null);
    if (!v || !core || !c) return;
    if (!core.putChangeBack(v, c.change)) mini.ui.toast("Those lines changed again, so they were left as they are. Press the mark to look again.");
    v.focus();
  }, [view, setCard]);
  const copy = useCallback(() => {
    const c = cardRef.current;
    if (!c) return;
    void copyText(c.before.join("\n")).then((ok) => { if (ok) mini.ui.toast("Copied what it said before"); else mini.ui.toastError("Could not copy. Your browser did not allow it."); });
    setCard(null);
  }, [setCard]);

  return { on, fromCommit, begin, end, renamed, clear, beginHere, step, card, closeCard, putBack, copy, count };
}
