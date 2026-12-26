// A card about a part (Trail, Labs: Creative `labsTrail`; docs/design/trail.md "A card about a part"). In a review session's
// sketch of the Builder app (ScreenPeek.tsx), each part can be pressed to start a card about it. The card keeps which part, as
// the app's own words only (`about: { k, t }` on the card, model.ts), shows it as a small chip, and comes home to Builder with
// that part (`part` on its note, feedbackLink.ts), so "Change this" can say "On “Save”: …". Nothing about people is in it.
//
// The pure part: where such a card goes, how it reads, and how many cards are about each part.
import { isCardAbout, LANES, validItem, type Card, type CardAbout, type Item, type Kind, type Lane, type ScreenWords } from "./model";

/** What each kind of part is, for people (the sketch shows it by its look). */
export const PART_WORD: Record<ScreenWords[number]["k"], string> = { heading: "Heading", button: "Button", field: "Field" };

/** A press on a part: the part, and a new number on each press, so pressing the same part again brings the person back. */
export interface AboutAsk { about: CardAbout; n: number }

/** The lane a card about a part starts in: a review's "To change" (feedback on a part is what to change); else the first. */
const ABOUT_LANE: Partial<Record<Kind, string>> = { review: "change" };
export function aboutLane(kind: Kind, lanes: readonly Lane[] = LANES[kind]): string {
  return (lanes.find((l) => l.id === ABOUT_LANE[kind]) ?? lanes[0])?.id ?? "";
}

/** A part as a card keeps it: its kind and its words, nothing else, or null when it cannot be kept. */
export function aboutOf(part: { k: unknown; t: unknown }): CardAbout | null {
  const a = { k: part.k, t: part.t };
  return isCardAbout(a) ? a : null;
}

/** The chip's words: "Button “Save”". */
export const aboutWords = (a: CardAbout): string => `${PART_WORD[a.k]} “${a.t}”`;
/** The chip, read in full: "About: Button “Save”". */
export const aboutText = (a: CardAbout): string => `About: ${aboutWords(a)}`;
/** The press on a part in the sketch, said in words: "Write a card about the button “Save”". */
export const writeAboutLabel = (a: CardAbout): string => `Write a card about the ${PART_WORD[a.k].toLowerCase()} “${a.t}”`;
/** The lane's add field while it holds a part: "Add a change, about the button “Save”". */
export const aboutFieldLabel = (add: string, a: CardAbout): string => `${add}, about the ${PART_WORD[a.k].toLowerCase()} “${a.t}”`;

/** One key per part: its kind and its words. Two parts with the same kind and words are one part to a card. */
export const aboutKey = (a: CardAbout): string => `${a.k}:${a.t}`;

/**
 * How many cards in the session are about each part, by `aboutKey`. Every card in a session is seen by everyone in it (a
 * veil hides votes, never cards), so this counts every valid card; it counts cards, never votes or people.
 */
export function aboutCounts(entries: Iterable<{ id: string; value: unknown }>): Map<string, number> {
  const out = new Map<string, number>();
  for (const e of entries) {
    const v = e.value as Item | undefined;
    const about = v?.t === "card" ? (v as Card).about : undefined;
    if (!about || validItem(e.id, v) !== null) continue;
    const k = aboutKey(about);
    out.set(k, (out.get(k) ?? 0) + 1);
  }
  return out;
}

/** The badge's words: "2 cards about this". */
export const aboutCountText = (n: number): string => (n === 1 ? "1 card about this" : `${n} cards about this`);
