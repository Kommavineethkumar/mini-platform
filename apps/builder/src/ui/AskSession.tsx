// Ask the board and the session (Trail, Labs; core/ask.ts): one small field at the top of the notes list that puts a question to
// the board the app was put on and to its review session, and the hook that asks and keeps the questions asked. A place is
// offered only when the app is there (Canvas or Creative answered `notes` for it) and that app says it takes questions
// (`work.feedback` 1.3, feature `ask`), so an older Canvas leaves only the session, and an older Creative only the board. With
// both, two quiet toggles, "Board" and "Review session", say where to ask (both on at first; the last one on stays on). Nothing
// new goes in the strip itself, and what a question did is said in the strip's one live region ("Asked on the board and in the
// review session. Answers will come back here.", or which place could not take it).
//
// Enter (or Ask) sends; Escape clears what was typed, and on an empty field closes the list as it does everywhere in it.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import type { WorkAsked } from "@mini/sdk";
import {
  ASK_PLACES, ASK_WORDS, ASKED_MS, askLabel, askPlaceholder, askPlaces, askSaid, asksFor, keepAsk, markAnswered, PLACE_TOGGLE, QUESTION_MAX, questionOf,
  readAskBook, storedAsks, type AskBook, type AskedQuestion, type AskPlace, type AskResults,
} from "../core/ask";
import type { HomeNote } from "../core/feedback";
import type { Said } from "./BoardInStep";

/** What asking needs: the link (only an app that takes questions is asked) and this device's kv for the questions asked. */
export interface AskSource {
  asks?(app?: AskPlace): Promise<boolean>;
  question?(project: string, question: string, app?: AskPlace): Promise<WorkAsked>;
}
export interface AskStore { get(): Promise<unknown>; set(value: unknown): Promise<void> }

/**
 * Where this app's question can go, the questions asked about it here, and `send`. `hasSession` / `hasBoard`: Creative / Canvas
 * answered for this app (a review session from it, or a board it was put on, is there). Asks each whether it takes questions
 * each time that changes. `notes`: the notes that came back; a question one of them answers is marked answered and kept so, so it
 * is never "waiting" again.
 */
export function useAskSession(project: string | null | undefined, source: AskSource | null, hasSession: boolean, store: AskStore | undefined,
  notes: readonly HomeNote[] = [], hasBoard = false) {
  const [book, setBook] = useState<AskBook>([]);
  const [places, setPlaces] = useState<AskPlace[]>([]);
  // Where to ask, when both places can be asked: both at first; the last one on stays on.
  const [off, setOff] = useState<ReadonlySet<AskPlace>>(() => new Set());
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<Said | null>(null);
  const bookRef = useRef(book);
  bookRef.current = book;
  const live = !!project && !!source;

  useEffect(() => {
    if (!live || !store) return;
    let alive = true;
    store.get().then((v) => { if (alive) setBook(readAskBook(v)); }, () => {});
    return () => { alive = false; };
  }, [live, store]);

  useEffect(() => {
    if (!live || !project) return;
    const next = markAnswered(bookRef.current, project, notes);
    if (next === bookRef.current) return;
    setBook(next);
    void store?.set(storedAsks(next)).catch(() => {});
  }, [live, project, notes, book, store]);

  useEffect(() => {
    setPlaces([]);
    const there = ASK_PLACES.filter((p) => (p === "canvas" ? hasBoard : hasSession));
    if (!live || !there.length || !source?.asks || !source.question) return;
    let alive = true;
    const one = (p: AskPlace) => source.asks?.(p).then((ok) => ok === true, () => false) ?? Promise.resolve(false);
    Promise.all(there.map(one)).then((ok) => { if (alive) setPlaces(there.filter((_, i) => ok[i])); }, () => {});
    return () => { alive = false; };
  }, [live, hasSession, hasBoard, source]);
  useEffect(() => { setOff(new Set()); }, [project]);

  // What a question did stays for a few seconds, then the strip is quiet again.
  useEffect(() => {
    if (!said) return;
    const timer = setTimeout(() => setSaid((s) => (s === said ? null : s)), ASKED_MS);
    return () => clearTimeout(timer);
  }, [said]);
  useEffect(() => { setSaid(null); }, [project]);

  const can = live ? places : [];
  const chosen = can.length > 1 ? can.filter((p) => !off.has(p)) : can;
  /** Turn a place on or off; the last one on stays on. */
  const toggle = (p: AskPlace) => {
    if (!can.includes(p)) return;
    setOff((was) => {
      const next = new Set(was);
      if (next.has(p)) next.delete(p);
      else if (can.filter((x) => !next.has(x)).length > 1) next.add(p);
      return next;
    });
  };

  /** Put the question to each chosen place; true when it went in somewhere (the field then clears). Never throws. */
  const send = async (typed: string): Promise<boolean> => {
    const q = questionOf(typed);
    const to = askPlaces(chosen);
    if (!project || !q || busy || !source?.question || !to.length) return false;
    setBusy(true);
    const asked = await Promise.all(to.map(async (p): Promise<WorkAsked> => {
      try { return (await source.question?.(project, q, p)) ?? { state: "absent" }; } catch { return { state: "absent" }; }
    }));
    setBusy(false);
    const at = Date.now();
    const results: AskResults = {};
    let next = bookRef.current;
    to.forEach((p, i) => {
      const out = asked[i] ?? { state: "absent" };
      results[p] = out;
      if (out.state === "asked") next = keepAsk(next, project, { id: out.id, text: q, at, ...(p === "canvas" ? { to: "canvas" as const } : {}) });
    });
    const line = askSaid(results);
    setSaid({ text: line.text, ok: line.ok, at });
    if (next === bookRef.current) return false;
    setBook(next);
    void store?.set(storedAsks(next)).catch(() => {});
    return true;
  };

  return {
    canAsk: can.length > 0, places: can, chosen, toggle, questions: asksFor(book, project), busy, said: live ? said : null, send,
  };
}

export interface AskFieldProps {
  busy: boolean;
  onAsk: (question: string) => Promise<boolean>;
  /** Escape on an empty field: close the list. */
  onClose: () => void;
  /** Take the focus when it first shows (opened from the strip's "Ask"). */
  focus?: boolean;
  /** The places that take questions (the board, the review session), and the ones chosen; toggles show only with both. */
  places?: readonly AskPlace[];
  chosen?: readonly AskPlace[];
  onToggle?: (p: AskPlace) => void;
}

/**
 * The one small field: "Ask the board…" (or "Ask the review session…", or both) and Ask. One line, at most 140 characters. With
 * both places, two quiet toggles before it say where the question goes.
 */
export function AskField({ busy, onAsk, onClose, focus, places = ["creative"], chosen = places, onToggle }: AskFieldProps) {
  const [text, setText] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (focus) input.current?.focus(); }, []);
  const ok = questionOf(text) !== null && chosen.length > 0;
  const to = chosen.length ? chosen : places;
  return (
    <form id="bd-ask" class="bd-ask" aria-label={askLabel(to)} onSubmit={(e) => {
      e.preventDefault();
      if (!ok || busy) return;
      void onAsk(text).then((went) => { if (went) setText(""); input.current?.focus(); });
    }}>
      {places.length > 1 && onToggle && (
        <fieldset class="bd-ask-to" aria-label="Where to ask">
          {places.map((p) => {
            const on = chosen.includes(p);
            // The last place on stays on: a question has to go somewhere.
            const last = on && chosen.length === 1;
            return (
              <button key={p} type="button" class="bd-ask-place" aria-pressed={on} aria-disabled={last ? "true" : undefined}
                title={last ? "Ask at least one place" : undefined} onClick={() => { if (!last) onToggle(p); }}>{PLACE_TOGGLE[p]}</button>
            );
          })}
        </fieldset>
      )}
      <label class="sr" for="bd-ask-in">{`${askLabel(to)} a question`}</label>
      <input id="bd-ask-in" ref={input} class="inp" type="text" value={text} maxLength={QUESTION_MAX} placeholder={askPlaceholder(to)} autocomplete="off"
        enterKeyHint="send" onInput={(e) => setText((e.target as HTMLInputElement).value.replace(/[\r\n]+/g, " "))}
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          e.preventDefault();
          e.stopPropagation();
          if (text) setText(""); else onClose();
        }} />
      <Button type="submit" size="sm" disabled={!ok || busy} busy={busy}>{ASK_WORDS}</Button>
    </form>
  );
}

export type { AskedQuestion };
