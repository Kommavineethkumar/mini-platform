// The days a vehicle has, for Schedule to show beside the person's events (`dates.items`, developer/dates-items.md): when its insurance,
// its next service or whatever else the person wrote down runs out, which is something for today once it is late. What goes by the
// odometer alone has no day. A name and a day: never a cost, a note or how far it was driven. Pure.
import type { DateItem } from "@mini/sdk/dates";
import type { Paper, Vehicle } from "./core";
import { dateText } from "./days";

export const paperDates = (rows: readonly { vehicle: Vehicle; papers: readonly Paper[] }[], today: string): DateItem[] => rows.flatMap(({ vehicle, papers }) => papers.flatMap((p): DateItem[] => {
  if (!p.until) return [];
  const late = p.until < today;
  // The id stays when the day is corrected, so time set aside for it follows.
  return [{ id: p.id, title: `${vehicle.name}: ${p.what}`.slice(0, 120), day: late ? today : p.until, detail: late ? `Last day was ${dateText(p.until, today)}` : "Last day", open: { view: "main", params: { vehicle: vehicle.id } } }];
}));
