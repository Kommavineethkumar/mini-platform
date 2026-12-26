// "Find in this article": Cmd+F on a Mac, Ctrl+F elsewhere, or the article's More menu.
import { Icon, IconButton, isApplePlatform } from "@mini/kit";
import type { RefObject } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { marksIn, passageIn } from "../core/match";
import { END, findAll, Marks, matchFrom, readText, type PageText } from "./findText";
import { useBarLeaves, useTextStays } from "./motion";

/** The platform's own find keys: on a Mac Ctrl+F moves the caret, and still does. */
const findKey = (e: KeyboardEvent, key: "f" | "g"): boolean =>
  (isApplePlatform() ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) && !e.altKey && (key === "g" || !e.shiftKey) && e.key.toLowerCase() === key;
const covered = () => !!document.querySelector('[role="dialog"], .mini-menu');

export interface Finding { /** Counts up each time it is asked for; 0 while the bar is closed. */ open: number; seed: string; /** The words the article was found by: each of them is marked, not the words as one. */ words: boolean; /** Nobody asked for the bar yet: the marks came with the article. */ quiet: boolean; start: () => void; /** Keeps the words for the next time. */ close: (query: string) => void }

/** Opens the bar for the article in `scroller`, with the words chosen in it, or the ones looked for last. `found`: open from the start. */
export function useFinding(scroller: RefObject<HTMLElement>, found?: string): Finding {
  const [now, setNow] = useState({ open: found ? 1 : 0, seed: found ?? "", words: !!found, quiet: !!found });
  const times = useRef(now.open);
  const start = () => {
    const picked = window.getSelection(), words = picked && scroller.current?.contains(picked.anchorNode) ? picked.toString().trim() : "";
    const seed = words.length <= 200 && !/[\r\n]/.test(words) ? words : "";
    setNow((n) => ({ open: ++times.current, seed: seed || n.seed, words: n.words && !seed, quiet: false }));
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.defaultPrevented || !findKey(e, "f") || covered()) return; e.preventDefault(); start(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return { ...now, start, close: (seed) => setNow((n) => ({ open: 0, seed, words: n.words && seed === n.seed, quiet: false })) };
}

export function FindBar({ finding, scroller, text }: { finding: Finding; scroller: RefObject<HTMLElement>; /** Changes when other text is on the page. */ text: unknown }) {
  const [query, setQuery] = useState(finding.seed);
  const [page, setPage] = useState<PageText | null>(null);
  /** The place in the text the person is at: the match there, or the next one on. */
  const [at, setAt] = useState(0);
  const bar = useRef<HTMLElement>(null), field = useRef<HTMLInputElement>(null), marks = useRef<Marks | null>(null);
  const words = finding.words && query === finding.seed;
  const matches = useMemo(() => (!page ? [] : words ? marksIn(page.text, query) : findAll(page.text, query)), [page, query, words]);
  const index = matchFrom(matches, at);
  useBarLeaves(bar);
  useTextStays(bar, scroller, finding.quiet);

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
    // Its title comes first in the text and says little about where: the passage is looked for after it.
    const passage = words ? passageIn(read.text, query, read.text.indexOf(END) + 1) : -1;
    setAt(passage >= 0 ? passage : read.placeAt(el.getBoundingClientRect().top));
  }, [text]);
  useLayoutEffect(() => { setQuery(finding.seed); if (finding.quiet) return; field.current?.focus({ preventScroll: true }); field.current?.select(); }, [finding.open]);
  useLayoutEffect(() => { if (page) { marks.current?.draw(page, matches, index); marks.current?.show(); } }, [page, matches, index]);

  const step = (by: 1 | -1) => {
    const to = matches[(index + by + matches.length) % (matches.length || 1)];
    if (!to) return;
    setAt(to.from);
    if (matches.length === 1) marks.current?.show(); // the same one again: back into sight
  };
  const close = () => { finding.close(query); scroller.current?.focus({ preventScroll: true }); };
  const keys = useRef({ step, close, quiet: finding.quiet }); keys.current = { step, close, quiet: finding.quiet };
  useEffect(() => {
    // Ahead of the app's own keys: Escape closes the bar first, and the article under it with the next press.
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229 || covered()) return;
      if (findKey(e, "g")) keys.current.step(e.shiftKey ? -1 : 1);
      // Marks that came with the article go with it.
      else if (e.key === "Escape" && !(keys.current.quiet && !bar.current?.contains(document.activeElement))) keys.current.close();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const none = !matches.length;
  return (
    <search class="find" ref={bar} data-came={finding.quiet ? "" : undefined} aria-label="Find in this article">
      <div class="find-field">
        <span class="find-glass" aria-hidden="true"><Icon name="search" size={14} /></span>
        <input ref={field} class="inp" type="text" aria-label="Find in this article" placeholder="Find in this article" autocomplete="off" spellcheck={false} value={query}
          onInput={(e) => setQuery(e.currentTarget.value)}
          onKeyDown={(e) => { if (e.key !== "Enter" || e.isComposing || e.keyCode === 229 || e.metaKey || e.ctrlKey || e.altKey) return; e.preventDefault(); step(e.shiftKey ? -1 : 1); }} />
        <span class="find-count" role="status">{!page || !query.trim() ? "" : none ? "No matches" : `${(index + 1).toLocaleString()} of ${matches.length.toLocaleString()}`}</span>
      </div>
      <div class="find-go">
        <IconButton icon="up" label="Previous match" shortcut="Mod+Shift+G" disabled={none} onClick={() => step(-1)} />
        <IconButton icon="down" label="Next match" shortcut="Mod+G" disabled={none} onClick={() => step(1)} />
        <span class="grow" />
        <IconButton icon="x" label="Close find" shortcut="Escape" onClick={close} />
      </div>
    </search>
  );
}
