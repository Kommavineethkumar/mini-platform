// Which one of the team's shared items this Editor has open (`mini.shared`). Two features may name one for the tab in front: a text
// edited together (./together) goes before a file with comments (./comments), as Mini shows one at a time.
import type { SharedItem } from "@mini/sdk";
import { sharedApi } from "./comments/sharedFile";

const named: { together: SharedItem | null; comments: SharedItem | null } = { together: null, comments: null };
export function nameShared(what: keyof typeof named, item: SharedItem | null): void {
  named[what] = item;
  sharedApi()?.show(named.together ?? named.comments);
}
/** Tell Mini what this person just did to the shared item on show, for "What changed" (`mini.shared.did`): only once it is saved, and never a word of what is in it. */
export function didShared(what: keyof typeof named, words: string): void {
  if (!named[what] || (named.together ?? named.comments) !== named[what]) return;
  try { sharedApi()?.did?.(words); } catch { /* what they did is saved all the same */ }
}
