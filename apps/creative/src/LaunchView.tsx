// A launch card as people see it (Labs, launchCard.ts): the session drawn small on top, the title, the pitch, who made it
// and their faces. The same card is the share sheet's preview and a tile on Home's Launches shelf, so what a person sees
// while they make it is exactly what everyone else will see.
import { Icon, peerInitials } from "@mini/kit";
import { faceHue, leanOf, withLine, type Launch } from "./launchCard";
import { KIND_ICON, KIND_LABEL, recapDay, tallyOf } from "./model";

/** How many faces sit on the card before the rest are counted. */
export const FACES_SHOWN = 6;

export type LaunchLook = Omit<Launch, "t" | "v" | "by" | "at"> & { at?: number };

export function LaunchView({ l, me, mark, lean = false, class: extra = "" }: {
  l: LaunchLook;
  /** The person looking: their face is ringed, and the card says when they are in the credits. */
  me?: string;
  /** A small chip in the corner ("New", "Posted"). */
  mark?: string;
  /** Lean the card a little, as it does on the shelf. */
  lean?: boolean;
  class?: string;
}) {
  const faces = l.credits.slice(0, FACES_SHOWN);
  const rest = l.credits.length - faces.length + l.more;
  const mine = !!me && l.credits.some((c) => c.id === me);
  const day = recapDay(l.day);
  const tally = tallyOf(l);
  let tile = 0;
  return (
    <article class={`launch-card ${l.kind} tone-${l.tone}${extra ? ` ${extra}` : ""}`} aria-label={l.title}
      style={lean ? { "--lean": `${leanOf(l.session).toFixed(2)}deg` } : undefined}>
      <div class="launch-cover" aria-hidden="true">
        <div class="launch-lanes">
          {l.cover.map((lane) => (
            <div key={lane.title} class="launch-lane">
              <span class="launch-lane-name">{lane.title}</span>
              <span class="launch-tiles">
                {lane.tiles.map((t, i) => (
                  <span key={i} class={`launch-tile h${t.heat}${t.top ? " top" : ""}`} style={{ "--i": tile++ }} />
                ))}
                {lane.cards > lane.tiles.length && <span class="launch-tiles-more">+{lane.cards - lane.tiles.length}</span>}
              </span>
            </div>
          ))}
        </div>
        {l.picks[0] && (
          <span class="launch-sticker">
            <span class="launch-sticker-text">{l.picks[0].text}</span>
            <span class="launch-sticker-n">{l.picks[0].votes}</span>
          </span>
        )}
        {mark && <span class="launch-mark">{mark}</span>}
      </div>
      <div class="launch-body">
        <p class="launch-kicker"><Icon name={KIND_ICON[l.kind]} size={12} />{[KIND_LABEL[l.kind], day].join(" · ")}</p>
        <h3 class="launch-title">{l.title}</h3>
        {l.pitch && <p class="launch-pitch">{l.pitch}</p>}
        {l.credits.length > 0 && (
          <div class="launch-credits">
            <ul class="launch-faces" aria-label="Credits">
              {faces.map((c, i) => (
                <li key={c.id} class={`launch-face${c.id === me ? " me" : ""}`} data-peer-hue={faceHue(c.id)} title={`${c.name}: ${c.role}`} style={{ "--i": i }}>
                  <span aria-hidden="true">{peerInitials(c.name)}</span>
                  <span class="sr-only">{`${c.name}, ${c.role}`}</span>
                </li>
              ))}
              {rest > 0 && <li class="launch-face more"><span aria-hidden="true">+{rest}</span><span class="sr-only">{`and ${rest} more`}</span></li>}
            </ul>
            <span class="launch-with">{withLine(l.credits, l.more)}</span>
          </div>
        )}
        <p class="launch-foot muted">
          {tally && <span>{tally}</span>}
          {mine && <span class="launch-you"><Icon name="check" size={12} />You're in the credits</span>}
        </p>
      </div>
    </article>
  );
}
