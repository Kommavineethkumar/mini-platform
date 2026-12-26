// The words of this person, read where they are kept, for the view that listens: what they taught Voice and the speech model's hint.
import type { Mini } from "@mini/sdk";
import { hintFor } from "@mini/sdk/dictation";
import { readFixes } from "../core/wordFixes";
import { ownFixesKey } from "../session/teamOf";
import { NOTHING, readTaught, wordsKeyBeside, type Taught } from "./lexicon";

/** What this person taught Voice, or nothing while it is not known whose it would be. */
export async function taughtBy(mini: Mini): Promise<Taught> {
  const at = ownFixesKey(mini);
  return at ? readTaught(await mini.kv.get(wordsKeyBeside(at))) : NOTHING;
}
/** How long the recording waits for the list: it is sent without a hint rather than late. */
const HINT_WAIT_MS = 400;
/** The person's own names and terms for the speech model, once they said that these may go with the recording. Never their team's, never a saved text. */
export async function speechHint(mini: Mini): Promise<string> {
  const read = async () => {
    const at = ownFixesKey(mini), taught = await taughtBy(mini);
    return at && taught.hint ? hintFor({ terms: taught.terms, fixes: readFixes(await mini.kv.get(at)) }) : "";
  };
  return Promise.race([read().catch(() => ""), new Promise<string>((r) => { setTimeout(() => r(""), HINT_WAIT_MS); })]);
}
