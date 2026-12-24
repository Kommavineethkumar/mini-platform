// Find in the open file: ⌘F or Ctrl+F, or a file opened from a search by its text, which opens at the words that were found.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { JSX, RefObject } from "preact";
import { Icon, IconButton } from "@mini/kit";
import { foundWords, stepTo } from "./match";
import { findOnPage, mark, reveal } from "./page";
import "./find.css";

export interface FindHost {
  /** The open file, and whether its text is on the page to look through (not an image, a PDF, or a file being edited). */
  file: string | null;
  readable: boolean;
  /** The preview is in sight: in a narrow pane the list may stand in its place. */
  shown: boolean;
  /** Changes when the text on the page does. */
  text: unknown;
  body: RefObject<HTMLElement>;
  /** Where focus goes when the bar closes. */
  back: () => void;
}

export interface FindInFile {
  /** There is text on the page to look through. */
  can: boolean;
  bar: JSX.Element | null;
  /** Open the bar with the cursor in it. */
  open: () => void;
  /** `file` is being opened from a search for `words` that are in its text: show them, and leave focus in the list. */
  at: (file: string, words: string) => void;
}

export function useFindInFile(host: FindHost): FindInFile {
  const { file, readable, shown, text, body } = host;
  const [asked, setAsked] = useState<{ file: string; words: string }>();
  const [at, setAt] = useState(0);
  const [found, setFound] = useState<readonly Range[]>([]);
  const field = useRef<HTMLInputElement>(null);
  const focusNext = useRef(false);
  const live = !!asked && asked.file === file && readable;
  const words = live ? asked.words : "";

  // Another file was opened: what was looked for in the last one is not carried over.
  useEffect(() => { if (asked && asked.file !== file) setAsked(undefined); }, [file, asked]);
  useLayoutEffect(() => {
    if (!live || !focusNext.current) return;
    focusNext.current = false;
    field.current?.focus({ preventScroll: true });
    field.current?.select();
  });
  useLayoutEffect(() => {
    const root = body.current;
    if (!live || !root) { setFound([]); return; }
    const look = () => setFound(findOnPage(root, words));
    setAt(0);
    look();
    // A page draws some of itself later (pictures, a switch to the raw text).
    if (typeof MutationObserver === "undefined") return;
    const watch = new MutationObserver(look);
    watch.observe(root, { childList: true, characterData: true, subtree: true });
    return () => watch.disconnect();
  }, [live, words, file, text]);
  const now = found.length ? Math.min(at, found.length - 1) : 0;
  useLayoutEffect(() => { mark(found, now); }, [found, now]);
  // Only when the match stood on is another one: a page that is still drawing does not pull the reader back.
  useLayoutEffect(() => {
    const range = found[now], root = body.current;
    if (range && root && shown) reveal(range, root);
  }, [words, now, found.length, shown]);
  useEffect(() => () => mark([], 0), []);

  const open = () => {
    if (!file || !readable) return;
    if (live) { field.current?.focus({ preventScroll: true }); field.current?.select(); return; }
    focusNext.current = true;
    setAsked({ file, words: "" });
  };
  const latest = useRef({ open, can: false });
  latest.current = { open, can: !!file && readable && shown };
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.altKey || event.shiftKey || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "f") return;
      if (!latest.current.can || document.querySelector('[aria-modal="true"]')) return;
      event.preventDefault();
      latest.current.open();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);

  const step = (by: number) => setAt(stepTo(now, by, found.length));
  const close = () => { setAsked(undefined); host.back(); };
  const said = live ? foundWords(words, now, found.length) : "";
  const bar = live ? <search class="find-bar" aria-label="Find in file" data-mini-region="preview/find" data-mini-region-label="Find in file"
    onKeyDown={(e) => { if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); close(); } }}>
    <label class="find-field"><Icon name="search" size={14} /><input ref={field} value={words} aria-label="Find in this file" placeholder="Find in this file…" autoComplete="off" spellcheck={false}
      onInput={(e) => setAsked({ file: asked?.file ?? "", words: e.currentTarget.value })}
      onKeyDown={(e) => {
        if (e.key !== "Enter" || e.isComposing) return;
        e.preventDefault();
        step(e.shiftKey ? -1 : 1);
      }} /><span class="find-count" role="status">{said}</span></label>
    <IconButton icon="up" label="Previous match" disabled={!found.length} onClick={() => step(-1)} />
    <IconButton icon="down" label="Next match" disabled={!found.length} onClick={() => step(1)} />
    <IconButton icon="x" label="Close find" onClick={close} />
  </search> : null;
  return { can: !!file && readable, bar, open, at: (path, query) => { if (query.trim()) setAsked({ file: path, words: query.trim() }); } };
}
