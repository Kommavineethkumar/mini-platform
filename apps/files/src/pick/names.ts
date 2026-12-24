// Pick several files (Labs): the names a rename of many would give, and what is wrong with any of them. Pure.
import { parentPath, requireLeafName } from "../policy";

export type RenameWay = "replace" | "add" | "number" | "inside";
export type RenameRule =
  | { way: "replace"; find: string; to: string }
  | { way: "add"; text: string; where: "before" | "after" }
  | { way: "number"; name: string; from: number }
  /** A whole new name for each path (inside/), endings too; one with none keeps its own. */
  | { way: "inside"; names: ReadonlyMap<string, string> };

export interface PickedItem { path: string; name: string; kind: string }
export interface NamePlan extends PickedItem {
  next: string;
  /** The name does not change, so the item is left alone. */
  same: boolean;
  /** Why this name cannot be used, in words. */
  problem?: string;
}

/** A file's name and its ending (".md"), which a rename of many leaves alone. A folder has no ending. */
export function splitEnding(name: string, kind: string): [stem: string, ending: string] {
  const dot = kind === "dir" ? -1 : name.lastIndexOf(".");
  return dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
}

/** Two names a disk may treat as one: case and the way accents are stored do not count. */
const fold = (name: string) => name.normalize("NFC").toLowerCase();

/** Every item's new name by `rule`, in the order given (which is the order they are numbered in). */
export function newNames(items: readonly PickedItem[], rule: RenameRule): string[] {
  const start = rule.way === "number" && Number.isSafeInteger(rule.from) && rule.from >= 0 ? rule.from : 1;
  // "01" to "12", so a list by name keeps the count's order.
  const digits = String(start + items.length - 1).length;
  return items.map((item, index) => {
    const [stem, ending] = splitEnding(item.name, item.kind);
    if (rule.way === "inside") return rule.names.get(item.path) ?? item.name;
    if (rule.way === "replace") return rule.find ? stem.split(rule.find).join(rule.to) + ending : item.name;
    if (rule.way === "add") return rule.where === "before" ? rule.text + stem + ending : stem + rule.text + ending;
    const base = rule.name.trim();
    return base ? `${base} ${String(start + index).padStart(digits, "0")}${ending}` : item.name;
  });
}

const notAllowed = (next: string, ending: string): string | undefined => {
  if (!next.trim()) return "Leaves no name.";
  if (ending && !next.slice(0, -ending.length).trim()) return "Leaves no name before the ending.";
  if (next.startsWith(".")) return "Starts with a dot, so Files would hide it.";
  if (next !== next.trim()) return "Starts or ends with a space.";
  if (/[\\/]/.test(next)) return "A name cannot contain / or \\.";
  try { requireLeafName(next); return undefined; }
  catch (e) { return e instanceof Error ? e.message : "This name is not allowed."; }
};

/**
 * Each item with its new name and what is wrong with it. `inFolder` holds every name each folder has now (hidden ones
 * too), by folder path. A name another picked item gives up is free, except where the two would swap names.
 */
export function planNames(items: readonly PickedItem[], rule: RenameRule, inFolder: ReadonlyMap<string, readonly string[]>): NamePlan[] {
  const next = newNames(items, rule);
  const plans: NamePlan[] = items.map((item, i) => ({ ...item, next: next[i] ?? item.name, same: next[i] === item.name }));
  const key = (folder: string, name: string) => `${folder}/${fold(name)}`;
  const wanted = new Map<string, NamePlan[]>(), leaving = new Map<string, NamePlan>(), standing = new Map<string, string>();
  for (const plan of plans) {
    const folder = parentPath(plan.path), at = key(folder, plan.next);
    wanted.set(at, [...(wanted.get(at) ?? []), plan]);
    if (!plan.same) leaving.set(key(folder, plan.name), plan);
  }
  for (const [folder, names] of inFolder) for (const name of names) if (!leaving.has(key(folder, name))) standing.set(key(folder, name), name);
  for (const plan of plans) {
    if (plan.same) continue;
    const at = key(parentPath(plan.path), plan.next);
    const rival = wanted.get(at)?.find((other) => other !== plan);
    const bad = notAllowed(plan.next, splitEnding(plan.name, plan.kind)[1]);
    if (bad) plan.problem = bad;
    else if (rival) plan.problem = `Same new name as “${rival.name}”.`;
    else if (standing.has(at)) plan.problem = `“${standing.get(at)}” is already in this folder.`;
  }
  // Names that trade places cannot be given one at a time.
  const { stuck } = inOrder(plans.filter((plan) => !plan.same && !plan.problem));
  for (const plan of stuck) plan.problem = `“${plan.next}” is still in use while the names trade places.`;
  return plans;
}

/** The order to rename in, so that a name is given up before another item takes it; `stuck` holds items that trade names in a ring. */
export function inOrder<T extends Pick<NamePlan, "path" | "name" | "next">>(plans: readonly T[]): { order: T[]; stuck: T[] } {
  const at = (plan: T, name: string) => `${parentPath(plan.path)}/${fold(name)}`;
  const holding = new Map(plans.map((plan) => [at(plan, plan.name), plan]));
  const order: T[] = [];
  let left = [...plans];
  while (left.length) {
    const ready = left.filter((plan) => { const holder = holding.get(at(plan, plan.next)); return !holder || holder === plan; });
    if (!ready.length) return { order, stuck: left };
    for (const plan of ready) holding.delete(at(plan, plan.name));
    order.push(...ready);
    const gone = new Set(ready);
    left = left.filter((plan) => !gone.has(plan));
  }
  return { order, stuck: [] };
}

/** An item inside another picked folder goes with that folder, so it is not done a second time. */
export function topMost<T extends { path: string }>(items: readonly T[]): T[] {
  const paths = new Set(items.map((item) => item.path));
  return items.filter((item) => {
    for (let up = parentPath(item.path); up; up = parentPath(up)) if (paths.has(up)) return false;
    return true;
  });
}
