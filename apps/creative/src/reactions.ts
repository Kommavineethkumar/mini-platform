// Card reactions (Labs): a quick feeling about a card, apart from the vote. Idea from a marked.dev reference of
// reaction pills under a message (https://marked.dev/ref/56bf2a49-76b4-5abe-9d50-11decf2b9d01). What is Mini's own:
// the marks are the same five a live session's reactions use, so a session has one set of reactions, not two; a pill
// says who reacted when you point at it; and while the votes are hidden, so are other people's reactions (a heart can
// give a favourite away as surely as a count), until the votes are shown.
import { REACTION_NAME, type ReactionView } from "./model";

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
