// A poll in a conversation: the question, what people chose so far, and a press to choose. In place of the message's words, which
// say the same for a reader that knows no polls.
import { useEffect, useId, useRef, useState } from "preact/hooks";
import { Button, Dialog, Icon, Pill, Spinner, useBump } from "@mini/kit";
import type { Names } from "@mini/sdk/conversations";
import type { Address } from "@mini/types";
import { Avatar, Who, confirmDialog, toast } from "../kitx";
import { toPortalError } from "../host";
import { chosenBy, closingText, leading, share, turnout, votesText, type Poll, type PollOption } from "../polls";
import type { PollState } from "../usePolls";
import "./polls.css";

const FACES = 3;

/** The time now, again every half minute while a time is said that moves. */
function useNow(on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [on]);
  return now;
}

const askClose = (): Promise<boolean> => confirmDialog({
  title: "Close this poll?", confirmLabel: "Close poll", danger: false,
  body: "Nobody can vote or change their vote after that. Everyone here still sees the result.",
});

export interface PollCardProps {
  state: Exclude<PollState, "none">; /** What the message itself says, until the poll is read. */ words: { question: string; options: string[] };
  names: Names; me: Address; people: number;
  /** The portal cannot be asked now. */ offline: boolean;
  onPress: (p: Poll, option: number) => void; onClose: (p: Poll) => Promise<void>; onRetry: () => void;
}

export function PollCard({ state, words, names, me, people, offline, onPress, onClose, onRetry }: PollCardProps) {
  const poll = typeof state === "string" ? null : state.poll;
  const over = poll?.closedAt !== undefined, first = poll ? leading(poll) : [];
  const now = useNow(!!poll && !over && poll.closesAt !== undefined);
  const [votes, showVotes] = useState(false), [closing, setClosing] = useState(false);
  const id = useId();
  const card = useRef<HTMLDivElement>(null);
  const close = async () => {
    if (!poll || closing || !(await askClose())) return;
    setClosing(true);
    // The button goes with the poll's end: the keyboard stays on the poll.
    try { await onClose(poll); card.current?.focus({ preventScroll: true }); } catch (e) { toast(toPortalError(e).message, "error"); } finally { setClosing(false); }
  };
  const can = !!poll?.canVote && !over;
  const when = poll ? closingText(poll, now) : "";
  const named = !!poll && !poll.private && poll.voters > 0;
  return (
    <div ref={card} class="poll" role="group" aria-labelledby={`${id}-q`} aria-describedby={`${id}-how`} data-closed={over ? "" : undefined} tabIndex={-1}>
      <div class="poll-head">
        <span class="poll-mark" aria-hidden="true"><Icon name="chart" size={14} /></span>
        <span class="poll-how" id={`${id}-how`}>Poll{poll && !over ? poll.multiple ? " · Choose any" : " · Choose one" : ""}</span>
        <span class="poll-tags">
          {poll?.private && <Pill icon="lock">Private votes</Pill>}
          {over && <Pill kind="ok" icon="check">Closed</Pill>}
        </span>
      </div>
      <p class="poll-q" id={`${id}-q`}>{poll?.question ?? words.question}</p>
      <ul class="poll-options">
        {(poll?.options ?? words.options.map((text): PollOption => ({ text, votes: 0 }))).map((o, i) => (
          <li key={i}><Option o={o} poll={poll} mine={!!poll?.mine.includes(i)} first={first.includes(i)} over={over} names={names} me={me} {...(can && poll ? { onPress: () => onPress(poll, i) } : {})} /></li>
        ))}
      </ul>
      <div class="poll-foot">
        {poll
          ? <span class="poll-facts"><span class="num" role="status">{turnout(poll, people)}</span>{when && <span class="num">{when}</span>}</span>
          : <span class="poll-facts" role="status">{offline ? "Votes show when the connection is back." : state === "failed" ? "Votes could not be loaded." : <><Spinner /> Loading votes</>}</span>}
        {!poll && !offline && state === "failed" && <Button size="sm" onClick={onRetry}>Try again</Button>}
        {named && <Button size="sm" kind="ghost" haspopup="dialog" onClick={() => showVotes(true)}>See votes</Button>}
        {poll?.canClose && !over && <Button size="sm" kind="ghost" disabled={closing} onClick={() => void close()}>{closing ? "Closing…" : "Close poll"}</Button>}
      </div>
      {votes && poll && !poll.private && <Votes poll={poll} names={names} me={me} onClose={() => showVotes(false)} />}
    </div>
  );
}

function Option({ o, poll, mine, first, over, names, me, onPress }: {
  o: PollOption; poll: Poll | null; mine: boolean; /** Most people chose it. */ first: boolean; over: boolean; names: Names; me: Address; onPress?: () => void;
}) {
  const count = useRef<HTMLSpanElement>(null);
  useBump(count, poll ? o.votes : 0);
  const part = poll ? share(poll, o) : 0, who = chosenBy(o, names, me);
  const said = [o.text, poll && `${votesText(o.votes)}, ${part}%`, over && first ? "Most votes" : "", mine && !onPress ? "Your choice" : ""].filter(Boolean).join(". ");
  const inside = <>
    <span class="poll-fill" aria-hidden="true" style={{ width: `${part}%` }} />
    <span class="poll-tick" data-many={poll?.multiple ? "" : undefined} aria-hidden="true">{mine && <Icon name="check" size={11} />}</span>
    <span class="poll-text">{o.text}</span>
    {who.length > 0 && <span class="poll-faces" aria-hidden="true">{who.slice(0, FACES).map((name, i) => <Avatar key={i} name={name === "You" ? names[me] ?? name : name} size={18} />)}{who.length > FACES && <span class="poll-more num">+{who.length - FACES}</span>}</span>}
    {poll && <span ref={count} class="poll-count num" aria-hidden="true"><b>{o.votes}</b><span>{part}%</span></span>}
  </>;
  const look = { class: "poll-option", "data-mine": mine ? "" : undefined, "data-first": first ? "" : undefined, title: who.length ? `${who.slice(0, 12).join(", ")}${who.length > 12 ? ` and ${who.length - 12} more` : ""}` : undefined };
  return onPress
    ? <button type="button" {...look} aria-pressed={mine} aria-label={said} onClick={onPress}>{inside}</button>
    : <div {...look}><span class="sr-only">{said}</span><span class="poll-shown" aria-hidden="true">{inside}</span></div>;
}

/** Who chose what, for a poll that shows names. It follows the votes while it is open. */
function Votes({ poll, names, me, onClose }: { poll: Poll; names: Names; me: Address; onClose: () => void }) {
  return (
    <Dialog title="Votes" sub={poll.question} width={420} onClose={onClose}>
      <div class="poll-votes">
        {poll.options.map((o, i) => (
          <section key={i} aria-label={`${o.text}, ${votesText(o.votes)}`}>
            <h3><span>{o.text}</span><span class="num muted">{votesText(o.votes)}</span></h3>
            {o.votes > 0 ? <ul>{chosenBy(o, names, me).map((name, n) => <li key={n}><Who name={name} size={22} /></li>)}</ul> : <p class="muted">Nobody yet</p>}
          </section>
        ))}
      </div>
    </Dialog>
  );
}
