// "Waiting for you": one calm card over the check-in form with a teammate's blocker that names this person. See waitingForYou.ts
// for which. Both answers are ordinary replies under that check-in, where everyone in the project reads them.
import { useRef, useState } from "preact/hooks";
import { Button, ErrorNote } from "@mini/kit";
import { withNames, type BoardNow } from "./boardNow";
import { onDay } from "./days";
import type { Talk } from "./useTalk";
import type { Waiting } from "./waitingForYou";

/** What the first button says, and what the reply it sends says. */
export const ON_IT = "I am on it";

export function WaitingCard({ waiting, me, board, talk, onReply, onNotice }: { waiting: readonly Waiting[]; me: string; board: BoardNow | null | undefined; talk: Talk; onReply(checkin: string): void; onNotice(text: string): void }) {
  const [sending, setSending] = useState(false), [problem, setProblem] = useState<{ on: string; text: string } | null>(null);
  const busy = useRef(false);
  const [first] = waiting;
  if (!first) return null;
  const { update: u, who, blockers } = first, more = waiting.length - 1, project = talk.project || "this project";
  const nameOf = (id: string) => (id === me ? "you" : board?.people?.find(p => p.id === id)?.name);
  const take = async () => {
    if (busy.current) return;
    busy.current = true;
    setSending(true); setProblem(null);
    const failed = await talk.say(u.id, ON_IT);
    busy.current = false;
    setSending(false);
    if (failed) setProblem({ on: u.id, text: failed });
    else onNotice(talk.offline ? `Your answer to ${who} goes out when you are back online.` : `${who} and everyone in ${project} can read that you are on it.`);
  };
  return <section class="lab-card waiting-card mini-settle-sm" key={u.id} aria-labelledby="waiting-title">
    <div class="lab-head"><h2 id="waiting-title">Waiting for you</h2><span class="muted lab-small">From {who}’s check-in, <time dateTime={new Date(u.createdAt).toISOString()} title={new Date(u.createdAt).toLocaleString()}>{onDay(u.createdAt, Date.now())}</time></span></div>
    <ul class="waiting-list">{blockers.map(b => <li key={b.key} dir="auto">{withNames(b.text, nameOf)}{b.more.length > 0 && <span class="muted lab-small lab-more">{withNames(b.more.join("\n"), nameOf)}</span>}</li>)}</ul>
    <ErrorNote error={problem?.on === u.id ? problem.text : null} />
    <div class="waiting-acts">
      <Button size="sm" busy={sending} describedBy="waiting-who" onClick={() => void take()}>{ON_IT}</Button>
      <Button size="sm" kind="ghost" label={`Reply to ${who}`} onClick={() => onReply(u.id)}>Reply</Button>
      <span class="muted lab-small" id="waiting-who">{talk.offline ? "You are offline. It goes out when you are back online." : `Everyone in ${project} can read your answer.`}{more > 0 && ` ${more} more after this one.`}</span>
    </div>
  </section>;
}
