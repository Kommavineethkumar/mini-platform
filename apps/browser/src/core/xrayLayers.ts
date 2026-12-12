// Labs: X-ray (browse.html#xray), scripts as layers: "scripts become layers" ("First party · 4 scripts · 61 kB", "Ads ·
// 3 scripts · 410 kB"). The script files this page's current document loaded, read from the engine's request log
// (CONTRACT `network`) from when X-ray's counts began (`origins` `since`), are folded into layers: this site, then each
// purpose Mini's bundled owners list knows (core/xrayOwners.ts), then the sites it doesn't know. Each address is cut down
// to its site on the spot; nothing is kept, sent or shown but sites, counts and sizes. Pure.
import { siteOfOrigin } from "./xray";
import { ownerOf, type Purpose } from "./xrayOwners";
import type { NetworkEntry } from "../webview";

export type LayerKey = "own" | Purpose | "unknown";

export interface LayerSite { site: string; scripts: number; bytes: number | null; sizePartial: boolean }
export interface Layer {
  key: LayerKey;
  name: string;
  scripts: number;
  /** Bytes of the scripts whose size the engine knew; null when it knew none. */
  bytes: number | null;
  /** Some scripts in this layer came without a size, so `bytes` is a floor. */
  sizePartial: boolean;
  sites: LayerSite[];
}
export interface Layers {
  layers: Layer[];
  scripts: number;
  /** Scripts from a site other than the page's own. */
  outside: number;
  /** The share, in whole percent, of script bytes that came from other sites; null unless every script had a size. */
  outsideShare: number | null;
  /** The engine's log may have rolled past the start of this page, so some early scripts may be missing. */
  partial: boolean;
}

export const LAYER_NAMES: Record<Purpose, string> = {
  ads: "Ads", analytics: "Analytics", tags: "Tag managers", social: "Social", fonts: "Fonts", files: "Files and code",
  video: "Video", recording: "Session recording", errors: "Error reports", chat: "Support chat", payments: "Payments",
  consent: "Cookie banners", comments: "Comments", checks: "Bot checks", marketing: "Marketing", experiments: "Experiments",
};

/** How many entries one read of the engine's log can return (CONTRACT `network`, ring buffer of 500). */
export const LOG_READ = 500;

/** Script files the page loaded since `since`, folded into layers: this site first, then by size, then by count. */
export function layersOf(entries: readonly NetworkEntry[], top: string | null, since: number): Layers {
  const own = top ? siteOfOrigin(top) : "";
  const by = new Map<LayerKey, Layer>();
  let scripts = 0, outside = 0, ownBytes = 0, allBytes = 0, unsized = 0;
  const inWindow = entries.filter((e) => e.ts >= since);
  for (const e of inWindow) {
    if (e.type !== "script" || e.failed) continue;
    const site = siteOfOrigin(e.url);
    if (!site) continue;
    const isOwn = !!own && site === own;
    const purpose = isOwn ? null : ownerOf(site)?.purpose ?? null;
    const key: LayerKey = isOwn ? "own" : purpose ?? "unknown";
    const layer = by.get(key) ?? { key, name: key === "own" ? "This site" : key === "unknown" ? "Sites Mini doesn't know" : LAYER_NAMES[key], scripts: 0, bytes: null, sizePartial: false, sites: [] };
    let row = layer.sites.find((s) => s.site === site);
    if (!row) { row = { site, scripts: 0, bytes: null, sizePartial: false }; layer.sites.push(row); }
    const b = typeof e.bytes === "number" && e.bytes > 0 ? e.bytes : null;
    row.scripts++;
    layer.scripts++;
    scripts++;
    if (!isOwn) outside++;
    if (b == null) { layer.sizePartial = true; row.sizePartial = true; unsized++; }
    else {
      row.bytes = (row.bytes ?? 0) + b;
      layer.bytes = (layer.bytes ?? 0) + b;
      allBytes += b;
      if (isOwn) ownBytes += b;
    }
    by.set(key, layer);
  }
  for (const l of by.values()) l.sites.sort((a, b) => (b.bytes ?? 0) - (a.bytes ?? 0) || b.scripts - a.scripts || a.site.localeCompare(b.site));
  const layers = [...by.values()].sort((a, b) => Number(b.key === "own") - Number(a.key === "own") || Number(a.key === "unknown") - Number(b.key === "unknown") || (b.bytes ?? 0) - (a.bytes ?? 0) || b.scripts - a.scripts || a.name.localeCompare(b.name));
  const outsideShare = scripts && !unsized && allBytes > 0 ? Math.round(((allBytes - ownBytes) / allBytes) * 100) : null;
  // A full read whose oldest entry is already inside this page's window may have lost earlier ones to the ring buffer.
  const partial = entries.length >= LOG_READ && inWindow.length === entries.length;
  return { layers, scripts, outside, outsideShare, partial };
}

const files = (n: number) => `${n} ${n === 1 ? "script" : "scripts"}`;

/** "512 bytes", "61 kB", "1.2 MB". */
export function sizeWords(bytes: number): string {
  if (bytes < 1024) return `${bytes} ${bytes === 1 ? "byte" : "bytes"}`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} kB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** A layer's or a site's figures: "3 scripts · 410 kB", "2 scripts · over 88 kB", or "1 script" with no size known. */
export function layerFigures(n: number, bytes: number | null, partial = false): string {
  return bytes ? `${files(n)} · ${partial ? "over " : ""}${sizeWords(bytes)}` : files(n);
}

/** The line under the title: "14 scripts, 10 of them from other sites, which sent 82% of the script code." */
export function layersLine(l: Layers): string {
  if (!l.scripts) return "No script files from any site so far";
  const from = !l.outside ? "all from this site" : l.outside === l.scripts ? (l.scripts === 1 ? "from another site" : "all from other sites") : `${l.outside} of them from other sites`;
  const share = l.outside && l.outside < l.scripts && l.outsideShare != null ? `, which sent ${l.outsideShare}% of the script code` : "";
  return `${files(l.scripts)}, ${from}${share}.`;
}

// ---- Cut a layer (BRW-20 content blocking; browse.html#xray "cut a thread"): a layer of other sites' scripts can be cut
// on this site in one press, through the existing cut path (xrayCuts.ts `setCuts`), and undone the same way. Pure: this
// only says which sites the press would cut and what the words say; nothing is cut until the person presses.

/** Purposes pages often need to work, so their Cut says it may break the page. */
const NEEDED: readonly LayerKey[] = ["files", "fonts", "video", "payments", "chat", "checks", "tags", "consent", "comments", "unknown"];

/** The sites a layer's Cut would cut on this site: never this site's own layer or the page's own site, never a site the
 *  page's own company runs per Mini's list, and never one already cut here or let through here. */
export function layerCutSites(layer: Layer, page: string, cut: readonly string[], letThrough: readonly string[] = []): string[] {
  if (layer.key === "own" || !page) return [];
  const pageOwner = ownerOf(page)?.company;
  return layer.sites.map((s) => s.site).filter((site) => {
    if (site === page || cut.includes(site) || letThrough.includes(site)) return false;
    return !(pageOwner && ownerOf(site)?.company === pageOwner);
  });
}

/** Every other site in the layer is already cut here, so the layer only says so. */
export function layerAllCut(layer: Layer, cut: readonly string[]): boolean {
  return layer.key !== "own" && layer.sites.length > 0 && layer.sites.every((s) => cut.includes(s.site));
}

const joinSites = (s: readonly string[]) => (s.length <= 1 ? s.join("") : `${s.slice(0, -1).join(", ")} and ${s[s.length - 1]}`);

/** What the press will do: "Pages of news.test load nothing more from doubleclick.net and amazon-adsystem.com." with a
 *  warning for what pages often need, and a note for sites the page's own company runs, which stay. */
export function layerCutTitle(layer: Layer, sites: readonly string[], page: string): string {
  const kept = layer.sites.length - sites.length;
  const needs = layer.key === "unknown"
    ? " Mini doesn't know what these sites are for, so this may break the page."
    : NEEDED.includes(layer.key) ? ` Pages often need ${layer.name.toLowerCase()} to work, so this may break the page.` : "";
  const rest = kept > 0 ? ` ${kept === 1 ? "One site in this layer stays" : `${kept} sites in this layer stay`}: already cut, let through or run by the same company as ${page}.` : "";
  return `Pages of ${page} load nothing more from ${joinSites(sites)}.${needs}${rest}`;
}

/** The button: "Cut" for one site, "Cut 3" for more. */
export const layerCutButton = (sites: readonly string[]): string => (sites.length === 1 ? "Cut" : `Cut ${sites.length}`);
