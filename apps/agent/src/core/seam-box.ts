// Living seams (labs, core setting `labs.seams`; CONTRACT § 5 "Seam crossings"), the Agent's message box as a place things
// land and can be taken back out. The shell's seam ledger offers Undo on a crossing only when the app it went into named
// where it put it (a landing token), and its Lasso card offers "Quote into ..." only to apps that take `seam.quote`. Until
// now only Notes and the Editor did either, so a passage quoted or pasted into the Agent's box could be seen on the seam but
// not taken back out from it, and could not be quoted there at all.
//
// Everything here stays a draft: a quote or a change goes into the message box of the chat on screen, after what is there,
// and is never sent (`source: "seam"` is draft-only in parseLaunch). Undo and Take the change swap only text that is still
// in the box exactly once as it landed, and only in the chat it went into. The words stay in the Agent's memory for this
// page load; only a token goes to the shell. Nothing runs without the person's press in the shell's ledger or Lasso card.
import type { SeamQuote } from "@mini/types/seam";

/** The launch source of a quote put in the message box: draft-only, like a cable. */
export const SEAM_SOURCE_DRAFT = "seam";

/** What landed in a chat's message box: `inserted` replaced `replaced` (often empty). `tidy`: a block put in after a blank line. */
export interface BoxLanding { convId: string | null; inserted: string; replaced: string; tidy: boolean }

/** How many landings the Agent keeps; the oldest go first. */
export const BOX_LANDINGS_KEPT = 20;

/** A few random letters and digits made once per page load, so a reloaded pane never answers to an earlier load's token. */
export function pageNonce(): string {
  const b = new Uint8Array(6);
  crypto.getRandomValues(b);
  return [...b].map((x) => (x % 36).toString(36)).join("");
}

/** The session's landings in the message box, by token, at most `cap`. */
export function createBoxLandings(cap = BOX_LANDINGS_KEPT, page = pageNonce()) {
  const by = new Map<string, BoxLanding>();
  let n = 0;
  return {
    add(l: BoxLanding): string {
      const token = `a${page}.${++n}`;
      by.set(token, { ...l });
      while (by.size > cap) { const oldest = by.keys().next().value; if (oldest === undefined) break; by.delete(oldest); }
      return token;
    },
    get: (token: unknown): BoxLanding | undefined => (typeof token === "string" ? by.get(token) : undefined),
    drop: (token: string): void => { by.delete(token); },
    get size() { return by.size; },
  };
}

/** The edit that turned `before` into `after`, as the span between what they share at the start and at the end; null when nothing was added. */
export function landedEdit(before: string, after: string): { inserted: string; replaced: string } | null {
  if (before === after) return null;
  const max = Math.min(before.length, after.length);
  let p = 0;
  while (p < max && before[p] === after[p]) p++;
  let q = 0;
  while (q < max - p && before[before.length - 1 - q] === after[after.length - 1 - q]) q++;
  const inserted = after.slice(p, after.length - q);
  return inserted ? { inserted, replaced: before.slice(p, before.length - q) } : null;
}

/**
 * `draft` with `piece` swapped for `put`, or null when `piece` is not in it exactly once (gone, changed, or there twice so
 * the Agent cannot tell which). With `tidy` and nothing put back, the blank line before it goes too (or after it, at the
 * very start), the way the message box put a hand-off after what was there.
 */
export function swapOnce(draft: string, piece: string, put: string, tidy = false): string | null {
  if (!piece) return null;
  const at = draft.indexOf(piece);
  if (at < 0 || draft.indexOf(piece, at + 1) >= 0) return null;
  let start = at, end = at + piece.length;
  if (tidy && !put) {
    if (draft.slice(start - 2, start) === "\n\n") start -= 2;
    else if (start === 0 && draft.slice(end, end + 2) === "\n\n") end += 2;
  }
  return draft.slice(0, start) + put + draft.slice(end);
}

/** "Tideline Coffee · tideline.example": a quote's source in words, or "" when it has none. */
export function quoteSourceWords(q: Pick<SeamQuote, "title" | "url" | "from">): string {
  let host = "";
  if (q.url) { try { host = new URL(q.url).host; } catch { host = ""; } }
  const parts = [q.title, host].filter((p): p is string => !!p && !!p.trim());
  if (parts.length) return parts.join(" · ");
  return q.from ? `From ${q.from}` : "";
}

/**
 * The quote as the message box shows it: each line quoted, then its source on a line of its own, with the address in full
 * (already cut to scheme, host and path by `parseSeamQuote`) so the person sees exactly what the Agent will be told.
 */
export function quoteDraft(q: SeamQuote): string {
  const kept: string[] = [];
  for (const l of q.text.split("\n").map((x) => x.trimEnd())) if (l || kept[kept.length - 1] !== "") kept.push(l);
  const body = kept.map((l) => (l ? `> ${l}` : ">")).join("\n");
  const words = quoteSourceWords(q);
  const source = q.url && words ? `${words} (${q.url})` : words;
  return source ? `${body}\n>\n> ${source}` : body;
}

/** Why the Agent will not take back out or swap a landing now, in words the seam's ledger shows, or null when it can try. */
export function boxRefusal(l: BoxLanding, convOnScreen: string | null): string | null {
  return l.convId !== convOnScreen ? "Open the chat it went into in this pane, then try again." : null;
}
