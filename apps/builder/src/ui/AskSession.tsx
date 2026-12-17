// Ask the session (Trail, Labs; core/ask.ts): one small field at the top of the notes list that puts a question to the app's
// review session, and the hook that asks and keeps the questions asked. The field shows only when the app has a review session
// and that Creative says it takes questions (`work.feedback` 1.3, feature `ask`); nothing new goes in the strip itself, and what
// a question did is said in the strip's one live region ("Asked. Answers will come back here.").
//
// Enter (or Ask) sends; Escape clears what was typed, and on an empty field closes the list as it does everywhere in it.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import type { WorkAsked } from "@mini/sdk";
import {
  ASK_ABSENT_LINE, ASK_PLACEHOLDER, ASK_REFUSED_LINE, ASK_WORDS, ASKED_LINE, ASKED_MS, asksFor, keepAsk, markAnswered, QUESTION_MAX, questionOf, readAskBook,
  storedAsks, type AskBook, type AskedQuestion,
} from "../core/ask";
import type { HomeNote } from "../core/feedback";
import type { Said } from "./BoardInStep";

/** What asking needs: the link (only a Creative that takes questions is asked) and this device's kv for the questions asked. */
export interface AskSource {
  asks?(): Promise<boolean>;
  question?(project: string, question: string): Promise<WorkAsked>;
}
export interface AskStore { get(): Promise<unknown>; set(value: unknown): Promise<void> }

/**
 * Whether this app's review session can be asked, the questions asked about it here, and `send`. `hasSession`: Creative answered
 * for this app (a review session from it is there). Asks Creative whether it takes questions each time that changes. `notes`: the
 * notes that came back; a question one of them answers is marked answered and kept so, so it is never "waiting" again.
 */
export function useAskSession(project: string | null | undefined, source: AskSource | null, hasSession: boolean, store: AskStore | undefined,
  notes: readonly HomeNote[] = []) {
  const [book, setBook] = useState<AskBook>([]);
  const [canAsk, setCanAsk] = useState(false);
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
    setCanAsk(false);
    if (!live || !hasSession || !source?.asks || !source.question) return;
    let alive = true;
    source.asks().then((ok) => { if (alive) setCanAsk(ok === true); }, () => {});
    return () => { alive = false; };
  }, [live, hasSession, source]);

  // What a question did stays for a few seconds, then the strip is quiet again.
  useEffect(() => {
    if (!said) return;
    const timer = setTimeout(() => setSaid((s) => (s === said ? null : s)), ASKED_MS);
    return () => clearTimeout(timer);
  }, [said]);
  useEffect(() => { setSaid(null); }, [project]);

  /** Put the question; true when it went in (the field then clears). Never throws. */
  const send = async (typed: string): Promise<boolean> => {
    const q = questionOf(typed);
    if (!project || !q || busy || !source?.question) return false;
    setBusy(true);
    let out: WorkAsked = { state: "absent" };
    try { out = await source.question(project, q); } catch { /* read as no answer */ }
    setBusy(false);
    const at = Date.now();
    if (out.state === "asked") {
      const next = keepAsk(bookRef.current, project, { id: out.id, text: q, at });
      setBook(next);
      void store?.set(storedAsks(next)).catch(() => {});
      setSaid({ text: ASKED_LINE, ok: true, at });
      return true;
    }
    setSaid({ text: out.state === "refused" ? ASK_REFUSED_LINE : ASK_ABSENT_LINE, ok: false, at });
    return false;
  };

  return { canAsk: live && hasSession && canAsk, questions: asksFor(book, project), busy, said: live ? said : null, send };
}

export interface AskFieldProps {
  busy: boolean;
  onAsk: (question: string) => Promise<boolean>;
  /** Escape on an empty field: close the list. */
  onClose: () => void;
  /** Take the focus when it first shows (opened from the strip's "Ask the session"). */
  focus?: boolean;
}

/** The one small field: "Ask the review session…" and Ask. One line, at most 140 characters. */
export function AskField({ busy, onAsk, onClose, focus }: AskFieldProps) {
  const [text, setText] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (focus) input.current?.focus(); }, []);
  const ok = questionOf(text) !== null;
  return (
    <form id="bd-ask" class="bd-ask" aria-label="Ask the review session" onSubmit={(e) => {
      e.preventDefault();
      if (!ok || busy) return;
      void onAsk(text).then((went) => { if (went) setText(""); input.current?.focus(); });
    }}>
      <label class="sr" for="bd-ask-in">Ask the review session a question</label>
      <input id="bd-ask-in" ref={input} class="inp" type="text" value={text} maxLength={QUESTION_MAX} placeholder={ASK_PLACEHOLDER} autocomplete="off"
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
