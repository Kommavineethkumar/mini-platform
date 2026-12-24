// The messages that hold the words searched for, under the conversations whose names do.
import { Button, Spinner } from "@mini/kit";
import { addressLabel, whoText, type Names } from "@mini/sdk/conversations";
import type { Address } from "@mini/types";
import { piecesOf, type FoundMessage } from "../foundMessages";
import { Avatar } from "../kitx";
import type { Finding } from "../useFoundMessages";

/** The line over them. */
export function FoundHead({ n, more }: { n: number; more: boolean }) {
  return <li class="msg-found-head"><span class="msg-group-head">Messages<span class="num">{n}{more ? "+" : ""}</span></span></li>;
}

/** One message: who wrote it and where, and the words found in it. */
export function FoundRow({ m, asked, names, me, place, when, current, tab, onFocus, onOpen }: {
  m: FoundMessage; asked: string; names: Names; me: Address;
  /** Where it was written: "in # launch", "to Bea" of one's own words to one person, and nothing for theirs. */
  place: string; when: string; current: boolean; tab: boolean; onFocus: () => void; onOpen: () => void;
}) {
  const pieces = piecesOf(m, asked, names), who = whoText(m.from, names, me);
  return (
    <li>
      <button type="button" class="msg-row msg-found" data-found={m.id} tabIndex={tab ? 0 : -1} aria-current={current ? "true" : undefined} onFocus={onFocus} onClick={onOpen}
        aria-label={`Message: ${who}${place && ` ${place}`}, ${when}. ${pieces.map((p) => p.text).join("")}`}>
        <Avatar name={addressLabel(m.from, names).name} size={26} />
        <span class="msg-row-main">
          <span class="msg-row-top"><span class="msg-row-title ell">{who}{place && <span class="muted"> {place}</span>}</span><span class="msg-row-time num">{when}</span></span>
          <span class="msg-found-words">{pieces.map((p, i) => (p.hit ? <mark key={i}>{p.text}</mark> : p.text))}</span>
        </span>
      </button>
    </li>
  );
}

/** What the search has still to say: that it is looking, that it could not, or that there is more. */
export function FoundFoot({ f }: { f: Finding }) {
  if (f.busy) return <p class="msg-note" role="status"><Spinner /> Looking in messages</p>;
  if (f.failed) return <div class="msg-note"><span role="status">Mini couldn’t look in messages.</span><Button size="sm" onClick={f.again}>Try again</Button></div>;
  if (!f.found?.matches.length) return null;
  if (f.more) return <div class="msg-note"><Button size="sm" onClick={f.more}>Show more messages</Button></div>;
  if (f.found.more) return <p class="msg-note">These are the newest. Add a word to find older ones.</p>;
  return f.found.partial ? <p class="msg-note">The oldest messages were not looked at.</p> : null;
}
