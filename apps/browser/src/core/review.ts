import { pageFingerprint, type OriginalCheck } from "./evidence";
import { textLooksSecret } from "./share";

// ---------------------------------------------------------------------------
// Teammate review. A review is its OWN Portal snapshot (kind "note") authored by
// the reviewer. It points at one entry of one packet and never carries or edits
// the citation, so the packet stays exactly as its sender shared it.

export const REVIEW_VERDICTS = ["verified", "disputed"] as const;
export type ReviewVerdict = (typeof REVIEW_VERDICTS)[number];
export const REVIEW_NOTE_MAX = 400;

export interface EvidenceReview {
  type: "evidence-review";
  version: 1;
  /** Portal snapshot id of the packet that was reviewed. */
  packetId: string;
  /** Position of the entry in that packet (entries are immutable, so this is stable). */
  entry: number;
  /** The cited page, so a review is readable on its own. */
  url: string;
  /** Fingerprint of the exact saved text that was reviewed; a different text is a different citation. */
  textHash: string;
  verdict: ReviewVerdict;
  note: string;
  /** What the reviewer saw when they reopened the page in their own browser. */
  check: OriginalCheck;
  checkedAt: number;
}

export interface ReviewTarget {
  projectId: string;
  projectName: string;
  packetId: string;
}

export function buildReview(
  target: ReviewTarget,
  entry: { url: string; excerpt?: string },
  index: number,
  verdict: ReviewVerdict,
  note: string,
  check: OriginalCheck,
  now: number = Date.now(),
): { review: EvidenceReview; request: { kind: "note"; title: string; visibility: "org"; projectId: string; content: string } } {
  const clean = note.replace(/\s+/g, " ").trim().slice(0, REVIEW_NOTE_MAX);
  const review: EvidenceReview = {
    type: "evidence-review",
    version: 1,
    packetId: target.packetId,
    entry: index,
    url: entry.url,
    textHash: pageFingerprint(entry.excerpt ?? ""),
    verdict,
    note: textLooksSecret(clean) ? "" : clean,
    check,
    checkedAt: now,
  };
  return {
    review,
    request: {
      kind: "note",
      title: `Review: ${verdict} · entry ${index + 1}`,
      visibility: "org",
      projectId: target.projectId,
      content: JSON.stringify(review),
    },
  };
}
