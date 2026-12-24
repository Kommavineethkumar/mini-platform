// An inbox row opened in place: what was said to the person, who reads an answer, and the one button that sends it. The row's
// other parts stay in Inbox.tsx; state/inboxAnswer.ts reads and sends.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Field, Icon } from "@mini/kit";
import { setAnswer, useAnswer } from "@mini/briefs/answer-store";
import { explain } from "../api/client";
import { inboxItems } from "../state/inbox";
import type { InboxView } from "../state/inboxLogic";
import { contexts } from "../state/store";
import { answerFor, answerKeyOf, answerWord, checkSent, isGone, lookAt, openAnswer, answering, saidRows, sayHave, sendReply, type Held, type Look } from "../state/inboxAnswer";
import "./inboxAnswer.css";

/** What a row may do besides Open, and whether it does it now. */
export function answerRow(v: InboxView) {
  const can = answerFor(contexts.value, v.item), said = saidRows.value.find((h) => h.work === v.id)?.words;
  const held = answering.value?.work === v.id ? answering.value : undefined;
  return { can, said, held, open: can && !held ? () => openAnswer(v.item) : undefined };
}

/** In the place of where and when, for a moment after an answer: what happened. It is also announced (state/inboxAnswer.ts). */
export const InboxSaid = ({ children }: { children: string }) => <div class="inbox-said"><Icon name="check" size={13} />{children}</div>;

/** Beside Open: opens the answer. A row that was read needs none, unless a reply to it is half written; R still opens it. */
export function InboxAnswerButton({ v }: { v: InboxView }) {
  const { can, said, open } = answerRow(v), a = useAnswer(answerKeyOf(v.item));
  if (!can || !open || said || (!v.unread && !a.text)) return null;
  const word = answerWord(can);
  const label = !can.may ? `Read what ${v.who} wrote in ${v.title}` : can.kind === "task" ? `Answer ${v.who} about ${v.title}` : `Reply to ${v.who} in ${v.title}`;
  return <Button size="sm" kind="ghost" label={label} title={label} onClick={open}>{word}</Button>;
}

/** The open part of a row. `onDone` runs when the answer is on record, before the row changes. */
export function InboxAnswer({ held, onRead, onClose, onDone }: { held: Held; /** Missing once it is read. */ onRead?: (() => void) | undefined; onClose: () => void; onDone: () => void }) {
  const { item } = held, n = item.note, key = answerKeyOf(item), a = useAnswer(key);
  const [look, setLook] = useState<Look>(), [failed, setFailed] = useState<unknown>(), [again, setAgain] = useState(0);
  const ref = useRef<HTMLElement>(null);
  const can = answerFor(contexts.value, item), task = can?.kind === "task", news = inboxItems.value;
  const sending = a.phase === "sending", asks = !!look && (!!look.send || !!look.giver);

  // Read when it opens, and again whenever the team's news comes in: the task may have moved on, or the comment gone.
  useEffect(() => {
    let live = true;
    setFailed(undefined);
    lookAt(item).then((l) => { if (live) setLook(l); }, (e) => { if (live) setFailed(e); });
    return () => { live = false; };
  }, [key, news, again, can?.may]);

  // The keyboard goes to the box, or to the one button once it is there, and back to them when a send did not work. It never
  // moves while the person is somewhere else in the list.
  const find = (q: string) => ref.current?.querySelector<HTMLElement>(q);
  useLayoutEffect(() => { (find("input") ?? ref.current)?.focus({ preventScroll: true }); ref.current?.scrollIntoView?.({ block: "nearest" }); }, [key]);
  useLayoutEffect(() => {
    const at = document.activeElement, mine = !at || at === document.body || at === ref.current;
    // While it goes out the box is locked, and the keyboard waits on the answer itself rather than on a button beside it.
    if (sending) { if (mine || ref.current?.contains(at)) ref.current?.focus({ preventScroll: true }); }
    else if (mine && (asks || a.notice)) (find("input:not(:disabled)") ?? find(".primary:not(:disabled)"))?.focus({ preventScroll: true });
  }, [sending, asks]);

  const problem = a.text ? look?.send?.problem?.(a.text) : undefined;
  const ready = a.phase === "idle" && !!look?.send && !!a.text.trim() && !problem;
  const send = () => { if (ready && look) void sendReply(held, look, onDone); };
  const field = !!can?.may && !task && (!look || !!look.send || !!a.text);
  const gone = isGone(failed), quote = look?.quote ?? (task || !n.body ? "" : undefined);
  const says = look ? look.says : gone ? "This is no longer here for you to open." : failed ? `${task ? "Mini could not read the task." : "Mini could not read what was said."} ${explain(failed)}` : task ? "Reading the task…" : "Reading what was said…";
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: a press in here is not a press on the row, which opens the app; there is nothing to do by key
    <section ref={ref} class="inbox-answer" tabIndex={-1} aria-label={task ? `The task ${n.sender} gave you` : `What ${n.sender} wrote`} onClick={(e) => e.stopPropagation()}>
      {quote && <p class="inbox-quote">{quote}</p>}
      {look && (look.stands || look.next || look.know) && <dl class="inbox-lines" id="inbox-lines">
        {look.stands && <div><dt>Where it stands</dt><dd>{look.stands}</dd></div>}
        {look.next && <div><dt>What is next</dt><dd>{look.next}</dd></div>}
        {look.know && <div><dt>Good to know</dt><dd>{look.know}</dd></div>}
      </dl>}
      {look?.mine && <p class="inbox-says">You already replied: “{look.mine}”</p>}
      {field && <Field label={`Reply to ${n.sender}`} value={a.text} disabled={sending || a.phase === "unclear"} error={problem}
        onInput={(text) => setAnswer(key, { text, ...(a.attempt ? {} : { notice: "" }) })} onEnter={send} />}
      {a.notice && <p class="inbox-notice" role="alert">{a.notice}</p>}
      {a.phase !== "unclear" && <p class="inbox-says" id="inbox-says" role={look ? undefined : "status"}>{says}</p>}
      <div class="inbox-foot">
        {onRead && <Button size="sm" kind="ghost" onClick={onRead}>Mark read</Button>}
        <Button size="sm" kind="ghost" onClick={onClose}>Close</Button>
        {failed && !look && !gone ? <Button size="sm" onClick={() => setAgain(again + 1)}>Try again</Button>
          : a.phase === "unclear" ? <Button size="sm" kind="primary" onClick={() => void checkSent(held, look, onDone)}>Check again</Button>
            : look?.giver ? <Button size="sm" kind="primary" busy={sending} disabled={sending} describedBy="inbox-lines inbox-says" onClick={() => void sayHave(held, setLook, onDone)}>I have this</Button>
              : field && <Button size="sm" kind="primary" busy={sending} disabled={!ready} describedBy="inbox-says" onClick={send}>{sending ? "Sending…" : "Send reply"}</Button>}
      </div>
    </section>
  );
}
