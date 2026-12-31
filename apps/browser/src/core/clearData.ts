// Clear cookies and site data (PAR10): what the person chose, turned into the host's `data.clear` arguments (CONTRACT § 3.1.1), and
// the engine's answer turned into plain words. No calls here: clearData.ts and ui/ClearData.tsx make them.
import { rangeStart, type HistoryRange } from "./history";

export type DataKind = "cookies" | "cache" | "storage";
export const DATA_KINDS: readonly DataKind[] = ["cookies", "cache", "storage"];
/** What each kind is called where the person chooses it. */
export const KIND_LABELS: Record<DataKind, string> = {
  cookies: "Cookies and sign-ins",
  cache: "Cached images and files",
  storage: "Site data",
};
const KIND_WORDS: Record<DataKind, string> = { cookies: "cookies", cache: "cached files", storage: "site data" };

export interface ClearArgs { store: string; kinds: DataKind[]; origins?: string[]; since?: number; engine?: string }
export interface ClearResult { cleared: boolean; engine: string; store: string; kinds: DataKind[] }

/**
 * The origins of a site the person typed or a page's address: `example.com` or `https://example.com/page` give both its https
 * and its http origin, the address's own scheme first (a site's cookies and storage can be under either); an address with a
 * port gives that one origin.
 * `null` for anything that is not a web site.
 */
export function siteOrigins(input: string): string[] | null {
  const text = input.trim();
  if (!text || /\s/.test(text)) return null;
  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(text);
  let url: URL;
  try { url = new URL(hasScheme ? text : `https://${text}`); } catch { return null; }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (!url.hostname || url.username || url.password) return null;
  // A bare word such as "news" is not a site; "localhost" and an address with a port or a dot are.
  if (!hasScheme && !url.hostname.includes(".") && url.hostname !== "localhost" && !url.port) return null;
  if (url.port) return [url.origin];
  const other = url.protocol === "https:" ? `http://${url.host}` : `https://${url.host}`;
  return [url.origin, other];
}

/**
 * Where the panel starts for the engine Mini browses with. The built-in engines ("system", "cef") start at the last hour with
 * everything ticked. An engine pack clears over CDP, which takes no time and no site-wide site data, so it starts at
 * Everything with Site data unticked: the first press then does what was shown instead of being refused.
 */
export function clearStart(engine?: string): { range: HistoryRange; kinds: DataKind[] } {
  const pack = !!engine && engine !== "system" && engine !== "cef";
  return pack ? { range: "all", kinds: ["cookies", "cache"] } : { range: "hour", kinds: [...DATA_KINDS] };
}

/** The host's arguments for a choice: every site when `origins` is absent, all time for `"all"`. */
export function clearArgs(choice: { store: string; kinds: readonly DataKind[]; range: HistoryRange; origins?: string[]; engine?: string }, now = Date.now()): ClearArgs {
  const kinds = DATA_KINDS.filter((k) => choice.kinds.includes(k));
  const args: ClearArgs = { store: choice.store, kinds };
  if (choice.origins?.length) args.origins = [...choice.origins];
  if (choice.range !== "all") args.since = Math.max(1, Math.floor(rangeStart(choice.range, now)));
  if (choice.engine) args.engine = choice.engine;
  return args;
}

const list = (words: string[]) => words.length <= 1 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
const RANGE_WORDS: Record<HistoryRange, string> = { hour: " from the last hour", today: " from today", week: " from the last 7 days", all: "" };

/** What a finished clear says: "Cleared cookies and cached files from the last hour." */
export function clearDone(kinds: readonly DataKind[], range: HistoryRange, site?: string): string {
  const what = list(DATA_KINDS.filter((k) => kinds.includes(k)).map((k) => KIND_WORDS[k]));
  return `Cleared ${what}${site ? ` for ${site}` : ""}${RANGE_WORDS[range]}.`;
}

/**
 * The words for a clear that did not happen. An engine that cannot do what was chosen says why (`detail.reason`), and each
 * reason says what the person can choose instead. Nothing was cleared in any of these cases.
 */
export function clearProblem(e: unknown): string {
  const err = e as { code?: string; message?: string; detail?: { reason?: string; code?: string } } | undefined;
  switch (err?.detail?.reason) {
    case "since": return "This engine can only clear all time. Choose Everything to clear it. Nothing was cleared.";
    case "cache_by_site": return "This engine keeps one cache for every site, so it can clear cached files only for all sites. Nothing was cleared.";
    case "storage_all_sites": return "This engine can clear site data only for a site you name. Name a site, or leave out Site data. Nothing was cleared.";
    case "unsupported": return "The engine Mini browses with can’t clear browsing data yet. Nothing was cleared.";
  }
  if (err?.code === "forbidden") return "Only you can clear browsing data, here in Browser. Nothing was cleared.";
  if (err?.code === "unsupported_role") return "The engine Mini browses with can’t clear this yet. Nothing was cleared.";
  return "Couldn’t clear browsing data. Try again in a moment.";
}
