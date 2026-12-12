// Packet identity is Portal metadata, never inferred from titles or from an uploaded snapshot body.
export interface PacketLineage { packetId: string; revision: number }
export interface PacketRevision { snapshotId: string; revision: number; publishedAt: number; readable: boolean }
export interface PacketHistoryPage { revisions: PacketRevision[]; nextBefore: number | null }

const object = (raw: unknown): Record<string, unknown> | undefined =>
  raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : undefined;
const revisionOf = (raw: unknown): raw is number =>
  typeof raw === "number" && Number.isSafeInteger(raw) && raw > 0;

export function packetLineageOf(raw: unknown): PacketLineage | undefined {
  const r = object(raw);
  return typeof r?.packetId === "string" && /^[A-Za-z0-9_-]{16,80}$/.test(r.packetId) && revisionOf(r.revision)
    ? { packetId: r.packetId, revision: r.revision } : undefined;
}

export function packetHistoryOf(raw: unknown, packetId: string, before?: number): PacketHistoryPage {
  const r = object(raw);
  const invalid = () => new Error("The Portal did not confirm this packet's version history.");
  if (r?.packetId !== packetId || !Array.isArray(r.revisions) || r.revisions.length > 50) throw invalid();
  const seen = new Set<string>();
  let last = before ?? Infinity;
  const revisions = r.revisions.map((value: unknown): PacketRevision => {
    const v = object(value);
    if (!v || typeof v.snapshotId !== "string" || !v.snapshotId || seen.has(v.snapshotId)
      || !revisionOf(v.revision) || v.revision >= last
      || typeof v.publishedAt !== "number" || !Number.isFinite(v.publishedAt) || typeof v.readable !== "boolean") throw invalid();
    last = v.revision;
    seen.add(v.snapshotId);
    return { snapshotId: v.snapshotId, revision: v.revision, publishedAt: v.publishedAt, readable: v.readable };
  });
  if (r.nextBefore !== null && (!revisionOf(r.nextBefore) || r.nextBefore !== last || !revisions.length)) throw invalid();
  return { revisions, nextBefore: r.nextBefore };
}
