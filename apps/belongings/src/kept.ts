// The person's things on Notes' shelf (`kept.items` v1, developer/kept-items.md): the name, the place and the warranty of each. What
// somebody owns is private, so only Notes acting for the person is answered, and a serial number, a price or who has it is never in a
// row. Pure.
import { keptInvalid, keptLimit, KEPT_LIMITS, keptPlain, type KeptItem, type KeptList, type KeptListInput } from "@mini/sdk/kept";
import { search, type ThingRow, warrantyText } from "./rows";
import { compareNames } from "./thing";

const SOURCE = "belongings";
/** What anyone but Notes hears. */
export const NOTHING_KEPT: KeptList = { sources: [], items: [], total: 0 };

export function keptList(things: readonly ThingRow[], input: KeptListInput, today: string): KeptList {
  const { query, cursor } = input, limit = keptLimit(input.limit, KEPT_LIMITS.listItems, KEPT_LIMITS.listDefault);
  if (query !== undefined && typeof query !== "string") throw keptInvalid("query must be text.");
  if (cursor !== undefined && !(typeof cursor === "string" && /^\d{1,5}$/.test(cursor))) throw keptInvalid("cursor must be one that this list gave.");
  const have = things.filter((r) => !r.gone).sort(compareNames), here = input.source === undefined || input.source === SOURCE;
  const all = here ? search(have, { query: (query ?? "").slice(0, KEPT_LIMITS.query) }) : [], from = Number(cursor ?? 0), next = from + limit;
  const itemOf = (r: ThingRow): KeptItem => {
    const about = keptPlain([r.place, r.underWarranty && r.warrantyUntil ? warrantyText(r.warrantyUntil, today) : ""].filter(Boolean).join(" · "), KEPT_LIMITS.snippet);
    return { id: r.id, source: SOURCE, title: keptPlain(r.name, KEPT_LIMITS.title), ...(about ? { snippet: about } : {}), open: { view: "main", params: { thing: r.id } } };
  };
  return { sources: [{ id: SOURCE, label: "Belongings", icon: "box", count: have.length, private: true }], items: all.slice(from, next).map(itemOf), total: all.length, ...(next < all.length ? { nextCursor: String(next) } : {}) };
}
