// How one matching line looks on its row (palette/lines.ts): its number where other rows have a picture, and its words with the match marked.
import { Fragment } from "preact";
import { Icon } from "@mini/kit";
import type { PaletteItem } from "../../state/rank";
import { lineOf } from "./lines";
import "./lines.css";

/** A file's line by its number. Lines of a note are not counted by anyone, so a note keeps its picture. */
export function LineMark({ it }: { it: PaletteItem }) {
  const line = lineOf(it);
  return <span class="pal-line-n num">{line?.kind === "note" ? <Icon name="note" size={14} /> : <><span class="sr-only">Line </span>{line?.line}</>}</span>;
}

export function LineText({ it }: { it: PaletteItem }) {
  const text = it.title;
  let at = 0;
  const parts = (lineOf(it)?.marks ?? []).map(([s, e]) => { const before = text.slice(at, s); at = e; return <Fragment key={s}>{before}<mark>{text.slice(s, e)}</mark></Fragment>; });
  return <>{parts}{text.slice(at)}</>;
}
