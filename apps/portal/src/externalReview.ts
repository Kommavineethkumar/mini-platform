// How an inbox row words a linked external review (Prompt 39): where it comes from, whether Mini is current, and which
// fields are mirrored from the provider versus owned by Mini. Pure, so it is tested without the DOM.

import type { ExternalReview } from "@mini/types";

/** The item's address, only when it is http(s): the mirror comes from outside, so nothing else becomes a link. */
export function safeHref(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
  } catch {
    return null;
  }
}

export function ago(at: number, now: number): string {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}

const FIELD_WORDS: Record<string, string> = {
  kind: "kind", number: "number", title: "title", url: "link", state: "state", author: "author", updatedAt: "last change",
  assignee: "reviewer", column: "column", notes: "notes", due: "due date", comments: "comments",
};

export interface ExternalReviewWords {
  /** "Pull request #42 in acme/widgets" */
  label: string;
  /** "Open pull request #42" */
  open: string;
  href: string | null;
  /** The upstream state, as the provider says it. */
  upstream: string;
  status: string;
  tone: "ok" | "warn" | "off";
  mirrored: string;
  miniOwned: string;
}

export function externalReviewWords(r: ExternalReview, now: number): ExternalReviewWords {
  const what = r.item.kind === "issue" ? "issue" : "pull request";
  const What = what[0].toUpperCase() + what.slice(1);
  const since = `last updated ${ago(r.lastSyncedAt, now)}`;
  const [status, tone]: [string, ExternalReviewWords["tone"]] =
    r.state === "current" ? [`Up to date · ${since}`, "ok"]
    : r.state === "stale" ? [`Mini could not reach ${r.source.provider} · showing what it had, ${since}. You can keep working.`, "warn"]
    : r.state === "no_access" ? [`Mini lost access to ${r.source.scope} · ${since}`, "warn"]
    : [`Disconnected from ${r.source.scope} · ${since}`, "off"];
  const words = (fields: string[]) => fields.map((f) => FIELD_WORDS[f] ?? f).join(", ");
  return {
    label: `${What} #${r.item.number} in ${r.source.scope}`,
    open: `Open ${what} #${r.item.number}`,
    href: safeHref(r.item.url),
    upstream: r.item.state,
    status,
    tone,
    mirrored: `Mirrored from ${r.source.provider} (read-only): ${words(r.mirrored)}`,
    miniOwned: `Mini owns: ${words(r.miniOwned)}`,
  };
}

// ---------------------------------------------------------------- connecting a source and linking an item (CR P39-1)

/** A connected provider scope as `GET /projects/{p}/review-links` lists it. The portal never returns its secret. */
export type ReviewSource = ExternalReview["source"] & { projectId: string; createdAt: number; updatedAt: number };

/** What connecting a source answers. `secret` is the signing secret, present only on the answer that made it: the view shows
 * it once for the person to copy and keeps it nowhere else. */
export interface ConnectedSource {
  source: ReviewSource;
  created: boolean;
  secret?: string;
}

export type ReviewItemKind = ExternalReview["item"]["kind"];

/** The same rule the portal applies to a scope (`clean_scope`), so the form can say what is wrong before it asks. */
export function scopeError(scope: string): string | null {
  const t = scope.trim();
  if (!t) return "Enter the repository or project, like acme/widgets.";
  if (t.length > 120 || !/^[A-Za-z0-9._/-]+$/.test(t) || t.includes("..")) return "Use letters, digits and - _ . / only, like acme/widgets.";
  return null;
}

/** The item number as a positive whole number, or null when the text is not one. */
export function itemNumber(text: string): number | null {
  const t = text.trim().replace(/^#/, "");
  if (!/^\d{1,15}$/.test(t)) return null;
  const n = Number(t);
  return n > 0 && Number.isSafeInteger(n) ? n : null;
}

export const SOURCE_STATUS: Record<ReviewSource["status"], { label: string; tone: "ok" | "warn" | "neutral" }> = {
  active: { label: "Connected", tone: "ok" },
  no_access: { label: "No access", tone: "warn" },
  disconnected: { label: "Disconnected", tone: "neutral" },
};

/** Only a connected source can bring in a new item. */
export const linkableSources = (sources: ReviewSource[]): ReviewSource[] => sources.filter((s) => s.status === "active");

/** A link as the project's list gives it. `canUnlink` says whether the caller may unlink it (a project manager, or the person
 * who linked it while they can still add tasks); a portal from before unlinking leaves it out. */
export type LinkedReview = ExternalReview & { canUnlink?: boolean };

/** Whether to offer Unlink: the portal's own answer when it gives one, else project managers only (the client does not know
 * who made the link). */
export const mayUnlink = (l: LinkedReview, manages: boolean): boolean => (typeof l.canUnlink === "boolean" ? l.canUnlink : manages);

/** Plain words for a refused link. The portal's own message is already plain (a missing item names itself), so it is the fallback. */
export function linkRefusal(e: { message?: string; detail?: unknown }, scope: string): string {
  const code = (e.detail as { code?: unknown } | undefined)?.code;
  if (code === "provider_unavailable") return "Mini could not reach the provider, so nothing was linked. Try again later.";
  if (code === "source_no_access") return `Mini no longer has access to ${scope}. Connect it again first.`;
  return e.message || "Could not link the item. Try again.";
}
