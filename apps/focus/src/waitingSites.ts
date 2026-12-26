// Sites that wait while you focus (Labs, Mini's own `labs.siteswait`, off by default). The person's list of sites, whether they wait
// for the block that runs, and the pages the Browser kept for later. Pure: the worker answers the Browser from it (worker.ts) and
// SitesWait.tsx draws it. It is the person's own choice and no lock, so every word here says "wait", never "blocked".

/** The word the shell sends Focus and the Browser about the switch (ui/shell/src/frame/sitesWait.ts). */
export const SITES_WAIT_COMMAND = "labs.siteswait";
export const BROWSER_APP = "dev.mini.browser";
/** The `storage.kv` keys, one of each per workspace on this device. */
export const SITES_KEY = "focus.sites", KEPT_KEY = "focus.sitesKept";
export const SITES_MAX = 40, KEPT_MAX = 30;
/** A kept page goes a day after it was kept, looked at or not. */
export const KEPT_FOR_MS = 24 * 3_600_000;
/** "Leave them open" pressed before a block counts for the next one, but not for one started much later. */
const NEXT_FOR_MS = 12 * 3_600_000;

/** Offered in the editor, none chosen. */
export const STARTERS: readonly string[] = ["youtube.com", "instagram.com", "tiktok.com", "facebook.com", "x.com", "reddit.com", "netflix.com"];

export interface WaitingSites {
  sites: string[];
  /** The sites stay open for one block: the one with this start, or the next to start after this moment. */
  open?: { block: string } | { at: number };
}
export interface KeptPage { id: string; url: string; title: string; at: number }
/** The parts of a session this reads. */
export interface BlockNow { title?: string; startedAt?: string; endsAt?: string; status: string; durationMin?: number }

const rec = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {});

// ------------------------------------------------------------------ one site, from what was typed or pasted

const HOW = "Type a site’s address, like example.com.";
/** Whole countries' worth of sites, not one. */
const TOO_WIDE = /^(ac|co|com|edu|gov|net|org)\.[a-z]{2}$/;

/** The site in an address, as it is shown and kept: lower case, no `www.`, the port only when there is one. */
export function siteOf(text: string): { site: string } | { problem: string } {
  const t = text.trim();
  if (!t || /\s/.test(t)) return { problem: HOW };
  const web = /^https?:\/\//i.test(t);
  // "mailto:", "file:" and the like; "localhost:3000" is an address with a port.
  if (!web && /^[a-z][a-z0-9+.-]*:(?!\d)/i.test(t)) return { problem: HOW };
  const typed = (web ? t.replace(/^https?:\/\//i, "") : t).split(/[/?#]/)[0] ?? "";
  if (!web && typed.includes("@")) return { problem: "That looks like an email address. Type a site’s address, like example.com." };
  let u: URL;
  try { u = new URL(web ? t : `http://${t}`); } catch { return { problem: HOW }; }
  const host = bare(u.hostname);
  const local = host === "localhost" || host.endsWith(".localhost"), v4 = /^\d+(\.\d+){3}$/.test(host), v6 = host.startsWith("[");
  // "3.5" reads as an address of a computer; only one written out in full is meant as one.
  if (v4 ? !typed.startsWith(host) : !v6 && !local && !/^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/.test(host)) return { problem: HOW };
  if (TOO_WIDE.test(host)) return { problem: `Many sites end in ${host}. Type the whole address of one, like example.${host}.` };
  const port = u.port ? `:${u.port}` : "";
  // One written in its own letters is shown that way: "bücher.de" and not "xn--bcher-kva.de".
  const own = bare(typed.replace(/^.*@/, "").replace(/:\d*$/, "").normalize("NFC").toLowerCase());
  return { site: (sameHost(own, host) ? own : host) + port };
}
const bare = (host: string): string => { const h = host.toLowerCase().replace(/\.$/, ""); return h.startsWith("www.") && h.slice(4).includes(".") ? h.slice(4) : h; };
const sameHost = (own: string, host: string): boolean => { try { return bare(new URL(`http://${own}`).hostname) === host; } catch { return false; } };
/** The same site however it was written. */
const key = (site: string): string => { try { return new URL(`http://${site}`).host; } catch { return site; } };
export const hasSite = (sites: readonly string[], site: string): boolean => sites.some((s) => key(s) === key(site));

// ------------------------------------------------------------------ the list

export function parseSites(v: unknown): WaitingSites {
  const o = rec(v), open = rec(o.open);
  const sites = Array.isArray(o.sites) ? o.sites.filter((s): s is string => typeof s === "string" && s !== "" && s.length <= 260) : [];
  return {
    sites: [...new Set(sites)].slice(0, SITES_MAX),
    ...(typeof open.block === "string" ? { open: { block: open.block } } : typeof open.at === "number" ? { open: { at: open.at } } : {}),
  };
}
/** Nothing is kept of an empty list. */
export const packSites = (w: WaitingSites): unknown => (w.sites.length ? w : undefined);

/** The same in place of `stored`, which must have been read: a list that could not be is not written over. */
export function packSitesOver(w: WaitingSites, stored: unknown): unknown {
  if (stored !== undefined && stored !== null && !Array.isArray(rec(stored).sites)) throw new Error("The sites could not be read.");
  return packSites(w);
}

export function withSite(w: WaitingSites, site: string): WaitingSites {
  return hasSite(w.sites, site) || w.sites.length >= SITES_MAX ? w : { ...w, sites: [...w.sites, site] };
}
export function withoutSite(w: WaitingSites, site: string): WaitingSites {
  return hasSite(w.sites, site) ? { ...w, sites: w.sites.filter((s) => key(s) !== key(site)) } : w;
}

/** "youtube.com", "youtube.com and x.com", "youtube.com, x.com and 2 more". */
export function sitesInWords(sites: readonly string[]): string {
  const [a = "", b, c] = sites;
  if (!b) return a;
  if (!c) return `${a} and ${b}`;
  return sites.length === 3 ? `${a}, ${b} and ${c}` : `${a}, ${b} and ${sites.length - 2}\u00a0more`;
}

// ------------------------------------------------------------------ this block

const runs = (s: BlockNow | undefined): s is BlockNow & { startedAt: string } => !!s?.startedAt && (s.status === "active" || s.status === "paused");

/** The choice to leave them open, tied to the block it was made for once that block has started. The same value when nothing changes. */
export function tieOpen(w: WaitingSites, s: BlockNow | undefined, now: number): WaitingSites {
  if (!w.open) return w;
  const { open: _gone, ...rest } = w;
  if ("block" in w.open) return runs(s) && s.startedAt !== w.open.block ? rest : w;
  if (now - w.open.at > NEXT_FOR_MS) return rest;
  return runs(s) && Date.parse(s.startedAt) >= w.open.at ? { ...rest, open: { block: s.startedAt } } : w;
}

/** Whether the sites stay open for the block that runs, or, while none does, for the next one. */
export function leftOpen(w: WaitingSites, s: BlockNow | undefined, now: number): boolean {
  const { open } = tieOpen(w, s, now);
  return !!open && (runs(s) ? "block" in open : "at" in open);
}

export function setLeftOpen(w: WaitingSites, s: BlockNow | undefined, open: boolean, now: number): WaitingSites {
  const { open: _was, ...rest } = w;
  return open ? { ...rest, open: runs(s) ? { block: s.startedAt } : { at: now } } : rest;
}

/** What the Browser is told: which sites wait, until when, and for what. Null when none does: no block, one that is paused or whose
 *  time has run out (also in the computer's sleep), no sites, or the person left them open. */
export function waitsNow(w: WaitingSites, s: BlockNow | undefined, now: number): { startedAt: number; until: number; title: string; sites: string[] } | null {
  if (s?.status !== "active" || !w.sites.length) return null;
  const startedAt = Date.parse(s.startedAt ?? ""), until = Date.parse(s.endsAt ?? "");
  if (!Number.isFinite(startedAt) || !(until > now) || leftOpen(w, s, now)) return null;
  return { startedAt, until, title: s.title ?? "", sites: w.sites };
}

// ------------------------------------------------------------------ the pages that were kept

const WEB = /^https?:\/\/[^\s/]+/i;

export function parseKept(v: unknown, now: number): KeptPage[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((x): KeptPage[] => {
    const o = rec(x);
    if (typeof o.id !== "string" || typeof o.url !== "string" || !WEB.test(o.url) || typeof o.at !== "number" || !(now - o.at < KEPT_FOR_MS)) return [];
    return [{ id: o.id, url: o.url, title: typeof o.title === "string" ? o.title : "", at: o.at }];
  }).slice(-KEPT_MAX);
}
/** What is stored, without the pages whose day is over; the same value when there is none, so nothing is written. */
export const pruneKept = (v: unknown, now: number): unknown => { const l = parseKept(v, now); if (!Array.isArray(v) || l.length === v.length) return v; const odd = oddKept(v, now); return l.length + odd.length < v.length ? packKept(l, v, now) : v; };
/** Rows of today that cannot be read here. They wait out their day like the others. */
const oddKept = (stored: unknown, now: number): unknown[] => (Array.isArray(stored) ? stored.filter((x) => { const at = rec(x).at; return typeof at === "number" && now - at < KEPT_FOR_MS && !parseKept([x], now).length; }) : []);
export const packKept = (list: KeptPage[], stored: unknown, now: number): unknown => { const all = [...oddKept(stored, now), ...list]; return all.length ? all : undefined; };

/** A page from the Browser, or null when it is not one: `id` names the time the person reached for it, so a page that moves on to
 *  another address while it waits is still one page. */
export function keptFrom(input: unknown, now: number): KeptPage | null {
  const o = rec(input);
  if (typeof o.id !== "string" || !o.id || o.id.length > 120 || typeof o.url !== "string" || o.url.length > 4000 || !WEB.test(o.url)) return null;
  // A name and a password in an address are never written down.
  const url = o.url.replace(/^(https?:\/\/)[^/?#@]*@/i, "$1");
  const title = typeof o.title === "string" ? o.title.replace(/\s+/g, " ").trim().slice(0, 200).replace(/[\uD800-\uDBFF]$/, "") : "";
  return { id: o.id, url, title, at: now };
}
/** Newest last; the same address is kept once. */
export function withKept(list: KeptPage[], p: KeptPage): KeptPage[] {
  const had = list.find((x) => x.id === p.id);
  if (had && had.url === p.url && had.title === p.title) return list;
  return [...list.filter((x) => x.id !== p.id && x.url !== p.url), p].slice(-KEPT_MAX);
}
export const withoutKept = (list: KeptPage[], id: string): KeptPage[] => (list.some((x) => x.id === id) ? list.filter((x) => x.id !== id) : list);

/** A kept page's name and, beside it, where it is. One that was never opened has no title yet, so its address stands for it. */
export function keptWords(p: KeptPage): { name: string; where: string } {
  let host = p.url, path = "";
  try { const u = new URL(p.url); host = bare(u.host); path = `${u.pathname}${u.search}`.replace(/\/$/, ""); } catch { /* shown as it is */ }
  return p.title ? { name: p.title, where: host } : { name: `${host}${path}`, where: "" };
}
