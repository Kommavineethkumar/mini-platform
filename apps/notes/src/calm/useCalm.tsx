// The writing mode: the open note alone, for writing. The same text box stays in the page, so what was typed, Undo, saving and the
// caret go on as they were; the rest of Notes steps out of sight around it (calm.css). It ends with Escape, and by itself when
// something needs the rest of the screen: another version of the note, a note that can no longer be written in.
import { mini } from "@mini/sdk";
import type { ComponentChildren, JSX } from "preact";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Announce, Mode, Ref } from "../ui/types";
import { CalmMode } from "./CalmMode";
import { isCalmKey } from "./key";
import { FACES, LOOK, SIZES, WIDTHS, lookOf, type Look } from "./model";
import "./calm.css";

const KEY = "calm/look";
/** The choices, once they were read: the mode opens with them at once the next time. */
let known: Look | null = null;

export interface Calm {
  on: boolean;
  /** Absent where the note cannot be written in. */
  start?: () => void;
  leave: () => void;
  /** Drawn over the text, inside its panes. */
  view: ComponentChildren;
  /** For the editor's own element. */
  class: string; style?: JSX.CSSProperties;
  /** Another one when the letters are of another kind: what is drawn letter by letter over the box starts again. */
  type: string;
}

export function useCalm({ can, note, mode, setMode, words, failed, editor, taRef, announce }: {
  /** The note is open for writing, with nothing in its way. */
  can: boolean;
  /** Which note: another one starts its own count. */
  note: string;
  mode: Mode; setMode: (m: Mode) => void; words: number;
  /** The last change is not saved. */
  failed: boolean;
  editor: Ref<HTMLElement | null>; taRef: Ref<HTMLTextAreaElement | null>; announce: Announce;
}): Calm {
  const [on, setOn] = useState(false);
  const [look, paint] = useState<Look>(known ?? LOOK);
  /** What was chosen here before storage answered stays. */
  const chosen = useRef(false);
  const was = useRef<Mode>("write");
  /** The caret's line keeps its place on the screen when the mode ends. */
  const back = useRef(false);

  useEffect(() => {
    if (!on || known) return;
    let live = true;
    void Promise.resolve().then(() => mini.kv?.get(KEY)).then((v) => { if (live && v !== undefined && !chosen.current) { known = lookOf(v); paint(known); } }, () => { /* the usual ones */ });
    return () => { live = false; };
  }, [on]);
  const choose = useCallback((next: Partial<Look>) => paint((l) => {
    chosen.current = true;
    known = { ...l, ...next };
    const kept = known;
    void Promise.resolve().then(() => mini.kv?.set(KEY, kept)).catch(() => { /* kept until Notes closes */ });
    return known;
  }), []);

  const start = useCallback(() => {
    was.current = mode;
    if (mode !== "write") setMode("write");
    setOn(true);
    announce("Writing mode. Press Escape to leave it.");
  }, [mode, setMode, announce]);
  const leave = useCallback(() => {
    back.current = true;
    setOn(false);
    if (was.current === "split") setMode("split");
    announce("Left the writing mode.");
  }, [setMode, announce]);
  // The text comes with the next drawing when the note was in Preview.
  const entered = useRef(false);
  useLayoutEffect(() => {
    if (!on) { entered.current = false; if (back.current) { back.current = false; taRef.current?.focus({ preventScroll: true }); } return; }
    if (mode === "write") { if (!entered.current) taRef.current?.focus({ preventScroll: true }); entered.current = true; }
    // Preview was asked for (its key): that is a way out.
    else if (entered.current) { was.current = mode; setOn(false); }
  }, [on, mode]);
  useEffect(() => { if (on && !can) { setOn(false); announce("Left the writing mode."); } }, [on, can]);

  const live = useRef({ on, can, start, leave }); live.current = { on, can, start, leave };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return;
      const l = live.current;
      if (isCalmKey(e) && (l.on || l.can)) { if (document.querySelector('[role="dialog"]')) return; e.preventDefault(); if (!e.repeat) (l.on ? l.leave : l.start)(); }
      else if (e.key === "Escape" && l.on && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && !document.querySelector('.mini-menu, [role="dialog"]')) { e.preventDefault(); l.leave(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!on) return { on, leave, ...(can ? { start } : {}), view: null, class: "", type: "" };
  const size = SIZES[look.size] ?? 20;
  return {
    on, start, leave, class: " calm", type: `${look.face} ${look.size}`,
    style: { "--calm-face": FACES[look.face], "--calm-size": `calc(${size}px * var(--text-scale, 1))`, "--calm-width": `${WIDTHS[look.width]}em` } as JSX.CSSProperties,
    view: mode === "write" && <CalmMode note={note} look={look} choose={choose} words={words} failed={failed} editor={editor} taRef={taRef} leave={leave} />,
  };
}
