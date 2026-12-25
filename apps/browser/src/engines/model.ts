// Which engine a tab opens in (CONTRACT § 3.6). Pure: no DOM, no host calls, so the pages, the sidebar and the tests share it.
//
// One profile, several engines. The host lists the engines (`GET /api/v1/engines`); a tab opens in
//   1. the engine the person chose for that tab ("Reopen in Chromium"), else
//   2. the engine a site rule names ("Always open meet.google.com in Chromium"), else
//   3. the engine Mini browses with (core setting `browser.engine`).

import { parseAutomation, type Automation } from "../core/automation";
import { identityOf } from "../core/identity";

export type EngineKind = "native" | "offscreen";

/**
 * `features.page` of an engine row: what the Browser can expect from one of the engine's pages. A flag the host leaves
 * out says nothing: only an explicit `false` means the engine cannot do it (an older host, and the built-in engine,
 * send no flag and keep working as before).
 */
export interface PageFeatures {
  /** False when the engine runs a script but cannot send back what it computed. Missing means true (an older host). */
  evalReturnsValues?: boolean;
  /** False when finding text in the page does not report how many matches there are. */
  find?: boolean;
  /** False when the engine has no right-click menu of its own for a page. */
  contextMenu?: boolean;
  /** False when the engine cannot receive a file the page offers to save. */
  download?: boolean;
  /** False when a page cannot ask for full screen, such as a video. */
  fullscreen?: boolean;
  /** False when the engine cannot print or save a page as PDF. */
  print?: boolean;
  /** False when the lists and pickers a page opens (select lists, date pickers) do not show. */
  popupWidgets?: boolean;
  /** False when the engine cannot take a picture of a page. */
  capture?: boolean;
}

/** One row of `GET /api/v1/engines`, as far as the Browser reads it. */
export interface EngineInfo {
  id: string;
  family: "webkit" | "chromium";
  label: string;
  builtIn: boolean;
  installed: boolean;
  downloaded: boolean;
  available: boolean;
  version?: string;
  channel?: string;
  selected?: boolean;
  diskBytes?: number;
  downloadBytes?: number;
  startError?: { message: string; cause?: string; at?: number };
  download?: { phase: string; received?: number; total?: number; error?: string };
  reason?: string;
  /** The last day (`YYYY-MM-DD`) the host starts this version; after it the pack is too far behind Chrome's security updates. */
  startsUntil?: string;
  /** Set by the host on the engine new pages open in. */
  current?: boolean;
  /** How pixels reach the screen. Absent: the built-in engine is a native view, a pack streams frames. */
  kind?: EngineKind;
  /**
   * `profiles: false`: the engine keeps one shared cookie and storage profile, so it must not open a private, agent or
   * project page (the host opens such a page in Built-in instead). Absent: the engine keeps each store apart.
   */
  features?: { extensions?: boolean | string; devtools?: boolean | string; drm?: string[]; automation?: Automation; page?: PageFeatures; profiles?: boolean };
}

/** The store fields of a tab (core/types.ts `Tab`). Anything set means the page must not share the personal profile. */
export interface TabStore { private?: boolean; agent?: boolean; profile?: string | null }

/** True when the tab's page lives outside the personal profile: a private, agent or project tab. Same rule as the store
 *  `create` is told (core/identity.ts `identityOf`), so the Browser and the host agree on which tabs CEF may open. */
export const ownStore = (tab: TabStore): boolean =>
  identityOf({ private: tab.private === true, agent: tab.agent === true, profile: tab.profile ?? undefined }).kind !== "personal";

/** True unless the host said the engine cannot keep stores apart. */
export const keepsStoresApart = (e: Pick<EngineInfo, "features"> | undefined): boolean => e?.features?.profiles !== false;

/** Whether the engine may open this tab's page: any engine for a personal tab, only one that keeps stores apart otherwise. */
export const servesTab = (e: Pick<EngineInfo, "features"> | undefined, tab: TabStore): boolean => !ownStore(tab) || keepsStoresApart(e);

export const SYSTEM = "system";
/** The id of the host's own Chromium engine (`CEF_ENGINE_ID` in the host). */
export const CEF_ENGINE = "cef";

/**
 * Whether an error from the host says the page's engine does not have the feature asked for. The host refuses with the wire
 * code `unsupported_role`; `unsupported` is what the stub of an older engine and the Browser's own fallbacks say.
 */
export function isUnsupported(e: unknown): boolean {
  const code = e && typeof e === "object" ? (e as { code?: unknown }).code : undefined;
  return code === "unsupported" || code === "unsupported_role";
}

const PAGE_FLAGS: readonly (keyof PageFeatures)[] = ["evalReturnsValues", "find", "contextMenu", "download", "fullscreen", "print", "popupWidgets", "capture"];

/**
 * Read `features.page` from a host row. Anything that is not a boolean flag is left out, which reads as the default, and a
 * row with no flag at all (an older host, or an engine that sends none) has no block.
 */
function parsePageFeatures(raw: unknown): PageFeatures | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const out: PageFeatures = {};
  for (const flag of PAGE_FLAGS) {
    const value = (raw as Record<string, unknown>)[flag];
    if (typeof value === "boolean") out[flag] = value;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Whether a script run in this engine's pages comes back with its value. Only an explicit `false` from the host says
 * no; a missing row or flag (an older host, or the engine list not loaded yet) says yes, which is what every engine did
 * before the flag existed.
 */
export const returnsEvalValues = (engine: Pick<EngineInfo, "features"> | undefined): boolean => engine?.features?.page?.evalReturnsValues !== false;

/** The adapter an engine needs, chosen from its row: `kind` when the host says, else by family and whether it is built in. */
export function kindOf(e: Pick<EngineInfo, "builtIn" | "kind" | "family"> | undefined): EngineKind {
  if (!e) return "native";
  if (e.kind === "native" || e.kind === "offscreen") return e.kind;
  return e.builtIn ? "native" : "offscreen";
}

/** An engine a page can open in right now: it runs here and is built in or downloaded. */
export const usable = (e: EngineInfo): boolean => e.available && (e.builtIn || e.downloaded);

export const shortName = (e: Pick<EngineInfo, "builtIn" | "family" | "label"> | undefined): string => {
  if (!e) return "Built-in";
  if (e.builtIn) return "Built-in";
  if (e.family === "chromium") return "Chromium";
  if (e.family === "webkit") return "WebKit";
  return e.label || "Engine";
};

/**
 * Parse a raw `GET /api/v1/engines` body: `{engines, current, platform}` (a bare list is accepted too). A row is current when it says
 * `current` or `selected`, or when it is the top-level `current` id. Anything that is not a row is dropped.
 */
export function parseEngines(body: unknown): EngineInfo[] {
  const obj = body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : undefined;
  const raw = obj ? obj.engines : body;
  const top = typeof obj?.current === "string" ? obj.current : undefined;
  if (!Array.isArray(raw)) return [];
  const out: EngineInfo[] = [];
  for (const r of raw as Record<string, any>[]) {
    if (!r || typeof r.id !== "string" || !r.id) continue;
    out.push({
      id: r.id,
      family: r.family === "chromium" ? "chromium" : "webkit",
      label: typeof r.label === "string" ? r.label : r.id,
      builtIn: r.builtIn === true || r.id === SYSTEM,
      installed: r.installed !== false,
      downloaded: r.downloaded !== false,
      available: r.available !== false,
      version: typeof r.version === "string" ? r.version : undefined,
      channel: typeof r.channel === "string" ? r.channel : undefined,
      selected: typeof r.selected === "boolean" ? r.selected : undefined,
      diskBytes: typeof r.diskBytes === "number" ? r.diskBytes : undefined,
      downloadBytes: typeof r.downloadBytes === "number" ? r.downloadBytes : undefined,
      startError: typeof r.startError?.message === "string" ? { message: r.startError.message, cause: r.startError.cause, at: r.startError.at } : undefined,
      download: typeof r.download?.phase === "string" ? {
        phase: r.download.phase, received: typeof r.download.received === "number" ? r.download.received : undefined,
        total: typeof r.download.total === "number" ? r.download.total : undefined, error: typeof r.download.error === "string" ? r.download.error : undefined,
      } : undefined,
      reason: typeof r.reason === "string" ? r.reason : undefined,
      startsUntil: typeof r.startsUntil === "string" ? r.startsUntil : undefined,
      current: r.current === true || r.selected === true || (top !== undefined && r.id === top) ? true : undefined,
      kind: r.kind === "native" || r.kind === "offscreen" ? r.kind : undefined,
      features: r.features && typeof r.features === "object" ? {
        ...r.features, automation: parseAutomation(r.features.automation), page: parsePageFeatures(r.features.page),
        profiles: typeof r.features.profiles === "boolean" ? r.features.profiles : undefined,
      } : undefined,
    });
  }
  return out;
}

/** The engine new pages open in: the host's `current` flag, then what was last heard, then Built-in. */
export function currentOf(engines: EngineInfo[], lastKnown?: string | null): string | undefined {
  const flagged = engines.find((e) => e.current);
  if (flagged) return flagged.id;
  if (lastKnown && engines.some((e) => e.id === lastKnown)) return lastKnown;
  return engines.find((e) => e.builtIn)?.id;
}

// ---------------------------------------------------------------- site rules

/** host -> engine id */
export type SiteRules = Record<string, string>;

/** The part of an address a rule is about: the host without "www.". Empty for anything that is not a web address. */
export function siteOf(url: string): string {
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return "";
    return u.hostname.toLowerCase().replace(/^www\./, "");
  } catch { return ""; }
}

/** Engine a rule names for this address: an exact host rule, else the closest parent domain's. */
export function ruleFor(rules: SiteRules, url: string): string | undefined {
  let host = siteOf(url);
  while (host) {
    const hit = rules[host];
    if (hit) return hit;
    const dot = host.indexOf(".");
    if (dot < 0 || host.indexOf(".", dot + 1) < 0) return undefined; // stop before a bare top-level domain
    host = host.slice(dot + 1);
  }
  return undefined;
}

export function withRule(rules: SiteRules, host: string, engine: string | null): SiteRules {
  const h = host.toLowerCase().replace(/^www\./, "");
  if (!h) return rules;
  const { [h]: _drop, ...rest } = rules;
  return engine ? { ...rest, [h]: engine } : rest;
}

export function readRules(raw: unknown): SiteRules {
  if (!raw || typeof raw !== "object") return {};
  const out: SiteRules = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) if (k && typeof v === "string" && v) out[k] = v;
  return out;
}

// ---------------------------------------------------------------- choosing

export interface Target {
  /** Engine id to pass to `host.webview/create`; undefined = let the host use its default. */
  id: string | undefined;
  kind: EngineKind;
  why: "tab" | "site" | "default";
  info?: EngineInfo;
}

export interface ChooseIn {
  engines: EngineInfo[];
  current: string | undefined;
  /** The engine the person picked for this tab. */
  tabEngine?: string | null;
  /** The engine a site rule names for the tab's address. */
  siteEngine?: string | null;
  /** The tab's store. A private, agent or project tab skips every engine that cannot keep stores apart. */
  store?: TabStore;
}

export function chooseTarget(i: ChooseIn): Target {
  const store = i.store ?? {};
  const find = (id: string | null | undefined) => {
    const e = id ? i.engines.find((x) => x.id === id) : undefined;
    return e && servesTab(e, store) ? e : undefined;
  };
  const tab = find(i.tabEngine);
  if (tab && usable(tab)) return { id: tab.id, kind: kindOf(tab), why: "tab", info: tab };
  const site = find(i.siteEngine);
  if (site && usable(site) && site.id !== i.current) return { id: site.id, kind: kindOf(site), why: "site", info: site };
  const cur = find(i.current);
  if (cur) return { id: cur.id, kind: kindOf(cur), why: "default", info: cur };
  // No engine id: the host's default. A default that cannot serve this store is not used by the host either: it opens the
  // page in Built-in, so say so rather than naming the skipped engine.
  const skipped = i.current !== undefined && i.engines.some((e) => e.id === i.current);
  const builtIn = skipped ? i.engines.find((e) => e.builtIn) : undefined;
  return builtIn ? { id: undefined, kind: kindOf(builtIn), why: "default", info: builtIn } : { id: undefined, kind: "native", why: "default" };
}

// ---------------------------------------------------------------- menus and badge

export interface EngineMenuCtx {
  engines: EngineInfo[];
  current: string | undefined;
  rules: SiteRules;
  /** The engine this tab shows now (its page), or what it would open in. */
  effective(tabId: string): string | undefined;
}

export interface MenuAction { id: string; label: string }

/** "Reopen in Chromium", "Always open example.com in Chromium": one pair per other engine that can be used now. */
export function engineActions(tab: { id: string; url: string; private: boolean; agent: boolean; profile?: string | null }, ctx: EngineMenuCtx): MenuAction[] {
  const here = ctx.effective(tab.id);
  // An engine that cannot keep this tab's store apart is never offered for it (private, agent and project tabs).
  const fits = (e: EngineInfo) => usable(e) && servesTab(e, tab);
  const others = ctx.engines.filter((e) => fits(e) && e.id !== here);
  const out: MenuAction[] = others.map((e) => ({ id: `reopen:${e.id}`, label: `Reopen in ${shortName(e)}` }));
  const host = siteOf(tab.url);
  if (host && !tab.private) {
    const ruled = ruleFor(ctx.rules, tab.url);
    for (const e of ctx.engines.filter((x) => fits(x) && x.id !== ruled)) out.push({ id: `site:${e.id}`, label: `Always open ${host} in ${shortName(e)}` });
    if (ruled && ctx.rules[host]) out.push({ id: "site:none", label: `Stop opening ${host} in ${shortName(ctx.engines.find((e) => e.id === ruled))}` });
  }
  return out;
}

/** A small badge on the toolbar when the page is not in Built-in, and only when it differs from the person's default engine
 *  (`defaultId`, what Settings › Browser engine picks): a tab in the engine every page opens in has nothing to point out. */
export function badgeFor(engine: EngineInfo | undefined, defaultId?: string): { label: string; title: string } | null {
  if (!engine || engine.builtIn || engine.id === defaultId) return null;
  return { label: shortName(engine), title: `This tab is in ${shortName(engine)}${engine.version ? ` ${engine.version.split(".")[0]}` : ""}` };
}

// ---------------------------------------------------------------- ask before a site rule moves a tab

export interface AskFor { engine: string; host: string }

/**
 * Whether a new page must wait for the person: a site rule would send it to another engine than the one Mini browses with.
 * `declined` holds hosts the person chose to keep here for this tab.
 */
export function needsAsk(t: Target, host: string, ask: boolean, declined: ReadonlySet<string>): AskFor | null {
  if (!ask || t.why !== "site" || !t.id || !host || declined.has(host)) return null;
  return { engine: t.id, host };
}

/** The host whose rule applies to this address (the exact host, else the closest parent domain with a rule), as `ruleFor` finds it. */
export function ruleHostOf(rules: SiteRules, url: string): string | undefined {
  let host = siteOf(url);
  while (host) {
    if (rules[host]) return host;
    const dot = host.indexOf(".");
    if (dot < 0 || host.indexOf(".", dot + 1) < 0) return undefined;
    host = host.slice(dot + 1);
  }
  return undefined;
}

/**
 * Whether the person answered "Always open this site in …" on the question for the rule that sends this address to `engine`
 * (ENG-06). `always` is host -> the engine they agreed to; it counts only while that same rule still names that same engine, so
 * removing the rule (site menu or Settings) or pointing it at another engine brings the question back.
 */
export function alwaysFor(rules: SiteRules, always: SiteRules, url: string, engine: string | undefined): boolean {
  const host = ruleHostOf(rules, url);
  return !!engine && !!host && rules[host] === engine && always[host] === engine;
}

/** Answers on `always` whose rule is gone or now names another engine. */
export function staleAlways(rules: SiteRules, always: SiteRules): string[] {
  return Object.keys(always).filter((h) => rules[h] !== always[h]);
}

// ---------------------------------------------------------------- an engine that would not start

/**
 * The sentence for a page that did not open because its engine could not start. The host's message already says what happened
 * and what to do ("macOS stopped the engine…", "Download it again…"); this only adds the way out when the host's words do not
 * name one, and says something plain when the host could not be reached at all.
 */
export function engineFailureText(e: unknown, engine: Pick<EngineInfo, "builtIn" | "family" | "label"> | undefined): string {
  const name = shortName(engine);
  const err = e as { code?: string; message?: string } | undefined;
  const msg = typeof err?.message === "string" ? err.message.trim() : "";
  if (err?.code === "network_error" || err?.code === "not_ready" || err?.code === "timeout") {
    return `Mini did not answer in time while opening ${name}. Try again, or open this tab in Built-in.`;
  }
  if (!msg) return `${name} could not open this page. Try again, or open this tab in Built-in.`;
  return /built-in/i.test(msg) ? msg : `${msg}${/[.!?]$/.test(msg) ? "" : "."} You can try again, or open this tab in Built-in.`;
}
