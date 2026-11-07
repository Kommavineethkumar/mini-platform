// Publish result handling (UF8): the host forwards to the portal and returns the listing.
export interface PublishOutcome { status: "pending" | "approved" | "rejected" | "unknown"; text: string }

export function publishOutcome(res: unknown): PublishOutcome {
  const r = (res ?? {}) as Record<string, any>;
  const listing = (r.listing ?? r) as Record<string, any>;
  const s = String(listing.status ?? r.status ?? "").toLowerCase();
  if (s === "approved") return { status: "approved", text: "Approved. It is now in the catalog for that scope." };
  if (s === "pending") return { status: "pending", text: "Sent for approval. It appears in the catalog once an approver accepts it." };
  if (s === "rejected" || s === "blocked") return { status: "rejected", text: "An approver declined it." + (listing.note ? ` ${String(listing.note)}` : "") };
  return { status: "unknown", text: "Published. The portal did not report a status." };
}
