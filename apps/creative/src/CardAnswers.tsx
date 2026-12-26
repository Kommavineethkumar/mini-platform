// Answers on a card, on the board (answers.ts): under the words of a card that asks something, what people answered, "Answered"
// in words once somebody has, and Answer for people who can write. The session hands all of it down in one context, so a card
// takes one line to show its answers, and a change to an answer redraws only this part of the cards.
//
// It behaves as the rest of the session does: Enter sends, Shift+Enter starts a new line, Escape cancels and gives the
// keyboard back to the card, A on a card starts an answer, and removing one offers Undo. Words not sent yet stay with the
// session until they are sent or cancelled (as a lane's add field does), also when the card moves lane, and if someone deletes
// the card meanwhile they come back as a draft to copy.
import { createContext, type ComponentChildren } from "preact";
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Icon, IconButton } from "@mini/kit";
import { answerId, answerTime, NO_QUESTIONS, openIn, openText, questionsOf, type Answer, type AnswerView, type Questions } from "./answers";
import { CardField } from "./CardField";
import { ChangedMark } from "./ChangedMark";
import { dateText, LIMITS, oneLine, type Entry, type Item, type Kind, type Person } from "./model";
import { explain, type Room } from "./rooms";
import type { Removed } from "./undo";
import { focusLost } from "./keepFocus";
import "./answers.css";

/** This many answers show on a card; more open in place. This person's own always shows. */
export const ANSWERS_SHOWN = 3;
export const ANSWER_REMOVED = "Answer removed";
export const ANSWER_LOST = "The card you were answering was deleted, so your answer was not sent. Copy your words if you still need them.";
const REMOVE_FAILED = "Your answer was not removed";
const NOT_SENT = "Your answer was not sent";

interface Board {
  q: Questions;
  readonly: boolean;
  /** The card whose answer the keyboard is in, so a card that moves lane meanwhile gives it back. */
  writing: { current: string | null };
  /** Words written for a card and not sent yet. */
  kept(card: string): string | undefined;
  keep(card: string, text: string | null): void;
  /** Sends or changes this person's answer: null when it is in, else why not, in words. */
  send(card: string, text: string): Promise<string | null>;
  remove(a: AnswerView): void;
}
const Answers = createContext<Board | null>(null);
export const AnswersProvider = Answers.Provider;

export interface UseAnswers {
  room: Room<Item> | null;
  /** The board as this person reads it: cards face down in a writing round are left out. */
  entries: readonly Entry<Item>[];
  /** Every card in the room, and whether the room has loaded: what was being written for a card that is gone comes back. */
  all: readonly Entry<Item>[];
  ready: boolean;
  kind: Kind; me: Person; readonly: boolean;
  /** Where words not sent yet are kept, and the key of a card's in it. */
  unsent?: Map<string, string>; keyOf: (card: string) => string;
  track: <T>(p: Promise<T>) => Promise<T>;
  failed: (what: string, of?: string) => (e: unknown) => void;
  offerUndo: (room: Room<Item>, removed: Removed<Item>) => () => boolean;
  dropUndo: () => void;
  said: (text: string) => void;
  lost: (id: string, text: string, reason: string) => void;
  /** Gives a card the keyboard. */
  focus: (card: string) => void;
}

/** The session's answers, for `AnswersProvider` around its board and for its recap. */
export function useAnswers(o: UseAnswers): Board {
  const now = useRef(o);
  now.current = o;
  const last = useRef<Questions>(NO_QUESTIONS);
  const q = useMemo(() => questionsOf(o.entries, o.kind, o.me.id, last.current), [o.entries, o.kind, o.me.id]);
  last.current = q;
  const writing = useRef<string | null>(null);
  const own = useRef(new Map<string, string>());
  const store = () => now.current.unsent ?? own.current;

  // Someone deleted a card this person was answering: the words come back to copy, once.
  useEffect(() => {
    if (!o.ready) return;
    const at = o.keyOf(""), words = store(), ids = new Set(o.all.map((e) => e.id));
    for (const [key, text] of [...words]) {
      const card = key.startsWith(at) ? key.slice(at.length) : null;
      if (card === null || ids.has(card)) continue;
      words.delete(key);
      if (text.trim() !== "") o.lost(`answer-${card}`, text, ANSWER_LOST);
    }
  }, [o.all, o.ready]);

  // An answer to this person's own question, sent while they are here, is said once. What the room held already is not news.
  const heard = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!o.ready) { heard.current = null; return; }
    const before = heard.current, ids = new Set<string>();
    let line = "";
    for (const [card, list] of q.answers) for (const a of list) {
      ids.add(a.id);
      if (!before || before.has(a.id) || a.mine) continue;
      const asked = o.all.find((e) => e.id === card)?.value;
      if (asked?.t === "card" && asked.by?.id === o.me.id) line = `${a.value.by.name} answered your question: ${oneLine(a.value.text)}`;
    }
    heard.current = ids;
    if (line) o.said(line);
  }, [q, o.ready]);

  const kept = useCallback((card: string) => store().get(now.current.keyOf(card)), []);
  const keep = useCallback((card: string, text: string | null) => {
    if (text === null || text.trim() === "") store().delete(now.current.keyOf(card)); else store().set(now.current.keyOf(card), text);
  }, []);
  const send = useCallback(async (card: string, text: string): Promise<string | null> => {
    const { room, me, track, said } = now.current;
    if (!room || room.readOnly) return `${NOT_SENT}: you can only view this session now.`;
    if (room.get(card)?.value.t !== "card") return `${NOT_SENT}: the card is not on the board any more.`;
    const id = answerId(card, me.id), at = Date.now(), was = room.get(id)?.value;
    try {
      if (was?.t === "answer") await track(room.patch(id, { text, edited: at } as Partial<Item>, was));
      else await track(room.update(id, { t: "answer", card, text, by: { id: me.id, name: me.name }, at }));
    } catch (e) { return `${NOT_SENT}: ${explain(e)}`; }
    if (now.current.room === room) said(was ? `Changed your answer to ${oneLine(text, 40)}` : `Answered ${oneLine(text, 40)}`);
    return null;
  }, []);
  const remove = useCallback((a: AnswerView) => {
    const { room, track, failed, offerUndo, dropUndo } = now.current;
    if (!room || room.readOnly) return;
    const offered = offerUndo(room, {
      text: ANSWER_REMOVED, items: [],
      restore: async () => {
        // Answered again meanwhile, or the card is gone: there is nothing to put back.
        if (room.get(a.id) !== undefined || room.get(a.value.card) === undefined) return false;
        await room.update(a.id, a.value);
        setTimeout(() => now.current.focus(a.value.card), 0);
        return true;
      },
    });
    track(room.batch([{ op: "del", id: a.id }])).catch((e: unknown) => { if (offered()) dropUndo(); failed(REMOVE_FAILED, a.id)(e); });
  }, []);
  return useMemo(() => ({ q, readonly: o.readonly, writing, kept, keep, send, remove }), [q, o.readonly]);
}

/** A in the card keys: starts an answer on this card, or changes this person's. False when the card takes none. */
export function startAnswer(card: Element): boolean {
  const go = card.querySelector<HTMLButtonElement>("[data-answer] button");
  go?.click();
  return !!go;
}

/** "2 still open", under a lane's title while questions in it wait for an answer. */
export function LaneOpen({ cards, lane }: { cards: readonly { id: string }[]; lane: string }) {
  const b = useContext(Answers);
  const n = b ? openIn(b.q, cards) : 0;
  return n > 0 ? <p class="lane-open muted">{openText(n, lane)}</p> : null;
}

/** The line at a card's top: its label (`children`), and Answered in words once somebody has answered. Nothing when neither applies. */
export function CardTop({ id, children }: { id: string; children: ComponentChildren }) {
  const answered = useContext(Answers)?.q.answered.has(id);
  if (!children && !answered) return null;
  return <div class="card-top">{children}{answered && <span class="answered-mark"><Icon name="check" size={12} />Answered</span>}</div>;
}

const NONE: readonly AnswerView[] = [];

/** A card's answers, and Answer. Nothing on a card that asks nothing and was never answered. */
export function CardAnswers({ id, text }: { id: string; text: string }) {
  const b = useContext(Answers);
  if (!b) return null;
  const list = b.q.answers.get(id) ?? NONE, asks = b.q.asks.has(id);
  if (!asks && list.length === 0 && b.kept(id) === undefined) return null;
  return <Block b={b} id={id} short={oneLine(text, 40)} list={list} asks={asks} />;
}

function Block({ b, id, short, list, asks }: { b: Board; id: string; short: string; list: readonly AnswerView[]; asks: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const [draft, setDraft] = useState<string | null>(() => (b.readonly ? null : b.kept(id) ?? null));
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false), alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const field = () => form.current?.querySelector<HTMLTextAreaElement>("textarea");
  // Words found again on coming back wait quietly. A card moved to another lane while its answer was being written opens there
  // with the words, and takes the keyboard back if it was lost with its old place.
  const pressed = useRef(false);
  useEffect(() => {
    if (draft === null) return;
    const at = document.activeElement;
    if (pressed.current || (b.writing.current === id && (!at || at === document.body))) field()?.focus();
    pressed.current = false;
  }, [draft !== null]);
  const mine = list.find((a) => a.mine);
  const [all, setAll] = useState(false);
  const shown = all || list.length <= ANSWERS_SHOWN ? list : list.filter((a, i) => i < ANSWERS_SHOWN || a.mine);
  const rest = list.length - shown.length;

  const start = () => { pressed.current = true; setProblem(null); setDraft(b.kept(id) ?? mine?.value.text ?? ""); };
  const type = (v: string) => { const words = v.slice(0, LIMITS.text); b.keep(id, words); setDraft(words); setProblem(null); };
  const close = () => {
    const had = !!form.current?.contains(document.activeElement);
    b.keep(id, null);
    b.writing.current = null;
    setDraft(null); setProblem(null);
    if (had) box.current?.closest<HTMLElement>(".card, [data-details]")?.focus();
  };
  const latest = useRef(draft);
  latest.current = draft;
  const send = async () => {
    const words = draft?.trim() ?? "";
    if (words === "" || sending.current || b.readonly) return;
    if (words === mine?.value.text) { close(); return; }
    sending.current = true;
    const held = !!form.current?.contains(document.activeElement);
    setBusy(true); setProblem(null);
    const why = await b.send(id, words);
    sending.current = false;
    // Drawn again in another lane meanwhile: what is kept there goes only once it is in.
    if (!alive.current) { if (why === null && b.kept(id)?.trim() === words) b.keep(id, null); return; }
    setBusy(false);
    // Send was off while it was sending, which takes the keyboard off it: the words are still there to send again.
    if (why !== null) { setProblem(why); if (held && focusLost()) field()?.focus(); }
    // Words written after the press stay, to send as a change.
    else if (latest.current?.trim() === words) close();
  };

  return (
    <div ref={box} class="card-answers">
      {list.length > 0 && (
        // biome-ignore lint/a11y/noRedundantRoles: WebKit drops the list role of a list drawn without markers, so it is given back.
        <ul role="list" aria-label={`Answers to ${short}`}>
          {shown.map((a) => (
            <Line key={a.id} a={a} tools={a.mine && !b.readonly && draft === null} short={short} onEdit={start} onRemove={() => b.remove(a)} />
          ))}
        </ul>
      )}
      {(rest > 0 || all) && list.length > ANSWERS_SHOWN && (
        <button type="button" class="card-text-toggle" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show fewer answers" : rest === 1 ? "Show 1 more answer" : `Show ${rest} more answers`}
        </button>
      )}
      {draft !== null ? (
        <form ref={form} class="card-edit" onSubmit={(e) => { e.preventDefault(); void send(); }} onFocusIn={() => { b.writing.current = id; }}
          onKeyDown={(e) => { if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return; e.preventDefault(); close(); }}>
          <CardField ariaLabel={`Your answer to ${short}`} placeholder="Your answer" value={draft} onInput={type} onEnter={() => { void send(); }} />
          {b.readonly && <p class="answer-note muted" role="status">You can only view this session now. Copy your words if you still need them.</p>}
          {problem && <p class="answer-note bad" role="alert"><Icon name="warn" size={12} /><span>{problem}</span></p>}
          <Button size="sm" kind="primary" type="submit" busy={busy} disabled={busy || b.readonly || draft.trim() === ""}>{busy ? "Sending…" : mine ? "Save answer" : "Send answer"}</Button>
          <Button size="sm" onClick={close}>Cancel</Button>
        </form>
      ) : asks && !b.readonly && !mine && (
        <div class="answer-row">
          <span class="grow" />
          <span data-answer><Button size="sm" kind="ghost" label={`Answer ${short}`} title="Answer this question (A)" onClick={start}>Answer</Button></span>
        </div>
      )}
    </div>
  );
}

function Line({ a, tools, short, onEdit, onRemove }: { a: AnswerView; tools: boolean; short: string; onEdit: () => void; onRemove: () => void }) {
  const v: Answer = a.value, written = v.edited ?? v.at;
  return (
    <li class="answer">
      <p class="answer-text"><strong>{a.mine ? "You" : v.by.name}:</strong> {v.text}</p>
      <span class="answer-foot muted">
        <span title={dateText(written, { dateStyle: "medium", timeStyle: "short" })}>{answerTime(written, Date.now())}{v.edited ? ", changed" : ""}</span>
        <ChangedMark mark={v.changed} />
        {tools && <>
          <span class="grow" />
          <span data-answer><IconButton icon="edit" size={14} label={`Change your answer to ${short}`} onClick={onEdit} /></span>
          <IconButton icon="trash" size={14} label={`Remove your answer to ${short}`} onClick={onRemove} />
        </>}
      </span>
    </li>
  );
}
