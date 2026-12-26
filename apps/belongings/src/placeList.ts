// The places a person's things are in: what is in each, what that cost, and what to know about it. Pure.
import { toKept } from "./money";
import { coming, type ThingRow } from "./rows";
import { compareNames, fold, PLACE_MAX } from "./thing";

/** Things without a place stand together, under the empty key. */
export const NOWHERE = "";
export interface Place {
  /** The name without case or accents: "kitchen" and "Kitchen" are one place. */
  key: string; name: string;
  /** What is there now, by name. Things sold or gone are left out of all of this but `gone`. */
  things: ThingRow[]; gone: ThingRow[];
  /** What they cost together, as a kept amount, and how many have no price. */
  worth: number; unpriced: number;
  lent: number; soon: number;
}

/** Every place with something in it, by name, and what has no place at the end. */
export function placesIn(rows: readonly ThingRow[], today: string): Place[] {
  const all = new Map<string, Place>(), soon = new Set(coming(rows, today).map((c) => c.id));
  for (const r of rows) {
    const key = fold(r.place ?? NOWHERE), p = all.get(key) ?? { key, name: r.place ?? "", things: [], gone: [], worth: 0, unpriced: 0, lent: 0, soon: 0 };
    all.set(key, p);
    if (r.gone) { p.gone.push(r); continue; }
    p.things.push(r);
    if (r.price) p.worth += toKept(r.price); else p.unpriced++;
    if (r.lent) p.lent++;
    if (soon.has(r.id)) p.soon++;
  }
  return [...all.values()].filter((p) => p.things.length > 0)
    .sort((a, b) => Number(!a.key) - Number(!b.key) || compareNames({ name: a.name, id: a.key }, { name: b.name, id: b.key }));
}

/** The few things that stand for a place on its card: those with a photo first. */
export const faces = (p: Place, most: number): ThingRow[] => [...p.things].sort((a, b) => Number(!a.photos) - Number(!b.photos)).slice(0, most);

export const thingsText = (n: number): string => `${n} ${n === 1 ? "thing" : "things"}`;
/** What is worth a look: "1 coming up, 2 lent out". */
export const noteText = (p: Place): string => [p.soon && `${p.soon} coming up`, p.lent && `${p.lent} lent out`].filter(Boolean).join(", ");

/** What is wrong with the name of a place; empty when nothing is. */
export const placeProblem = (name: string): string => (!name.trim() ? "Give the place a name, like “Kitchen”." : name.trim().length > PLACE_MAX ? `Shorten the name to ${PLACE_MAX} characters.` : "");
/** The other place that has this name already. */
export const sameName = (places: readonly Place[], name: string, own: string): Place | undefined => { const key = fold(name.trim()); return key && key !== own ? places.find((p) => p.key === key) : undefined; };

/** A place as text, for a message or a label on a box. */
export function placeText(p: Place, say: (minor: number) => string): string {
  return [
    `${p.name || "No place yet"}: ${thingsText(p.things.length)}${p.worth ? `, ${say(p.worth)}` : ""}`,
    ...p.things.map((t) => `- ${[[t.name, [t.maker, t.model].filter(Boolean).join(" ")].filter(Boolean).join(", "), t.lent && `lent to ${t.lent.to}`].filter(Boolean).join("; ")}`),
  ].join("\n");
}
