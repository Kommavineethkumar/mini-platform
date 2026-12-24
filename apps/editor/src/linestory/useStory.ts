// The story of a line (Labs, `labsLineStory`), the Editor's half: the switch, the key, and which story is open. Nothing is asked before
// the person asks, and what was asked goes with the card.
import type { RefObject } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { EditorView } from "@codemirror/view";
import { mini } from "@mini/sdk";
import { useLabSwitch } from "../labSwitch";
import type { TaskDesk } from "../tasks/desk";
import type { Ask, Commit, Story } from "./story";

export const STORY_KEY = "Shift+Alt+W";
/** The card is at least this tall, and goes over the line when there is less room under it. */
const NEEDS = 300, GAP = 4, EDGE = 12, MOST = 520;

export interface StoryParts {
  view: RefObject<EditorView>;
  /** The file in front, when it is one on disk with its text open. */
  front: string | null;
  /** The text shows, not a preview or a table. */
  editing(): boolean;
  /** It has edits that are not saved. */
  unsaved(path: string): boolean;
  /** Its lines end as Windows writes them. */
  crlf(path: string): boolean;
  desk(): TaskDesk | null;
  /** The menus over the text go. */
  clearWay(): void;
}
export interface OpenStory { id: number; story: Story; view: EditorView | null; at: { x: number; y: number; up: boolean; room: number } }
export interface LineStory {
  on: boolean;
  now: OpenStory | null;
  /** The commit whose change is laid over the text. */
  change: Commit | null;
  /** The caret's line. */
  tell(): void;
  /** A commit, from the list of a task's code. */
  tellCommit(sha: string): void;
  showChange(c: Commit): void;
  closeChange(): void;
  close(): void;
}

/** Something lies over the text: the Changes view, or a review of the whole column. */
const covered = (v: EditorView): boolean => !!v.dom.closest("[inert]") || !!v.dom.closest(".col")?.querySelector(":scope > .rv");

export function useStory(parts: StoryParts): LineStory {
  const on = useLabSwitch("labsLineStory"), now = useRef(parts), ids = useRef(0), turn = useRef(0);
  now.current = parts;
  const [open, setOpen] = useState<OpenStory | null>(null), [change, showChange] = useState<Commit | null>(null), last = useRef<OpenStory | null>(null);
  last.current = open;
  const close = useCallback(() => { turn.current++; last.current?.story.end(); showChange(null); setOpen(null); }, []);
  const start = useCallback((ask: Ask, at: OpenStory["at"]) => {
    const mine = ++turn.current, view = now.current.view.current;
    void import("./story").then(({ Story }) => { if (mine === turn.current) { last.current?.story.end(); showChange(null); setOpen({ id: ++ids.current, story: new Story(ask), view, at }); } },
      () => mini.ui.toastError("The story could not be opened. Try again."));
  }, []);

  const tell = useCallback(() => {
    const { view, front, editing, unsaved, crlf, desk, clearWay } = now.current, v = view.current;
    if (!v || !front || !editing() || covered(v)) return;
    clearWay();
    const { doc, selection } = v.state, line = doc.lineAt(selection.main.head), text = doc.toString();
    const place = () => {
      const box = v.coordsAtPos(line.from, 1);
      if (!box) return;
      const under = window.innerHeight - box.bottom - GAP - EDGE, over = box.top - GAP - EDGE, up = under < NEEDS && over > under;
      start({ is: "line", path: front, line: line.number, doc: text, end: line.number > 1 && line.number === doc.lines && !line.length, own: desk()?.whose(front, line.number, doc) ?? null,
        ...(unsaved(front) ? { text: crlf(front) ? text.replace(/\n/g, "\r\n") : text } : {}) },
      { x: Math.max(8, v.contentDOM.getBoundingClientRect().left), y: up ? box.top - GAP : box.bottom + GAP, up, room: Math.min(MOST, up ? over : under) });
    };
    v.focus(); // the card gives the focus back to where it was: the text
    if (v.coordsAtPos(line.from, 1)) { place(); return; }
    // The caret was scrolled out of sight: its line comes back first.
    v.dispatch({ scrollIntoView: true });
    requestAnimationFrame(() => requestAnimationFrame(place));
  }, [start]);
  const tellCommit = useCallback((sha: string) => {
    const width = Math.min(380, window.innerWidth - 16), y = Math.min(96, window.innerHeight / 6);
    now.current.view.current?.focus();
    start({ is: "commit", sha }, { x: Math.max(8, (window.innerWidth - width) / 2), y, up: false, room: Math.min(MOST, window.innerHeight - y - EDGE) });
  }, [start]);

  useEffect(() => {
    if (!on) return;
    const key = (e: KeyboardEvent) => {
      if (e.code !== "KeyW" || !e.shiftKey || !e.altKey || e.ctrlKey || e.metaKey || e.repeat || e.defaultPrevented || e.isComposing || last.current || document.querySelector(".mini-dialog")) return;
      if (!now.current.front || !now.current.editing() || !now.current.view.current || covered(now.current.view.current)) return;
      e.preventDefault();
      e.stopPropagation();
      tell();
    };
    // Ahead of the code's own keys: on a Mac, Option and W would type a letter.
    window.addEventListener("keydown", key, true);
    return () => { window.removeEventListener("keydown", key, true); close(); };
  }, [on, tell, close]);
  // Another file or workspace in front: the story was of the one before.
  useEffect(() => close, [parts.front, close]);
  useEffect(() => { let off = () => {}; try { off = mini.on("context", close); } catch { /* no host yet */ } return off; }, [close]);

  /** Back from the change to the card: the text shows again first and has the focus, as when the card was opened. */
  const closeChange = useCallback(() => {
    const was = last.current, mine = turn.current;
    showChange(null);
    setOpen(null);
    requestAnimationFrame(() => { if (!was || mine !== turn.current) return; was.view?.focus(); setOpen(was); });
  }, []);
  return { on, now: open, change, tell, tellCommit, showChange, closeChange, close };
}
