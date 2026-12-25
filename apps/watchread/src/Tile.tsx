// A cover without artwork: a calm tile in the colour of its kind, with the kind's icon in a list and the title's first letters where
// it stands alone. The words beside it always say the kind, so nothing hangs on the colour or the icon.
import { Icon } from "@mini/kit";
import { Fragment } from "preact";
import { KIND_ICON, type Row } from "./rows";

/** The first letters of up to two words that carry the title: "The Bear" is B, "Perfect Days" is PD. */
export function initials(name: string): string {
  const words = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean), telling = words.filter((w) => !/^(?:the|a|an|of|and|in|on|to)$/i.test(w));
  return (telling.length ? telling : words).slice(0, 2).map((w) => [...w][0]?.toUpperCase()).join("") || "?";
}

export const Tile = ({ row, large }: { row: Pick<Row, "name" | "kind">; large?: boolean }) =>
  <span class="wr-tile" data-kind={row.kind} data-large={large || undefined} aria-hidden="true">{large ? initials(row.name) : <Icon name={KIND_ICON[row.kind]} size={16} />}</span>;

/** Facts with a dot between them. The dot is only drawn: a screen reader hears a comma. */
export const Dots = ({ text }: { text: string }) => <>{text.split(" · ").map((fact, i) => <Fragment key={i}>{i > 0 && <><span aria-hidden="true">{"\u00a0· "}</span><span class="sr-only">, </span></>}{fact}</Fragment>)}</>;
