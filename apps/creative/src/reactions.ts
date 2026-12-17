// Card reactions (Labs): a quick feeling about a card, apart from the vote. Idea from a marked.dev reference of
// reaction pills under a message (https://marked.dev/ref/56bf2a49-76b4-5abe-9d50-11decf2b9d01). What is Mini's own:
// the marks are the same five a live session's reactions use, so a session has one set of reactions, not two; a pill
// says who reacted when you point at it; and while the votes are hidden, so are other people's reactions (a heart can
// give a favourite away as surely as a count), until the votes are shown.
import { REACTION_NAME, REACTIONS, type ReactionKind, type ReactionView } from "./model";

/** Creative's own Labs switch, in its manifest (default off). */
export const REACTIONS_SETTING = "labsReactions";
/** The lab is on only when the setting is exactly `true`. */
export function reactionsLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[REACTIONS_SETTING] === true;
}

/** The React button's name, before the card's first words ("React to Try a shorter standup"). */
export const REACT_LABEL = "React to";
/** How wide the row of reactions opens. */
export const REACT_WIDTH = 216;

/** What pointing at a pill says: who reacted ("Agree: Asha, Ben and you"). */
export function reactWho(r: ReactionView, me: string, veiled = false): string {
  if (veiled) return `${REACTION_NAME[r.kind]}: you. Other reactions are hidden until the votes are shown`;
  const who = r.people.filter((p) => p.id !== me).map((p) => p.name);
  if (r.mine) who.push("you");
  const list = who.length <= 1 ? (who[0] ?? "") : `${who.slice(0, -1).join(", ")} and ${who[who.length - 1]}`;
  return `${REACTION_NAME[r.kind]}: ${list}`;
}

/**
 * What the recap calls the card with the most of each reaction. Plain words, one per mark, so the recap reads as a few
 * small awards and not as a second vote count.
 */
export const AWARD_TITLE: Record<ReactionKind, string> = {
  agree: "Most agreed with",
  applause: "Most applause",
  love: "Most loved",
  laugh: "Most laughs",
  unsure: "Most doubts",
};

/** One award: the card that drew the most of one reaction, and how many people gave it. */
export interface Award { kind: ReactionKind; card: string; text: string; count: number }

/**
 * Each reaction's clear favourite, in the order the marks are offered. A reaction only names a card when one card has
 * strictly more of it than any other, so a tie or a lone reaction on every card names nobody; a card can win more than
 * one. `textOf` gives a card's words, or nothing for a card no longer on the board.
 */
export function awardsOf(reacts: ReadonlyMap<string, readonly ReactionView[]>, textOf: (card: string) => string | undefined): Award[] {
  const out: Award[] = [];
  for (const kind of REACTIONS) {
    let best: { card: string; count: number } | null = null;
    let tied = false;
    for (const [card, views] of reacts) {
      const n = views.find((r) => r.kind === kind)?.count ?? 0;
      if (n === 0 || textOf(card) === undefined) continue;
      if (!best || n > best.count) { best = { card, count: n }; tied = false; }
      else if (n === best.count) tied = true;
    }
    if (best && !tied) out.push({ kind, card: best.card, text: textOf(best.card) ?? "", count: best.count });
  }
  return out;
}

/** "4 people" or "1 person", for an award. */
export const peopleCount = (n: number): string => (n === 1 ? "1 person" : `${n} people`);

/** The awards as the copied summary gives them: a Reactions section after the lanes, or nothing when there are none. */
export function awardsText(awards: readonly Award[]): string {
  if (awards.length === 0) return "";
  const lines = awards.map((a) => `- ${AWARD_TITLE[a.kind]}: ${a.text.replace(/\s+/g, " ").trim()} (${peopleCount(a.count)})`);
  return `\n## Reactions\n\n${lines.join("\n")}\n`;
}
