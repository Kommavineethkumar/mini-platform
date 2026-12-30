// What of the watches is only read: the list and what was found, without what checks a page. Apart from store.ts, because the rules in
// every language it reads cost more to load than a widget may use (docs/CONTRACT.md § 3.7).
import { readPartRef } from "../core/pagePart";
import { readTableRef } from "./table/ref";
import type { Rule, Watch, WatchEvent } from "./core/types";

export interface StoreCtx { cap(capability: string, op: string, args?: Record<string, unknown>): Promise<any> }

export const WATCH_KV = {
  list: "browser.watch.list",
  events: "browser.watch.events",
  /** What background loads have used today (core/backgroundLimits.ts `Ledger`). */
  ledger: "browser.watch.ledger",
  /** When the person was last told that pages cannot be checked, and why due checks wait now. */
  trouble: "browser.watch.trouble",
  page: (id: string) => `browser.watch.page.${id}`,
  checks: (id: string) => `browser.watch.checks.${id}`,
  /** How the price has moved (core/shop.ts). */
  prices: (id: string) => `browser.watch.prices.${id}`,
  /** How the page has changed: versions of its text (core/history.ts). */
  history: (id: string) => `browser.watch.history.${id}`,
  /** When the person last looked at each page's news (updates.ts). */
  seen: "browser.watch.seen",
} as const;

export interface List { v: 1; watches: Watch[] }
export interface Events { v: 1; next: number; events: WatchEvent[] }

export const get = async <T>(ctx: StoreCtx, key: string): Promise<T | undefined> => (await ctx.cap("storage.kv", "get", { key }))?.value ?? undefined;
/** What was read, as `compareExchangeMany` checks it. */
export const wrap = (v: unknown) => (v === undefined ? { present: false } : { present: true, value: v });
/** Change one entry over what another call made of it meanwhile: each call runs apart from the others. `plan` answers null to change nothing. False: not changed. */
export async function changeEntry<T>(ctx: StoreCtx, key: string, plan: (had: T | undefined) => T | null): Promise<boolean> {
  // Every turn that is lost is one that another call won, so this ends with the last of them.
  for (let i = 0; i < 200; i++) {
    const had = await get<T>(ctx, key), next = plan(had);
    if (next === null) return false;
    if ((await ctx.cap("storage.kv", "compareExchangeMany", { checks: { [key]: wrap(had) }, entries: { [key]: next } }))?.swapped) return true;
  }
  return false;
}


/** Everything a stored watch must have; one that lacks it is left out rather than breaking the rest. `ruleFor` reads its rule. */
export function soundBy(w: Watch | null | undefined, ruleFor: (w: Watch) => Rule): Watch | null {
  if (!w || typeof w.id !== "string" || typeof w.url !== "string" || typeof w.every !== "number" || typeof w.until !== "number" || !w.owner) return null;
  const { part: kept, table: held, ...rest } = w, part = kept === undefined ? undefined : readPartRef(kept), table = held === undefined ? undefined : readTableRef(held);
  // A watch on one part or one table must not become a watch on the whole page because that cannot be read back.
  if (part === null || table === null) return null;
  return { ...rest, ...(part ? { part } : {}), ...(table ? { table } : {}), ask: typeof w.ask === "string" ? w.ask : "", rule: ruleFor(w) };
}
export const eventsOf = (raw: Events | undefined): Events => (Array.isArray(raw?.events) && typeof raw.next === "number" ? raw : { v: 1, next: 1, events: [] });
export const readEvents = async (ctx: StoreCtx): Promise<WatchEvent[]> => eventsOf(await get<Events>(ctx, WATCH_KV.events)).events;

/** To say what was found, the rule as it is kept will do. One that cannot be read counts as any change. */
const keptRule = (w: Watch): Rule => (w.rule && typeof w.rule === "object" && typeof w.rule.kind === "string" ? w.rule : { kind: "change" });
/** The watches, to say what they found. What acts on a rule reads them through store.ts. */
export async function readKeptWatches(ctx: StoreCtx): Promise<Watch[]> {
  const raw = await get<List>(ctx, WATCH_KV.list);
  return Array.isArray(raw?.watches) ? raw.watches.map((w) => soundBy(w, keptRule)).filter((w): w is Watch => !!w) : [];
}
