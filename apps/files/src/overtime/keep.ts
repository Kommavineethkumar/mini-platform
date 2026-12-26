// How the space changed (Labs): where the days are kept. Nothing is counted for this: when the start page or "What takes up space" has
// counted the whole workspace anyway, the sums go here, once a day. With the switch off nothing is kept.
import { mini } from "@mini/sdk";
import { isParts } from "../finder/parts";
import { kindOf } from "../finder/model";
import { labSwitchOn } from "../labSwitch";
import { DAYS_KEY, dayOf, putDay, readDays, type Day } from "./record";

export const OVER_KEY = "labsOverTime";
const heard = new Set<() => void>();
export const onDays = (fn: () => void): (() => void) => { heard.add(fn); return () => { heard.delete(fn); }; };
const tell = () => { for (const fn of heard) fn(); };

export const loadDays = async (workspace: string | undefined): Promise<Day[]> => readDays(await mini.kv.get(DAYS_KEY, workspace));
export async function clearDays(workspace: string | undefined): Promise<void> { await mini.kv.delete(DAYS_KEY, workspace); tell(); }

let last: Promise<void> = Promise.resolve();
/** A count of the whole workspace has ended. One after the other, so that none is lost. */
export function noteDay(workspace: string | undefined, files: readonly { path: string; size: number }[], at: number, partly: boolean): Promise<void> {
  if (!labSwitchOn(OVER_KEY)) return Promise.resolve();
  last = last.then(async () => {
    const days = await loadDays(workspace);
    await mini.kv.set(DAYS_KEY, { v: 1, days: putDay(days, dayOf(files, kindOf, at, partly)) }, workspace);
    tell();
  }).catch(() => undefined);
  return last;
}
/** What "What takes up space" found, without the folders that hold the parts of programs, which the start page's count leaves out too. */
export function withoutParts<T extends { path: string }>(files: readonly T[], folders: readonly string[]): T[] {
  const cut = (path: string): [string, string] => { const i = path.lastIndexOf("/"); return [path.slice(0, Math.max(0, i)), path.slice(i + 1)]; };
  const inside = new Map<string, Set<string>>();
  for (const path of [...folders, ...files.map((f) => f.path)]) { const [up, name] = cut(path); inside.set(up, (inside.get(up) ?? new Set()).add(name)); }
  const parts = new Set(folders.filter((path) => { const [up, name] = cut(path); return isParts(name, inside.get(up) ?? new Set()); }));
  if (!parts.size) return [...files];
  return files.filter((f) => { for (let i = f.path.indexOf("/"); i >= 0; i = f.path.indexOf("/", i + 1)) if (parts.has(f.path.slice(0, i))) return false; return true; });
}
