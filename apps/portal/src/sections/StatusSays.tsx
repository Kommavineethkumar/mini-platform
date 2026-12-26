// Beside a teammate who is shown or picked: "Ben says: Back on Monday. Sara looks after their work until then." It informs and stops
// nobody, and changes nothing about who gets what. What they say is read once for the page (../useStatuses.ts).
import type { ComponentChildren } from "preact";
import { useRef } from "preact/hooks";
import type { Session } from "../session";
import { useFades } from "../moves";
import { coverOf, coverWords, saysWords, type Covers } from "../statuses";
import { useStatuses } from "../useStatuses";
import { bare } from "../util";

export function StatusSays({ s, id, name, place, people, cover: draw }: {
  s: Session;
  /** Nobody yet: what teammates say is read already, so that it is there with the pick. */
  id: string | undefined; name: string;
  /** The workspace the choice is about. Who covers does so for the workspace where it was said, and is not named for another. */
  place?: string | undefined;
  /** The Portal's people, for the name of who covers; else the ones the page has. */
  people?: readonly { userId: string; name: string; email?: string }[];
  /** Draws the name of who covers, for a sheet that can open theirs. */
  cover?: (who: Covers) => ComponentChildren;
}) {
  const me = bare(s.me.user.id), who = bare(id ?? "");
  const { said, now } = useStatuses(s, who ? [who] : []), status = said.get(who);
  // It is read a moment after the person was picked, and may change while it is on show.
  const line = useRef<HTMLParagraphElement>(null);
  useFades(line, status ? `${who} ${saysWords(name, status, now, who === me)}` : "");
  if (!status) return null;
  const covers = coverOf(status, me, () => people ?? s.people, place), byMe = covers?.id === me;
  return (
    <p ref={line} class="muted" style={{ margin: 0, fontSize: "var(--fs-sm)", overflowWrap: "anywhere" }}>
      {saysWords(name, status, now, who === me)}
      {covers && <> {byMe || !draw ? covers.name : draw(covers)}{coverWords(status, byMe ? "covers" : who === me ? "away" : "other")}</>}
    </p>
  );
}
