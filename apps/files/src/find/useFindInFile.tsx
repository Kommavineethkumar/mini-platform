// Find in the open file: ⌘F or Ctrl+F, or a file opened from a search by its text, which opens at the words that were found.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { JSX, RefObject } from "preact";
import { Icon, IconButton } from "@mini/kit";
import { foundWords, MAX_FOUND, partWith, stepTo } from "./match";
import { findOnPage, mark, reveal } from "./page";
import "./find.css";

/** A file that is drawn one part at a time, as a workbook is by its sheets. Find looks through all of them and goes to the one a match is in. */
export interface FindParts {
  /** The part on the page, and where on the page it is drawn. */
  at: number;
  on: string;
  /** How often `words` stand in each part, in their order. Nothing once `live` says it is not wanted. */
  count: (words: string, live: () => boolean) => Promise<Counted | undefined>;
  go: (part: number) => void;
}
export interface Counted { each: readonly number[]; /** Parts that were not looked through. */ unread: number; /** Some parts are only drawn in part, and only that was looked through. */ cut: boolean }

export interface FindHost {
  /** The open file, and whether its text is on the page to look through (not an image, a PDF, or a file being edited). */
  file: string | null;
  readable: boolean;
  /** The preview is in sight: in a narrow pane the list may stand in its place. */
  shown: boolean;
  /** Changes when the text on the page does. */
  text: unknown;
  body: RefObject<HTMLElement>;
  parts?: FindParts;
  /** Only the first part of the file is on the page, so that is all that is looked through. */
  cut?: boolean;
  /** What is on the page draws only the rows in sight, and has a box of its own that looks through all of them (tables/): this is it. */
  own?: string;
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
  /** With a box of its own (`own`): the words the open file was found by, to begin with there. */
  begin: string;
}

/** How long the typing rests before the parts that are not on the page are looked through. */
const REST_MS = 150;

export function useFindInFile(host: FindHost): FindInFile {
  const { file, readable, shown, text, body, parts, own } = host;
  const [asked, setAsked] = useState<{ file: string; words: string }>();
  const [at, setAt] = useState(0);
  const [found, setFound] = useState<readonly Range[]>([]);
  const field = useRef<HTMLInputElement>(null);
  const focusNext = useRef(false);
  const live = !!asked && asked.file === file && readable && !own;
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
    const look = () => { const on = parts ? root.querySelector<HTMLElement>(parts.on) : root; setFound(on ? findOnPage(on, words) : []); };
    setAt(0);
    look();
    // A page draws some of itself later (pictures, a switch to the raw text).
    if (typeof MutationObserver === "undefined") return;
    const watch = new MutationObserver(look);
    watch.observe(root, { childList: true, characterData: true, subtree: true });
    return () => watch.disconnect();
  }, [live, words, file, text, parts?.on]);

  // The other parts of the file: how many matches each has, a moment after the typing rests.
  const [counted, setCounted] = useState<Counted & { words: string }>();
  const latestParts = useRef(parts);
  latestParts.current = parts;
  /** The part that was gone to for a match in it, until that match is in sight. */
  const goneTo = useRef<number>();
  const goTo = (part: number, last = false) => { goneTo.current = part; setAt(last ? MAX_FOUND : 0); latestParts.current?.go(part); };
  useEffect(() => {
    setCounted(undefined);
    if (!live || !parts || !words.trim()) return;
    let wanted = true;
    const timer = setTimeout(() => {
      latestParts.current?.count(words, () => wanted).then((got) => {
        const here = latestParts.current?.at;
        if (!wanted || !got || here === undefined) return;
        setCounted({ ...got, words });
        // Nothing on this part, and something on another: that one is shown.
        const next = got.each[here] ? -1 : partWith(got.each, here, 1);
        if (next >= 0) goTo(next);
      }, () => { /* what is on the page is still found */ });
    }, REST_MS);
    return () => { wanted = false; clearTimeout(timer); };
  }, [live, words, file, text, !!parts]);
  // Another part chosen by hand: its own first match.
  useLayoutEffect(() => { if (parts && goneTo.current !== parts.at) { goneTo.current = undefined; setAt(0); } }, [parts?.at]);
  const all = parts && counted?.words === words ? counted : undefined;

  const now = found.length ? Math.min(at, found.length - 1) : 0;
  useLayoutEffect(() => { mark(found, now); }, [found, now]);
  // Only when the match stood on is another one: a page that is still drawing does not pull the reader back.
  useLayoutEffect(() => {
    const range = found[now], root = body.current;
    if (range && root && shown) reveal(range, root);
  }, [words, now, found.length, shown]);
  // Gone to for its match, a part may have as many as the last one, so it is brought into sight by itself.
  useLayoutEffect(() => {
    const range = found[now], root = body.current;
    if (goneTo.current === undefined || goneTo.current !== parts?.at || !range?.startContainer.isConnected || !root || !shown) return;
    goneTo.current = undefined;
    reveal(range, root);
  }, [found, parts?.at]);
  useEffect(() => () => mark([], 0), []);

  const open = () => {
    if (!file || !readable) return;
    if (own) { const box = body.current?.querySelector<HTMLInputElement>(own); box?.focus({ preventScroll: true }); box?.select(); return; }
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

  const step = (by: number) => {
    const past = now + by < 0 || now + by >= found.length, next = past && all && parts ? partWith(all.each, parts.at, by) : -1;
    if (next >= 0 && next !== parts?.at) goTo(next, by < 0); else setAt(stepTo(now, by, found.length));
  };
  const close = () => { setAsked(undefined); host.back(); };
  // Over all parts, once they are counted. A part that is still being drawn counts as what it will have.
  const mine = all && parts ? found.length || all.each[parts.at] || 0 : found.length;
  const before = all && parts ? all.each.slice(0, parts.at).reduce((n, m) => n + m, 0) : 0;
  const total = all && parts ? all.each.reduce((n, m, i) => n + (i === parts.at ? mine : m), 0) : found.length;
  const counting = !!parts && !all && !!words.trim() && !found.length;
  const said = !live ? "" : counting ? "Looking…" : foundWords(words, before + Math.min(at, Math.max(0, mine - 1)), total) + (!total && !!words.trim() && (all?.cut || host.cut) ? " in the rows shown" : "") + (all?.unread ? `, ${all.unread === 1 ? "1 sheet" : `${all.unread} sheets`} not read` : "");
  const bar = live ? <search class="find-bar" aria-label="Find in file" data-mini-region="preview/find" data-mini-region-label="Find in file"
    onKeyDown={(e) => { if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); close(); } }}>
    <label class="find-field"><Icon name="search" size={14} /><input ref={field} value={words} aria-label="Find in this file" placeholder="Find in this file" autoComplete="off" spellcheck={false}
      onInput={(e) => setAsked({ file: asked?.file ?? "", words: e.currentTarget.value })}
      onKeyDown={(e) => {
        if (e.key !== "Enter" || e.isComposing) return;
        e.preventDefault();
        step(e.shiftKey ? -1 : 1);
      }} /><span class="find-count" role="status">{said}</span></label>
    <IconButton icon="up" label="Previous match" disabled={!total} onClick={() => step(-1)} />
    <IconButton icon="down" label="Next match" disabled={!total} onClick={() => step(1)} />
    <IconButton icon="x" label="Close find" onClick={close} />
  </search> : null;
  return { can: !!file && readable, bar, open, begin: own && asked?.file === file ? asked?.words ?? "" : "", at: (path, query) => { if (query.trim()) setAsked({ file: path, words: query.trim() }); } };
}
