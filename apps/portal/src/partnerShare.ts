// Partner review (Prompt 40, docs/design/partner-review.md, docs/PORTAL_API.md § Partner review): one read-only project
// snapshot shared with one named person on another portal. Shapes, normalisers and words only. Pure (unit-tested).
import { viewOfSnapshot, type SnapshotView } from "./collab";

/** A reference as it travels in the direct message: `mini-share:<origin host>/<share id>`. */
const REF_RE = /mini-share:([a-z0-9.-]+(?::\d{1,5})?)\/(psh_[A-Za-z0-9_-]{1,64})/;

export interface ShareBlocker { code: string; message: string }

export interface SharePreview {
  recipient: { address: string; portal: string };
  allowed: boolean;
  blockers: ShareBlocker[];
  /** The direct message that leaves when the share is made. */
  leavesNow: { to: string; body: string };
  /** What the origin sends back on each open the recipient makes. */
  leavesOnEachOpen: { title: string; kind: string; content: string; bytes: number; sharedBy: string | null };
  staysHome: string[];
  cannotRecall: string;
}

export type ShareState = "live" | "revoked" | "snapshot_gone";
export type DeliveryState = "pending" | "retrying" | "delivered" | "refused" | "failed" | "unknown";

export interface ShareRecord {
  id: string;
  snapshotId: string;
  title: string;
  recipient: string;
  conversationId: string | null;
  createdBy: { id: string; name: string | null };
  createdAt: number;
  revokedAt: number | null;
  revokedBy: string | null;
  openCount: number;
  lastOpenedAt: number | null;
  state: ShareState;
  delivery: { state: DeliveryState; attempts?: number; nextAt?: number; error?: string | null };
}

export interface ShareList {
  pilot: { enabled: boolean; updatedBy: string | null; updatedAt: number | null; canEdit: boolean };
  shares: ShareRecord[];
  cannotRecall: string;
}

export interface OpenedShare {
  id: string;
  origin: string;
  title: string;
  kind: string;
  content: string;
  sharedBy: string | null;
  sharedAt: number | null;
  readOnly: true;
  cannotRecall: string;
}

const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const STATES: ShareState[] = ["live", "revoked", "snapshot_gone"];
const DELIVERY: DeliveryState[] = ["pending", "retrying", "delivered", "refused", "failed"];

/** The first share reference in a message body, as it should be pasted into the open box; `null` when there is none. */
export function findReference(text: string): string | null {
  const m = REF_RE.exec(text.trim());
  return m ? `mini-share:${m[1].toLowerCase()}/${m[2]}` : null;
}

export function normPreview(r: any): SharePreview {
  const each = r?.leavesOnEachOpen ?? {};
  return {
    recipient: { address: str(r?.recipient?.address) ?? "", portal: str(r?.recipient?.portal) ?? "" },
    allowed: r?.allowed === true,
    blockers: Array.isArray(r?.blockers) ? r.blockers.filter((b: any) => b && typeof b.code === "string").map((b: any) => ({ code: b.code, message: str(b.message) ?? b.code })) : [],
    leavesNow: { to: str(r?.leavesNow?.to) ?? "", body: str(r?.leavesNow?.body) ?? "" },
    leavesOnEachOpen: { title: str(each.title) ?? "", kind: str(each.kind) ?? "note", content: str(each.content) ?? "", bytes: num(each.bytes) ?? 0, sharedBy: str(each.sharedBy) },
    staysHome: Array.isArray(r?.staysHome) ? r.staysHome.filter((x: unknown) => typeof x === "string") : [],
    cannotRecall: str(r?.cannotRecall) ?? "",
  };
}

export function normRecord(r: any): ShareRecord {
  const d = r?.delivery ?? {};
  return {
    id: str(r?.id) ?? "",
    snapshotId: str(r?.snapshotId) ?? "",
    title: str(r?.title) ?? "",
    recipient: str(r?.recipient) ?? "",
    conversationId: str(r?.conversationId),
    createdBy: { id: str(r?.createdBy?.id) ?? "", name: str(r?.createdBy?.name) },
    createdAt: num(r?.createdAt) ?? 0,
    revokedAt: num(r?.revokedAt),
    revokedBy: str(r?.revokedBy),
    openCount: num(r?.openCount) ?? 0,
    lastOpenedAt: num(r?.lastOpenedAt),
    state: STATES.includes(r?.state) ? r.state : "live",
    delivery: {
      state: DELIVERY.includes(d.state) ? d.state : "unknown",
      ...(num(d.attempts) !== null ? { attempts: d.attempts } : {}),
      ...(num(d.nextAt) !== null ? { nextAt: d.nextAt } : {}),
      ...(d.error !== undefined ? { error: str(d.error) } : {}),
    },
  };
}

export function normList(r: any): ShareList {
  const p = r?.pilot ?? {};
  return {
    pilot: { enabled: p.enabled === true, updatedBy: str(p.updatedBy), updatedAt: num(p.updatedAt), canEdit: p.canEdit === true },
    shares: Array.isArray(r?.shares) ? r.shares.map(normRecord) : [],
    cannotRecall: str(r?.cannotRecall) ?? "",
  };
}

export function normOpened(r: any): OpenedShare {
  const s = r?.share ?? r ?? {};
  return {
    id: str(s.id) ?? "", origin: str(s.origin) ?? "", title: str(s.title) ?? "", kind: str(s.kind) ?? "note",
    content: str(s.content) ?? "", sharedBy: str(s.sharedBy), sharedAt: num(s.sharedAt), readOnly: true, cannotRecall: str(s.cannotRecall) ?? "",
  };
}

/** The stored snapshot text as something the snapshot viewer can show: JSON when it parses, else the text itself. */
export function contentView(content: string): SnapshotView {
  try { return viewOfSnapshot(JSON.parse(content)); } catch { return viewOfSnapshot(content); }
}

export const STATE_LABEL: Record<ShareState, { label: string; kind: "ok" | "neutral" | "warn" }> = {
  live: { label: "Can open", kind: "ok" },
  revoked: { label: "Revoked", kind: "neutral" },
  snapshot_gone: { label: "Snapshot gone", kind: "warn" },
};

/** Where the direct message carrying the reference is, in plain words. */
export function deliveryLabel(d: ShareRecord["delivery"]): { label: string; kind: "ok" | "neutral" | "warn" | "danger" } {
  switch (d.state) {
    case "delivered": return { label: "Delivered", kind: "ok" };
    case "pending": return { label: "Waiting to send", kind: "neutral" };
    case "retrying": return { label: `Retrying${d.attempts ? ` (${d.attempts} tries)` : ""}`, kind: "warn" };
    case "refused": return { label: "Refused by their portal", kind: "danger" };
    case "failed": return { label: "Not delivered", kind: "danger" };
    default: return { label: "Unknown", kind: "neutral" };
  }
}

/** Plain words for the codes an open can fail with (docs/PORTAL_API.md § Partner review). */
export function openErrorText(code: string, fallback: string): string {
  switch (code) {
    case "share_revoked": return "The sender's organisation has stopped access to this share.";
    case "share_unavailable": return "This share is not available to you. It may not exist, or it was made for someone else.";
    case "origin_unreachable": return "The sender's portal could not be reached. Try again later.";
    case "federation_disabled": return "Federation is off, either on this portal or on the sender's.";
    case "invalid_input": case "bad_request": return "That is not a partner share reference. It looks like mini-share:portal.example.com/psh_…";
    default: return fallback;
  }
}

/** One reply the partner wrote back in the share's direct message (PTL-22). */
export interface PartnerReply { id: string; at: number; body: string }

/**
 * The partner's own messages in the share's direct message since it was shared, newest last, at most `max` (PTL-22).
 * The sender's own messages, waiting sends and the portal's notices are never counted as the partner's.
 */
export function partnerReplies(messages: readonly unknown[], recipient: string, since: number, max = 10): PartnerReply[] {
  const out: PartnerReply[] = [];
  for (const raw of messages) {
    const m = (raw ?? {}) as { id?: unknown; from?: unknown; at?: unknown; body?: unknown; pending?: unknown; notice?: unknown };
    if (m.pending || m.notice || m.from !== recipient || typeof m.id !== "string") continue;
    const at = typeof m.at === "number" && Number.isFinite(m.at) ? m.at : 0;
    if (at < since) continue;
    out.push({ id: m.id, at, body: typeof m.body === "string" ? m.body : "" });
  }
  out.sort((a, b) => a.at - b.at);
  return out.slice(-max);
}
