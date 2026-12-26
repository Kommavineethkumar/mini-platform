// What every look at a page in the background keeps to, whoever asks for it (the watched pages, website data): who asked, which sites the
// organisation keeps Mini from, and what such looks may cost the computer in a day. Apart from worker.ts, so that a small worker can use it.
import { blockedBy, parsePolicy } from "../core/orgRules";
import { admit, emptyLedger, finished, started, type Conditions, type Ledger } from "../core/backgroundLimits";
import { NEVER_KV_KEY, onNeverList, readNeverList } from "../core/neverList";
import { KV, type Tab, type TabsState } from "../core/types";
import { carriesSignIn } from "@mini/types/pageAddress";
import { watchUrl } from "./core/page";
import type { Waits } from "./core/trouble";
import type { WatchOwner } from "./core/types";
import type { Blocked } from "./load";
import { get, WATCH_KV, type StoreCtx } from "./stored";

export const BROWSER = "dev.mini.browser";
const fail = (code: string, message: string, detail?: Record<string, unknown>) => Object.assign(new Error(message), { code, ...(detail ? { detail } : {}) });
const invalid = (message: string, detail?: Record<string, unknown>) => fail("invalid_input", message, detail);
export const flag = (v: unknown, name: string): boolean | undefined => { if (v === undefined || v === null) return undefined; if (typeof v !== "boolean") throw invalid(`${name} must be true or false.`); return v; };
interface Who { actor?: { kind?: string; appId?: string }; task?: string }

/** The person (Mini, or the Browser's own view and timer), an agent (also one behind an app's call), or another app. */
export function ownerOf(ctx: Who): WatchOwner {
  const a = ctx.actor;
  if (ctx.task || a?.kind === "agent" || a?.kind === "external") return { kind: "agent" };
  return a?.kind === "app" && a.appId !== BROWSER ? { kind: "app", appId: a.appId ?? "" } : { kind: "person" };
}
export const conditions = async (ctx: StoreCtx): Promise<Conditions> => ((await ctx.cap("host.webview", "conditions", {}).catch(() => null)) as Conditions | null) ?? {};

/** Most sites of one list that an engine takes. A longer one still counts in full for every address Mini asks for itself. */
const SITES_MAX = 2000;
/** Whether the organisation's rules keep Mini from a page. Asked of the address, and again of the one the page ended up at. */
export function blockedFor(ctx: { policy?: Record<string, Record<string, unknown>> }, who: WatchOwner): Blocked {
  const policy = parsePolicy({ policy: ctx.policy });
  const agent = who.kind === "agent", sites = policy.blockedDomains.flatMap((d) => { const site = d.split("/")[0]; return site ? [site] : []; }).slice(0, SITES_MAX);
  // An engine takes no `only` to mean anywhere, so a list where nothing is understood names a site that is none.
  const only = !agent ? [] : policy.agentDomains.length ? policy.agentDomains.slice(0, SITES_MAX) : policy.agentUnread ? ["none.invalid"] : [];
  return Object.assign((url: string) => !!blockedBy(url, { agent }, policy), { held: { ...(sites.length ? { sites } : {}), ...(only.length ? { only } : {}), ...(policy.httpsOnly ? { httpsOnly: true as const } : {}) } });
}

/** Load a page within what background pages may cost, and count it. `held` says until when it has to wait. */
export async function withinLimits<T>(ctx: StoreCtx, id: string, ask: { dueAt?: number; byPerson: boolean }, load: (allowed: { loadMs: number; loadBytes: number }, computer: Conditions) => Promise<{ out: T; bytes: number }>): Promise<{ out: T } | { held: number; why: Waits }> {
  const computer = await conditions(ctx);
  const now = Date.now(), ledger = (await get<Ledger>(ctx, WATCH_KV.ledger)) ?? emptyLedger(now);
  const may = admit(ledger, { dueAt: ask.dueAt ?? now, byPerson: ask.byPerson }, now, computer);
  if (!may.go) return { held: may.retryAt, why: may.why };
  await ctx.cap("storage.kv", "set", { key: WATCH_KV.ledger, value: started(ledger, id, now) });
  let bytes: number | undefined;
  try {
    const r = await load(may, computer);
    bytes = r.bytes;
    return { out: r.out };
  } finally {
    const held = (await get<Ledger>(ctx, WATCH_KV.ledger).catch(() => undefined)) ?? emptyLedger(Date.now());
    await ctx.cap("storage.kv", "set", { key: WATCH_KV.ledger, value: finished(held, id, Date.now(), bytes) }).catch(() => {});
  }
}

/** A page Mini may look at by itself: public, not on the list of sites whose pages Mini never keeps, and not from a private tab. */
export async function pageToWatch(ctx: StoreCtx, input: { url?: unknown; tabId?: unknown; private?: unknown }): Promise<string> {
  if (flag(input.private, "private")) throw fail("forbidden", "Pages in private tabs are never watched.", { reason: "private" });
  if (input.tabId !== undefined) {
    // A private tab is not in the list the worker can read. One it does not find is refused as if it were private.
    const tab = typeof input.tabId === "string" ? await tabOf(ctx, input.tabId) : undefined;
    if (!tab || tab.private) throw fail("forbidden", "Pages in private tabs are never watched.", { reason: "private" });
  }
  const url = watchUrl(input.url);
  if (!url) throw invalid("url must be the address of a page on the public web.", { reason: "not_public" });
  if (carriesSignIn(url)) throw invalid("This link may hold a sign-in code, so Mini does not keep it. Open it instead.", { reason: "sign_in_link" });
  if (onNeverList(url, readNeverList(await get(ctx, NEVER_KV_KEY).catch(() => undefined)))) throw fail("forbidden", "Mini never keeps pages from this site, so it cannot watch them.", { reason: "never_kept" });
  return url;
}
export async function tabOf(ctx: StoreCtx, id: string): Promise<Tab | undefined> {
  const root = await get<TabsState & { shards?: number }>(ctx, KV.tabs), found = root?.tabs?.find((t) => t.id === id);
  if (found || !root?.shards) return found;
  const shards = await Promise.all(Array.from({ length: Math.min(root.shards, 32) }, (_, i) => get<TabsState>(ctx, `${KV.tabs}.shard.${i + 1}`).catch(() => undefined)));
  return shards.flatMap((s) => s?.tabs ?? []).find((t) => t.id === id);
}
