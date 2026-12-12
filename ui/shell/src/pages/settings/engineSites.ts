// Settings › Browser engine › Engine per site (ENG-07): the site rules the Browser's menus write ("Always open example.com in
// Chromium"), listed with Remove for each. The rules live in the Browser app's own storage.kv under `browser.siteEngines`
// (apps/browser/src/engines/registry.ts); Settings reads and edits that same store as the Browser, so a removal here is the
// same as "Stop opening … in …" from the site menu. The Browser re-reads the rules when that key changes.
import type { EngineInfo } from "../../api/client";
import { BROWSER_APP, shortName } from "./engineLogic";

/** The Browser's kv key for its site rules (apps/browser/src/core/types.ts `KV.siteEngines`). */
export const SITE_RULES_KEY = "browser.siteEngines";

/** host -> engine id, as the Browser stores it. */
export type SiteRules = Record<string, string>;

/** The stored value, checked the way the Browser checks it: anything that is not `host -> engine id` is dropped. */
export function readSiteRules(raw: unknown): SiteRules {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: SiteRules = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) if (k && typeof v === "string" && v) out[k] = v;
  return out;
}

export function withoutSiteRule(rules: SiteRules, host: string): SiteRules {
  const { [host]: _drop, ...rest } = rules;
  return rest;
}

export interface SiteRuleRow { host: string; engine: string; name: string; known: boolean }

/** One row per rule, by site name. An engine the host no longer lists keeps its id, so the person can still see and remove it. */
export function siteRuleRows(rules: SiteRules, engines: EngineInfo[]): SiteRuleRow[] {
  return Object.entries(rules)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([host, engine]) => {
      const e = engines.find((x) => x.id === engine);
      return { host, engine, name: e ? shortName(e) : engine, known: !!e };
    });
}

/** "harbourline.example → Chromium", or the plain sentence for an engine that is gone. */
export const siteRuleText = (r: SiteRuleRow): string => (r.known ? `Opens in ${r.name}` : `Opens in ${r.name}, which is not on this computer any more`);

export const EMPTY_SITE_RULES = "No site has its own engine. In the Browser, open a site's menu and choose “Always open this site in …” to add one.";

// ---------------------------------------------------------------- the store

/** The calls the list needs, as the Browser app. */
export interface SiteRulesIo {
  get(): Promise<unknown>;
  /** Write `next` only if the stored value is still `expected`. `undefined` when the host has no compare-and-swap. */
  swap(expected: unknown, next: SiteRules): Promise<boolean | undefined>;
  set(next: SiteRules): Promise<void>;
}

export interface AppCaller {
  appToken(id: string): Promise<{ token: string }>;
  capAs<T>(token: string, capability: string, op: string, args: unknown): Promise<T>;
}

/** The Browser's kv, reached with a fresh Browser token for each call (tokens are short-lived and minted by the shell). */
export function browserRulesIo(api: AppCaller): SiteRulesIo {
  const call = async <T>(op: string, args: unknown) => {
    const { token } = await api.appToken(BROWSER_APP);
    return api.capAs<T>(token, "storage.kv", op, args);
  };
  const wrap = (value: unknown) => (value === undefined || value === null ? { present: false } : { present: true, value });
  return {
    async get() { return (await call<{ value?: unknown } | null>("get", { key: SITE_RULES_KEY }))?.value ?? undefined; },
    async swap(expected, next) {
      try {
        const r = await call<{ swapped?: boolean } | null>("compareExchange", { key: SITE_RULES_KEY, expected: wrap(expected), replacement: wrap(next) });
        return typeof r?.swapped === "boolean" ? r.swapped : undefined;
      } catch (e) {
        if (/has no operation.*compareExchange|unknown capability op storage\.kv\/compareExchange/i.test((e as Error)?.message ?? "")) return undefined;
        throw e;
      }
    },
    async set(next) { await call("set", { key: SITE_RULES_KEY, value: next }); },
  };
}

export async function loadSiteRules(io: SiteRulesIo): Promise<SiteRules> {
  return readSiteRules(await io.get());
}

/**
 * Remove one site's rule and return the rules as stored afterwards. Compare-and-swap against the value just read, so a rule the
 * Browser saved meanwhile is kept; tried a few times, then given up with an error rather than overwriting.
 */
export async function removeSiteRule(io: SiteRulesIo, host: string, tries = 3): Promise<SiteRules> {
  for (let i = 0; i < tries; i++) {
    const raw = await io.get();
    const rules = readSiteRules(raw);
    if (!(host in rules)) return rules;
    const next = withoutSiteRule(rules, host);
    const swapped = await io.swap(raw, next);
    if (swapped === true) return next;
    if (swapped === undefined) { await io.set(next); return next; }
  }
  throw new Error("The Browser changed its site rules at the same time. Try again.");
}
