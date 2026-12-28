// Which fields of a made app hold a person of the team, by their name: where names are offered (teamNames.ts), and what a team's rule can
// put somebody's name in (madeRecords.ts). Pure.

/** The words in a field's name that say it holds a person who does or did something. */
const WHO: ReadonlySet<string> = new Set(["who", "by", "owner", "assignee", "assigned", "responsible", "lead", "reviewer", "approver", "reporter", "author", "teammate", "host"]);
export const saysWho = (field: string): boolean => field.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().split(/[^\p{L}\p{N}]+/u).some((w) => WHO.has(w));
