// Evidence review for research packets (Prompt 25). Pure and unit-tested in evidence.test.ts.
//
// A packet entry can say what kind of evidence it is, when it was captured and a fingerprint of the page text it was
// taken from. Reopening the page in the reviewer's OWN browser (their own session; nothing is crawled and no session
// is passed on) yields a ReopenResult, and `checkOriginal` says whether the saved evidence still holds. All fields are
// optional additions: a packet without them is still a valid packet and is shown as "unlabelled".

/** What the saved text is. A quote is words a person selected on the page; a summary was written by an Agent; a claim is a conclusion nobody has checked against the page. */
export type EvidenceKind = "quote" | "summary" | "claim";
export const EVIDENCE_KINDS: readonly EvidenceKind[] = ["quote", "summary", "claim"];
export const EVIDENCE_LABEL: Record<EvidenceKind, string> = {
  quote: "Quote (selected by a person)",
  summary: "Agent summary",
  claim: "Unverified claim",
};

export function isEvidenceKind(v: unknown): v is EvidenceKind {
  return typeof v === "string" && (EVIDENCE_KINDS as readonly string[]).includes(v);
}

/** Lower-case, collapse every run of whitespace: layout and capitalisation changes are not content changes. */
export function normalizeText(s: string): string {
  return s.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
}

/** A short fingerprint of a page's text (two 32-bit FNV-style lanes). It detects change; it is not a security hash. */
export function pageFingerprint(text: string): string {
  const t = normalizeText(text);
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b + c, 0x85ebca6b) >>> 0;
    b ^= b >>> 13;
  }
  return `f1:${a.toString(16).padStart(8, "0")}${b.toString(16).padStart(8, "0")}`;
}

/** What the reviewer's own tab shows when they reopen the cited page. `unavailable`: error status, gone, or not reachable. */
export type ReopenResult = { status: "ok"; text: string } | { status: "unavailable"; reason?: string };

/** `unchanged`: the saved evidence still holds. `changed`: the page loads but no longer matches. `unavailable`: it could not be reopened. `unchecked`: nothing to compare against. */
export type OriginalCheck = "unchanged" | "changed" | "unavailable" | "unchecked";
export const CHECK_LABEL: Record<OriginalCheck, string> = {
  unchanged: "Original matches",
  changed: "Original looks different",
  unavailable: "Original unavailable",
  unchecked: "Not checked",
};

export interface Checkable { kind?: EvidenceKind; excerpt?: string; pageHash?: string }

/**
 * Compare a saved entry with the page as it looks on reopen.
 * - quote: the exact saved words must still appear in the page (whitespace and case aside).
 * - summary / claim: no saved words to find, so the page fingerprint must equal the one taken at capture.
 * - unlabelled entry with an excerpt: treated like a quote; with neither excerpt nor fingerprint it cannot be checked.
 */
export function checkOriginal(entry: Checkable, reopened: ReopenResult | null): OriginalCheck {
  if (!reopened) return "unchecked";
  if (reopened.status === "unavailable") return "unavailable";
  const excerpt = entry.excerpt ? normalizeText(entry.excerpt) : "";
  if (entry.kind === "quote" || (!entry.kind && excerpt)) {
    if (!excerpt) return "unchecked";
    return normalizeText(reopened.text).includes(excerpt) ? "unchanged" : "changed";
  }
  if (!entry.pageHash) return "unchecked";
  return pageFingerprint(reopened.text) === entry.pageHash ? "unchanged" : "changed";
}
