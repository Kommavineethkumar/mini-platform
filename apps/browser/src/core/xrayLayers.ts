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

const LAYER_NAMES: Record<Purpose, string> = {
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

function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} ${bytes === 1 ? "byte" : "bytes"}`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} kB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** A layer's or a site's figures: "3 scripts · 410 kB", "2 scripts · over 88 kB", or "1 script" with no size known. */
export function layerFigures(n: number, bytes: number | null, partial = false): string {
  return bytes ? `${files(n)} · ${partial ? "over " : ""}${size(bytes)}` : files(n);
}

/** The line under the title: "14 scripts, 10 of them from other sites, which sent 82% of the script code." */
export function layersLine(l: Layers): string {
  if (!l.scripts) return "No script files from any site so far";
  const from = !l.outside ? "all from this site" : l.outside === l.scripts ? (l.scripts === 1 ? "from another site" : "all from other sites") : `${l.outside} of them from other sites`;
  const share = l.outside && l.outside < l.scripts && l.outsideShare != null ? `, which sent ${l.outsideShare}% of the script code` : "";
  return `${files(l.scripts)}, ${from}${share}.`;
}
