// What Files says about the things in other apps that point at a file: one short sentence after the words it already had. Pure.
import type { AppCount, AppUses } from "./client";

const counted = ({ appName, n, noun }: AppCount): string => noun ? `${n} ${n === 1 ? noun.one : noun.many}` : `${n} in ${appName}`;

/** "2 notes", "2 notes and 1 routine", "2 notes, 1 routine and 3 in Reader". */
export function countWords(apps: readonly AppCount[]): string {
  const said = apps.filter((a) => a.n > 0).map(counted);
  return said.length < 2 ? said[0] ?? "" : `${said.slice(0, -1).join(", ")} and ${said.at(-1)}`;
}
const one = (apps: readonly AppCount[]) => apps.reduce((n, a) => n + a.n, 0) === 1;

/** After a rename or a move, once the links followed. `many`: it was more than one file. "" when nothing pointed there. */
export function followedWords(apps: readonly AppCount[], many: boolean, back = false): string {
  const who = countWords(apps), verb = one(apps) ? "points" : "point", it = many ? "them" : "it";
  return who && (back ? `${who} ${verb} to ${it} again.` : `${who} still ${verb} to ${it}.`);
}

/** After something went to Trash: what is left without its file. */
export function leftWords(apps: readonly AppUses[], many: boolean): string {
  const counts = apps.map((a) => ({ appName: a.appName, n: a.total, noun: a.noun })), who = countWords(counts), it = many ? "them" : "it", s = one(counts) ? "s" : "";
  const hows = new Set(apps.flatMap((a) => a.uses.map((u) => u.how)));
  const does = hows.size > 1 || hows.has("names") ? `point${s} to ${it}` : hows.has("runs") ? `run${s} on ${it}` : `show${s} ${it}`;
  return who && `${who} still ${does}.`;
}

/** About files that an agent or another app moved, before the person says whether the links should follow. */
export function offerWords(apps: readonly AppCount[], files: number): string {
  const who = countWords(apps), a = files === 1;
  return who && `An agent or another app moved ${a ? "a file" : `${files} files`}. ${who} still ${one(apps) ? "names" : "name"} the old ${a ? "place" : "places"}.`;
}

/** `more` as another sentence after `words`, which may or may not end like one. */
export const withMore = (words: string, more: string): string => (more ? `${words}${/[.!?]$/.test(words) ? "" : "."} ${more}` : words);
