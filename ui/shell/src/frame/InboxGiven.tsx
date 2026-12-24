// "Waiting on others", at the end of the inbox (frame/Inbox.tsx): what the person gave teammates that is not done, or asked them
// to look at, how it stands, and one Ask that is written where it is; then the questions they asked that are open, with what was
// picked so far. The reading is state/inboxGiven.ts and state/inboxAsked.ts, the sending state/inboxAnswer.ts.
import { useEffect, useRef, useState } from "preact/hooks";
import { Avatar, Button, Disclosure, ErrorNote, Icon, ListRow } from "@mini/kit";
import { inboxOpen } from "../state/inbox";
import { answerAt, openAnswer, readerOf } from "../state/inboxAnswer";
import { closeAsked, inboxAsked, openAsked, wireAsked } from "../state/inboxAsked";
import { askedView, type AskedQuestion, type AskedView } from "../state/inboxAskedLogic";
import { inboxGiven, inboxGivenMore, wireGiven } from "../state/inboxGiven";
import { givenNote, givenOrder, givenTitle, givenView, type GivenTask, type GivenView } from "../state/inboxGivenLogic";
import { targetOf } from "../state/inboxLogic";
import { noteWords } from "../state/itemDiscussions";
import { contexts, openView } from "../state/store";
import { Box } from "./InboxAnswer";
import { showFold } from "./inboxFold";

export function GivenGroup() {
  useEffect(() => { wireGiven(); wireAsked(); }, []);
  const now = Date.now(), list = givenOrder(inboxGiven.value, now), asked = inboxAsked.value, looks = list.filter((t) => t.look).length, tasks = list.length - looks;
  if (!list.length && !asked.length) return null;
  const rows = list.map((t) => ({ t, v: givenView(contexts.value, t, readerOf(t.item.account) ?? "", now) }));
  return (
    <Disclosure id="inbox-given" class="inbox-aside" title={givenTitle(rows.map((r) => r.v), asked.length)} onToggle={showFold("inbox-given")}>
      <p class="inbox-aside-note">{givenNote(tasks, asked.length, looks)}{inboxGivenMore.value ? ` ${asked.length || looks ? "The tasks are" : "These are"} the ${tasks} you gave last; older ones are on their boards.` : ""}</p>
      <ul class="inbox-list" aria-label="Waiting on others">
        {rows.map(({ t, v }) => <Row key={v.key} t={t} v={v} />)}
        {asked.map((a) => <Asked key={a.item.key} a={a} v={askedView(contexts.value, a, readerOf(a.item.account) ?? "", now, noteWords)} />)}
      </ul>
    </Disclosure>
  );
}

function Row({ t, v }: { t: GivenTask; v: GivenView }) {
  const a = answerAt(v.key), row = useRef<HTMLElement>(null), asking = a.open && a.phase !== "done";
  const open = () => { const to = targetOf(t.item); if (openView({ appId: to.appId, viewId: to.viewId, params: to.params, ...(to.context ? { context: to.context } : {}) }) !== null) inboxOpen.value = false; };
  const back = () => row.current?.focus();
  return (
    <li>
      <ListRow rowRef={row} wrap title={v.title} sub={<span class={v.late ? "inbox-late" : undefined}>{v.status}</span>} lead={<Avatar name={v.who} size={24} />} aria-label={v.label} onClick={open}
        actions={a.phase === "done" ? <span class="inbox-done"><Icon name="check" size={13} />{a.done}</span> : v.canAsk && !asking && <Button size="sm" kind="ghost" label={`Ask ${v.who} about ${v.title}`} onClick={() => openAnswer(v.key)}>Ask</Button>} />
      {asking && <Box k={v.key} who={v.who} ask follow={() => back} back={back} />}
    </li>
  );
}

/** A question the person asked: what was picked, who has not answered, and closing it once somebody has. */
function Asked({ a, v }: { a: AskedQuestion; v: AskedView }) {
  const [busy, setBusy] = useState(false), [failed, setFailed] = useState<string | null>(null), row = useRef<HTMLElement>(null);
  const close = async () => {
    // The row goes: the keyboard goes to the one after it, before it, or to what folds the list.
    const li = row.current?.closest("li"), other = li?.nextElementSibling ?? li?.previousElementSibling;
    const next = other?.querySelector<HTMLElement>(".mini-lr-main") ?? other?.querySelector<HTMLElement>(".mini-lr") ?? document.querySelector<HTMLElement>("#inbox-given [aria-expanded]");
    setBusy(true); setFailed(null);
    const why = await closeAsked(a);
    setBusy(false); setFailed(why);
    if (!why && (!document.activeElement || document.activeElement === document.body)) next?.focus();
  };
  return (
    <li>
      <ListRow rowRef={row} wrap title={v.title} sub={v.status} lead={<span class="inbox-ask-mark"><Icon name="chat" size={16} /></span>} aria-label={v.label} onClick={() => openAsked(a)}
        actions={v.canClose && <Button size="sm" kind="ghost" busy={busy} disabled={busy} label={`Close the question: ${v.title}`} onClick={() => void close()}>Close</Button>} />
      {failed && <ErrorNote error={failed} quiet />}
    </li>
  );
}
