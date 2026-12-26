// An answer, or a surface the agent showed, saved as slides (`@mini/deck`): a PowerPoint file in the look of the team whose
// workspace this is. The part that writes the file is loaded when it is asked for.
import type { Block } from "@mini/deck/words";
import { toast, toastError } from "./common";
import type { Controller } from "./controller";

/** What an answer calls itself: its first line, when that is a heading. */
export function answerTitle(text: string): string | undefined {
  return /^\s*#{1,2}\s+(.+?)\s*#*\s*(?:\n|$)/.exec(text)?.[1]?.replace(/[*_`]/g, "").trim() || undefined;
}

/** Saves the deck and says how it went. */
export async function saveAsSlides(c: Pick<Controller, "mini">, title: string, words: string | readonly Block[]): Promise<void> {
  const name = await import("@mini/deck/save").then((m) => m.saveSlides({ title, words, team: c.mini.team })).catch(() => null);
  if (name) toast(c, `Saved as ${name}`);
  else toastError(c, "Could not save the slides here. Try again.");
}
