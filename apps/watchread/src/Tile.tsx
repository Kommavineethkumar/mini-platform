// A cover without artwork: a calm tile in the colour of its kind, with the kind's icon in a list and the title's first letters where
// it stands alone. The words beside it always say the kind, so nothing hangs on the colour or the icon.
import { KindTile, type KindPicture, RollingFigures } from "@mini/kit";
import { bookOpenGlyph, filmGlyph, gamepadGlyph, podcastGlyph, tvGlyph } from "@mini/kit/src/parts/homeGlyphs";
import { Fragment } from "preact";
import type { Row } from "./rows";

/** The first letters of up to two words that carry the title: "The Bear" is B, "Perfect Days" is PD. */
export function initials(name: string): string {
  const words = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean), telling = words.filter((w) => !/^(?:the|a|an|of|and|in|on|to)$/i.test(w));
  return (telling.length ? telling : words).slice(0, 2).map((w) => [...w][0]?.toUpperCase()).join("") || "?";
}

/** The kit's own pictures and colours, in the order of the tones a large tile has in styles.css. */
const LOOK: Record<Row["kind"], KindPicture> = { film: { glyph: filmGlyph, tone: "blue" }, series: { glyph: tvGlyph, tone: "violet" }, book: { glyph: bookOpenGlyph, tone: "amber" }, podcast: { glyph: podcastGlyph, tone: "teal" }, game: { glyph: gamepadGlyph, tone: "green" } };

export const Tile = ({ row, large }: { row: Pick<Row, "name" | "kind">; large?: boolean }) =>
  large ? <span class="wr-tile" data-kind={row.kind} data-large aria-hidden="true">{initials(row.name)}</span> : <KindTile {...LOOK[row.kind]} />;

/** Facts with a dot between them. A number that a press changed ("Episode 5") rolls. The dot is only drawn: a screen reader hears a comma. */
export const Dots = ({ text }: { text: string }) => <>{text.split(" · ").map((fact, i) => <Fragment key={i}>{i > 0 && <><span aria-hidden="true">{"\u00a0· "}</span><span class="sr-only">, </span></>}<RollingFigures text={fact} /></Fragment>)}</>;
