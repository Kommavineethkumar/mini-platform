// Since you last looked (Trail, Labs: Creative `labsTrail`; docs/design/trail.md "The screen in the session"). The sketch of
// the app in a review session (ScreenPeek.tsx) tells each reviewer what changed since *they* last looked, not only since
// Builder's latest update. The screen this person last saw is kept per session on this device only; nothing is sent.
//
// The rule for what changed, kept simple on purpose (parts are only a kind and words, in page order):
// 1. A part now with the same kind and words as a part before is the same part, wherever it is: moves alone don't count. An
//    app may repeat a label, so each before-part matches at most one part now, first to first.
// 2. Of what is left, a part now and a part before of the same kind at the same place among the parts of that kind (the
//    second button then and the second button now) were renamed: "Submit" became "Save".
// 3. Anything left now was added; anything left from before was taken off (listed in the order it had).
// So a button added above a renamed button reads as one added and one taken off: wrong guesses cost more than a missed rename.
// The first look (nothing kept) marks nothing.
import { isScreenWords, type ScreenWords } from "./model";

type Part = ScreenWords[number];

const KEY = (session: string) => `creative.screenPeek.seen.v1.${session}`;

/** The screen this person last saw in the session on this device, read strictly; null for the first look (or no storage). */
export function lastLooked(session: string): ScreenWords | null {
  try {
    const raw = localStorage.getItem(KEY(session));
    if (raw === null || raw.length > 8000) return null;
    const v: unknown = JSON.parse(raw);
    return isScreenWords(v) ? v.map((p) => ({ k: p.k, t: p.t })) : null;
  } catch { return null; }
}

/** Keeps `screen` as what this person last saw in the session (only its kinds and words). */
export function markLooked(session: string, screen: ScreenWords): void {
  try { localStorage.setItem(KEY(session), JSON.stringify(screen.map((p) => ({ k: p.k, t: p.t })))); } catch { /* no storage: every look is a first */ }
}

/** What happened to one part now: added, renamed from `was`, or unchanged. */
export type PartSince = { added: true } | { added: false; was: string } | null;

export interface SinceLooked {
  /** One per part now, in page order. */
  parts: PartSince[];
  /** Parts taken off, in the order they had. */
  gone: ScreenWords;
  /** Added, renamed and taken off together. */
  count: number;
}

const NOTHING = (now: ScreenWords): SinceLooked => ({ parts: now.map(() => null), gone: [], count: 0 });

/** What changed from `was` (what this person last saw) to `now`; with nothing seen yet, nothing. */
export function sinceLooked(was: ScreenWords | null, now: ScreenWords): SinceLooked {
  if (!was) return NOTHING(now);
  const usedWas = was.map(() => false);
  const match: (number | null)[] = now.map(() => null);
  // 1. Same kind and words, anywhere.
  now.forEach((p, i) => {
    const j = was.findIndex((w, jj) => !usedWas[jj] && w.k === p.k && w.t === p.t);
    if (j >= 0) { usedWas[j] = true; match[i] = j; }
  });
  const renamed: (number | null)[] = now.map(() => null);
  // 2. Same kind, same place among the parts of that kind.
  const ofKind = (s: ScreenWords, k: Part["k"]) => s.flatMap((p, i) => (p.k === k ? [i] : []));
  now.forEach((p, i) => {
    if (match[i] !== null) return;
    const j = ofKind(was, p.k)[ofKind(now, p.k).indexOf(i)];
    if (j !== undefined && !usedWas[j]) { usedWas[j] = true; renamed[i] = j; }
  });
  const parts: PartSince[] = now.map((_, i) => {
    if (match[i] !== null) return null;
    const r = renamed[i];
    return r !== null && r !== undefined ? { added: false, was: (was[r] as Part).t } : { added: true };
  });
  const gone = was.filter((_, j) => !usedWas[j]);
  return { parts, gone, count: parts.filter((p) => p !== null).length + gone.length };
}

/** The collapsed header's count, "3 changes since you looked"; empty with none. */
export function sinceText(count: number): string {
  return count <= 0 ? "" : `${count} ${count === 1 ? "change" : "changes"} since you looked`;
}

/** How long the open sketch must be in view before it counts as seen. */
export const SEEN_AFTER_MS = 1500;
