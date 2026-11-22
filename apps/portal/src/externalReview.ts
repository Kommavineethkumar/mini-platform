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
