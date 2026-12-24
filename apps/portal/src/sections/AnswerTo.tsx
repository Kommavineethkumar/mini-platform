// Answering one message: "Reply" on it, the line over the box that says which one, and the same line over the answer, which goes back to it.
import { IconButton } from "@mini/kit";
import { whoText, type Names } from "@mini/sdk/conversations";
import type { Address, ChatMessage, Message } from "@mini/types";
import { answered, quoteOf } from "../answering";

/** `stop`: Tab stops at this one; the arrow keys go to the same button on the other messages (`moveBetweenAdds`). */
export function ReplyButton({ m, names, me, stop, onReply }: { m: Message; names: Names; me: Address; stop: boolean; onReply: (m: Message) => void }) {
  return <button type="button" class="msg-add" data-add="reply" tabIndex={stop ? 0 : -1} aria-label={`Reply to the message from ${whoText(m.from, names, me)}`} onClick={() => onReply(m)}>Reply</button>;
}

/** Over an answer: what it answers. Pressing it goes there, also when that is earlier than what is loaded. */
export function Answers({ m, items, names, me, onFind }: { m: ChatMessage; items: readonly ChatMessage[]; names: Names; me: Address; onFind: (id: string) => void }) {
  const to = answered(m, items), id = m.replyTo;
  if (to === undefined || !id) return null;
  const q = to && quoteOf(to, names, me);
  return <button type="button" class="msg-quote" aria-label={q ? `Show the message this answers, from ${q.who}: ${q.words}` : "Show the earlier message this answers"} onClick={() => onFind(id)}>
    <span class="ell">{q ? <><b>{q.who}</b> {q.words}</> : "An earlier message"}</span>
  </button>;
}

/** Over the box: the message the next one answers, until it is sent or taken off. */
export function Answering({ m, names, me, onStop }: { m: Message; names: Names; me: Address; onStop: () => void }) {
  const q = quoteOf(m, names, me);
  return <div class="msg-answering" role="group" aria-label={`Replying to ${q.who}`}>
    <span class="ell">Reply to <b>{q.who}</b> <span class="muted">{q.words}</span></span>
    <IconButton icon="x" label="Write a new message instead" shortcut="Escape" onClick={onStop} />
  </div>;
}
