// Which one of the team's shared items this Editor has open (`mini.shared`). Two features may name one for the tab in front: a text
// edited together (./together) goes before a file with comments (./comments), as Mini shows one at a time.
import type { SharedItem } from "@mini/sdk";
import { sharedApi } from "./comments/sharedFile";

const named: { together: SharedItem | null; comments: SharedItem | null } = { together: null, comments: null };
export function nameShared(what: keyof typeof named, item: SharedItem | null): void {
  named[what] = item;
  sharedApi()?.show(named.together ?? named.comments);
}
