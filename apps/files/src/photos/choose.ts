// Go through photos (Labs): what the person said of each photo, taking it back, and going on another day. Nothing here touches a file.
// Pure: every step answers a new state.
import type { Photo } from "./photo";
import type { Unit } from "./moments";

export type Choice = "keep" | "leave" | "unsure";
/** With the choice, the file as it was then: one that changed since is asked about again. */
export interface Said { choice: Choice; size: number; mtime: number }
type Step = { at: string; before: ReadonlyMap<string, Said | undefined>; apart?: ReadonlySet<string> };
export interface Choosing {
  /** By path. A file that is away for now (moved, in Trash) keeps its choice, so an Undo brings that back too. */
  said: ReadonlyMap<string, Said>;
  /** Shots the person took out of their stack. */
  apart: ReadonlySet<string>;
  steps: readonly Step[];
}
export const NOTHING: Choosing = { said: new Map(), apart: new Set(), steps: [] };
const MOST_STEPS = 500;

/** Say something of one photo or of several at once, which one step takes back. `at` names the unit it was said of. */
export function say(state: Choosing, at: string, choices: readonly (readonly [Photo, Choice])[]): Choosing {
  const said = new Map(state.said), before = new Map<string, Said | undefined>();
  for (const [photo, choice] of choices) { before.set(photo.path, said.get(photo.path)); said.set(photo.path, { choice, size: photo.size, mtime: photo.mtime }); }
  return { ...state, said, steps: [...state.steps, { at, before }].slice(-MOST_STEPS) };
}
/** Show the shots of a stack one by one from now on. */
export function takeApart(state: Choosing, unit: Unit): Choosing {
  return { ...state, apart: new Set([...state.apart, ...unit.shots.map((shot) => shot.photo.path)]), steps: [...state.steps, { at: unit.id, before: new Map(), apart: state.apart }].slice(-MOST_STEPS) };
}
export function startAgain(state: Choosing): Choosing {
  return { said: new Map(), apart: new Set(), steps: [...state.steps, { at: "", before: new Map(state.said), apart: state.apart }].slice(-MOST_STEPS) };
}
/** One step back, and the unit it was about. */
export function takeBack(state: Choosing): { state: Choosing; at: string } | undefined {
  const step = state.steps.at(-1);
  if (!step) return undefined;
  const said = new Map(state.said);
  for (const [path, was] of step.before) if (was) said.set(path, was); else said.delete(path);
  return { state: { said, apart: step.apart ?? state.apart, steps: state.steps.slice(0, -1) }, at: step.at };
}

/** The choice that still holds for `photo`. */
export function choiceOf(state: Choosing, photo: Photo): Choice | undefined {
  const said = state.said.get(photo.path);
  return said && said.size === photo.size && said.mtime === photo.mtime ? said.choice : undefined;
}
/** A stack is through once each of its shots is; it counts as kept when any of them is. */
export function unitChoice(state: Choosing, unit: Unit): Choice | undefined {
  const all = unit.shots.map((shot) => choiceOf(state, shot.photo));
  return all.includes(undefined) ? undefined : all.includes("keep") ? "keep" : all.includes("unsure") ? "unsure" : "leave";
}
export interface Counts { keep: number; leave: number; unsure: number; todo: number }
export function countUp(state: Choosing, photos: readonly Photo[]): Counts {
  const counts: Counts = { keep: 0, leave: 0, unsure: 0, todo: 0 };
  for (const photo of photos) counts[choiceOf(state, photo) ?? "todo"]++;
  return counts;
}
/** What happened to the folder since: photos that changed after they were chosen, and new ones since the last choice. */
export function since(state: Choosing, photos: readonly Photo[]): { changed: number } {
  return { changed: photos.filter((photo) => state.said.has(photo.path) && !choiceOf(state, photo)).length };
}

/** The next place after `at` that `todo` holds for, starting over at the front; -1 when there is none. */
export function nextToDo(count: number, at: number, todo: (index: number) => boolean): number {
  for (let step = 1; step <= count; step++) { const index = (at + step) % count; if (todo(index)) return index; }
  return -1;
}

const LETTER: Record<Choice, string> = { keep: "k", leave: "l", unsure: "n" }, CHOICE: Record<string, Choice> = { k: "keep", l: "leave", n: "unsure" };
/** What is kept on the device, under the names inside the folder. */
export interface Kept { v: 1; folder: string; said: [name: string, choice: string, size: number, mtime: number][]; apart: string[] }
const inside = (folder: string, path: string) => folder ? path.slice(folder.length + 1) : path;
export const keep = (state: Choosing, folder: string): Kept => ({
  v: 1, folder, said: [...state.said].map(([path, { choice, size, mtime }]) => [inside(folder, path), LETTER[choice], size, mtime]), apart: [...state.apart].map((path) => inside(folder, path)),
});
export function bringBack(kept: unknown, folder: string): Choosing {
  const value = kept as Partial<Kept> | null | undefined, path = (name: string) => folder ? `${folder}/${name}` : name;
  if (value?.v !== 1 || value.folder !== folder || !Array.isArray(value.said) || !Array.isArray(value.apart)) return NOTHING;
  const said = new Map<string, Said>();
  for (const row of value.said as unknown[]) {
    if (!Array.isArray(row)) continue;
    const [name, letter, size, mtime] = row as unknown[], choice = typeof letter === "string" ? CHOICE[letter] : undefined;
    if (typeof name === "string" && choice && typeof size === "number" && typeof mtime === "number") said.set(path(name), { choice, size, mtime });
  }
  return { said, apart: new Set(value.apart.filter((name) => typeof name === "string").map(path)), steps: [] };
}
