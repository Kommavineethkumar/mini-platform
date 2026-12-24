// "Where a file is used" as Files' views use it (Labs, `labsUsedIn`): the apps are asked and told through Mini's dispatcher as
// Files (`actions.invoke`, manifest.json), each under its own rules, and never waiting for a person. With the switch off nothing
// is asked, told or said.
import { mini } from "@mini/sdk";
import type { FileMove } from "@mini/sdk/fileUses";
import { labSwitchOn } from "../labSwitch";
import { createUsesClient, type UsesClient } from "./client";
import { followedWords, leftWords, withMore } from "./words";

export const USED_KEY = "labsUsedIn";
/** How long the line that says a change happened waits for its last sentence. Slower than this it goes without; the links follow all the same. */
export const WORDS_MS = 1_500;

let client: UsesClient | undefined;
export const usesClient = (): UsesClient => (client ??= createUsesClient({
  catalog: () => mini.cap("actions.invoke", "list", {}),
  invoke: (action, input) => mini.invoke(action, input, { waitMs: 0 }),
}));

const heard = new Set<() => void>();
/** Hear when links have followed a move, so what is on screen can be asked for again. */
export const onFollowed = (fn: () => void): (() => void) => { heard.add(fn); return () => { heard.delete(fn); }; };

/** Files moved by the person, here: what points at them follows. The sentence about it, or nothing at all while the switch is off. `back`: an Undo. */
export function followMoves(moves: readonly FileMove[], back = false): Promise<string> | undefined {
  if (!moves.length || !labSwitchOn(USED_KEY)) return undefined;
  return usesClient().moved(moves).then((apps) => { for (const fn of heard) fn(); return followedWords(apps, moves.length > 1, back); });
}

/** Files that went to Trash: the sentence about what still points at them, or nothing at all while the switch is off. */
export const leftBehindBy = (paths: readonly string[]): Promise<string> | undefined =>
  paths.length && labSwitchOn(USED_KEY) ? usesClient().used(paths).then((apps) => leftWords(apps, paths.length > 1)) : undefined;

/** Say `words` now, or with the sentence `more` brings when it comes soon enough. */
export function sayWith(words: string, more: Promise<string> | undefined, say: (words: string) => void): void {
  if (!more) { say(words); return; }
  let said = false;
  const once = (extra: string) => { if (!said) { said = true; clearTimeout(timer); say(withMore(words, extra)); } };
  const timer = setTimeout(() => once(""), WORDS_MS);
  more.then(once, () => once(""));
}
