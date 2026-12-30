// "Find and replace in a note" (labs): the slim bar above the note's text. It finds in the text box, or in the page in
// Preview; a replacement goes in as typing does (insert/textEdit.ts), so saving, History and Undo see nothing unusual.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Icon, IconButton } from "@mini/kit";
import { applyEdit } from "../insert/textEdit";
import type { Mode, Ref } from "../ui/types";
import { BoxMarks, clearMarks, readPage, type PageText } from "./marks";
import { boxText, countWords, findAll, matchBeside, matchFrom, moved, replaceEvery, replaceOne } from "./matches";
import { findKey, type Find } from "./useFind";
import "./find.css";

export interface FindBarProps {
  find: Find;
  taRef: Ref<HTMLTextAreaElement | null>; previewRef: Ref<HTMLElement | null>;
  mode: Mode;
  /** The draft, and the same a moment later: matches are looked for in the later one, so typing never waits for them. */
  draft: string; text: string;
  /** The text is not the person's to change now (view only, being deleted, or two versions to choose from). */
  fixed: boolean;
  composition: Ref<HTMLTextAreaElement | null>;
}

export function FindBar({ find, taRef, previewRef, mode, draft, text, fixed, composition }: FindBarProps) {
  const { last } = find;
  const inPage = mode === "preview";
  const [query, setQuery] = useState(last.query);
  const [insert, setInsert] = useState(last.insert);
  const [matchCase, setMatchCase] = useState(last.matchCase);
  const [replacing, setReplacing] = useState(last.replacing);
  /** Where the person is in the text: the match they are at starts here, or is the next one on. */
  const [anchor, setAnchor] = useState(0);
  const [said, setSaid] = useState("");
  const [page, setPage] = useState<PageText | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const marks = useRef<BoxMarks | null>(null);
  /** The next drawing brings the match into view: after a search or a step, never after typing in the note. */
  const bring = useRef(true);
  /** Which match the person is at, and the same carried from the text to the page or back: places in the two differ. */
  const at = useRef(-1), carry = useRef(-1);
  /** The text a replacement made: the place in it is already right. */
  const made = useRef<string | null>(null);

  const looked = inPage ? page?.text ?? "" : boxText(text);
  const matches = useMemo(() => findAll(looked, query, matchCase), [looked, query, matchCase]);
  const index = matchFrom(matches, anchor);
  const canReplace = !fixed && !inPage;

  // Asked for again while it is open: the words chosen in the note, or the ones there, ready to be typed over.
  useLayoutEffect(() => {
    setQuery(last.query);
    const ta = taRef.current;
    if (ta && (find.open === 1 || document.activeElement === ta)) {
      // The caret waits just after the match it was left at: that one is still the place, not the next.
      const at = ta.selectionStart, before = at - last.query.length;
      setAnchor(last.query && findAll(ta.value.slice(Math.max(0, before), at), last.query, last.matchCase)[0]?.from === 0 && before >= 0 ? before : at);
    }
    bring.current = true;
    field.current?.focus({ preventScroll: true });
    if (last.early) field.current?.setSelectionRange(last.query.length, last.query.length); else field.current?.select();
    last.early = false;
    find.arrived();
  }, [find.open]);

  useLayoutEffect(() => { Object.assign(last, { query, insert, matchCase, replacing }); }, [query, insert, matchCase, replacing]);

  useLayoutEffect(() => {
    const ta = taRef.current;
    if (inPage || !ta) return;
    const own = new BoxMarks(ta);
    marks.current = own;
    return () => { own.leave(); marks.current = null; };
  }, [inPage]);
  useLayoutEffect(() => {
    const ta = taRef.current, own = marks.current;
    if (!ta || !own) return;
    const change = own.set(ta.value);
    if (made.current !== ta.value) setAnchor((a) => moved(a, change));
    made.current = null;
  }, [draft, inPage]);
  useLayoutEffect(() => { setPage(inPage && previewRef.current ? readPage(previewRef.current) : null); }, [inPage, text]);
  useLayoutEffect(() => { carry.current = at.current; bring.current = true; }, [inPage]);
  useEffect(() => clearMarks, []);

  useLayoutEffect(() => {
    const on = inPage ? page : marks.current?.text === looked ? marks.current : null;
    if (!on) return;
    const kept = carry.current;
    carry.current = -1;
    if (kept >= 0 && kept !== index && matches[kept]) { setAnchor(matches[kept].from); return; }
    at.current = index;
    on.draw(matches, index);
    const here = matches[index];
    if (here && bring.current) { on.show(here); bring.current = false; }
  }, [matches, index, page, inPage, draft]);

  const go = (step: number) => {
    const ta = inPage ? null : taRef.current;
    const now = ta ? findAll(ta.value, query, matchCase) : matches;
    // From the caret when the person is writing, else from the match they are at.
    const writing = ta && document.activeElement === ta;
    const from = matchFrom(now, anchor);
    const to = now[writing ? matchBeside(now, ta.selectionStart, step < 0 ? -1 : 1) : (((from + step) % now.length) + now.length) % now.length];
    if (!to) return;
    bring.current = true;
    setSaid("");
    setAnchor(to.from);
    if (writing) ta.setSelectionRange(to.to, to.to);
    // One match only, or the same one again: nothing changes, and it still comes back into view.
    if (to.from === matches[index]?.from) { (inPage ? page : marks.current)?.show(to); bring.current = false; }
  };

  const replace = (every: boolean) => {
    const ta = taRef.current;
    if (!ta || !canReplace || composition.current || ta.readOnly || ta.disabled) return;
    const now = findAll(ta.value, query, matchCase), here = now[matchFrom(now, anchor)];
    const change = every ? replaceEvery(ta.value, now, insert) : here ? replaceOne(here, insert) : null;
    if (!change) return;
    const back = document.activeElement as HTMLElement | null, top = ta.scrollTop;
    if (ta.value.slice(change.from, change.to) !== change.insert) {
      made.current = ta.value.slice(0, change.from) + change.insert + ta.value.slice(change.to);
      applyEdit(ta, change);
      ta.scrollTop = top;
    }
    bring.current = !every;
    setAnchor(every ? change.from : change.selTo);
    setSaid(every ? `Replaced ${now.length.toLocaleString()}` : "Replaced");
    // The keyboard goes back to where it was; a button with nothing left to do hands it to the field.
    const left = findAll(ta.value, query, matchCase).length > 0;
    (left && back !== ta ? back : field.current)?.focus({ preventScroll: true });
  };

  const close = () => {
    const ta = inPage ? null : taRef.current;
    find.close();
    if (!ta) { previewRef.current?.focus({ preventScroll: true }); return; }
    if (document.activeElement === ta) return;
    const now = findAll(ta.value, query, matchCase), here = now[matchFrom(now, anchor)];
    ta.focus({ preventScroll: true });
    if (here) { marks.current?.show(here); ta.setSelectionRange(here.to, here.to); }
  };

  const keys = useRef({ go, close }); keys.current = { go, close };
  // Enter pressed before the bar was there: on to the match it asked for, once the first one is found.
  useEffect(() => {
    const steps = last.steps ?? 0;
    last.steps = 0;
    if (!steps) return;
    const t = setTimeout(() => keys.current.go(steps));
    return () => clearTimeout(t);
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
      const inNote = (e.target as Element | null)?.closest?.(".find-bar, .panes");
      if (findKey(e, "g")) keys.current.go(e.shiftKey ? -1 : 1);
      else if (e.key === "Escape" && inNote) keys.current.close();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const onEnter = (act: (e: KeyboardEvent) => void) => (e: KeyboardEvent) => {
    if (e.key !== "Enter" || e.isComposing || e.keyCode === 229 || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    act(e);
  };
  const look = (words: string) => { bring.current = true; setSaid(""); setQuery(words); };

  const none = matches.length === 0;
  return (
    <section class="find-bar" aria-label="Find in this note">
      <div class="find-row">
        <div class="find-field">
          <span class="find-glass" aria-hidden="true"><Icon name="search" size={14} /></span>
          <input ref={field} class="inp" type="text" aria-label="Find in this note" placeholder="Find in this note" autocomplete="off" spellcheck={false} value={query}
            onInput={(e) => look(e.currentTarget.value)} onKeyDown={onEnter((e) => go(e.shiftKey ? -1 : 1))} />
          <span class="find-count" role="status">{query && (!inPage || page) ? countWords(index, matches.length) : ""}</span>
        </div>
        <div class="find-acts">
          <IconButton icon="up" label="Previous match" shortcut="Mod+Shift+G" disabled={none} onClick={() => go(-1)} />
          <IconButton icon="down" label="Next match" shortcut="Mod+G" disabled={none} onClick={() => go(1)} />
          <button type="button" class={`btn sm ghost find-case${matchCase ? " on" : ""}`} aria-label="Match case" title="Match capital and small letters" aria-pressed={matchCase} onClick={() => { bring.current = true; setSaid(""); setMatchCase(!matchCase); }}>Aa</button>
          <span class="find-gap" />
          {canReplace && <Button size="sm" kind="ghost" expanded={replacing} onClick={() => setReplacing(!replacing)}>Replace<Icon name={replacing ? "up" : "down"} size={12} /></Button>}
          <IconButton icon="x" label="Close find" shortcut="Escape" onClick={close} />
        </div>
      </div>
      {canReplace && replacing && (
        <div class="find-row">
          <div class="find-field" data-said={said ? "" : undefined}>
            <input class="inp" type="text" aria-label="Replace with" placeholder="Replace with" autocomplete="off" value={insert}
              onInput={(e) => { setSaid(""); setInsert(e.currentTarget.value); }} onKeyDown={onEnter(() => replace(false))} />
            <span class="find-count" role="status">{said}</span>
          </div>
          <div class="find-acts">
            <Button size="sm" disabled={none} onClick={() => replace(false)}>Replace</Button>
            <Button size="sm" disabled={none} onClick={() => replace(true)}>Replace all</Button>
          </div>
        </div>
      )}
    </section>
  );
}
