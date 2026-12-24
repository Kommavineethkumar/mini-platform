// A live round on the person's own paired phone (`mini.phone`): the card, its answers to press, and what whoever leads goes on with.
// Pure; RoundView.tsx shows it and does what is pressed. It says what the page says to this person and no more: the right answer only
// once everyone sees it, and never who chose what.
import { PAD_LABEL_MAX, PAD_LINE_MAX, type PhonePad, type PhonePadButton } from "@mini/types/phonePad";
import type { Question, Round } from "./round";

export type RoundPress = { choose: number } | "show" | "next";
/** What this person sees of the round now. */
export interface RoundSeen {
  round: Round;
  card: Question | undefined;
  pick: number | undefined;
  leads: boolean;
  /** They may only look. */
  looks: boolean;
  /** Who goes on, when it is somebody else. */
  starter: string;
  /** "3 of 4 had it.", or nothing. */
  had: string;
  /** "2 of 3 have chosen." */
  chosen: string;
}

const chars = (s: string) => [...s].length;
const flat = (s: string) => s.replace(/\s+/g, " ").trim();
const list = (...parts: string[]) => parts.filter(Boolean).join("\n\n");

export function roundPad({ round, card, pick, leads, looks, starter, had, chosen }: RoundSeen): PhonePad | null {
  if (round.over) return null;
  const title = `Live round: ${round.name}`, buttons: PhonePadButton[] = [];
  if (round.n < 0) {
    if (leads) buttons.push({ id: "next.0", label: "Start" });
    return { title, line: leads ? "Ready when you are" : `${starter} starts the round`, ...(buttons.length ? { buttons } : {}) };
  }
  if (!card) return null;
  const { n } = round, step = { at: n + 1, of: round.cards }, front = flat(card.front);
  // A card or an answer too long for its place is read in full above numbered buttons.
  const short = chars(front) <= PAD_LINE_MAX, fits = card.choices.every((c) => chars(flat(c)) <= PAD_LABEL_MAX);
  const line = short ? front : `Card ${n + 1}`, long = short ? "" : card.front;
  if (round.shown) {
    const right = card.choices[card.right] ?? "";
    if (leads) buttons.push({ id: `next.${n + 1}`, label: n + 1 < round.cards ? "Next card" : "Finish" });
    const how = pick === undefined ? "" : pick === card.right ? "You had it." : "Not this time.";
    return { title, step, line, notes: list(long, right, [how, had].filter(Boolean).join(" ")), ...(buttons.length ? { buttons } : {}) };
  }
  if (!looks) card.choices.forEach((c, i) => { buttons.push({ id: `pick.${n}.${i}`, label: fits ? flat(c) : String(i + 1), on: i === pick }); });
  if (leads) buttons.push({ id: `show.${n}`, label: "Show the answer" });
  const notes = list(long, fits && !looks ? "" : card.choices.map((c, i) => `${i + 1}. ${flat(c)}`).join("\n"), chosen);
  return { title, step, line, ...(notes ? { notes } : {}), ...(buttons.length ? { buttons } : {}) };
}

/** What a press means for the card on screen now. One for a card that has gone means nothing. */
export function roundPress(id: string, n: number): RoundPress | null {
  const [what, card, choice] = id.split(".");
  if (what === "next") return Number(card) === n + 1 ? "next" : null;
  if (Number(card) !== n) return null;
  return what === "show" ? "show" : what === "pick" ? { choose: Number(choice) } : null;
}
