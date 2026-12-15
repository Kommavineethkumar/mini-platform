// Engine as a lens (Labs, browse.html#engine-lens): the words and choices behind the colour ring on the address. Pure: no DOM, no
// host calls. The ring's colour says which engine draws this tab; the lens lists the engines the host reported, says in one plain
// sentence why this tab uses its engine and what turning to another would change, and whether the site can remember the choice.
// Nothing here adds an engine: only rows of `GET /api/v1/engines` are offered, and only those that can run now can be picked.
import { ruleFor, shortName, siteOf, usable, type EngineInfo, type SiteRules } from "./model";

/** The three lens colours: Built-in (green), WebKit (blue), Chromium (orange). */
export type LensKind = "builtin" | "webkit" | "chromium";

export function lensKind(e: Pick<EngineInfo, "builtIn" | "family"> | undefined): LensKind {
  if (!e || e.builtIn) return "builtin";
  return e.family === "chromium" ? "chromium" : "webkit";
}

/** The host a rule for this address was saved under: the address's own host, else the closest parent domain that has one. */
export function ruleHostFor(rules: SiteRules, url: string): string | undefined {
  const engine = ruleFor(rules, url);
  if (!engine) return undefined;
  let host = siteOf(url);
  while (host) {
    if (rules[host] === engine) return host;
    const dot = host.indexOf(".");
    if (dot < 0) return undefined;
    host = host.slice(dot + 1);
  }
  return undefined;
}

export interface LensWhyIn {
  engines: EngineInfo[];
  /** The engine this tab shows now. Undefined when the host listed no engines. */
  here: string | undefined;
  /** The engine new tabs use. */
  current: string | undefined;
  /** The engine the person turned this tab to, if any. */
  tabEngine?: string | null;
  rules: SiteRules;
  url: string;
}

const nameOf = (engines: EngineInfo[], id: string | null | undefined) => shortName(id ? engines.find((e) => e.id === id) : undefined);

/** One sentence: why this tab is drawn by the engine it is. */
export function lensWhy(i: LensWhyIn): string {
  if (!i.here || !i.engines.some((e) => e.id === i.here)) return "This version of Mini lists one engine, so every page opens in Built-in.";
  const name = nameOf(i.engines, i.here);
  const rule = ruleFor(i.rules, i.url);
  const ruleHost = ruleHostFor(i.rules, i.url);
  if (i.tabEngine && i.tabEngine === i.here) return `You turned this tab to ${name}.`;
  if (rule && rule === i.here && ruleHost) return `${ruleHost} is set to always open in ${name}.`;
  if (rule && rule !== i.here && ruleHost) return `${ruleHost} is set to open in ${nameOf(i.engines, rule)}, but this tab stayed in ${name}.`;
  if (i.here === i.current) return `${name} is the engine new tabs use.`;
  return `This tab opened in ${name}.`;
}

/** What each engine is, in words a person can weigh. Only facts about the family, never about a particular site. */
const ABOUT: Record<LensKind, string> = {
  builtin: "Built-in is the engine that comes with your computer: the lightest, with nothing extra to download.",
  webkit: "WebKit draws pages the way Safari does.",
  chromium: "Chromium draws pages the way Chrome does, so sites made for Chrome tend to work fully. It usually needs more memory.",
};

/** One plain sentence (or two) on what turning this tab from one engine to another changes. */
export function lensChange(from: EngineInfo | undefined, to: EngineInfo, opts: { remembered?: string } = {}): string {
  const name = shortName(to);
  if (from && from.id === to.id) return `This tab already uses ${name}. ${ABOUT[lensKind(to)]}`;
  const site = opts.remembered ? ` ${opts.remembered} opens in ${name} from now on.` : " Other tabs stay as they are.";
  return `${ABOUT[lensKind(to)]} This tab reloads in ${name}; anything typed on the page and not sent may be lost.${site}`;
}

export type LensState = "here" | "ready" | "download" | "busy" | "broken" | "unavailable";

export interface LensOption { id: string; kind: LensKind; name: string; state: LensState; note: string; info: EngineInfo }

const mb = (n?: number) => (n == null ? "" : ` (${Math.round(n / 1024 / 1024)} MB)`);
const BUSY = new Set(["downloading", "unpacking", "extracting", "warming", "starting", "verifying"]);

/**
 * The lenses to show: every engine the host listed, Built-in first. Only `ready` ones can be turned to from the lens; a pack that is
 * not downloaded is shown honestly and left to Engine options, so the lens never starts a download by itself.
 */
export function lensOptions(engines: EngineInfo[], here: string | undefined): LensOption[] {
  const ordered = [...engines].sort((a, b) => Number(b.builtIn) - Number(a.builtIn));
  return ordered.map((e) => {
    const base = { id: e.id, kind: lensKind(e), name: shortName(e), info: e };
    if (e.id === here) return { ...base, state: "here", note: "In use on this tab" };
    if (!e.available) return { ...base, state: "unavailable", note: e.reason?.trim() || "Not available on this computer" };
    if (e.download?.phase && BUSY.has(e.download.phase)) return { ...base, state: "busy", note: `Getting ready: ${e.download.phase}` };
    if (e.startError) return { ...base, state: "broken", note: "Cannot start right now. See How Mini browses." };
    if (!usable(e)) return { ...base, state: "download", note: `Not downloaded yet${mb(e.downloadBytes)}. Get it in How Mini browses.` };
    return { ...base, state: "ready", note: "" };
  });
}

/** How many lenses can be turned to at all (the one in use included). One means there is nothing to switch to on this build. */
export const turnable = (engines: EngineInfo[]): number => engines.filter((e) => usable(e) && !e.startError).length;

export interface LensSiteIn { url: string; private: boolean; driving: boolean; engines: EngineInfo[] }

/** Whether "Always open this site in this engine" can be ticked here, and if not, the honest reason. */
export function lensSite(i: LensSiteIn): { can: boolean; note?: string } {
  if (!siteOf(i.url)) return { can: false, note: "Only web addresses can keep an engine." };
  if (i.private) return { can: false, note: "Private tabs don't remember sites." };
  if (turnable(i.engines) < 2) return { can: false, note: "Only one engine can run on this computer, so there is nothing for a site to remember yet." };
  if (i.driving) return { can: false, note: "The Agent is using this tab. Take it back to change its engine." };
  return { can: true };
}
