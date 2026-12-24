// Live now, LiveRooms (part of What's happening, Labs; liveNow.ts holds the rules and words): who is in a session right now,
// shown on Home.
//
// - `HereLine`: faces, who is here, what someone is doing ("Kenji is writing in Ideas", with three slow dots) and how many
//   cards the board has, with a small "+1" that floats up and a glow across the tile as a card lands. It is the part another
//   Home surface can carry: Welcome home's live tiles (Labs, WelcomeHome.tsx) put it in their `here` slot.
// - `LiveNow`: the band of rooms on Home when Welcome home is off. It draws nothing when nobody else is in a session.
import { useRef } from "preact/hooks";
import { Button, peerHue, peerInitials } from "@mini/kit";
import { shortLinks } from "./CardWords";
import { cardCount, KIND_LABEL, type Listed } from "./model";
import { doingText, peopleText, sinceText, type LiveRoom } from "./liveNow";
import "./ActivityLine.css";
import "./LiveRooms.css";
import { hopFrom } from "./hop";

/** Rooms shown at most; the rest are counted. */
export const LIVE_MAX = 4;

/** Who is in one session right now, what someone is doing, and its cards landing. */
export function HereLine({ room }: { room: LiveRoom }) {
  const doing = doingText(room.people);
  // A card landing: the count went up since this line last drew. The first count it sees is where it starts.
  const seen = useRef<{ cards?: number; bump?: { n: number; at: number } }>({});
  const cards = room.cards;
  if (cards !== undefined) {
    const was = seen.current.cards;
    if (was !== undefined && cards > was) seen.current.bump = { n: cards - was, at: cards };
    seen.current.cards = cards;
  }
  const bump = seen.current.bump;
  return (
    <span class="here-line">
      <span class="live-room-people">
        <span class="live-faces" aria-hidden="true">
          {room.people.slice(0, 4).map((p) => <span key={p.id} class="live-face" data-peer-hue={peerHue(p.hue)} title={p.name}>{peerInitials(p.name)}</span>)}
          {room.people.length > 4 && <span class="live-face live-face-more">+{room.people.length - 4}</span>}
        </span>
        <span class="live-room-who">{peopleText(room.people)}</span>
        {cards !== undefined && (
          <span class="live-room-cards muted">
            {cardCount(cards)}
            {bump && <span key={bump.at} class="live-room-plus" aria-hidden="true">+{bump.n}</span>}
          </span>
        )}
      </span>
      {doing && (
        <span class="live-room-doing" key={doing}>
          <span class="live-room-doing-text">{doing}</span>
          <span class="act-writing-dots" aria-hidden="true"><i /><i /><i /></span>
        </span>
      )}
      {bump && <span key={`glow-${bump.at}`} class="live-room-glow" aria-hidden="true" />}
    </span>
  );
}

export function LiveNow({ rooms, rows, now, onOpen }: {
  rooms: readonly LiveRoom[];
  /** The sessions on the list, by id: a room shows its title and kind and opens through it. */
  rows: ReadonlyMap<string, Listed>;
  now: number;
  onOpen: (row: Listed) => void;
}) {
  const shown = rooms.filter((r) => rows.has(r.session)).slice(0, LIVE_MAX);
  if (shown.length === 0) return null;
  const more = rooms.length - shown.length;
  return (
    <section class="live-now" aria-label="Live now">
      <h2 class="live-now-head"><span class="live-dot" aria-hidden="true" />Live now</h2>
      <ul class="live-rooms">
        {shown.map((room) => {
          const row = rows.get(room.session) as Listed;
          const going = sinceText(room.since, now);
          return (
            <li key={room.session} class={`live-room ${row.kind}`} data-live-session={room.session}>
              <div class="live-room-top">
                <span class="live-room-title">{shortLinks(row.title)}</span>
                <span class="live-room-since muted">{KIND_LABEL[row.kind]} · {going === "just now" ? "started just now" : going}</span>
              </div>
              <HereLine room={room} />
              <Button kind="primary" size="sm" class="live-room-go" label={room.knock ? `Knock at ${shortLinks(row.title)}` : `Hop in to ${shortLinks(row.title)}`} onClick={(e: MouseEvent) => { hopFrom((e.currentTarget as HTMLElement).closest(".live-room")); onOpen(row); }}>{room.knock ? "Knock" : "Hop in"}</Button>
            </li>
          );
        })}
      </ul>
      {more > 0 && <p class="live-now-more muted">{more === 1 ? "1 more session is live." : `${more} more sessions are live.`} They are in the list below.</p>}
    </section>
  );
}
