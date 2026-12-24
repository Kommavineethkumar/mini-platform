// The trips on Notes' shelf (`kept.items`, developer/kept-items.md): each by its name and dates, no more than trips.list.v1 says.
import { KEPT_LIMITS, keptInvalid, keptLimit, keptPlain, type KeptList, type KeptListInput, type KeptSource } from "@mini/sdk/kept";
import type { TripRow } from "./core";

const SOURCE = "trips";
const SHOWN = 50;

/** `rows` in the order the app shows them. */
export function keptTrips(rows: readonly TripRow[], input: KeptListInput | undefined): KeptList {
  const sources: KeptSource[] = [{ id: SOURCE, label: "Trips", icon: "map", count: rows.length, private: true }];
  const limit = keptLimit(input?.limit, KEPT_LIMITS.listItems, SHOWN), cursor = input?.cursor ?? "0";
  if (!/^\d{1,4}$/.test(cursor)) throw keptInvalid("That page of the list is not there. Start again without a cursor.");
  const words = keptPlain(input?.query, KEPT_LIMITS.query).toLowerCase().split(" ").filter(Boolean);
  const said = (r: TripRow) => keptPlain(r.dates ?? r.when, KEPT_LIMITS.snippet);
  const fit = input?.source !== undefined && input.source !== SOURCE ? [] : rows.filter((r) => { const all = `${r.name} ${said(r)}`.toLowerCase(); return words.every((w) => all.includes(w)); });
  const from = Number(cursor), next = from + limit;
  return {
    sources, total: fit.length, ...(next < fit.length ? { nextCursor: String(next) } : {}),
    items: fit.slice(from, next).map((r) => ({ id: r.id, source: SOURCE, title: keptPlain(r.name, KEPT_LIMITS.title), snippet: said(r), open: { view: "main", params: { trip: r.id } } })),
  };
}
