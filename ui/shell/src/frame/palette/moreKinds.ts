// How the launcher shows the kinds of state/crossSources.ts (events, PDFs, notebook pages, Capital, terminal sessions,
// routines, and things in any app, which carry their app's own icon: ""): the icon on a row, and what Return does in the detail beside the list. Pure.
import type { MoreKind } from "../../state/crossSources";
import type { PaletteKind } from "../../state/rank";

export const MORE_ICON: Readonly<Record<MoreKind, string>> = { event: "cal", document: "reader", notebook: "book", capital: "chart", session: "term", routine: "clock", thing: "" };
export const MORE_KINDS = Object.keys(MORE_ICON) as MoreKind[];

const OPENS: Partial<Record<PaletteKind, string>> = {
  event: "Opens this event in Schedule.",
  document: "Opens this PDF in Reader, at the page where you stopped.",
  notebook: "Opens this page in Moldable.",
  capital: "Shows this item in Capital.",
  session: "Goes to this terminal session.",
  routine: "Shows this routine in Recipes.",
  thing: "Opens this in its app.",
  folder: "Opens this folder in Files.",
} satisfies Record<MoreKind | "folder", string>;
export const opensWords = (kind: PaletteKind): string | undefined => OPENS[kind];
