// Where an event is held. It is kept as an imported calendar file keeps it: the first line of the notes, "Where: Room 4", so nothing new is
// stored, an older Schedule shows it as it always did, and it goes along wherever the notes do. The form has a field for it. Pure.
import { isJoinLink } from "./model";

export const PLACE_MAX = 200;
const FIRST = /^Where: ([^\n]{1,200})(?:\n+|$)/;
const oneLine = (s: string): string => s.replace(/\s+/g, " ").trim();

/** An event's notes as the form shows them: the place, and the rest. */
export function splitPlace(notes: string | undefined): { place: string; notes: string } {
  const m = FIRST.exec(notes ?? "");
  return m?.[1] ? { place: m[1].trim(), notes: (notes ?? "").slice(m[0].length) } : { place: "", notes: notes ?? "" };
}
/** And as they are stored. */
export function joinPlace(place: string | undefined, notes: string): string {
  const where = oneLine(place ?? "").slice(0, PLACE_MAX);
  return where ? `Where: ${where}${notes ? `\n${notes}` : ""}` : notes;
}
export const placeOf = (notes: string | undefined): string => splitPlace(notes).place;

// ------------------------------------------------------------------ in what was sent

const LABELLED = /^(?:where|place|location|venue|address|room)\s*:\s*(\S.*)$/i;
const ROOM = /^room\s*:/i;
/** "12 Oak Street, Leeds", "221B Baker St": a line that is an address and little else, written as one, with capitals. */
const STREET = /^(?:[Aa]t\s+)?(?!\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec))\d{1,5}[A-Za-z]?,?\s+(?:(?:\p{Lu}[\p{L}.'’-]*|\d{1,3}(?:st|nd|rd|th))\s+){1,4}(?:Street|St|Avenue|Ave|Road|Rd|Lane|Ln|Drive|Dr|Square|Sq|Boulevard|Blvd|Court|Ct|Place|Pl|Way|Terrace|Close|Crescent|Quay|Row|Mews)\b\.?(?:\s*,?\s.{0,60})?$/u;
/** What stands round a link that is only there to be joined: "Join Zoom Meeting:", "Video call link:". */
const JOIN_WORDS = /^(?:please\s+)?(?:(?:join|open|click|dial|connect)\b[^.,!?\d]{0,40}|(?:(?:google|microsoft|ms|zoom|video|meeting|call|online|conference)\s+)*(?:meet|teams|zoom|webex|call|link|url|meeting|video|where|location|conference)(?:\s+(?:link|url|call|meeting|here))?)?\s*[:–—-]?\s*$/i;
const ADDRESS = /<?(https:\/\/[^\s<>"'`)\]]+)>?/i;
const JOINS = /\b(?:join|meeting link|video (?:call|link)|call link|dial[- ]in)\b/i;

export interface Whereabouts { place: string; link: string; /** The words without the lines that only said these. */ rest: string }

/**
 * The place and the link to join that the lines of `text` name, and what is left of it. A line goes only when all it says is in a field
 * now; a phone number or a passcode beside a link stays. `isCall`: an address of a site people hold calls on. `bare`: a line without its marks.
 */
export function whereabouts(text: string, o: { isCall: (url: string) => boolean; bare: (line: string) => string }): Whereabouts {
  const lines = text.split("\n"), gone = new Set<number>();
  let place = "", link = "", linkAt = -1;
  const linkOf = (words: string): string => ADDRESS.exec(words)?.[1]?.replace(/[.,;:!?]+$/, "") ?? "";
  for (const [i, raw] of lines.entries()) {
    const words = o.bare(raw.slice(0, 2000)), url = linkOf(words);
    if (!link && url && isJoinLink(url) && (o.isCall(url) || JOINS.test(words.replace(url, "")))) { link = url; linkAt = i; }
    if (place || url) continue;
    const said = LABELLED.exec(words)?.[1], found = said ? (ROOM.test(words) ? words.replace(/\s*:\s*/, " ") : said) : STREET.test(words) ? words.replace(/^at\s+/i, "") : "";
    if (found && oneLine(found).length <= PLACE_MAX && !/^(?:tbd|tbc|online|remote|zoom|teams|google meet)\.?$/i.test(found)) { place = oneLine(found); gone.add(i); }
  }
  if (linkAt >= 0 && JOIN_WORDS.test(o.bare(lines[linkAt] ?? "").replace(ADDRESS, "").trim())) {
    gone.add(linkAt);
    // "Join Zoom Meeting" on the line over its address.
    const over = o.bare(lines[linkAt - 1] ?? "");
    if (linkAt > 0 && over && /\b(?:join|link|zoom|meet|teams)\b/i.test(over) && JOIN_WORDS.test(over)) gone.add(linkAt - 1);
  }
  return { place, link, rest: gone.size ? lines.filter((_, i) => !gone.has(i)).join("\n") : text };
}
