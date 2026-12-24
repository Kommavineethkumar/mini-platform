// One field to ask the table something in plain words, and a few questions that are worth asking of it, ready to press.
import { useId, useMemo, useState } from "preact/hooks";
import { Icon, Spinner, useDelayed } from "@mini/kit";
import { say } from "../ask";
import type { Question, Sheet } from "../types";
import "./tables.css";

export interface AskBoxProps {
  sheet: Sheet;
  onAsk: (words: string) => void;
  starters: readonly Question[];
  onStart: (q: Question) => void;
  /** Working out what was meant. */
  busy?: boolean;
  /** One calm sentence about the last thing asked, such as a word that could not be placed. */
  note?: string;
}

/** The longest question taken: past this it is a page, not a question. */
const LONGEST = 400;

export function AskBox({ sheet, onAsk, starters, onStart, busy = false, note }: AskBoxProps) {
  const [words, setWords] = useState(""), id = useId(), slow = useDelayed(busy);
  const ready = useMemo(() => starters.slice(0, 3).map((q) => ({ q, text: say(sheet, q).map((p) => p.text).join("") })), [sheet, starters]);
  const ask = (): void => { const asked = words.trim(); if (asked && !busy) onAsk(asked); };
  return (
    <div class="tb-ask">
      <form class="tb-ask-line" onSubmit={(e) => { e.preventDefault(); ask(); }}>
        <input class="inp" type="text" value={words} maxLength={LONGEST} placeholder="Ask about this table" aria-label="Ask about this table" aria-describedby={note ? id : undefined} autocomplete="off" enterkeyhint="go"
          onInput={(e) => setWords(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === "Escape" && words) { e.stopPropagation(); setWords(""); } else if (e.key === "Enter" && (e.isComposing || e.keyCode === 229)) e.preventDefault(); }} />
        <span class="tb-ask-end">
          {slow ? <Spinner size={13} color="var(--muted)" label="Working it out" /> : words.trim() && !busy ? <button type="submit" class="tb-go" aria-label="Ask" title="Ask"><Icon name="right" size={14} /></button> : null}
        </span>
      </form>
      <p class="tb-note" id={id} role="status">{note}</p>
      {ready.length > 0 && <ul class="tb-starters">{ready.map(({ q, text }) => <li key={text}><button type="button" class="tb-start" onClick={() => onStart(q)}>{text}</button></li>)}</ul>}
    </div>
  );
}
