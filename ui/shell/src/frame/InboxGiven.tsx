// "Waiting on others", at the end of the inbox (frame/Inbox.tsx): what the person gave teammates that is not done, how it stands,
// and one Ask that is written where it is. The reading is state/inboxGiven.ts, the sending state/inboxAnswer.ts.
import { useEffect, useRef } from "preact/hooks";
import { Avatar, Button, Disclosure, Icon, ListRow } from "@mini/kit";
import { inboxOpen } from "../state/inbox";
import { answerAt, openAnswer, readerOf } from "../state/inboxAnswer";
import { inboxGiven, inboxGivenMore, wireGiven } from "../state/inboxGiven";
import { givenOrder, givenTitle, givenView, type GivenTask, type GivenView } from "../state/inboxGivenLogic";
import { targetOf } from "../state/inboxLogic";
import { contexts, openView } from "../state/store";
import { Box } from "./InboxAnswer";

export function GivenGroup() {
  useEffect(wireGiven, []);
  const now = Date.now(), list = givenOrder(inboxGiven.value, now);
  if (!list.length) return null;
  const rows = list.map((t) => ({ t, v: givenView(contexts.value, t, readerOf(t.item.account) ?? "", now) }));
  return (
    <Disclosure id="inbox-given" class="inbox-aside" title={givenTitle(rows.map((r) => r.v))} onToggle={(open) => { if (open) requestAnimationFrame(() => document.getElementById("inbox-given")?.scrollIntoView({ block: "nearest" })); }}>
      <p class="inbox-aside-note">Tasks you gave a teammate. They leave when they are done.{inboxGivenMore.value ? ` These are the ${list.length} you gave last; older ones are on their boards.` : ""}</p>
      <ul class="inbox-list" aria-label="Waiting on others">
        {rows.map(({ t, v }) => <Row key={v.key} t={t} v={v} />)}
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
