// Answering in an inbox row (frame/Inbox.tsx): "I have this", "Give back", "Looks good", "This is it", "On track" and "Reply" under what was said, and the box a reply is written in.
// The sending, and what was typed, are state/inboxAnswer.ts.
import type { ComponentChildren } from "preact";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, ErrorNote, Icon } from "@mini/kit";
import { answerAt, askedIn, closeAnswer, giveBack, nod, openAnswer, pickAnswer, picksIn, readTarget, saysFit, saysGood, saysOnTrack, sendAnswer, takeIt, teamOf, typeAnswer } from "../state/inboxAnswer";
import { NO_ANSWERS, answersFor, type Answers } from "../state/inboxAnswerLogic";
import type { InboxItem } from "../state/inboxLogic";
import { isAppNotification } from "@mini/types";
import { LOOKS_GOOD, NEEDS_CHANGES } from "@mini/types/itemQuestion";
import { noteWords } from "../state/itemDiscussions";
import { pressed } from "../state/itemQuestionLogic";
import { rolesIn } from "../state/teamWrites";

/** Whether a row can be answered where it is. A guest of the organisation only reads: the Portal takes no message and no comment from them. */
export function answerable(it: InboxItem): Answers {
  return isAppNotification(it.note) || rolesIn(it.account, it.org)?.role === "guest" ? NO_ANSWERS : answersFor(it.note, noteWords.me?.(it.account));
}

/** Whether a new row has an answer to press. */
export const offersAnswer = (it: InboxItem): boolean => { const can = answerable(it); return can.reply || can.take || !!can.good || !!can.fit || !!can.nod || !!picksIn(it); };

/** What a row shows while it is answered, and after (`NoteWords.answer`). */
export const answerState = (key: string): "open" | "done" | undefined => { const a = answerAt(key); return a.phase === "done" ? "done" : a.open ? "open" : undefined; };

/** What a row says was said: its own words, and while it is answered what was said around them, so an answer needs no trip to the conversation. */
export function InboxSaid({ it, said, fresh }: { it: InboxItem; said: string | undefined; fresh: boolean }) {
  const a = answerAt(it.key), open = a.phase !== "done" && a.open, lines = open ? a.lines : undefined, el = useRef<HTMLUListElement>(null), one = useRef<HTMLDivElement>(null);
  // Long ones scroll: the words answered are in view then, and Tab reaches the list.
  useEffect(() => {
    const ul = el.current;
    if (!ul || ul.scrollHeight <= ul.clientHeight) return;
    ul.tabIndex = 0;
    ul.querySelector("[data-here]")?.scrollIntoView?.({ block: "nearest" });
  }, [lines]);
  // The one thing that was said scrolls too, and was out of reach of the keys.
  useEffect(() => {
    const div = one.current;
    if (!div || !open || div.scrollHeight <= div.clientHeight) return;
    div.tabIndex = 0;
    div.setAttribute("role", "group");
    div.setAttribute("aria-label", "What was said");
    return () => { for (const n of ["tabindex", "role", "aria-label"]) div.removeAttribute(n); };
  }, [open, said, lines?.length]);
  if (lines?.length) return (
    <ul ref={el} class="inbox-talk" aria-label="What was said">
      {lines.map((l) => <li key={l.id} data-here={l.here ? "" : undefined} aria-current={l.here ? "true" : undefined}><b>{l.who}</b> {l.words}</li>)}
    </ul>
  );
  // Its answers are the buttons below.
  const words = open || !fresh ? said : askedIn(it) ?? said;
  return words && (fresh || open) ? <div ref={one} class="inbox-said" data-whole={open ? "1" : undefined}>{words}</div> : null;
}

/** The rows that say who sees a pick: the first question of each team. Under every question the same words would only be noise. */
export function saysWhoSees(rows: readonly { item: InboxItem; unread: boolean }[]): Set<string> {
  const said = new Map<string, string>();
  for (const { item, unread } of rows) {
    const a = answerAt(item.key), at = unread && !a.open && !a.over && a.phase !== "done" ? picksIn(item) : null;
    if (at && !said.has(teamOf(at.scope.label))) said.set(teamOf(at.scope.label), item.key);
  }
  return new Set(said.values());
}

/** The answers of a teammate's question, to pick where it is. Where several may be picked they are chosen first and sent together. */
export function InboxPicks({ it, who, fresh, says, follow, back }: { it: InboxItem; who: string; fresh: boolean; /** Shows who sees a pick (`saysWhoSees`). */ says: boolean; follow: () => () => void; back: () => void }) {
  const [chosen, choose] = useState<readonly number[]>([]);
  const a = answerAt(it.key), at = fresh && !a.open && a.phase !== "done" ? picksIn(it) : null, id = useId();
  if (!at) return null;
  if (a.over) return <p class="inbox-picks inbox-reads">{a.over}</p>;
  const { q, scope } = at, busy = a.phase !== "idle";
  // Asked for a look: what should change is asked at once, or whoever asked has to ask for it.
  const why = q.answers.length === 2 && q.answers[0] === LOOKS_GOOD && answerable(it).reply ? q.answers.indexOf(NEEDS_CHANGES) : -1;
  const go = async (picked: readonly number[]) => { choose(picked); const then = follow(); if (await pickAnswer(it.key, picked)) then(); else if (answerAt(it.key).over) back(); };
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset has a frame and a legend of its own
    <div class="inbox-picks" role="group" aria-label={`Answers to ${who}`} aria-describedby={id}>
      {q.answers.map((answer, i) => (
        <Button key={answer} size="sm" disabled={busy} busy={!q.several && a.phase === "picking" && chosen.includes(i)} pressed={q.several ? chosen.includes(i) : undefined}
          onClick={() => (q.several ? choose(pressed(q, chosen, i)) : i === why ? openAnswer(it.key, i) : void go([i]))}>{i === why ? `${answer}…` : answer}</Button>
      ))}
      {q.several && <Button size="sm" kind="primary" disabled={busy || !chosen.length} busy={a.phase === "picking"} onClick={() => void go(chosen)}>Send</Button>}
      <p class={says || q.several ? "inbox-reads" : "sr-only"} id={id}>{q.several && "Pick one or several. "}<span class={says ? undefined : "sr-only"}>{`Everyone in ${teamOf(scope.label)} sees who picked what.`}</span></p>
    </div>
  );
}

/** Rows seen while they could still be answered: only an answer given since then is news. */
const open = new Set<string>();
/** "Replied", "You have this": the tick pops where the buttons stood, also when the row has moved to Earlier with it. */
export function AnswerDone({ k, words }: { k: string; words: ComponentChildren }) {
  const [came] = useState(() => open.delete(k));
  return <span class={`inbox-done${came ? " came" : ""}`}><Icon name="check" size={13} />{words}</span>;
}

/** The answers under a row's words. `follow` is asked before one is sent, and what it returns runs once it went, so the keyboard goes on to the next row; `back` runs when the box is closed. */
export function InboxAnswer({ it, who, fresh, follow, back }: { it: InboxItem; who: string; /** The row is under New. */ fresh: boolean; follow: () => () => void; back: () => void }) {
  const key = it.key, a = answerAt(key), can = answerable(it);
  if (a.phase === "done") return <AnswerDone k={key} words={a.done} />;
  if (a.phase !== "idle") open.add(key);
  if (a.open) return <Box k={key} who={who} follow={follow} back={back} />;
  if (!fresh || (!can.reply && !can.take && !can.good && !can.nod)) return null;
  const go = async (answer: (key: string) => Promise<boolean>) => { const then = follow(); if (await answer(key)) then(); };
  const have = can.back ? "I still have this" : "I have this";
  return (
    <>
      {a.notice && <ErrorNote error={a.notice} quiet />}
      <div class="inbox-answers">
        {can.back && <Button size="sm" busy={a.phase === "giving"} disabled={a.phase !== "idle"} label={`Give back to ${who}`} onClick={() => void go(giveBack)}>Give back</Button>}
        {can.take && <Button size="sm" busy={a.phase === "taking"} disabled={a.phase !== "idle"} label={`${have}, tell ${who}`} onClick={() => void go(takeIt)}>{have}</Button>}
        {can.fit && <Button size="sm" busy={a.phase === "looking"} disabled={a.phase !== "idle"} label={`This is it, tell ${who}`} onClick={() => void go(saysFit)}>This is it</Button>}
        {can.fit && <Button size="sm" disabled={a.phase !== "idle"} label={`Not quite: tell ${who} what is missing`} onClick={() => openAnswer(key, "missing")}>Not quite…</Button>}
        {can.good && <Button size="sm" busy={a.phase === "looking"} disabled={a.phase !== "idle"} label={`Looks good, tell ${who}`} onClick={() => void go(saysGood)}>Looks good</Button>}
        {can.how && <Button size="sm" busy={a.phase === "telling"} disabled={a.phase !== "idle"} label={`On track, tell ${who}`} onClick={() => void go(saysOnTrack)}>On track</Button>}
        {can.how && <Button size="sm" disabled={a.phase !== "idle"} label={`Stuck: tell ${who} what is in the way`} onClick={() => openAnswer(key, "stuck")}>Stuck…</Button>}
        {can.nod && <Button size="sm" busy={a.phase === "nodding"} disabled={a.phase !== "idle"} label={`${can.nod}: ${who} sees a thumbs up`} onClick={() => void go(nod)}>{can.nod}</Button>}
        {can.reply && <Button size="sm" kind="ghost" disabled={a.phase !== "idle"} label={`Reply to ${who}`} onClick={() => openAnswer(key)}>Reply</Button>}
      </div>
    </>
  );
}

/** `ask`: about something the reader gave them; its first words are marked, to be written over or sent as they are. */
export function Box({ k, who, ask, follow, back }: { k: string; who: string; ask?: boolean; follow: () => () => void; back: () => void }) {
  const a = answerAt(k), changes = a.changes !== undefined, verb = changes ? "What should change? (optional)" : a.missing ? "What is missing?" : a.stuck ? "What is in the way?" : ask ? `Ask ${who}` : `Reply to ${who}`;
  const field = useRef<HTMLTextAreaElement>(null), id = useId();
  const busy = a.phase !== "idle", closed = a.target?.closed;
  if (busy) open.add(k);
  // Opened by a press, or drawn again because its row moved: either way the person is writing here. Before the next key, which is a word's
  // first letter and not one of the inbox's own keys.
  useLayoutEffect(() => { const el = field.current; el?.focus({ preventScroll: true }); el?.setSelectionRange(ask ? 0 : el.value.length, el.value.length); el?.closest("li")?.scrollIntoView?.({ block: "nearest" }); }, []);
  const send = async () => { const then = follow(); if (await sendAnswer(k)) then(); };
  const close = () => { closeAnswer(k); back(); };
  const onKeyDown = (e: KeyboardEvent) => {
    // Enter that ends a composition writes the word, it does not send.
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); } // the box; the next one closes the inbox
    else if (e.key === "Enter" && !e.shiftKey && !e.altKey && e.target === field.current) { e.preventDefault(); if (!closed) void send(); }
  };
  return (
    <form class="inbox-say" data-own-escape="" onKeyDown={onKeyDown} onSubmit={(e) => { e.preventDefault(); void send(); }}>
      <textarea ref={field} class="inp" rows={2} aria-label={verb} aria-describedby={`${id}-r`} placeholder={verb} value={a.text} readOnly={busy} disabled={!!closed} onInput={(e) => typeAnswer(k, e.currentTarget.value)} />
      <p class="inbox-reads" id={`${id}-r`} role={closed ? "alert" : undefined}>{!closed && a.target && a.stuck && "Sent as “I'm stuck: …”. "}{closed ?? (a.missing && a.target ? "The task is opened again and whoever has it is told. Everyone on the board can read it." : a.target?.reads) ?? (a.notice ? "" : "Checking who can read it")}</p>
      {a.notice && a.notice !== closed && <ErrorNote error={a.notice} quiet />}
      <div class="inbox-send">
        {a.notice && !a.target && <Button size="sm" kind="ghost" onClick={() => void readTarget(k)}>Try again</Button>}
        <Button size="sm" kind="ghost" onClick={close}>Cancel</Button>
        <Button size="sm" kind="primary" type="submit" busy={busy} disabled={busy || !!closed || (!changes && !a.text.trim())}>Send</Button>
      </div>
    </form>
  );
}
