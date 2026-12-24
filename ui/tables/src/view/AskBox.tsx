// One field to ask the table something in plain words, and a few questions that are worth asking of it, ready to press. At rest
// it is one line; the starters stand beside the field where there is room, and only the ones that fit are there at all.
import type { Ref } from "preact";
import { useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Icon, Kbd, Spinner, useDelayed } from "@mini/kit";
import type { Question, Sheet } from "../types";
import { shortSay } from "./words";
import "./tables.css";

export interface AskBoxProps {
  sheet: Sheet;
  onAsk: (words: string) => void;
  starters: readonly Question[];
  onStart: (q: Question) => void;
  /** Working out what was meant. */
  busy?: boolean;
  /** Said once the work has taken a second, beside a button that ends it. */
  wait?: string;
  onStop?: () => void;
  /** One calm sentence about the last thing asked, such as a word that could not be placed. */
  note?: string;
  /** The words in the field, for an app that keeps them. Left out: the field keeps its own. */
  words?: string;
  onWords?: (words: string) => void;
  /** The key that goes to the field, shown in it while it is empty. */
  hint?: string;
  inputRef?: Ref<HTMLInputElement>;
}

/** The longest question taken: past this it is a page, not a question. */
const LONGEST = 400;
/** Under a second nothing is said: the answer is about to be there. */
const PATIENCE = 1_000;

export function AskBox({ sheet, onAsk, starters, onStart, busy = false, wait, onStop, note, words: given, onWords, hint, inputRef }: AskBoxProps) {
  const [own, setOwn] = useState(""), id = useId(), slow = useDelayed(busy), long = useDelayed(busy, PATIENCE), list = useRef<HTMLUListElement>(null);
  const [asked, setAsked] = useState(""), words = given ?? own, setWords = (w: string): void => { if (given === undefined) setOwn(w); onWords?.(w); };
  const ready = useMemo(() => starters.slice(0, 3).map((q) => ({ q, text: shortSay(sheet, q) })), [sheet.columns, starters]);
  // The same words again would only start the work over. Other words may be asked at any time.
  const ask = (): void => { const now = words.trim(); if (now && (!busy || now !== asked)) { setAsked(now); onAsk(now); } };
  // The ones that would begin a second line are left out, for the keyboard too.
  useLayoutEffect(() => {
    const ul = list.current;
    if (!ul) return;
    const trim = (): void => { const all = [...ul.children] as HTMLElement[], top = all[0]?.offsetTop ?? 0; for (const li of all) li.style.visibility = li.offsetTop > top + 4 ? "hidden" : ""; };
    trim();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(trim);
    ro.observe(ul);
    return () => ro.disconnect();
  }, [ready]);
  const said = busy ? (long && wait ? wait : "") : note;
  return (
    <div class="tb-ask">
      <div class="tb-ask-row">
        <form class="tb-ask-line" onSubmit={(e) => { e.preventDefault(); ask(); }}>
          <input ref={inputRef} class="inp" type="text" value={words} maxLength={LONGEST} placeholder="Ask about this table" aria-label="Ask about this table" aria-describedby={said ? id : undefined} autocomplete="off" enterkeyhint="go"
            onInput={(e) => setWords(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === "Escape" && words && given === undefined) { e.stopPropagation(); setWords(""); } else if (e.key === "Enter" && (e.isComposing || e.keyCode === 229)) e.preventDefault(); }} />
          <span class="tb-ask-end">
            {slow && words.trim() === asked ? <Spinner size={13} color="var(--muted)" label="Working it out" /> : words.trim() && words.trim() !== asked ? <button type="submit" class="tb-go" aria-label="Ask" title="Ask"><Icon name="right" size={14} /></button> : hint && !words ? <span class="tb-hint"><Kbd silent>{hint}</Kbd></span> : null}
          </span>
        </form>
        {ready.length > 0 && <ul ref={list} class="tb-starters" aria-label="Questions to start with">{ready.map(({ q, text }) => <li key={text}><button type="button" class="tb-start" title={text} onClick={() => onStart(q)}>{text}</button></li>)}</ul>}
      </div>
      <div class="tb-note" id={id} role="status">{said && <><span>{said}</span>{busy && onStop && <button type="button" class="tb-quiet" onClick={onStop}>Stop</button>}</>}</div>
    </div>
  );
}
