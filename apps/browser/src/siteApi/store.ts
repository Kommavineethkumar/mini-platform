// Where website APIs are kept (`storage.kv`, for one workspace): how the calls are made, and beside it, for a moment, what was learned and
// not chosen yet and which page is held open to call from. Never a token or an answer; of what is filled in, only the example it was learned with.
import { get, type StoreCtx } from "../watch/stored";
import { readApi } from "./core/define";
import type { SiteApi } from "./core/types";

export const API_LIST = "browser.api.list";
export const API_KV = { list: API_LIST, warm: "browser.api.warm", asked: (id: string) => `browser.api.asked.${id}`, used: (id: string) => `browser.api.used.${id}`, learned: "browser.api.learned", removed: "browser.api.removed" } as const;
interface List { v: 1; apis: unknown[] }
const wrap = (v: unknown) => (v === undefined ? { present: false } : { present: true, value: v });
const listOf = (raw: List | undefined): SiteApi[] => (Array.isArray(raw?.apis) ? raw.apis.map(readApi).filter((a): a is SiteApi => !!a) : []);
export const readApis = async (ctx: StoreCtx): Promise<SiteApi[]> => listOf(await get<List>(ctx, API_KV.list));

const TRIES = 12;
/** Change the list, again from the start when another call changed it first. `plan` answers null to change nothing. */
export async function changeApis<T>(ctx: StoreCtx, plan: (apis: SiteApi[]) => { apis: SiteApi[]; result: T } | null): Promise<T | null> {
  for (let i = 0; i < TRIES; i++) {
    const raw = await get<List>(ctx, API_KV.list), next = plan(listOf(raw));
    if (!next) return null;
    if ((await ctx.cap("storage.kv", "compareExchangeMany", { checks: { [API_KV.list]: wrap(raw) }, entries: { [API_KV.list]: { v: 1, apis: next.apis } } }))?.swapped) return next.result;
  }
  throw Object.assign(new Error("The list of website APIs kept changing. Try again."), { code: "conflict" });
}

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

/** Who called what, and how it went: the last ones, for the person. Never what was sent or answered. */
export interface Used { at: number; call: string; by: string; how: "ok" | "failed" | "unknown" }
const USED_MAX = 30;
export async function noteUsed(ctx: StoreCtx, id: string, u: Used): Promise<void> {
  await changeEntry<Used[]>(ctx, API_KV.used(id), (had) => [...(Array.isArray(had) ? had : []), u].slice(-USED_MAX));
}
export const readUsed = async (ctx: StoreCtx, id: string): Promise<Used[]> => { const v = await get<Used[]>(ctx, API_KV.used(id)); return Array.isArray(v) ? v : []; };
