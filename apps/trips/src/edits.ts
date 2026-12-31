// What a form of something that is there already sends: only what was changed in it. Pure.

import { NO_DATES } from "./core";

/** The fields of `now` that hold something else than `was`, which is what the form held as it was opened; a field that `was` does not name
 *  goes along. What the form left alone stays as it is by then: the Agent or another window may have changed it in the meantime. */
export const editedIn = <T extends object>(was: { [K in keyof T]?: unknown }, now: T): Partial<T> =>
  Object.fromEntries(Object.entries(now).filter(([k, v]) => !(k in was) || v !== ((was as Record<string, unknown>)[k] ?? ""))) as Partial<T>;
/** The same for a trip. When it is goes as one: a first day without its last one says something else. */
export function editedTrip<T extends { from: string; to: string; when: string }>(was: { name: string; from?: string; to?: string; when: string; places?: string; note?: string }, now: T): Partial<T> {
  const { name, places, note } = was, { from, to, when } = now, dates = { from: was.from ?? "", to: was.to ?? "", when: was.from || was.when === NO_DATES ? "" : was.when };
  const { from: _f, to: _t, when: _w, ...rest } = now, f = editedIn({ name, places, note } as object, rest) as Partial<T>;
  return from === dates.from && to === dates.to && when === dates.when ? f : { ...f, from, to, when };
}
