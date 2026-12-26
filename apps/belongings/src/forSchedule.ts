// The days a thing has, for Schedule to show beside the person's events (`dates.items`, developer/dates-items.md): the last day to
// return it, the day its warranty ends and the day a loan is due back, which is something for today once it is late. A name, a day,
// the shop or who has it: never a price, a serial number or a note, which others in the room could read. Pure.
import type { DateItem } from "@mini/sdk/dates";
import { dateText } from "./days";
import type { ThingRow } from "./rows";

/** A few more words are at most 120 characters, and who has it can be longer. A name with these words fits in a title. */
export const cut = (s: string, max: number): string => { const all = [...s]; return all.length > max ? `${all.slice(0, max - 1).join("").trimEnd()}…` : s; };

export const thingDates = (rows: readonly ThingRow[], today: string): DateItem[] => rows.flatMap((r): DateItem[] => {
  if (r.gone) return [];
  const { name, returnUntil, warrantyUntil, lent } = r, open = { view: "main", params: { thing: r.id } };
  // One id for each kind of day, so time set aside for it follows when the day is corrected.
  const at = (kind: string, day: string, title: string, detail = ""): DateItem => ({ id: `${r.id}/${kind}`, title, day, ...(detail ? { detail: cut(detail, 120) } : {}), open });
  return [
    ...(returnUntil && r.canReturn ? [at("return", returnUntil, `Last day to return ${name}`, r.from ? `Bought from ${r.from}` : "")] : []),
    ...(warrantyUntil && r.underWarranty ? [at("warranty", warrantyUntil, `Warranty ends: ${name}`)] : []),
    ...(lent?.back ? [{
      ...at("back", lent.back < today ? today : lent.back, `Get ${name} back`, `Lent to ${lent.to}${lent.back < today ? `, was due ${dateText(lent.back, today)}` : ""}`),
      done: { label: "It's back", said: "Marked as back", action: "belongings.returned.v1", input: { id: r.id } },
    }] : []),
  ];
});
