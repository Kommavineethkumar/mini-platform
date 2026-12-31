// Reviewing a versioned PDF together (Prompt 32; docs/PORTAL_API.md "Document reviews", docs/design/document-review.md).
// The Portal keeps each copy as a numbered revision of a project review and every note on the revision it was written on.
// This file only shapes the calls and the anchors, so it is tested with a fake client and no pdf.js. The calls go through
// the host as the signed-in person (`portal.api`); without that grant, or with no Portal, the Reader still reads PDFs.
import type { ReadingModel } from "./reading/model";
import { onceIn } from "./labs/passage";
import { basename } from "./policy";

export interface PortalApi { request: <T = any>(account: string, method: string, path: string, body?: unknown) => Promise<T> }

/** Where a review link points: one revision of one review, a page, and the passage when there is one. Never a file path. */
export interface ReviewRef { reviewId: string; revision: number; page: number; quote?: string; commentId?: string }

export interface RevisionMeta { revision: number; fileName: string; sha256: string; bytes: number; pages: number; textPages: number; readable: boolean; createdAt: number; createdBy: { id: string; name: string } }
export interface Anchor { kind: "passage" | "page"; page: number; quote: string | null; prefix: string | null; suffix: string | null }
export interface OnLatest { revision: number; state: "current" | "same_page" | "moved" | "not_found" | "unknown"; pages: number[]; reason?: string }
export interface Cites { revision: number; contentHash: string; page: number; quote: string | null; text: string }
export interface Reply { id: string; body: string; author: { id: string; name: string }; createdAt: number; cites: Cites }
export interface Note { id: string; revision: number; contentHash: string; anchor: Anchor; body: string; author: { id: string; name: string }; createdAt: number; outdated: boolean; onLatest: OnLatest; cites: Cites; reference: ReviewRef; replies: Reply[] }
export interface ReviewView { review: { id: string; title: string; orgId?: string; workspaceId?: string; projectId: string; latestRevision: number; canRevise: boolean; createdBy?: { id: string; name: string } }; revisions: RevisionMeta[]; comments: Note[]; commentReceipts?: number; replyReceipts?: number }
export interface CommentReceipt { requestId: string; commentId: string; revision: number; contentHash: string; page: number }
export interface ReplyReceipt extends CommentReceipt { replyId: string }
export interface RevisionPages { revision: RevisionMeta; textLayer: boolean; pages: { page: number; text: string; hasText: boolean }[]; pdf?: string }

export const MAX_SHARE_BYTES = 256 * 1024; // the Portal's limit for one revision (service::document_review::MAX_PDF_BYTES)
export const MAX_QUOTE = 400;
export const CONTEXT = 32;

const enc = encodeURIComponent;

// ---------------------------------------------------------------------------------------------------------- links

/** Reads a review reference from view params or an intent (`{ review: {...} }`, possibly wrapped as `{ intent, data }`). */
export function reviewTarget(raw: unknown): ReviewRef | null {
  const o = (raw && typeof raw === "object" ? raw : {}) as { review?: unknown; data?: unknown };
  const d = (o.data && typeof o.data === "object" ? o.data : {}) as { review?: unknown };
  const r = (o.review ?? d.review) as Record<string, unknown> | undefined;
  if (!r || typeof r !== "object") return null;
  const id = typeof r.reviewId === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(r.reviewId) ? r.reviewId : "";
  const revision = Number(r.revision), page = Number(r.page);
  if (!id || !Number.isInteger(revision) || revision < 1 || !Number.isInteger(page) || page < 1) return null;
  const quote = typeof r.quote === "string" && r.quote.trim() ? quoted(r.quote) : undefined;
  // A note cue uses the whole ID. Invalid optional metadata still opens the PDF, without selecting a note.
  const commentId = typeof r.commentId === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(r.commentId) ? r.commentId : undefined;
  return { reviewId: id, revision, page, ...(quote ? { quote } : {}), ...(commentId ? { commentId } : {}) };
}

const KEY = /^([A-Za-z0-9_-]{1,80})(?:~([A-Za-z0-9_-]{1,80}))?$/;
/** What a review is called as a shared item (`mini.shared`): its id, and `~` and a comment's id for a link to one comment. Null for one no link can name. */
export function reviewKey(reviewId: string, commentId?: string): string | null {
  const key = commentId === undefined ? reviewId : `${reviewId}~${commentId}`;
  return key.length <= 120 && KEY.test(key) ? key : null;
}
/** The review, and the comment in it, that a key from a teammate names; null for anything else. */
export function parseReviewKey(key: string): { reviewId: string; commentId?: string } | null {
  const m = KEY.exec(key);
  return m?.[1] ? { reviewId: m[1], ...(m[2] ? { commentId: m[2] } : {}) } : null;
}

/** What another app sends to open the Reader at a note: the same shape `reviewTarget` reads. */
export const reviewOpen = (ref: ReviewRef) => ({ app: "dev.mini.reader", view: "main", params: { review: ref } });

// ---------------------------------------------------------------------------------------------------------- bytes

export function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export function fromBase64(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource));
  return Array.from(d, (b) => b.toString(16).padStart(2, "0")).join("");
}

// ---------------------------------------------------------------------------------------------------------- sharing

/** Whitespace collapsed to single spaces: the Portal's only normalisation when it matches a passage. */
export const collapse = (s: string) => s.replace(/\s+/g, " ").trim();

/** Each page's text in order ("" where the PDF has no text layer). */
export function pageTexts(model: ReadingModel | null, pages: number): string[] {
  return Array.from({ length: pages }, (_, i) => collapse(model?.pages[i]?.text ?? ""));
}

export interface SharePlan { fileName: string; bytes: number; pages: number; textPages: number; textChars: number; tooBig: boolean }

/**
 * What leaves this device when the person shares: this one file under its name alone (never its folder), and its page
 * text. The dialog shows exactly this before anything is sent.
 */
export function sharePlan(name: string, bytes: number, texts: string[]): SharePlan {
  return { fileName: basename(name.replace(/\\/g, "/")), bytes, pages: texts.length, textPages: texts.filter(Boolean).length, textChars: texts.reduce((n, t) => n + t.length, 0), tooBig: bytes > MAX_SHARE_BYTES };
}

export function uploadBody(plan: SharePlan, bytes: Uint8Array, texts: string[]) {
  if (plan.tooBig) throw new Error(`This PDF is larger than ${MAX_SHARE_BYTES / 1024} KB, the most one review revision can hold.`);
  return { fileName: plan.fileName, pdf: toBase64(bytes), pages: texts.map((text) => ({ text })) };
}

// ---------------------------------------------------------------------------------------------------------- anchors

/** As much of the words as one quote holds: no half of a letter at its end, which could not be sent, and no space, which would not be found again. */
const quoted = (s: string): string => s.slice(0, MAX_QUOTE).replace(/[\ud800-\udbff]$/, "").trimEnd();

/**
 * A passage anchor from what the person selected on `page`: the quote is cut from the page's own collapsed text (so the
 * Portal finds it exactly), with a little text either side to identify it in a later revision. If the selection is absent
 * or repeated on this page, the text alone cannot tell which passage was meant: the note goes on the page instead.
 */
export function anchorFor(pageText: string, selection: string): { quote: string; prefix: string; suffix: string } | null {
  const text = collapse(pageText);
  const sel = quoted(collapse(selection));
  if (!text || !sel) return null;
  let at = text.indexOf(sel), quote = sel;
  if (at < 0) {
    // On the page a line's end may cut a word in two, with a hyphen or without: its letters say which words were meant.
    const found = onceIn(text, sel);
    if (!found) return null;
    [at] = found;
    quote = quoted(text.slice(at, found[1]));
  }
  if (text.indexOf(quote, at + 1) >= 0) return null;
  const after = at + quote.length;
  return { quote, prefix: text.slice(Math.max(0, at - CONTEXT), at).replace(/^[\udc00-\udfff]/, ""), suffix: text.slice(after, after + CONTEXT).replace(/[\ud800-\udbff]$/, "") };
}

/** Whether the page still holds this passage, once and between the same words. */
export function anchorHolds(pageText: string, a: { quote: string; prefix: string; suffix: string }): boolean {
  const text = collapse(pageText), at = text.indexOf(a.quote);
  return at >= 0 && text.indexOf(a.quote, at + 1) < 0 && text.slice(0, at).endsWith(a.prefix) && text.startsWith(a.suffix, at + a.quote.length);
}

/**
 * Where to put the person when a review link opens: the page, and the block that holds the passage when the text allows.
 * `exact: false` says the passage could not be shown precisely, so the view offers the page's text instead.
 */
export function locate(model: ReadingModel | null, ref: ReviewRef): { page: number; blockId?: string; exact: boolean; reason?: "no_text" | "passage_not_found" } {
  const pages = model?.pages.length ?? 0;
  const page = pages ? Math.min(ref.page, pages) : ref.page;
  if (!ref.quote) return { page, exact: true };
  if (!model) return { page, exact: false, reason: "no_text" };
  const q = collapse(ref.quote).toLowerCase();
  const entry = model.pages[page - 1];
  const text = collapse(entry?.text ?? "").toLowerCase();
  const first = q ? text.indexOf(q) : -1;
  if (first >= 0 ? text.indexOf(q, first + 1) < 0 : onceIn(text, q)) {
    const block = entry?.blocks.find((b) => (first >= 0 ? collapse(b.text).toLowerCase().includes(q) : onceIn(b.text, q)));
    if (block) return { page, blockId: block.id, exact: true };
  }
  // Repeated text or a quote spanning blocks has no unique, markable block.
  return { page, exact: false, reason: "passage_not_found" };
}

/** One line a person can read about where a note stands, without the note ever moving. */
export function noteStatus(n: Pick<Note, "revision" | "anchor" | "onLatest">, latestPages?: number): string {
  const at = `revision ${n.revision}, page ${n.anchor.page}`;
  const L = n.onLatest;
  const list = (p: number[]) => (p.length === 1 ? `page ${p[0]}` : `pages ${p.join(", ")}`);
  const count = (k: number) => `${k} page${k === 1 ? "" : "s"}`;
  switch (L.state) {
    case "current": return `On ${at}.`;
    case "same_page": return `Written on ${at}. Revision ${L.revision} still has it on ${list(L.pages)}.`;
    case "moved": return `Written on ${at}. In revision ${L.revision} it is on ${list(L.pages)}.`;
    case "not_found": {
      if (n.anchor.kind === "passage") return `Written on ${at}. Revision ${L.revision} no longer has this passage.`;
      // A page note is matched by the page's text: "not found" is either a page that is gone or a page whose text changed.
      if (latestPages === undefined) return `Written on ${at}. Revision ${L.revision} has no page with the text this note was written on.`;
      if (n.anchor.page > latestPages) return latestPages >= 2 ? `Written on ${at}. Revision ${L.revision} has no page ${n.anchor.page}: it has ${count(latestPages)}.` : `Written on ${at}. Revision ${L.revision} has only ${count(latestPages)}, so this page is gone.`;
      return `Written on ${at}. Revision ${L.revision} still has a page ${n.anchor.page}, but its text is different, so the note is not matched to it.`;
    }
    default: return `Written on ${at}. ${L.reason === "no_text_layer" ? "This PDF has no text layer, so" : "The latest copy cannot be read, so"} where it is in revision ${L.revision} cannot be told.`;
  }
}

// ---------------------------------------------------------------------------------------------------------- client

export class ReviewClient {
  constructor(private api: PortalApi, readonly account: string) {}
  list = (projectId: string) => this.api.request<{ reviews: { id: string; title: string; latestRevision: number; comments: number; onOlderRevisions: number; createdBy?: { id: string; name: string } }[] }>(this.account, "GET", `/projects/${enc(projectId)}/document-reviews`);
  /** The members the Portal lists for a project, a workspace or an organisation. */
  members = (of: "projects" | "workspaces" | "orgs", id: string) => this.api.request<unknown>(this.account, "GET", `/${of}/${enc(id)}/members`);
  view = (id: string) => this.api.request<ReviewView>(this.account, "GET", `/document-reviews/${enc(id)}`);
  revision = (id: string, n: number, pdf = false) => this.api.request<RevisionPages>(this.account, "GET", `/document-reviews/${enc(id)}/revisions/${n}${pdf ? "?pdf=1" : ""}`);
  share = (projectId: string, title: string, body: ReturnType<typeof uploadBody>) => this.api.request<ReviewView>(this.account, "POST", `/projects/${enc(projectId)}/document-reviews`, { title, ...body });
  revise = (id: string, baseRevision: number, body: ReturnType<typeof uploadBody>) => this.api.request<ReviewView>(this.account, "POST", `/document-reviews/${enc(id)}/revisions`, { baseRevision, ...body });
  comment = (id: string, rev: Pick<RevisionMeta, "revision" | "sha256">, page: number, body: string,
    passage?: { quote: string; prefix: string; suffix: string } | null, requestId?: string) =>
    this.api.request<{ comment: Note; requestId?: string }>(this.account, "POST", `/document-reviews/${enc(id)}/comments`, {
      revision: rev.revision, contentHash: rev.sha256, page, body, ...(passage ?? {}), ...(requestId ? { requestId } : {}),
    });
  checkComment = (id: string, requestId: string) => this.api.request<CommentReceipt>(
    this.account, "GET", `/document-reviews/${enc(id)}/comment-requests/${enc(requestId)}`);
  reply = (id: string, commentId: string, body: string, requestId?: string) =>
    this.api.request<{ reply: Reply; requestId?: string }>(this.account, "POST", `/document-reviews/${enc(id)}/comments/${enc(commentId)}/replies`, { body, ...(requestId ? { requestId } : {}) });
  checkReply = (id: string, requestId: string) => this.api.request<ReplyReceipt>(
    this.account, "GET", `/document-reviews/${enc(id)}/reply-requests/${enc(requestId)}`);
}

/** The revision a link names, its bytes checked against the hash the Portal recorded: what opens is what was reviewed. */
export async function fetchRevision(client: ReviewClient, ref: ReviewRef) {
  return verifiedRevisionBytes(await client.revision(ref.reviewId, ref.revision, true));
}

/** Verify bytes from an already authorized revision response before handing them to the document opener. */
export async function verifiedRevisionBytes(r: RevisionPages): Promise<{ meta: RevisionMeta; bytes: Uint8Array; pages: RevisionPages["pages"]; textLayer: boolean }> {
  if (!r.pdf) throw new Error("The Portal did not send this revision's file.");
  const bytes = fromBase64(r.pdf);
  if ((await sha256Hex(bytes)) !== r.revision.sha256) throw new Error("This copy does not match the revision that was reviewed, so it was not opened.");
  return { meta: r.revision, bytes, pages: r.pages, textLayer: r.textLayer };
}

/** A plain-language reason for a failed review call (the Portal's typed codes, or a missing grant). */
export function explainReview(e: unknown): string {
  const err = e as { code?: string; status?: number; message?: string; detail?: { code?: string } };
  const code = err?.detail?.code ?? err?.code ?? "";
  if (/capability_not_granted|capability_not_declared/.test(code)) return "Reader is not allowed to reach your Portal. Allow it in Reader's app settings to share or open reviews; reading PDFs works without it.";
  if (code === "not_found" || err?.status === 404) return "This review does not exist, or you do not have access to its project.";
  if (code === "revision_unavailable") return "This revision is no longer shared. Its notes are still listed in the review.";
  if (code === "version_mismatch" || code === "stale_revision") return "The review changed while you were looking at it. Reopen it and try again.";
  if (code === "no_text_layer") return "This page has no text layer, so a passage cannot be marked. Comment on the page instead.";
  if (code === "quote_not_on_page") return "That selection is not on this page of this revision. Comment on the page instead.";
  if (code === "secrets_detected") return "This looks like it contains a secret (a key or token). Remove it before sharing.";
  return err?.message ?? String(e);
}
