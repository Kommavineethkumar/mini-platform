// The asks to look that are still open (askLook.ts), as the recap and its copy say them, in one line:
// "Still waiting for a look: Ben at “Little Harbour…”, Cy at this session". People asked about the same thing are named together.
import { namesText, WHOLE, type Looks } from "./askLook";
import { oneLine } from "./model";

/** The most things named; the board has them all. */
export const RECAP_LOOKS = 6;
const ABOUT_CHARS = 40;

/** Null when none is open. `me`: on this person's own screen, where they read "you"; left out in what is copied. */
export function stillLooking(l: Looks, cardText: (card: string) => string | undefined, me?: string): string | null {
  const said = [...l.on].sort(([a], [b]) => Number(a === WHOLE) - Number(b === WHOLE)).flatMap(([card, list]) => {
    const names = list.filter((v) => !v.value.answer).map((v) => (v.value.to.id === me ? "you" : v.value.to.name));
    const words = card === WHOLE ? "" : oneLine(cardText(card) ?? "", ABOUT_CHARS);
    return names.length ? [`${namesText(names)} at ${card === WHOLE ? "this session" : words ? `“${words}”` : "a card"}`] : [];
  });
  if (said.length === 0) return null;
  const more = said.length - RECAP_LOOKS;
  return `Still waiting for a look: ${said.slice(0, RECAP_LOOKS).join(", ")}${more > 0 ? `, and ${more} more` : ""}`;
}
