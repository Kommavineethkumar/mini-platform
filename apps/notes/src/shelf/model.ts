// The sources rail of the Notes view (Notes as the one place to look at kept things): Notes' own groupings of its notes
// (Written, Captured) and, after them, one entry per source of each app that answers `kept.items` (kept/client.ts). Pure:
// no UI, no SDK. What another app answers is shown, never stored: see shelf/useShelf.ts.
import { ICONS } from "@mini/kit";
import type { KeptItem, KeptProvider, KeptSource } from "@mini/sdk/kept";
import { kindOf, type NoteKind } from "../core";
import { KIND_ICON, KIND_PLURAL } from "../kinds";
import type { KeptReason } from "../kept/client";

/** One source of one app: the app Notes ASKED (never one named in an answer) and one of its source ids. */
export interface ShelfKey { appId: string; source: string }

export const shelfKeyId = (k: ShelfKey): string => `${k.appId}/${k.source}`;
export const sameKey = (a: ShelfKey | null | undefined, b: ShelfKey | null | undefined): boolean => !!a && !!b && a.appId === b.appId && a.source === b.source;

const APP_ID = /^[a-z0-9][a-z0-9.-]{1,99}$/;
const SOURCE_ID = /^[a-z0-9-]{1,32}$/;
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what an item id may not hold
const ITEM_ID = /^[^\u0000-\u001f\u007f-\u009f]{1,128}$/;

/**
 * The `source` view param, `"dev.mini.agent/memory"`: an app id and one of its source ids, or null for anything else.
 * Only the shape is checked here; whether that app answers here and has that source is checked against the rail before
 * it is used (an unknown one shows every note).
 */
export function shelfParam(v: unknown): ShelfKey | null {
  if (typeof v !== "string" || v.length > 140) return null;
  const at = v.lastIndexOf("/");
  const appId = v.slice(0, at), source = v.slice(at + 1);
  return at > 0 && APP_ID.test(appId) && SOURCE_ID.test(source) ? { appId, source } : null;
}

/** The `item` view param that goes with `source`: a provider's item id as `parseKeptItem` takes ids, or null. */
export function shelfItemParam(v: unknown): string | null {
  return typeof v === "string" && ITEM_ID.test(v) && v.trim() === v ? v : null;
}

/** A provider and the sources it named in its last list answer (null: it did not answer). */
export interface RailProvider { provider: KeptProvider; sources: KeptSource[] | null }

export type RailEntry =
  /** `count` is left out while Notes' own list is not loaded yet: no number is better than a "0" that is not true. */
  | { kind: "notes"; id: string; filter: NoteKind | null; label: string; icon: string; count?: number }
  | { kind: "kept"; id: string; key: ShelfKey; provider: KeptProvider; source: KeptSource; label: string; icon: string; count?: number; private: boolean };

export interface RailGroup { id: string; label: string; entries: RailEntry[] }

/** Notes' own groupings: what a person wrote, and what they captured from somewhere else. */
export const WRITTEN: readonly NoteKind[] = ["note", "notebook", "recipe"];
export const CAPTURED: readonly NoteKind[] = ["clip", "bookmark", "transcript"];
/**
 * When an entry is in the rail, one rule for Notes' own entries and every app's sources alike:
 *  - "All notes" and Notes, the kind a person meets first, are always there, with "0" when there are none (a new note
 *    lands there, so it is not taken away); Clips follows the next rule and appears with the first clip saved;
 *  - any other entry is there while it holds something: a count above 0, or no count given (an app need not count);
 *  - and the entry in view stays, whatever its count, so what is shown is never missing from the rail.
 * So a Notes bookmark with none kept does not sit as "Bookmarks 0" beside the Browser's own bookmarks, and an app's
 * empty source ("Skills 0", "Notebook pages 0") waits until it holds something. A group with no entry left (an app, or
 * Captured before anything is captured) is not drawn. Nor is "Notes" while every note is one: "All notes" is then the same list.
 */
const ALWAYS: ReadonlySet<NoteKind> = new Set(["note"]);

export const ALL_NOTES_LABEL = "All notes";

/** A kit icon by name, when the name is one; otherwise a plain box. */
export const kitIcon = (name: string | undefined, fallback = "box"): string => (name && Object.hasOwn(ICONS, name) ? name : fallback);

/**
 * The rail: "All notes", Written and Captured (Notes' own kinds, with counts; a notebook or recipe kind only when the
 * library has one, or it is the filter in use), then a group per app that answered, named after it, one entry per source
 * with its count when it gave one and a lock when only the person can read it. An app that did not answer has no entry.
 */
export function railGroups(notes: readonly { kind?: unknown }[] | null, activeKind: NoteKind | null, providers: readonly RailProvider[], current: ShelfKey | null = null, total?: number): RailGroup[] {
  const counts = new Map<NoteKind, number>();
  for (const n of notes ?? []) { const k = kindOf(n); counts.set(k, (counts.get(k) ?? 0) + 1); }
  const known = notes !== null;
  const count = (n: number) => (known ? { count: n } : {});
  // Only the newest notes are here: how many of each kind there are is not known, how many in all is.
  const kindCount = (n: number) => (total === undefined ? count(n) : {});
  const kindEntry = (k: NoteKind): RailEntry => ({ kind: "notes", id: `kind:${k}`, filter: k, label: KIND_PLURAL[k], icon: KIND_ICON[k], ...kindCount(counts.get(k) ?? 0) });
  const offered = (k: NoteKind) => ALWAYS.has(k) || counts.has(k) || k === activeKind;
  const groups: RailGroup[] = [
    { id: "all", label: "", entries: [{ kind: "notes", id: "all", filter: null, label: ALL_NOTES_LABEL, icon: "layers", ...count(total ?? notes?.length ?? 0) }] },
    { id: "written", label: "Written", entries: WRITTEN.filter(offered).map(kindEntry) },
    { id: "captured", label: "Captured", entries: CAPTURED.filter(offered).map(kindEntry) },
  ];
  if (activeKind === null && ![...counts.keys()].some((k) => k !== "note")) groups.splice(1);
  for (const { provider, sources } of providers) {
    const shown = (sources ?? []).filter((s) => s.count !== 0 || sameKey(current, { appId: provider.appId, source: s.id }));
    if (!shown.length) continue;
    groups.push({
      id: `app:${provider.appId}`, label: provider.appName,
      entries: shown.map((s) => ({
        kind: "kept", id: `kept:${provider.appId}/${s.id}`, key: { appId: provider.appId, source: s.id }, provider, source: s,
        label: s.label, icon: kitIcon(s.icon), ...(s.count !== undefined ? { count: s.count } : {}), private: s.private === true,
      })),
    });
  }
  return groups.filter((g) => g.id === "all" || g.entries.length > 0);
}

/** The entry of `key` in the rail, when that app answered with that source. */
export function findKept(groups: readonly RailGroup[], key: ShelfKey | null): Extract<RailEntry, { kind: "kept" }> | undefined {
  if (!key) return undefined;
  for (const g of groups) for (const e of g.entries) if (e.kind === "kept" && sameKey(e.key, key)) return e;
  return undefined;
}

/** Rows grouped under their `scope` ("Follows you everywhere", "This project"), in the order the provider gave them. */
export function groupByScope(items: readonly KeptItem[]): { label: string; items: KeptItem[] }[] {
  const out = new Map<string, KeptItem[]>();
  for (const i of items) {
    const k = i.scope ?? "";
    const g = out.get(k);
    if (g) g.push(i);
    else out.set(k, [i]);
  }
  return [...out].map(([label, items]) => ({ label, items }));
}

/** The badges the rows carry ("Fact", "Preference"), with how many of the loaded rows carry each, for the filter. */
export function badgeFilters(items: readonly KeptItem[]): { badge: string; count: number }[] {
  const out = new Map<string, number>();
  for (const i of items) if (i.badge) out.set(i.badge, (out.get(i.badge) ?? 0) + 1);
  return [...out].map(([badge, count]) => ({ badge, count }));
}

/** What a source shows when its app gave nothing usable, in plain words. `retry`: whether asking again can help. */
export function reasonWords(reason: KeptReason, app: string): { title: string; sub: string; retry: boolean } {
  switch (reason) {
    case "timeout": return { title: `${app} did not answer in time`, sub: "It may be busy. Try again in a moment.", retry: true };
    case "refused": return { title: `${app} did not allow this`, sub: `A rule for ${app} says no to Notes showing these.`, retry: false };
    case "held": return { title: "Waiting for your answer", sub: `Notes asked ${app} once. Answer in Requests, then open this again.`, retry: false };
    case "absent": return { title: `${app} is not here`, sub: `${app} is not installed or not on in this workspace.`, retry: false };
    default: return { title: `Could not read this from ${app}`, sub: "Something went wrong on its side. Try again.", retry: true };
  }
}

/** A count as people write it: "1,284". */
export const countWords = (n: number): string => n.toLocaleString("en-US");

/** Where a row lives, said on the row and in its detail: the app Notes asked, never one named in its answer. */
export const keptIn = (app: string, priv: boolean): string => (priv ? `Kept in ${app} · only you` : `Kept in ${app}`);
