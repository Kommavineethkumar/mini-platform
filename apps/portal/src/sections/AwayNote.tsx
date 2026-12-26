// What stands beside somebody who is away, wherever they are shown, written to or given work: "Mia is away until Mon, Jan 5. Ravi
// covers." It informs and stops nobody. What is worth saying, and how, is ../timeAway.ts.
import type { ComponentChildren } from "preact";
import { useRef } from "preact/hooks";
import { Icon, LinkButton } from "@mini/kit";
import { useFades } from "../moves";
import type { Session } from "../session";
import { awayWords, cap, current, monthOf, ofPerson, sentence, spanWords, worthSaying, type Away, type Named } from "../timeAway";
import { useTimeAway } from "../useTimeAway";
import { bare } from "../util";
import "./timeAway.css";

/** One day as a leaf of a calendar. The words beside it say the same. */
export function Leaf({ day, now }: { day: string; now?: boolean }) {
  return <span class="ta-leaf" aria-hidden="true" data-now={now ? "" : undefined}><small>{monthOf(day)}</small><b>{Number(day.slice(8))}</b></span>;
}

/** Beside a person who is given work or written to. Nothing while they are here. */
export function AwayNote({ s, id, name, due, onGive, may }: {
  s: Session; /** Nobody yet: it is read already, so that it is there with the pick. */ id: string | undefined; name: string;
  /** The day the work is due: being away then is said too. */ due?: string;
  /** Gives it to whoever covers instead, in one press, when `may` says that this can be done. */
  onGive?: (to: Named) => void; may?: (to: Named) => boolean;
}) {
  const me = bare(s.me.user.id), who = bare(id ?? ""), { data, now } = useTimeAway(s);
  const a = who && who !== me ? worthSaying(data?.away, who, now, due) : undefined;
  const words = a ? sentence(a, name, me, now) : "", line = useRef<HTMLParagraphElement>(null);
  useFades(line, words && `${who} ${words}`);
  if (!a) return null;
  const to = a.cover, offered = !!to && !!onGive && bare(to.userId) !== me && (may?.(to) ?? true);
  // Whoever covers may be away too: then it is no help to send it on.
  const alsoAway = to && worthSaying(data?.away, to.userId, now, due);
  return (
    <p ref={line} class="ta-line"><Icon name="cal" size={13} />
      <span>{words}{alsoAway ? ` ${to.name} is ${awayWords(alsoAway, now)} too.` : ""}{offered && !alsoAway && <> <LinkButton onClick={() => onGive(to)}>Give it to {to.name}</LinkButton></>}</span></p>
  );
}

/** One quiet line under the head of a direct conversation with somebody who is away now, or goes within a week. */
export function AwayInTalk({ s, id, name, onDm }: { s: Session; id: string; name: string; onDm?: ((userId: string) => void) | undefined }) {
  const me = bare(s.me.user.id), { data, now } = useTimeAway(s), a = worthSaying(data?.away, id, now);
  if (!a) return null;
  const cover = a.cover, link = cover && onDm && bare(cover.userId) !== me;
  return (
    <div class="ta-talk" role="note"><p class="ta-line"><Icon name="cal" size={13} />
      <span>{link ? <>{name} is {awayWords(a, now)}. <LinkButton label={`Message ${cover.name}`} onClick={() => onDm(bare(cover.userId))}>{cover.name}</LinkButton> covers.</> : sentence(a, name, me, now)}</span></p></div>
  );
}

/** Under a name in the list of people. */
export function AwayTag({ away, now }: { away: Away; now: Date }) {
  const words = cap(awayWords(away, now));
  return <span class="ta-tag" title={words}><Icon name="cal" size={12} /><span class="ell">{words}</span></span>;
}

/** On a person's sheet: when, who covers and what they wrote about it; for the reader's own, the way to it. */
export function AwayOnSheet({ s, id, cover: draw, onOwn }: { s: Session; id: string; /** Draws the name of who covers as a way to them. */ cover: (who: Named) => ComponentChildren; /** Opens Time away, with the form for a new one or not. */ onOwn: (add: boolean) => void }) {
  const me = bare(s.me.user.id), self = bare(id) === me, { data, now } = useTimeAway(s);
  if (!data) return null;
  const mine = current(ofPerson(data.away, id), now), a = mine[0];
  if (!a) return self && data.mayEnter ? <div><LinkButton icon="cal" onClick={() => onOwn(true)}>Say when you are away</LinkButton></div> : null;
  const until = awayWords(a, now), days = spanWords(a, now), byMe = !!a.cover && bare(a.cover.userId) === me;
  return (
    <div class="ta-box" role="note"><Leaf day={a.from} now />
      <div class="ta-box-main">
        <b>{cap(until)}</b>
        {/* The days themselves, when the line above says only when it ends. */}
        {(a.cover || !until.includes(days)) && <span>{[!until.includes(days) && cap(days), a.cover && <>{byMe ? "You cover" : <>{draw(a.cover)} covers</>}</>].filter(Boolean).map((x, i) => <span key={i}>{i > 0 && " · "}{x}</span>)}</span>}
        {a.note && <p class="ta-notewords">{a.note}</p>}
        {mine[1] && <span class="muted" style={{ fontSize: "var(--fs-sm)" }}>Then away {spanWords(mine[1], now)}{mine.length > 2 ? ", and later" : ""}</span>}
      </div>
      {self && <div class="ta-box-acts"><LinkButton onClick={() => onOwn(false)}>Change</LinkButton></div>}
    </div>
  );
}
