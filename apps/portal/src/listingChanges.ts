// BLD-15: what changed in a submitted version since the package's version before it, read from the two manifests the portal keeps.
// The portal keeps each version's manifest, digest and size, not its files, so the reviewer sees changes to what the app declares
// (permissions, actions, widgets, views) and its size, never a line diff of its code. BLD-16: whether the reviewer is the submitter.
import type { Listing, PackageVersion } from "./types";

/** -1, 0 or 1 comparing two versions part by part ("1.10.0" after "1.9.2"); a pre-release ("1.0.0-beta") comes before its release. */
export function compareVersions(a: string, b: string): number {
  const split = (v: string) => { const [core = "", pre] = v.split("-", 2); return { nums: core.split(".").map((n) => Number.parseInt(n, 10) || 0), pre }; };
  const x = split(a), y = split(b);
  for (let i = 0; i < Math.max(x.nums.length, y.nums.length); i++) {
    const d = (x.nums[i] ?? 0) - (y.nums[i] ?? 0);
    if (d) return d < 0 ? -1 : 1;
  }
  if (x.pre === y.pre) return 0;
  if (x.pre === undefined) return 1;
  if (y.pre === undefined) return -1;
  return x.pre < y.pre ? -1 : 1;
}

/** The version just before `version` among the package's versions, or null for the first one. */
export function previousVersion(versions: readonly PackageVersion[], version: string): PackageVersion | null {
  const older = versions.filter((v) => compareVersions(v.version, version) < 0);
  if (!older.length) return null;
  return older.reduce((a, b) => (compareVersions(b.version, a.version) > 0 ? b : a));
}

export type ChangeKind = "added" | "removed" | "changed";
/** One row of the changes table: what it is about, and what happened to it. */
export interface ChangeRow { what: string; kind: ChangeKind; detail: string }

interface Cap { id: string; hosts?: string[]; roots?: string[]; mode?: string; [k: string]: unknown }

const asList = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const capsOf = (m: unknown): Cap[] => asList((m as Record<string, unknown> | null)?.capabilities)
  .filter((c): c is Cap => !!c && typeof c === "object" && typeof (c as Cap).id === "string");
const idsOf = (m: unknown, key: string): string[] => asList((m as Record<string, unknown> | null)?.[key])
  .map((x) => (x && typeof x === "object" ? (x as { id?: unknown }).id : undefined)).filter((x): x is string => typeof x === "string");
const strs = (v: unknown) => asList(v).filter((x): x is string => typeof x === "string");

/** How one permission's reach changed: hosts or folders added or dropped, read only to read and change. */
function capDetail(before: Cap, after: Cap): string | null {
  const parts: string[] = [];
  for (const [key, word] of [["hosts", "hosts"], ["roots", "folders"]] as const) {
    const was = strs(before[key]), now = strs(after[key]);
    const add = now.filter((x) => !was.includes(x)), drop = was.filter((x) => !now.includes(x));
    if (add.length) parts.push(`adds ${word} ${add.join(", ")}`);
    if (drop.length) parts.push(`drops ${word} ${drop.join(", ")}`);
  }
  const wm = before.mode ?? "r", nm = after.mode ?? "r";
  if (wm !== nm && (before.mode !== undefined || after.mode !== undefined)) parts.push(nm === "rw" ? "can now change files, not only read them" : "now only reads files");
  return parts.length ? parts.join("; ") : null;
}

/** Every change between two manifests that a reviewer should read, permissions first. */
export function manifestChanges(before: unknown, after: unknown): ChangeRow[] {
  const rows: ChangeRow[] = [];
  const was = capsOf(before), now = capsOf(after);
  for (const c of now) {
    const old = was.find((x) => x.id === c.id);
    if (!old) rows.push({ what: c.id, kind: "added", detail: "New permission" });
    else { const d = capDetail(old, c); if (d) rows.push({ what: c.id, kind: "changed", detail: d }); }
  }
  for (const c of was) if (!now.some((x) => x.id === c.id)) rows.push({ what: c.id, kind: "removed", detail: "No longer asked for" });
  for (const [key, word] of [["actions", "Action"], ["widgets", "Widget"], ["views", "View"]] as const) {
    const a = idsOf(before, key), b = idsOf(after, key);
    for (const id of b) if (!a.includes(id)) rows.push({ what: id, kind: "added", detail: `New ${word.toLowerCase()}` });
    for (const id of a) if (!b.includes(id)) rows.push({ what: id, kind: "removed", detail: `${word} removed` });
  }
  return rows;
}

// The Portal keeps the complete manifest on each version row. The listing's permission summary is not a manifest.
const CONNECTION_FIELDS = ["provides", "consumes"] as const;
type ConnectionField = typeof CONNECTION_FIELDS[number];
type Connection = { spec: string; features: string[]; optional: boolean };
type ConnectionManifest = { id: string; declarations: Record<ConnectionField, Map<string, Connection>> };
type ListingVersion = Pick<Listing, "version" | "capabilities" | "size"> & Partial<Pick<Listing, "packageId">>;

const record = (v: unknown): Record<string, unknown> | null =>
  v !== null && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null;

function readConnections(row: PackageVersion, packageId?: string): ConnectionManifest | null {
  const m = record(row.manifest);
  const publisher = record(m?.publisher);
  if (m?.schema !== "mini.app/v1" || typeof m.id !== "string" || !m.id || m.version !== row.version ||
      typeof m.name !== "string" || typeof publisher?.id !== "string" || typeof publisher.name !== "string" ||
      (packageId !== undefined && m.id !== packageId)) return null;
  const declarations: ConnectionManifest["declarations"] = { provides: new Map(), consumes: new Map() };
  for (const key of CONNECTION_FIELDS) {
    const rows = m[key];
    // Omission is an empty declaration in a known complete v1 mini app manifest, not in a legacy/summary row.
    if (rows === undefined) continue;
    if (!Array.isArray(rows)) return null;
    for (const item of rows) {
      const d = record(item);
      const spec = d?.[key === "provides" ? "version" : "range"];
      if (!d || typeof d.id !== "string" || !d.id || typeof spec !== "string" || !spec || declarations[key].has(d.id)) return null;
      const features = d.features;
      if (features !== undefined && (!Array.isArray(features) || !features.every((f): f is string => typeof f === "string"))) return null;
      if (key === "consumes" && d.optional !== undefined && typeof d.optional !== "boolean") return null;
      // The link contract defaults to optional; only an explicit false makes a used connection required.
      declarations[key].set(d.id, { spec, features: [...new Set<string>(features ?? [])].sort(), optional: d.optional !== false });
    }
  }
  return { id: m.id, declarations };
}

function connectionChanges(before: ConnectionManifest, after: ConnectionManifest): ChangeRow[] {
  const rows: ChangeRow[] = [];
  for (const key of CONNECTION_FIELDS) {
    const old = before.declarations[key], now = after.declarations[key];
    const offered = key === "provides", role = offered ? "Offered" : "Used", version = offered ? "version" : "range";
    const words = (x: Connection) => `${role} ${version}: ${x.spec}${offered ? "" : x.optional ? " (optional)" : " (required)"}${x.features.length ? `; features: ${x.features.join(", ")}` : ""}`;
    for (const [id, current] of now) {
      const prev = old.get(id);
      if (!prev) { rows.push({ what: id, kind: "added", detail: words(current) }); continue; }
      const changes: string[] = [];
      if (prev.spec !== current.spec) changes.push(`${role} ${version}: ${prev.spec} → ${current.spec}`);
      if (!offered && prev.optional !== current.optional) changes.push(current.optional ? "Required → optional" : "Optional → required");
      const added = current.features.filter((f) => !prev.features.includes(f));
      const removed = prev.features.filter((f) => !current.features.includes(f));
      if (added.length) changes.push(`${role} features added: ${added.join(", ")}`);
      if (removed.length) changes.push(`${role} features removed: ${removed.join(", ")}`);
      if (changes.length) rows.push({ what: id, kind: "changed", detail: changes.join("; ") });
    }
    for (const [id, prev] of old) if (!now.has(id)) rows.push({ what: id, kind: "removed", detail: words(prev) });
  }
  return rows;
}

export interface VersionChanges {
  /** The version compared with; null when this is the package's first version. */
  from: string | null;
  rows: ChangeRow[];
  /** Only a change to the stored declarations, never compatibility or availability. */
  connections?: ChangeRow[] | "unverified";
  /** Bytes bigger (positive) or smaller than the version before; null without both sizes. */
  sizeDelta: number | null;
}

/** What changed in the listing's version since the one before it, from the package's versions as the portal lists them. */
export function versionChanges(listing: ListingVersion, versions: readonly PackageVersion[]): VersionChanges {
  const cur = versions.find((v) => v.version === listing.version);
  const prev = previousVersion(versions, listing.version);
  if (!prev) return { from: null, rows: [], sizeDelta: null };
  const after = cur?.manifest ?? { capabilities: listing.capabilities ?? [] };
  const size = cur?.size ?? listing.size;
  const previousConnections = readConnections(prev, listing.packageId);
  const currentConnections = cur ? readConnections(cur, listing.packageId) : null;
  const connections = previousConnections && currentConnections && previousConnections.id === currentConnections.id
    ? connectionChanges(previousConnections, currentConnections) : "unverified";
  return {
    from: prev.version, rows: manifestChanges(prev.manifest, after),
    ...(connections === "unverified" || connections.length > 0 ? { connections } : {}),
    sizeDelta: typeof size === "number" && typeof prev.size === "number" ? size - prev.size : null,
  };
}

/** "+3.2 KB", "−0.4 KB" or "same size". */
export function sizeWords(delta: number): string {
  if (delta === 0) return "same size";
  const kb = Math.abs(delta) / 1024;
  return `${delta > 0 ? "+" : "−"}${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
}

/**
 * BLD-16: the note an approver reads on their own submission. The portal lets anyone who approves for the listing's place approve
 * their own request (it has no organisation setting that turns this off), so the note says so, plainly, rather than blocking.
 */
export function ownSubmissionNote(listing: Pick<Listing, "requestedBy">, meId: string | undefined): string | null {
  if (!meId || listing.requestedBy !== meId) return null;
  return "You submitted this. You can approve it yourself because you approve for this place; your decision is kept in the activity log under your name.";
}
