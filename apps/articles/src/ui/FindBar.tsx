// "Find in this article": Cmd+F on a Mac, Ctrl+F elsewhere, or the article's More menu.
import { Icon, IconButton, isApplePlatform } from "@mini/kit";
import type { RefObject } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { findAll, Marks, matchFrom, readText, type PageText } from "./findText";

/** The platform's own find keys: on a Mac Ctrl+F moves the caret, and still does. */
const findKey = (e: KeyboardEvent, key: "f" | "g"): boolean =>
  (isApplePlatform() ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) && !e.altKey && (key === "g" || !e.shiftKey) && e.key.toLowerCase() === key;
const covered = () => !!document.querySelector('[role="dialog"], .mini-menu');

export interface Finding { /** Counts up each time it is asked for; 0 while the bar is closed. */ open: number; seed: string; start: () => void; /** Keeps the words for the next time. */ close: (query: string) => void }

/** Opens the bar for the article in `scroller`, with the words chosen in it, or the ones looked for last. */
export function useFinding(scroller: RefObject<HTMLElement>): Finding {
  const [now, setNow] = useState({ open: 0, seed: "" });
  const times = useRef(0);
  const start = () => {
    const picked = window.getSelection(), words = picked && scroller.current?.contains(picked.anchorNode) ? picked.toString().trim() : "";
    const seed = words.length <= 200 && !/[\r\n]/.test(words) ? words : "";
    setNow((n) => ({ open: ++times.current, seed: seed || n.seed }));
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.defaultPrevented || !findKey(e, "f") || covered()) return; e.preventDefault(); start(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return { ...now, start, close: (seed) => setNow({ open: 0, seed }) };
}

export function FindBar({ finding, scroller, text }: { finding: Finding; scroller: RefObject<HTMLElement>; /** Changes when other text is on the page. */ text: unknown }) {
  const [query, setQuery] = useState(finding.seed);
  const [page, setPage] = useState<PageText | null>(null);
  /** The place in the text the person is at: the match there, or the next one on. */
  const [at, setAt] = useState(0);
  const field = useRef<HTMLInputElement>(null), marks = useRef<Marks | null>(null);
  const matches = useMemo(() => (page ? findAll(page.text, query) : []), [page, query]);
  const index = matchFrom(matches, at);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    marks.current = new Marks(el);
    return () => { marks.current?.leave(); marks.current = null; };
  }, []);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const read = readText([...el.querySelectorAll(".art h1, .art-body")].filter((n) => !n.parentElement?.closest(".art-body")));
    setPage(read);
    setAt(read.placeAt(el.getBoundingClientRect().top));
  }, [text]);
  useLayoutEffect(() => { setQuery(finding.seed); field.current?.focus({ preventScroll: true }); field.current?.select(); }, [finding.open]);
  useLayoutEffect(() => { if (page) { marks.current?.draw(page, matches, index); marks.current?.show(); } }, [page, matches, index]);

  const step = (by: 1 | -1) => {
    const to = matches[(index + by + matches.length) % (matches.length || 1)];
    if (!to) return;
    setAt(to.from);
    if (matches.length === 1) marks.current?.show(); // the same one again: back into sight
  };
  const close = () => { finding.close(query); scroller.current?.focus({ preventScroll: true }); };
  const keys = useRef({ step, close }); keys.current = { step, close };
  useEffect(() => {
    // Ahead of the app's own keys: Escape closes the bar first, and the article under it with the next press.
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229 || covered()) return;
      if (findKey(e, "g")) keys.current.step(e.shiftKey ? -1 : 1);
      else if (e.key === "Escape") keys.current.close();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const none = !matches.length;
  return (
    <search class="find" aria-label="Find in this article">
      <div class="find-field">
        <span class="find-glass" aria-hidden="true"><Icon name="search" size={14} /></span>
        <input ref={field} class="inp" type="text" aria-label="Find in this article" placeholder="Find in this article" autocomplete="off" spellcheck={false} value={query}
          onInput={(e) => setQuery(e.currentTarget.value)}
          onKeyDown={(e) => { if (e.key !== "Enter" || e.isComposing || e.keyCode === 229 || e.metaKey || e.ctrlKey || e.altKey) return; e.preventDefault(); step(e.shiftKey ? -1 : 1); }} />
        <span class="find-count" role="status">{!page || !query.trim() ? "" : none ? "No matches" : `${(index + 1).toLocaleString()} of ${matches.length.toLocaleString()}`}</span>
      </div>
      <IconButton icon="up" label="Previous match" shortcut="Mod+Shift+G" disabled={none} onClick={() => step(-1)} />
      <IconButton icon="down" label="Next match" shortcut="Mod+G" disabled={none} onClick={() => step(1)} />
      <span class="grow" />
      <IconButton icon="x" label="Close find" shortcut="Escape" onClick={close} />
    </search>
  );
}
