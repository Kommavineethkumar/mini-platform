// The dishes on Notes' shelf (`kept.items` v1, developer/kept-items.md): the list, and the dishes that came from the page a person is
// looking at. The same facts that "Find dishes" gives any caller, and no more. Pure.
import {
  keptInvalid, keptLimit, KEPT_LIMITS, keptPlain, parseKeptAddress, sameKeptPage,
  type KeptAbout, type KeptItem, type KeptList, type KeptListInput, type KeptSource, type KeptSubject,
} from "@mini/sdk/kept";
import { pageLinksCollector, type PageLinks } from "@mini/sdk/page-links";
import { type DishRow, findDishes, minutesText } from "./dish";

const SOURCE = "dishes";
const source = (count: number): KeptSource => ({ id: SOURCE, label: "Dishes", icon: "book", count });

function itemOf(r: DishRow): KeptItem {
  const about = keptPlain([r.minutes ? minutesText(r.minutes) : "", r.items.join(", ")].filter(Boolean).join(" · "), KEPT_LIMITS.snippet), [tag = ""] = r.tags;
  return { id: r.id, source: SOURCE, title: keptPlain(r.name, KEPT_LIMITS.title), ...(about ? { snippet: about } : {}), ...(tag ? { badge: keptPlain(tag, KEPT_LIMITS.badge) } : {}), open: { view: "main", params: { dish: r.id } } };
}

/** `rows` as they are on the shelf: a new dish goes to its end. */
export function keptList(rows: readonly DishRow[], input: KeptListInput = {}): KeptList {
  const { query, cursor } = input, limit = keptLimit(input.limit, KEPT_LIMITS.listItems, KEPT_LIMITS.listDefault);
  if (query !== undefined && typeof query !== "string") throw keptInvalid("query must be text.");
  if (cursor !== undefined && !(typeof cursor === "string" && /^\d{1,5}$/.test(cursor))) throw keptInvalid("cursor must be one that this list gave.");
  const words = (query ?? "").trim().slice(0, KEPT_LIMITS.query), from = Number(cursor ?? 0);
  const all = input.source !== undefined && input.source !== SOURCE ? [] : words ? findDishes(rows, words) : [...rows].reverse();
  const next = from + limit;
  return { sources: [source(rows.length)], items: all.slice(from, next).map(itemOf), total: all.length, ...(next < all.length ? { nextCursor: String(next) } : {}) };
}

/** The dishes saved from the page the subject names. Every row must know its page (`DishRow.page`). */
export function keptAbout(rows: readonly DishRow[], subject: KeptSubject | null, limit: unknown): KeptAbout {
  const most = keptLimit(limit, KEPT_LIMITS.sectionItems, KEPT_LIMITS.aboutDefault), here = subject?.kind === "page" ? parseKeptAddress(subject.url) : null;
  const found = !here ? [] : rows.filter((r) => { const at = parseKeptAddress(r.page); return at !== null && sameKeptPage(at, here); });
  return { sections: found.length ? [{ id: SOURCE, label: "Dishes from this page", total: found.length, items: found.slice(0, most).map(itemOf) }] : [] };
}

/** The page each dish was saved from, for the Browser's count of what links to a page (`page.links` v1). The newest dish first, as on the shelf. Every row must know its page. */
export function dishPages(rows: readonly DishRow[]): PageLinks {
  const found = pageLinksCollector();
  for (const r of [...rows].reverse()) found.add({ id: r.id, title: r.name, kind: "Dish", open: { view: "main", params: { dish: r.id } } }, [r.page]);
  return found.answer();
}
