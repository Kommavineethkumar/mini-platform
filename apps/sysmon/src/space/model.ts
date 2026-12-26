// What the disk space map shows, from the host's sizes by folder and plain kind: the parts and what is inside them, what can be
// freed, what grew, and what clearing really gave back. An older host gives folders without kinds; then each folder is one part.
// Pure.
import { appName, bytes, clock } from "../core/format";
import type { MetricsDisk, MetricsDiskCategory } from "../core/types";
import { tidyAppId } from "@mini/types/appNames";

export interface Part {
  /** `caches`, or `caches/pages` for a kind inside it. */
  id: string;
  label: string;
  bytes: number;
  /** What Mini can clear of it right now. */
  freeable: number;
  /** The folder it belongs to, which gives its colour. */
  folder: string;
  inside: Part[];
}

const bySize = (a: Part, b: Part) => b.bytes - a.bytes || (a.id < b.id ? -1 : 1);

/** Mini's folders, largest first, each with the kinds inside it. Empty ones are left out, and so is the only kind in a folder. */
export function partsOf(disk: MetricsDisk): Part[] {
  return disk.categories.filter((c) => c.bytes > 0).map((c): Part => {
    const inside = (c.parts ?? []).filter((p) => p.bytes > 0)
      .map((p): Part => ({ id: `${c.id}/${p.id}`, label: p.label, bytes: p.bytes, freeable: p.clearableBytes, folder: c.id, inside: [] })).sort(bySize);
    return { id: c.id, label: c.label, bytes: c.bytes, freeable: c.clearableBytes, folder: c.id, inside: inside.length > 1 ? inside : [] };
  }).sort(bySize);
}

export const partById = (parts: readonly Part[], id: string | null): Part | null =>
  parts.flatMap((p) => [p, ...p.inside]).find((p) => p.id === id) ?? null;

const cachesOf = (disk: MetricsDisk): MetricsDiskCategory | undefined => disk.categories.find((c) => c.id === "caches");

/** What Mini can clear in all: only what the host itself says it may, which is copies it builds again. */
export const freeable = (disk: MetricsDisk): number => cachesOf(disk)?.clearableBytes ?? 0;

/** One line of the review. `kind`: null when this Mini clears all of it or nothing. */
export interface Choice { kind: string | null; label: string; bytes: number }

/** What can be ticked. Kinds are offered only where the host tells them apart: an older one would clear all of it whatever was ticked. */
export function choicesOf(disk: MetricsDisk): Choice[] {
  const c = cachesOf(disk);
  if (!c || c.clearableBytes <= 0) return [];
  const kinds = (c.parts ?? []).filter((p) => p.clearableBytes > 0).sort((a, b) => b.clearableBytes - a.clearableBytes);
  return kinds.length ? kinds.map((p) => ({ kind: p.id, label: p.label, bytes: p.clearableBytes })) : [{ kind: null, label: c.label, bytes: c.clearableBytes }];
}

/** Caches that stay whatever is ticked, because Mini or a browser is using them. A download that has not finished is not one. */
export function inUse(disk: MetricsDisk): number {
  const c = cachesOf(disk);
  if (!c) return 0;
  return Math.max(0, c.bytes - c.clearableBytes - (c.parts?.find((p) => p.id === "downloads")?.bytes ?? 0));
}

/** How large the ticked kinds are now: all of the caches when no kinds are told apart. */
const sizeOf = (disk: MetricsDisk, kinds: readonly string[] | null): number => {
  const c = cachesOf(disk);
  return !c ? 0 : kinds === null ? c.bytes : (c.parts ?? []).filter((p) => kinds.includes(p.id)).reduce((s, p) => s + p.bytes, 0);
};

/**
 * What clearing really gave back: the sizes counted before it less the sizes counted after. Null when either count is not whole, or
 * the second did not start after the first, since a difference would then be a guess.
 */
export function freedBetween(before: MetricsDisk, after: MetricsDisk, kinds: readonly string[] | null): number | null {
  if (!before.scannedAt || !after.scannedAt || before.partial || after.partial || after.scannedAt <= before.scannedAt) return null;
  return Math.max(0, sizeOf(before, kinds) - sizeOf(after, kinds));
}

/** What changed since an earlier whole count, by part id. */
export interface Growth { since: number; by: ReadonlyMap<string, number> }

const sizes = (disk: MetricsDisk) => new Map(disk.categories.flatMap((c) => [[c.id, c.bytes] as const, ...(c.parts ?? []).map((p) => [`${c.id}/${p.id}`, p.bytes] as const)]));

/** Since the first count of this run, which the host keeps. For an older host, since the first one this page saw (`seen`). */
export function growthOf(disk: MetricsDisk, seen: MetricsDisk | null): Growth | null {
  const by = new Map<string, number>();
  if (disk.beforeAt) {
    for (const c of disk.categories) {
      if (c.beforeBytes !== undefined) by.set(c.id, c.bytes - c.beforeBytes);
      for (const p of c.parts ?? []) if (p.beforeBytes !== undefined) by.set(`${c.id}/${p.id}`, p.bytes - p.beforeBytes);
    }
    return { since: disk.beforeAt, by };
  }
  if (!seen?.scannedAt || !disk.scannedAt || seen.partial || disk.partial || seen.scannedAt >= disk.scannedAt) return null;
  const before = sizes(seen);
  for (const [id, now] of sizes(disk)) by.set(id, now - (before.get(id) ?? 0));
  return { since: seen.scannedAt, by };
}

const WORTH = 1024 * 1024;

/** `+300 MB`, for a part that grew by at least 1 MB and a hundredth of its size; smaller changes are Mini at work. */
export function grewWords(growth: Growth | null, part: Part): string | null {
  const d = growth?.by.get(part.id) ?? 0;
  return d >= WORTH && d >= part.bytes / 100 ? `+${bytes(d)}` : null;
}

/** `9:12 AM`, with the day when it was not today. */
export function whenWords(t: number, now: number): string {
  const day = (x: number) => new Date(x).toDateString();
  if (day(t) === day(now)) return clock(t, false);
  const d = new Date(t).toLocaleDateString([], now - t < 6 * 86_400_000 ? { weekday: "long" } : { day: "numeric", month: "long" });
  return `${d}, ${clock(t, false)}`;
}

/** One sentence on what grew most, or that nothing did. Null without an earlier count to compare with. */
export function sinceWords(growth: Growth | null, parts: readonly Part[], now: number): string | null {
  if (!growth) return null;
  const grew = parts.filter((p) => grewWords(growth, p)).sort((a, b) => (growth.by.get(b.id) ?? 0) - (growth.by.get(a.id) ?? 0));
  const when = whenWords(growth.since, now);
  if (!grew.length) return `Nothing grew much since ${when}.`;
  return `Grew most since ${when}: ${grew.slice(0, 2).map((p) => `${p.label} (${grewWords(growth, p)})`).join(" and ")}.`;
}

/** Which browsers kept their caches because they are open: "Chromium is open, so its copies stayed." */
export function stillOpenWords(skipped: readonly string[]): string | null {
  const names = [...new Set(skipped.map((id) => (id.includes(".") ? appName(id) : tidyAppId(id)).replace(/ engine$/, "")))];
  const last = names.pop();
  if (!last) return null;
  return names.length ? `${names.join(", ")} and ${last} are open, so their copies stayed. Close the pages open in them to clear those too.` : `${last} is open, so its copies stayed. Close the pages open in it to clear those too.`;
}
