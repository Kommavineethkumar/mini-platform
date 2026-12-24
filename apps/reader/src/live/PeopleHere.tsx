// Live reviews, in the panel: who is reading, where they are, and following one of them.
import { useState } from "preact/hooks";
import { Button, LinkButton, linkButtonClass, peerHue, peerShape } from "@mini/kit";
import { pageHere, placeWords, type Reader } from "./people";
import type { FollowPerson } from "./useFollowPerson";
import type { Connection } from "./useLiveReview";

const FEW = 5;

export function PeopleHere(p: { people: Reader[]; connection: Connection; revision: number; pages: number; follow: FollowPerson; go(page: number): void }) {
  const [all, setAll] = useState(false);
  if (p.connection === "off") return null;
  if (p.connection === "offline") return <p class="note-status" role="status">Not connected right now. New comments will show once the connection is back.</p>;
  const { people } = p;
  if (!people.length) return <p class="note-status">Nobody else is reading this right now. Teammates who open it see your name and page.</p>;
  const shown = all ? people : people.slice(0, FEW);
  return (
    <section class="readers" aria-labelledby="readers-h">
      <h3 class="notes-h" id="readers-h">Reading now ({people.length})</h3>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      <ul role="list" class="readers-list">
        {shown.map((person) => {
          const page = pageHere(person, p.revision, p.pages), where = placeWords(person, p.revision, p.pages);
          const followed = p.follow.on?.id === person.id;
          const words = <><span class="reader-name">{person.name}</span><span class="reader-where">{where}</span></>;
          return (
            <li key={person.id} class="reader-row">
              <span class="peer-chip" data-peer-hue={peerHue(person.hue)} aria-hidden="true"><span class="peer-glyph">{peerShape(person.hue)}</span></span>
              {page === null
                ? <span class="reader-at">{words}</span>
                : <button type="button" class="reader-at" aria-label={`Go to ${person.name}, page ${page}`} onClick={() => p.go(page)}>{words}</button>}
              {(followed || page !== null) && (
                <button type="button" class={linkButtonClass("accent", "inline")} aria-label={followed ? `Stop following ${person.name}` : `Follow ${person.name}`}
                  onClick={() => (followed ? p.follow.stop() : p.follow.start(person))}>{followed ? "Stop" : "Follow"}</button>
              )}
            </li>
          );
        })}
      </ul>
      {people.length > FEW && <LinkButton size="inline" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : "Show everyone"}</LinkButton>}
      <p class="note-status">Teammates reading this see your name and page.</p>
    </section>
  );
}

/** Over the pages while someone is followed: who, and the way out. */
export function FollowStrip({ follow }: { follow: FollowPerson }) {
  if (!follow.on) return null;
  const { name, waiting } = follow.on;
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset groups form fields; this is a line of words and its button
    <div class="follow-strip" role="group" aria-label={`Following ${name}`} data-mini-region="following" data-mini-region-label="Following">
      <p class="follow-text"><span class="follow-name">Following {name}</span>{waiting && <span class="follow-wait"> {waiting}</span>}</p>
      <Button size="sm" title="Stop following (Esc)" onClick={follow.stop}>Stop</Button>
    </div>
  );
}
