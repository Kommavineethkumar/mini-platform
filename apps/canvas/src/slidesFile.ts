// The frames of a board as a PowerPoint file: the slides (exportSlides.ts), the writer of the file and a team's look. It is fetched when
// slides are first asked for (exportImage.ts), as none of it is needed to open a board.
import { PPTX_TYPE, pptx, type Deck } from "@mini/deck";
import { lookOfTeam } from "@mini/deck/look";
import type { TeamLook } from "@mini/types";

export { slideDeck } from "./exportSlides";

export async function deckFile(deck: Deck, team?: TeamLook | null): Promise<Blob> {
  const look = await lookOfTeam(team);
  return new Blob([pptx(look ? { ...deck, look } : deck)], { type: PPTX_TYPE });
}
