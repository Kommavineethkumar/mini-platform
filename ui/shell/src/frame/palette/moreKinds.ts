// How the launcher shows the kinds of state/crossSources.ts (events, PDFs, notebook pages, Capital, terminal sessions,
// routines) and of state/liveSessions.ts (Creative's sessions): the icon on a row, and what Return does in the detail beside the list. Pure.
import type { MoreKind } from "../../state/crossSources";
import type { PaletteKind } from "../../state/rank";

export const MORE_ICON: Readonly<Record<MoreKind | "live", string>> = { event: "cal", document: "reader", notebook: "book", capital: "chart", session: "term", routine: "clock", live: "users" };
export const MORE_KINDS = Object.keys(MORE_ICON) as (keyof typeof MORE_ICON)[];

const OPENS: Partial<Record<PaletteKind, string>> = {
  event: "Opens this event in Schedule.",
  document: "Opens this PDF in Reader, at the page where you stopped.",
  notebook: "Opens this page in Moldable.",
  capital: "Shows this item in Capital.",
  session: "Goes to this terminal session.",
  routine: "Shows this routine in Recipes.",
  folder: "Opens this folder in Files.",
  live: "Opens this session in Creative.",
} satisfies Record<keyof typeof MORE_ICON | "folder", string>;
export const opensWords = (kind: PaletteKind): string | undefined => OPENS[kind];
