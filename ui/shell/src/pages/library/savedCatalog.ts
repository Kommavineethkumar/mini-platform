// LIB-27 and LIB-24: the Library's catalogue sources. Each source is one place the catalogue came from: Mini's own built-in
// catalogue ("local") or a connected portal ("portal:<account>"). The last good list of each source is saved on this device,
// so with no network (or no host) the Library still lists what a portal offered, says it is offline and when the list was saved.
// Nothing here is sent anywhere: it is a copy of what the host already gave this shell. Pure apart from read/save.
import type { CatalogEntry, ContextsTree } from "@mini/types";

export const SAVED_KEY = "mini.library.savedCatalog";
/** At most this many entries are kept per source, and this many contexts (oldest dropped first). */
const MAX_PER_SOURCE = 400;
const MAX_CONTEXTS = 8;

/** A catalogue entry as saved: the card's words only (no manifest, capabilities or widgets), never installed state. */
export type SavedEntry = Pick<CatalogEntry, "packageId" | "version" | "name" | "publisher" | "description" | "category" | "scopeKind" | "scopeId" | "availability" | "source" | "kind"> & { icon?: string; summary?: string };
export interface SavedSource { at: number; entries: SavedEntry[] }
export type SavedCatalog = Record<string, SavedSource>;
type Store = Record<string, { at: number; sources: SavedCatalog }>;

/** An entry shown from a saved list: `savedAt` says so, and it cannot be installed or updated from here. */
export type WithSaved<T> = T & { savedAt?: number };

const cut = (s: unknown, n: number) => (typeof s === "string" ? (s.length > n ? `${s.slice(0, n - 1)}…` : s) : undefined);

export function trimEntry(e: CatalogEntry & { summary?: string | null }): SavedEntry {
  const icon = typeof e.icon === "string" && e.icon.length <= 2048 ? e.icon : undefined;
  const summary = cut(e.summary, 240);
  return {
    packageId: e.packageId, version: e.version, name: cut(e.name, 120) ?? e.packageId, publisher: cut(e.publisher, 120) ?? "",
    description: cut(e.description, 400) ?? "", category: e.category, scopeKind: e.scopeKind, ...(e.scopeId ? { scopeId: e.scopeId } : {}),
    availability: e.availability, source: e.source, ...(e.kind ? { kind: e.kind } : {}), ...(icon ? { icon } : {}), ...(summary ? { summary } : {}),
  };
}

/** Group a live catalogue by source, trimmed for saving. */
export function bySource(entries: readonly CatalogEntry[]): SavedCatalog {
  const out: SavedCatalog = {};
  for (const e of entries) {
    if (!e || typeof e.source !== "string" || typeof e.packageId !== "string") continue;
    const s = out[e.source] ?? { at: 0, entries: [] };
    s.entries.push(trimEntry(e));
    out[e.source] = s;
  }
  for (const s of Object.values(out)) s.entries = s.entries.slice(0, MAX_PER_SOURCE);
  return out;
}

/**
 * The saved catalogue after a good read: each source the read returned replaces its saved list; a source the read did not
 * return (its portal was unreachable) keeps the list saved before. Sources named in `drop` (an account no longer connected) go.
 */
export function mergeSave(prev: SavedCatalog | undefined, live: readonly CatalogEntry[], now: number, drop: readonly string[] = []): SavedCatalog {
  const next: SavedCatalog = { ...(prev ?? {}) };
  for (const [source, s] of Object.entries(bySource(live))) next[source] = { at: now, entries: s.entries };
  for (const d of drop) delete next[d];
  return next;
}

export const contextKey = (c: { account?: string; org?: string; workspace?: string; project?: string } | undefined) =>
  c ? [c.account ?? "", c.org ?? "", c.workspace ?? "", c.project ?? ""].join("|") : "";

function readStore(): Store {
  try {
    const raw = localStorage.getItem(SAVED_KEY);
    const v = raw ? JSON.parse(raw) as unknown : undefined;
    return v && typeof v === "object" && !Array.isArray(v) ? v as Store : {};
  } catch { return {}; }
}

export function readSaved(ctx: string): SavedCatalog | undefined {
  const s = readStore()[ctx]?.sources;
  if (!s || typeof s !== "object") return undefined;
  const out: SavedCatalog = {};
  for (const [k, v] of Object.entries(s)) if (v && typeof v.at === "number" && Array.isArray(v.entries)) out[k] = v;
  return Object.keys(out).length ? out : undefined;
}

export function writeSaved(ctx: string, cat: SavedCatalog, now: number): void {
  try {
    const store = readStore();
    store[ctx] = { at: now, sources: cat };
    const keep = Object.entries(store).sort((a, b) => (b[1]?.at ?? 0) - (a[1]?.at ?? 0)).slice(0, MAX_CONTEXTS);
    localStorage.setItem(SAVED_KEY, JSON.stringify(Object.fromEntries(keep)));
  } catch { /* storage full or off: the Library simply has nothing saved next time */ }
}

// ---------------------------------------------------------------- sources

/** The source a card names (LIB-24): Mini's built-in catalogue, or the portal it came from. */
export function sourceLabel(source: string, tree: ContextsTree | undefined): string {
  if (source === "local") return "Built in";
  if (source.startsWith("portal:")) {
    const acct = tree?.accounts.find((a) => a.id === source.slice("portal:".length));
    try { if (acct?.portalUrl) return new URL(acct.portalUrl).hostname; } catch { /* not a URL: the plain name below */ }
    return "Portal";
  }
  return source;
}

/** Every source that offers each package, the one the card uses first (dedupeCatalog keeps one entry per package). */
export function sourcesByPackage(entries: readonly Pick<CatalogEntry, "packageId" | "source">[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const e of entries) {
    const list = out.get(e.packageId) ?? [];
    if (!list.includes(e.source)) list.push(e.source);
    out.set(e.packageId, list);
  }
  return out;
}
export const cardSources = (e: Pick<CatalogEntry, "packageId" | "source">, all: Map<string, string[]>) =>
  [e.source, ...(all.get(e.packageId) ?? []).filter((s) => s !== e.source)];

export interface SourceRow { source: string; label: string; state: "builtin" | "online" | "saved" | "none"; count: number; savedAt?: number; line: string }

const savedDay = (at: number) => new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short" });

/**
 * Which sources are offline. With no host answer (`hostDown`) every source is; with no network every portal is; otherwise a
 * portal is offline when the host said it could not check an app installed from it (`uncheckedAccounts`).
 */
export function offlineSources(o: { portals: readonly string[]; online: boolean; hostDown: boolean; uncheckedAccounts: ReadonlySet<string> }): Set<string> {
  const out = new Set<string>();
  if (o.hostDown) out.add("local");
  for (const p of o.portals) if (o.hostDown || !o.online || o.uncheckedAccounts.has(p.slice("portal:".length))) out.add(p);
  return out;
}

/** One line per source for the "sources" note, shown only while one is offline. */
export function sourceRows(o: { live: readonly CatalogEntry[]; saved: SavedCatalog | undefined; offline: ReadonlySet<string>; portals: readonly string[]; tree: ContextsTree | undefined }): SourceRow[] {
  const count = (s: string) => o.live.filter((e) => e.source === s).length;
  const rows: SourceRow[] = [];
  const sources = ["local", ...o.portals.filter((p) => p !== "local")];
  for (const s of sources) {
    const label = sourceLabel(s, o.tree);
    const saved = o.saved?.[s];
    if (!o.offline.has(s)) {
      const n = count(s);
      rows.push(s === "local"
        ? { source: s, label, state: "builtin", count: n, line: `${n} built-in ${n === 1 ? "app" : "apps"}. They still list and install.` }
        : { source: s, label, state: "online", count: n, line: "Up to date." });
    } else if (saved?.entries.length) {
      const why = s === "local" ? "Mini isn’t answering." : "Offline.";
      rows.push({ source: s, label, state: "saved", count: saved.entries.length, savedAt: saved.at, line: `${why} Showing what was saved on ${savedDay(saved.at)}.` });
    } else {
      rows.push({ source: s, label, state: "none", count: 0, line: s === "local" ? "Mini isn’t answering." : "Offline. Nothing from it was saved on this device yet." });
    }
  }
  return rows;
}

/**
 * The live catalogue plus the saved entries of offline sources, for packages the live one does not have. Saved entries carry
 * `savedAt` and are never installed or up for update; `installed` is read from the apps installed here.
 */
export function withSaved<T extends CatalogEntry>(live: readonly T[], saved: SavedCatalog | undefined, offline: ReadonlySet<string>, installedIds: ReadonlySet<string>): WithSaved<T>[] {
  const have = new Set(live.map((e) => e.packageId));
  const out: WithSaved<T>[] = [...live];
  for (const s of offline) {
    const src = saved?.[s];
    if (!src) continue;
    for (const e of src.entries) {
      if (have.has(e.packageId)) continue;
      have.add(e.packageId);
      out.push({ ...e, installed: installedIds.has(e.packageId), updateAvailable: false, savedAt: src.at } as unknown as WithSaved<T>);
    }
  }
  return out;
}
