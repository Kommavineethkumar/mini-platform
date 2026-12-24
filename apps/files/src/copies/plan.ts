// Clear out copies (Labs): what goes and what stays. Pure. One rule holds everywhere here: the file a set keeps is never among
// those that go, whatever is ticked, so a set always has a file left.
import { formatBytes } from "../core";
import type { Links } from "./links";
import { largest, linkedWords, rank, whyKeep, whyLargest, type About, type CopyFile } from "./which";

export interface CopySet {
  id: string;
  /** "same": every byte is equal. "alike": pictures that look the same and are saved differently. */
  kind: "same" | "alike";
  files: CopyFile[];
}
export interface Choice { keep: string; go: ReadonlySet<string> }
export type Choices = ReadonlyMap<string, Choice>;

/** The choice of a set, put right if it does not fit: the kept file is one of the set, and it does not go. */
export function choiceOf(set: CopySet, choices: Choices): Choice {
  const said = choices.get(set.id), first = set.files[0]?.path ?? "";
  const keep = said && set.files.some((file) => file.path === said.keep) ? said.keep : first;
  return { keep, go: new Set(set.files.map((file) => file.path).filter((path) => path !== keep && !!said?.go.has(path))) };
}
export const goingOf = (sets: readonly CopySet[], choices: Choices): Set<string> => new Set(sets.flatMap((set) => [...choiceOf(set, choices).go]));

/** The texts that stay and point to `path`. A link in a file that goes too counts for nothing. */
export const linkedBy = (path: string, links: Links, going: ReadonlySet<string>): readonly string[] => (links.get(path) ?? []).filter((doc) => !going.has(doc));

const ROUNDS = 5;
/**
 * The first choice for every set. A copied folder brings copies of its notes too, and what those link to must not count, so the
 * sets are gone over again until the notes that go are settled. Then nothing a staying text points to goes, however that turned out.
 */
export function planSame(sets: readonly CopySet[], links: Links, root: string, tick = true): Map<string, Choice> {
  const none: About = { root, linkedFrom: () => [] };
  const choose = (about: About) => new Map(sets.map((set): [string, Choice] => {
    const keep = rank(set.files, about)[0]?.path ?? "";
    return [set.id, { keep, go: new Set(set.files.map((file) => file.path).filter((path) => path !== keep && !about.linkedFrom(path).length)) }];
  }));
  let choices = choose(none), going = goingOf(sets, choices);
  for (let round = 0; links.size && round < ROUNDS; round++) {
    const before = going;
    choices = choose({ root, linkedFrom: (path) => linkedBy(path, links, before) });
    going = goingOf(sets, choices);
    if (going.size === before.size && [...going].every((path) => before.has(path))) break;
  }
  for (let settled = false; !settled;) {
    settled = true;
    for (const [id, choice] of choices) {
      const go = [...choice.go].filter((path) => !linkedBy(path, links, going).length);
      if (go.length < choice.go.size) { choices.set(id, { ...choice, go: new Set(go) }); going = goingOf(sets, choices); settled = false; }
    }
  }
  return tick ? choices : new Map([...choices].map(([id, { keep }]) => [id, { keep, go: new Set<string>() }]));
}
/** Look-alikes: the largest stays, and nothing goes until the person says so. */
export const planAlike = (set: CopySet, links: Links, root: string): Choice =>
  ({ keep: largest(set.files, { root, linkedFrom: (path) => links.get(path) ?? [] })[0]?.path ?? "", go: new Set() });

/** Tick or untick one file. The kept one cannot be ticked. */
export function setGoes(set: CopySet, choice: Choice, path: string, goes: boolean): Choice {
  const go = new Set(choice.go);
  if (goes && path !== choice.keep && set.files.some((file) => file.path === path)) go.add(path); else go.delete(path);
  return { ...choice, go };
}
/** Keep this one instead: the two trade places, so the file that was kept goes only if this one was going. */
export function keepInstead(set: CopySet, choice: Choice, path: string): Choice {
  if (path === choice.keep || !set.files.some((file) => file.path === path)) return choice;
  const go = new Set(choice.go);
  if (go.delete(path)) go.add(choice.keep);
  return { keep: path, go };
}
/** Leave the whole set as it is. */
export const skipSet = (choice: Choice): Choice => ({ ...choice, go: new Set() });
/** Everything but the kept one and what a staying text points to. */
export const tickSet = (set: CopySet, choice: Choice, linked: (path: string) => boolean): Choice =>
  ({ ...choice, go: new Set(set.files.map((file) => file.path).filter((path) => path !== choice.keep && !linked(path))) });

/**
 * A picture that has exact copies stands in a look-alike set once, as whichever of them stays. There it is held: it is cleared
 * with its own set, never from here.
 */
export interface Seen { file: CopyFile; key: string; held: boolean }
export function seenAs(alike: CopySet, same: readonly CopySet[], choices: Choices): Seen[] {
  return alike.files.map((file) => {
    const own = same.find((set) => set.files.some((other) => other.path === file.path));
    if (!own) return { file, key: file.path, held: false };
    const { keep } = choiceOf(own, choices), now = own.files.find((other) => other.path === keep) ?? file;
    return { file: { ...now, w: file.w, h: file.h }, key: file.path, held: true };
  });
}

/** What the job is told about one set: every file as the scan saw it, and whether it goes. */
export interface ClearSet { files: (CopyFile & { goes: boolean })[] }
export function clearSets(same: readonly CopySet[], alike: readonly CopySet[], choices: Choices): ClearSet[] {
  const out: ClearSet[] = [];
  for (const set of same) { const { go } = choiceOf(set, choices); if (go.size) out.push({ files: set.files.map((file) => ({ ...file, goes: go.has(file.path) })) }); }
  for (const set of alike) {
    const { go } = choiceOf(set, choices), files = seenAs(set, same, choices).map(({ file, key, held }) => ({ ...file, goes: !held && go.has(key) }));
    if (files.some((file) => file.goes)) out.push({ files });
  }
  return out;
}
export const freedBy = (sets: readonly ClearSet[]) => {
  const files = sets.flatMap((set) => set.files.filter((file) => file.goes));
  return { count: files.length, bytes: files.reduce((n, file) => n + file.size, 0) };
};

export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
/** The main button. A look-alike is not a copy to every eye, so with one of those chosen they are "pictures" or "files". */
export function clearWords(count: number, alike: number): string {
  if (!count) return "Move copies to Trash";
  return `Move ${alike === 0 ? plural(count, "copy", "copies") : alike === count ? plural(count, "picture") : plural(count, "file")} to Trash`;
}
export const freedWords = (bytes: number) => bytes ? `${formatBytes(bytes)} comes free when you empty Trash.` : "";

/** What is said beside a file: why it stays, or what would break. */
export interface Said { text: string; warn?: boolean }
export function saidOf(set: CopySet, file: CopyFile, choice: Choice, first: Choice | undefined, links: Links, going: ReadonlySet<string>, root: string): Said | undefined {
  const docs = linkedBy(file.path, links, going);
  if (file.path === choice.keep) {
    if (docs.length) return { text: linkedWords(docs) };
    if (first && first.keep !== choice.keep) return { text: "You chose this one" };
    return { text: set.kind === "alike" ? whyLargest(file, set.files) : whyKeep(file, set.files, { root, linkedFrom: (path) => linkedBy(path, links, going) }) };
  }
  if (!docs.length) return undefined;
  return choice.go.has(file.path) ? { text: `${linkedWords(docs)}, which would lose it`, warn: true } : { text: `${linkedWords(docs)}, so it stays too` };
}
