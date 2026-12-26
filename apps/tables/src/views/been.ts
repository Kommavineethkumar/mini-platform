// What a view remembers of a sheet while its file is open and that is not worth keeping for later: the column it found, what it made of
// the cards. Gone with the file.
import type { OpenFile } from "../desk";

const been = new WeakMap<OpenFile, Map<string, object>>();
export function beenOn<T extends object>(file: OpenFile, view: string): Partial<T> {
  let of = been.get(file);
  if (!of) { of = new Map(); been.set(file, of); }
  const id = `${view}:${file.sheet}`, had = of.get(id) ?? {};
  of.set(id, had);
  return had as Partial<T>;
}
