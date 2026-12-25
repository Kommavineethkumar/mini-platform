// The name a person gives a tab and the address it always comes back to, as they are kept. Apart from tabs.ts, so that what only reads
// a stored tab does not load all that changes one. Pure.
import { isGonePlace, isMorePlaces, isSpot } from "./place";
import type { Tab } from "./types";

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): v is string => typeof v === "string";

export const isTabHome = (v: unknown): v is NonNullable<Tab["home"]> =>
  isObj(v) && str(v.url) && !!v.url && str(v.title) && (v.spot === undefined || isSpot(v.spot)) && (v.moved === undefined || v.moved === true)
  && (v.more === undefined || isMorePlaces(v.more)) && (v.gone === undefined || isGonePlace(v.gone));

/** The longest name a person can give a tab, in characters. */
export const MAX_TAB_NAME = 60;

/** Invisible format characters (zero-width space, bidi marks and overrides, soft hyphen, BOM...) are dropped; joiners and emoji tags stay because emoji need them. */
const HIDDEN_FORMAT = /(?!\u200c|\u200d|[\u{e0000}-\u{e007f}])\p{Cf}/gu;
/** Control characters, white space and the blank "filler" letters (Hangul fillers, Braille blank) all read as a space. */
const SPACE_LIKE = /[\p{Cc}\s\u115f\u1160\u3164\uffa0\u2800]+/gu;
/** Anything that can be seen: not a joiner or an emoji tag on its own. */
const VISIBLE = /(?!\u200c|\u200d|[\u{e0000}-\u{e007f}])[\s\S]/u;

/**
 * A name as it is kept: invisible format characters are removed, control characters, blank filler letters and runs of white
 * space become one space, the ends are trimmed, and it is cut to MAX_TAB_NAME whole characters (never half of an emoji).
 * Anything that is not text, or has nothing visible in it, gives "", which means no name.
 */
export function tabName(v: unknown): string {
  if (!str(v)) return "";
  const clean = v.replace(HIDDEN_FORMAT, "").replace(SPACE_LIKE, " ").trim();
  if (!VISIBLE.test(clean)) return "";
  const chars = Array.from(clean);
  return chars.length > MAX_TAB_NAME ? chars.slice(0, MAX_TAB_NAME).join("").trim() : clean;
}
