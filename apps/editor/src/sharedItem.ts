// Which one of the team's shared items this Editor has open (`mini.shared`). Three features may name one, and Mini shows
// one at a time: a change to look at (./looks) lies over the text, then a text edited together (./together), then a file with
// comments (./comments).
import type { SharedItem } from "@mini/sdk";
import { sharedApi } from "./comments/sharedFile";

const named: { looks: SharedItem | null; together: SharedItem | null; comments: SharedItem | null } = { looks: null, together: null, comments: null };
const front = (): SharedItem | null => named.looks ?? named.together ?? named.comments;
export function nameShared(what: keyof typeof named, item: SharedItem | null): void {
  named[what] = item;
  sharedApi()?.show(front());
}
/** Tell Mini what this person just did to the shared item on show, for "What changed" (`mini.shared.did`): only once it is saved, and never a word of what is in it. */
export function didShared(what: keyof typeof named, words: string): void {
  if (!named[what] || front() !== named[what]) return;
  try { sharedApi()?.did?.(words); } catch { /* what they did is saved all the same */ }
}
/** This person took back what they shared under `key`: Mini lets go of its name in what it keeps for the team (`mini.shared.gone`). */
export function goneShared(key: string): void {
  try { sharedApi()?.gone?.(key); } catch { /* it is no longer shared all the same */ }
}
