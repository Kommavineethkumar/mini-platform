// The look the home and money apps share (Bills, Habits, Cookbook, Trips and the rest): a page washed with the app's own colour, one large
// line that says how things stand, lists without rules between the rows, and a small coloured picture that says what each row is.
// An app takes it by putting `mini-home` and a `data-tone` on the body of its index.html, then the classes below on its own elements:
//   mini-home-figure   the one line on top ("₹25,959 still to come in December")
//   mini-home-label    the name of a group of rows
//   mini-home-list     a list of rows; each row is a kit ListRow, or a box of the app's own
//   mini-home-card     anything else that stands on a card (a page beside the list, a form)
// The colours are the eight the kit already holds to 3:1 on every ground (--peer-*), so no app brings one of its own.
import { Icon } from "../components";
import type { IconOf } from "../icons";
import "./homeApp.css";

export const HOME_TONES = ["orange", "blue", "green", "pink", "amber", "teal", "violet", "red"] as const;
export type HomeTone = (typeof HOME_TONES)[number];

/** A colour for a name that has none of its own: the same name always gets the same one. */
export function toneOf(name: string): HomeTone {
  let h = 0;
  for (const c of name.trim().toLowerCase()) h = (h * 31 + (c.codePointAt(0) ?? 0)) >>> 0;
  return HOME_TONES[h % HOME_TONES.length] ?? "blue";
}

export interface KindTileProps<N extends string = string> {
  /** A kit icon. */
  icon?: IconOf<N>;
  /** A picture from homeGlyphs.ts. Wins over `icon`. */
  glyph?: string;
  /** A letter or a short number, when no picture says it better. */
  text?: string;
  /** Without one, the tile is grey: for what is over, paused or put away. */
  tone?: HomeTone;
  size?: "md" | "lg";
}

/** The small coloured square at the start of a row. It repeats what the row says in words, so it is hidden from a screen reader. */
export function KindTile<N extends string>({ icon, glyph, text, tone, size = "md" }: KindTileProps<N>) {
  const px = size === "lg" ? 26 : 18;
  return (
    <span class="mini-kind" data-tone={tone} data-size={size === "lg" ? "lg" : undefined} aria-hidden="true">
      {glyph ? <svg width={px} height={px} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width={size === "lg" ? 1.75 : 1.9} stroke-linecap="round" stroke-linejoin="round" dangerouslySetInnerHTML={{ __html: glyph }} />
        : text ? text : <Icon name={(icon ?? "box") as string} size={px} />}
    </span>
  );
}
