// Publish result handling (UF8): the host forwards to the portal and returns the listing.
export interface PublishOutcome { status: "pending" | "approved" | "rejected" | "unknown"; text: string }

export function publishOutcome(res: unknown): PublishOutcome {
  const r = (res ?? {}) as Record<string, any>;
  const listing = (r.listing ?? r) as Record<string, any>;
  const s = String(listing.status ?? r.status ?? "").toLowerCase();
  if (s === "approved") return { status: "approved", text: "Approved. It is now in the catalog for that scope." };
  if (s === "pending") return { status: "pending", text: "Sent for approval. It appears in the catalog once an approver accepts it." };
  if (s === "rejected" || s === "blocked") return { status: "rejected", text: "An approver declined it." + (listing.note ? ` ${String(listing.note)}` : "") };
  return { status: "unknown", text: "Portal did not confirm the status. Check My listings before trying to publish again." };
}

// My listings (BLD-14, minimal): the caller's own portal submissions, with the status chips and their counts.
export type ListingStatus = "pending" | "approved" | "rejected" | "withdrawn";
export interface ListingRow { id: string; packageId: string; name: string; version: string; scopeKind: string; scopeId?: string; status: ListingStatus | string; requestedAt: number; note?: string }

/** Chip order and labels of the vision's myListings: Pending, Approved, Sent back (rejected), Withdrawn. */
export const LISTING_CHIPS: { value: ListingStatus; label: string }[] = [
  { value: "pending", label: "Pending" }, { value: "approved", label: "Approved" }, { value: "rejected", label: "Sent back" }, { value: "withdrawn", label: "Withdrawn" },
];
export const listingStatusLabel = (s: string): string => LISTING_CHIPS.find((c) => c.value === s)?.label ?? (s ? s[0]!.toUpperCase() + s.slice(1) : "Unknown");

export function listingCounts(rows: { status: string }[]): Record<ListingStatus, number> {
  const n = (s: string) => rows.filter((r) => r.status === s).length;
  return { pending: n("pending"), approved: n("approved"), rejected: n("rejected"), withdrawn: n("withdrawn") };
}

/** The portal's listing (`{listings:[…]}` or a bare list; scope flat or nested) as one row. */
export function normalizeListing(r: any): ListingRow {
  return {
    id: String(r?.id ?? ""), packageId: String(r?.packageId ?? r?.package?.id ?? ""), name: String(r?.name ?? r?.package?.name ?? r?.packageId ?? ""),
    version: String(r?.version ?? ""), scopeKind: String(r?.scopeKind ?? r?.scope?.kind ?? "user"), scopeId: r?.scopeId ?? r?.scope?.id ?? undefined,
    status: String(r?.status ?? ""), requestedAt: Number(r?.requestedAt ?? 0) || 0, note: typeof r?.note === "string" && r.note ? r.note : undefined,
  };
}

/** Rows asked for by `userId` (a listing's requester is an id or `{id,name}`), newest first. */
export function myListingRows(raw: unknown, userId: string): ListingRow[] {
  const list = Array.isArray(raw) ? raw : (raw as { listings?: unknown } | null)?.listings;
  if (!Array.isArray(list)) throw new Error("Portal did not return a listings array.");
  const mine = list.filter((r) => { const by = r?.requestedBy; return (typeof by === "string" ? by : by?.id) === userId; });
  return mine.map(normalizeListing).sort((a, b) => b.requestedAt - a.requestedAt);
}
