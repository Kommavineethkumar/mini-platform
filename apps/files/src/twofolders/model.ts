// Two folders side by side: what differs between them, and what a plan to make them match does. Pure.
import { contentHash, formatBytes } from "../core";
import { joinPath, parentPath } from "../policy";
import { fold } from "../tidy/plan";

export type Side = "left" | "right";
export const other = (side: Side): Side => (side === "left" ? "right" : "left");

export interface FileFacts { size: number; mtime: number | null }
/** How the two sides of one file stand to each other. `differs`: not the same, and which is newer can't be said. */
export type DiffState = "onlyLeft" | "onlyRight" | "newerLeft" | "newerRight" | "differs" | "same";
/** `time`: both changed at the same moment. `kind`: a file here, a folder there. `unread`: too much to read all of it. */
export type DiffWhy = "time" | "kind" | "unread";
export interface DiffItem {
  /** From the compared folder on, as it is or would be named on the left. */
  path: string;
  /** Only when the right side writes it another way, "photo.jpg" for "Photo.JPG". */
  rightPath?: string;
  /** A folder is an item only when it is empty and the other side has none. */
  kind: "file" | "dir";
  state: DiffState;
  left?: FileFacts;
  right?: FileFacts;
  why?: DiffWhy;
}
export interface Compared { left: string; right: string; items: DiffItem[]; /** Not looked at: links, Git's own store, installed code, protected files. */ leftOut: number; text: string }

export interface Looked { folders: ReadonlySet<string>; files: ReadonlyMap<string, FileFacts> }

const byPath = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
export const inPathOrder = <T extends { path: string }>(items: T[]): T[] => items.sort((a, b) => byPath.compare(a.path, b.path) || (a.path < b.path ? -1 : 1));

/** Which of two different files is newer. */
export function newer(left: FileFacts, right: FileFacts): Pick<DiffItem, "state" | "why"> {
  if (left.mtime === null || right.mtime === null || left.mtime === right.mtime) return { state: "differs", why: "time" };
  return { state: left.mtime > right.mtime ? "newerLeft" : "newerRight" };
}

/** Where an item is, or would be, on one side: from the compared folder on. */
export const pathOn = (item: Pick<DiffItem, "path" | "rightPath">, side: Side): string => side === "right" ? item.rightPath ?? item.path : item.path;

/**
 * The name each thing has on the other side. A disk may take names that differ only in capitals or in how an accent is written as one, so
 * those are one thing here too, unless more than one could be meant. What the other side has not got would stand in the folder that is
 * there, however that is written.
 */
function names(left: Looked, right: Looked): Record<Side, (path: string) => string> {
  const inside = (look: Looked) => {
    const by = new Map<string, string[]>();
    for (const path of [...look.folders, ...look.files.keys()]) { const at = parentPath(path), name = path.slice(at ? at.length + 1 : 0), held = by.get(at); if (held) held.push(name); else by.set(at, [name]); }
    return by;
  };
  const a = inside(left), b = inside(right), toRight = new Map([["", ""]]), toLeft = new Map([["", ""]]), todo: [string, string][] = [["", ""]];
  const alone = (mine: readonly string[], theirs: ReadonlySet<string>) => {
    const by = new Map<string, string | undefined>();
    for (const name of mine) if (!theirs.has(name)) { const key = fold(name); by.set(key, by.has(key) ? undefined : name); }
    return by;
  };
  for (let two = todo.pop(); two; two = todo.pop()) {
    const [l, r] = two, here = a.get(l) ?? [], there = b.get(r) ?? [], theirs = new Set(there), odd = alone(here, theirs), oddThere = alone(there, new Set(here));
    for (const name of here) {
      const twin = theirs.has(name) ? name : odd.get(fold(name)) ? oddThere.get(fold(name)) : undefined;
      if (twin === undefined) continue;
      const pair: [string, string] = [joinPath(l, name), joinPath(r, twin)];
      toRight.set(pair[0], pair[1]); toLeft.set(pair[1], pair[0]); todo.push(pair);
    }
  }
  const by = (map: Map<string, string>) => function find(path: string): string { return map.get(path) ?? joinPath(find(parentPath(path)), path.slice(path.lastIndexOf("/") + 1)); };
  return { left: by(toLeft), right: by(toRight) };
}

/** Everything on either side, once. `unsure`: the same size with another time, so only their bytes can tell. */
export function pairUp(left: Looked, right: Looked): { items: DiffItem[]; unsure: DiffItem[] } {
  const items: DiffItem[] = [], unsure: DiffItem[] = [], on = names(left, right);
  const of = (path: string, rightPath: string) => ({ path, ...(rightPath === path ? {} : { rightPath }) });
  // A file on one side and a folder on the other: said once, and what the folder holds is left out with it. By their names on the left.
  const clash = new Set([...left.files.keys()].filter((path) => right.folders.has(on.right(path))).concat([...right.files.keys()].map(on.left).filter((path) => left.folders.has(path))));
  const inClash = (path: string) => { if (clash.size) for (let at = path; at; at = parentPath(at)) if (clash.has(at)) return true; return false; };
  for (const path of clash) items.push({ ...of(path, on.right(path)), kind: "file", state: "differs", why: "kind", left: left.files.get(path), right: right.files.get(on.right(path)) });
  for (const [path, a] of left.files) {
    if (inClash(path)) continue;
    const to = on.right(path), b = right.files.get(to), item = { ...of(path, to), kind: "file" as const, left: a };
    if (!b) items.push({ ...item, state: "onlyLeft" });
    else if (a.size !== b.size) items.push({ ...item, right: b, ...newer(a, b) });
    else if (a.size === 0 || (a.mtime !== null && a.mtime === b.mtime)) items.push({ ...item, right: b, state: "same" });
    else unsure.push({ ...item, right: b, ...newer(a, b) });
  }
  for (const [to, b] of right.files) { const path = on.left(to); if (!left.files.has(path) && !inClash(path)) items.push({ ...of(path, to), kind: "file", state: "onlyRight", right: b }); }
  const empty = (here: Looked, there: Looked, side: Side) => {
    const used = new Set<string>();
    for (const path of [...here.files.keys(), ...here.folders]) for (let at = path.lastIndexOf("/"); at > 0; at = path.lastIndexOf("/", at - 1)) used.add(path.slice(0, at));
    for (const path of here.folders) {
      const far = on[other(side)](path), at = side === "left" ? of(path, far) : of(far, path);
      if (!used.has(path) && !there.folders.has(far) && !inClash(at.path)) items.push({ ...at, kind: "dir", state: side === "left" ? "onlyLeft" : "onlyRight" });
    }
  };
  empty(left, right, "left"); empty(right, left, "right");
  return { items, unsure };
}

/** The filters over the list, in the order they stand. A filter with nothing in it is not shown. */
export const FILTERS = ["all", "onlyLeft", "onlyRight", "newerLeft", "newerRight", "differs", "same"] as const;
export type DiffFilter = (typeof FILTERS)[number];
export const FILTER_WORDS: Record<DiffFilter, string> = { all: "Differences", onlyLeft: "Only left", onlyRight: "Only right", newerLeft: "Newer left", newerRight: "Newer right", differs: "Different", same: "The same" };

export function countStates(items: readonly DiffItem[]): Record<DiffFilter, number> {
  const n = { all: 0, onlyLeft: 0, onlyRight: 0, newerLeft: 0, newerRight: 0, differs: 0, same: 0 };
  for (const { state } of items) { n[state]++; if (state !== "same") n.all++; }
  return n;
}
export const filterItems = (items: readonly DiffItem[], filter: DiffFilter): DiffItem[] => items.filter((item) => filter === "all" ? item.state !== "same" : item.state === filter);

/** What one side of an item says about itself. */
export function sideWord(item: DiffItem, side: Side): string {
  switch (item.state) {
    case "same": return "Same";
    case "differs": return item.why === "kind" ? (item[side] ? "A file here" : "A folder here") : "Different";
    case "onlyLeft": case "onlyRight": return (item.state === "onlyLeft") === (side === "left") ? "Only here" : "";
    default: return (item.state === "newerLeft") === (side === "left") ? "Newer" : "Older";
  }
}
export const WHY_WORDS: Record<DiffWhy, string> = {
  time: "They differ, and both changed at the same time.", kind: "A file on one side and a folder on the other.", unread: "The same size, but too much to read all of it, so Files can't say if they are the same.",
};

/** "3 only left, 2 newer right and 14 the same". */
export function comparedWords(items: readonly DiffItem[], leftOut: number): string {
  const n = countStates(items);
  if (!items.length) return "Both folders are empty.";
  if (!n.all) return `Everything is the same: ${n.same.toLocaleString("en-US")} ${n.same === 1 ? "file" : "files"}.${leftOut ? ` ${leftOut} not compared.` : ""}`;
  const parts = FILTERS.filter((f) => f !== "all" && n[f] > 0).map((f) => `${n[f].toLocaleString("en-US")} ${FILTER_WORDS[f].toLowerCase()}`);
  const last = parts.pop();
  return `${parts.length ? `${parts.join(", ")} and ` : ""}${last}.${leftOut ? ` ${leftOut} not compared.` : ""}`;
}

// ---- Make them match ----

/** Which way a plan goes. `both`: what is missing goes over each way, and the newer one of two wins. */
export type Direction = "both" | "toRight" | "toLeft";
export type Choice = "toRight" | "toLeft" | "trash" | "leave";
export type Choices = ReadonlyMap<string, Choice>;

/** What can be done with an item. `trash` only where one side has it. */
export function choicesFor(item: DiffItem): Choice[] {
  if (item.state === "same" || item.why === "kind") return ["leave"];
  if (item.state === "onlyLeft") return ["toRight", "leave", "trash"];
  if (item.state === "onlyRight") return ["toLeft", "leave", "trash"];
  return ["toLeft", "leave", "toRight"];
}

/** What a direction starts with. Nothing goes to Trash on its own account unless the person asked for that. */
export function startChoice(item: DiffItem, way: Direction, extras: boolean): Choice {
  if (item.state === "same" || item.why === "kind") return "leave";
  const { state } = item;
  if (way === "both") return state === "onlyLeft" || state === "newerLeft" ? "toRight" : state === "onlyRight" || state === "newerRight" ? "toLeft" : "leave";
  const source: DiffState = way === "toRight" ? "onlyLeft" : "onlyRight", extra: DiffState = way === "toRight" ? "onlyRight" : "onlyLeft";
  if (state === extra) return extras ? "trash" : "leave";
  // Same size and not read to the end: they may well be the same, so replacing one is the person's own choice.
  return state !== source && item.why === "unread" ? "leave" : way;
}
export const extrasOf = (items: readonly DiffItem[], way: Direction): number => way === "both" ? 0 : items.filter((item) => item.state === (way === "toRight" ? "onlyRight" : "onlyLeft")).length;
export const planOf = (items: readonly DiffItem[], way: Direction, extras: boolean, edits: Choices): Map<string, Choice> => new Map(items.filter((item) => item.state !== "same").map((item) => {
  const edit = edits.get(item.path);
  return [item.path, edit && choicesFor(item).includes(edit) ? edit : startChoice(item, way, extras)];
}));

export interface Step { kind: "copy" | "trash"; /** Workspace paths. */ from: string; to: string; side: Side; dir: boolean; size: number; replaces: boolean; /** What each was like when it was compared. */ state: string; over?: string }

/** One text for what a file is like now: the same one files.trash.v1 checks (`stateOf` in worker.ts). */
export const stateText = (file: FileFacts | undefined): string => contentHash(file ? `file:${file.size}:${file.mtime}` : "dir:");

/** The steps a plan comes to. `side` is the side that changes. */
export function stepsOf(items: readonly DiffItem[], plan: ReadonlyMap<string, Choice>, left: string, right: string): Step[] {
  const steps: Step[] = [];
  for (const item of items) {
    const choice = plan.get(item.path);
    if (!choice || choice === "leave") continue;
    const at = { left: joinPath(left, item.path), right: joinPath(right, pathOn(item, "right")) }, dir = item.kind === "dir";
    if (choice === "trash") {
      const side: Side = item.state === "onlyLeft" ? "left" : "right";
      steps.push({ kind: "trash", from: at[side], to: "", side, dir, size: item[side]?.size ?? 0, replaces: false, state: stateText(item[side]) });
      continue;
    }
    const side: Side = choice === "toRight" ? "right" : "left", source = other(side), old = item[side];
    steps.push({ kind: "copy", from: at[source], to: at[side], side, dir, size: item[source]?.size ?? 0, replaces: !!old, state: stateText(item[source]), ...(old ? { over: stateText(old) } : {}) });
  }
  return steps;
}

export interface PlanSum { copies: number; toLeft: number; toRight: number; replaced: number; trashed: number; bytes: number }
export function sumOf(steps: readonly Step[]): PlanSum {
  const sum: PlanSum = { copies: 0, toLeft: 0, toRight: 0, replaced: 0, trashed: 0, bytes: 0 };
  for (const step of steps) {
    if (step.kind === "trash") { sum.trashed++; continue; }
    sum.copies++; sum.bytes += step.size;
    if (step.side === "left") sum.toLeft++; else sum.toRight++;
    if (step.replaces) sum.replaced++;
  }
  return sum;
}
/** "24.0 MB to copy. 3 are replaced; the old ones go to Trash." */
export function sumWords(sum: PlanSum): string {
  if (!sum.copies && !sum.trashed) return "Nothing is chosen. Pick what to copy in the list.";
  return [
    sum.copies ? `${formatBytes(sum.bytes)} to copy.` : "",
    sum.replaced ? `${sum.replaced} ${sum.replaced === 1 ? "is replaced; the old one goes" : "are replaced; the old ones go"} to Trash.` : "",
    sum.trashed ? `${sum.trashed} ${sum.trashed === 1 ? "goes" : "go"} to Trash.` : "",
  ].filter(Boolean).join(" ");
}
export const itemsWord = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "item" : "items"}`;
export const goWords = (sum: PlanSum): string => sum.copies ? `Copy ${itemsWord(sum.copies)}` : sum.trashed ? `Move ${itemsWord(sum.trashed)} to Trash` : "Copy";

/** Why two folders can't be compared, or nothing. */
export function cannotCompare(left: string, right: string): string | undefined {
  if (left === right) return "Both sides show the same folder. Open another one on either side to compare.";
  const inside = (a: string, b: string) => !b || a.startsWith(`${b}/`);
  return inside(left, right) || inside(right, left) ? "One of these folders is inside the other, so they can't be compared." : undefined;
}
