// Which fields of a made app hold a person of the team, by their name: where names are offered (teamNames.ts), and what a team's rule can
// put somebody's name in (madeRecords.ts). Pure.

import { saysWhose } from "@mini/types/recordLinks";

/** The words in a field's name that say it holds a person who does or did something. */
const WHO: ReadonlySet<string> = new Set(["who", "by", "owner", "assignee", "assigned", "responsible", "lead", "reviewer", "approver", "reporter", "author", "teammate", "host"]);
const split = (name: string): string => name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
/** In English by a word of it, in another language by the whole name: "responsable", "zuständig". */
export const saysWho = (field: string): boolean => split(field).split(/[^\p{L}\p{N}]+/u).some((w) => WHO.has(w)) || saysWhose(split(field));
