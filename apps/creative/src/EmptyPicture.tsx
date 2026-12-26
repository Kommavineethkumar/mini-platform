// Empty places in Creative: a lane with no cards yet draws a small pile of blank cards instead of a bare plus.
// The idea comes from the "Apps made together" prototype's empty-state art (a little pile of tilted stickers above one line
// and one action). Nothing is copied. What is Mini's own:
// - the pile is made of Creative's own cards, in the session's colour, and the top card wears the lane's own glyph
//   (a flag for Actions, a star for the Shortlist), so each empty lane already looks like what belongs in it;
// - it is dealt onto the board one card after another when it first shows;
// - it answers the person: nearing the lane lifts the top card towards them, writing in the add field fills the top card's
//   lines as the words grow and lowers it towards the field, and a card dragged over the lane parts the pile to make room;
// - someone who can only read sees the same pile, still and a little faint, above the lane's own words.
// It is only a picture: it is hidden from screen readers and holds no words, and the lane's add field stays the way in.
// Under reduced motion it is drawn at rest and never moves.
import { Icon } from "@mini/kit";
import "./EmptyPicture.css";

/** Each lane's glyph on the top card of its empty pile, by lane id; a lane not named here gets a plain card. */
export const LANE_GLYPH: Readonly<Record<string, string>> = {
  agenda: "list", notes: "note", actions: "flag",
  ideas: "zap", shortlist: "star", decided: "check",
  todo: "list", doing: "play", done: "check",
  good: "star", question: "info", change: "edit",
};

/** How full the top card's lines are drawn for what is typed: a few words fill a line, a long card fills both. */
export const FILL_CHARS = 40;
export function fillOf(typed: number): number {
  if (!Number.isFinite(typed) || typed <= 0) return 0;
  return Math.min(1, Math.round((typed / FILL_CHARS) * 100) / 100);
}

export interface LanePictureProps {
  /** The lane's id: picks the glyph on the top card. */
  lane: string;
  /** How many characters are typed in the lane's add field (0 when nothing is). */
  typed?: number;
  /** The person can only read: no plus, nothing moves. */
  readonly?: boolean;
}

/** The pile of blank cards an empty lane shows where its cards will go. */
export function LanePicture({ lane, typed = 0, readonly = false }: LanePictureProps) {
  const glyph = LANE_GLYPH[lane];
  const fill = readonly ? 0 : fillOf(typed);
  return (
    <span
      class="lane-pic" aria-hidden="true" data-lane-pic={lane}
      data-readonly={readonly ? "" : undefined} data-typing={fill > 0 ? "" : undefined}
      style={{ "--pic-fill": String(fill) }}
    >
      <span class="lane-pic-card lane-pic-back" />
      <span class="lane-pic-card lane-pic-mid" />
      <span class="lane-pic-card lane-pic-top">
        {glyph && <span class="lane-pic-glyph"><Icon name={glyph} size={10} /></span>}
        <span class="lane-pic-line" />
        <span class="lane-pic-line lane-pic-short" />
      </span>
      {!readonly && <span class="lane-pic-plus"><Icon name="plus" size={10} /></span>}
    </span>
  );
}
