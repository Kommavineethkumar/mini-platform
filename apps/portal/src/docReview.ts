// Document reviews in the Portal app (Prompt 32; docs/PORTAL_API.md "Document reviews"). A review link opens Reader at the
// revision, page and passage through the `open.review` intent; the Portal app never names or requires Reader. When no app
// answers it (Reader is not installed) the person reads the revision's page text here instead, which is also the accessible
// fallback for a PDF without a text layer.

/** What a note's link carries: the review, the revision it was written on, the page and the passage. No file path. */
export interface ReviewRef { reviewId: string; revision: number; page: number; quote?: string | null; commentId?: string }
export interface OnLatest { revision: number; state: "current" | "same_page" | "moved" | "not_found" | "unknown"; pages: number[]; reason?: string }
export interface ReviewNote {
  id: string; revision: number; body: string; author: { name: string }; outdated: boolean;
  anchor: { kind: "passage" | "page"; page: number; quote: string | null };
  onLatest: OnLatest; cites: { text: string }; reference: ReviewRef;
  replies: { id: string; body: string; author: { name: string }; cites: { text: string } }[];
}
export interface ReviewListing { id: string; title: string; latestRevision: number; comments: number; onOlderRevisions: number }
export interface ReviewDetail { review: { id: string; projectId: string; title: string; latestRevision: number }; comments: ReviewNote[] }
export interface RevisionText { review: { id: string; projectId: string }; revision: { revision: number; fileName: string }; textLayer: boolean; pages: { page: number; text: string; hasText: boolean }[] }

export interface SendResult { ok: boolean; status?: string }
type Send = (req: { intent: string; data: Record<string, unknown> }) => Promise<SendResult | null>;

export const REVIEW_INTENT = "open.review";

/** Hand a note to whichever app opens reviews (Reader). "unavailable" means: show the text fallback. */
export async function handOffReview(send: Send, ref: ReviewRef): Promise<"opened" | "cancelled" | "unavailable" | "pending" | "failed"> {
  const r = await send({ intent: REVIEW_INTENT, data: { review: { ...ref, quote: ref.quote ?? undefined } } }).catch(() => null);
  if (r?.ok) return "opened";
  if (r?.status === "cancelled" || r?.status === "pending") return r.status;
  return r?.status === "none" || r?.status === "no_handler" ? "unavailable" : "failed";
}

/** The page a note points at, as text: the passage marked when it is there, or a plain statement that the page has none. */
export function fallbackFor(rev: RevisionText, ref: ReviewRef): { page: number; text: string; hasText: boolean; before: string; quote: string; after: string } {
  const p = rev.pages.find((x) => x.page === ref.page);
  const text = p?.text ?? "";
  if (!p?.hasText) return { page: ref.page, text: "", hasText: false, before: "", quote: "", after: "" };
  const quote = ref.quote?.trim();
  const literal = (word: string) => word.replace(/[.*+?^$(){}|[\]\\]/g, "\\$&");
  const match = quote ? new RegExp(quote.split(/\s+/).map(literal).join("\\s+")).exec(text) : null;
  return !match
    ? { page: ref.page, text, hasText: true, before: text, quote: "", after: "" }
    : { page: ref.page, text, hasText: true, before: text.slice(0, match.index), quote: match[0], after: text.slice(match.index + match[0].length) };
}

/** Where a note stands, in words; the note itself always stays on the revision it was written on. */
export function noteWhere(n: Pick<ReviewNote, "revision" | "anchor" | "onLatest">): string {
  const at = `rev ${n.revision}, p. ${n.anchor.page}`;
  const L = n.onLatest;
  const list = (p: number[]) => (p.length === 1 ? `p. ${p[0]}` : `pp. ${p.join(", ")}`);
  if (L.state === "current") return `On ${at}`;
  if (L.state === "same_page") return `Points to ${at} · still on ${list(L.pages)} in rev ${L.revision}`;
  if (L.state === "moved") return `Points to ${at} · now on ${list(L.pages)} in rev ${L.revision}`;
  if (L.state === "not_found") return `Points to ${at} · not in rev ${L.revision}`;
  return `Points to ${at} · cannot tell where it is in rev ${L.revision}${L.reason === "no_text_layer" ? " (no text layer)" : ""}`;
}
