// Collections (Labs): a collection that fills itself. What can be chosen is what "Find a file" knows (finder/), a folder to look in, and
// a mark (flags/). The same rules are read by the page and by the worker, so the agent is told what the person sees. Pure.
import { nameOf, type Mark, type MarkId, type Names } from "../flags/model";
import type { Clock } from "../finder/dates";
import { noFilters, queryOf, summaryOf, type Asked } from "../finder/kept";
import { fitsFilters, isUnder, missingWords, rootLengthOf, type FileFact } from "../finder/model";

export interface Rules extends Asked {
  /** The folder it looks in, and in the ones inside it. Empty: everywhere here. */
  root: string;
  mark?: MarkId | "any";
}
export const NO_RULES: Rules = { text: "", kinds: [], root: "" };
/** A folder alone is enough: everything in it. */
export const nothingChosen = (r: Rules): boolean => noFilters(r) && !r.mark && !r.root;

export type Marks = ReadonlyMap<string, Pick<Mark, "mark">>;
/** The files that fit, in the order they were found. Words are looked for in names and folders, never inside a file. */
export function matching(files: Iterable<FileFact>, rules: Rules, clock: Clock, marks: Marks): FileFact[] {
  if (nothingChosen(rules)) return [];
  const query = queryOf(rules, clock), length = rootLengthOf(rules.root), out: FileFact[] = [];
  for (const file of files) {
    if (!isUnder(file.path, rules.root)) continue;
    if (rules.mark) { const has = marks.get(file.path)?.mark; if (!has || (rules.mark !== "any" && has !== rules.mark)) continue; }
    if (fitsFilters(file, query, length) && !missingWords(file, query.words, length).length) out.push(file);
  }
  return out;
}

const leaf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
/** "Pictures, this month, in Holiday, marked To pay" */
export function rulesWords(rules: Rules, clock: Clock, names: Names = {}): string {
  const said = [summaryOf(rules, clock), rules.mark ? rules.mark === "any" ? "marked" : `marked ${nameOf(rules.mark, names)}` : "", rules.root ? `in ${leaf(rules.root)}` : ""].filter(Boolean).join(", ");
  return said ? said.charAt(0).toUpperCase() + said.slice(1) : "Nothing chosen yet";
}
