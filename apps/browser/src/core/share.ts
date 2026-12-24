// Intents the Browser sends and takes (CONTRACT § 3.8). Pure.
import type { Carry } from "@mini/sdk/carry";
import { isEvidenceKind, type EvidenceKind } from "./evidence";
import { hostOf, isWebUrl } from "./url";

/** "Send to…" on a page: the `share.url` data for a tab, or null for pages that are not on the web (start page, history …). */
export function shareData(tab: { url: string; title?: string; private?: boolean } | null | undefined, excerpt?: string): { url: string; title?: string; excerpt?: string } | null {
  // A private tab's page never leaves the Browser: no address, title or text goes to another app.
  if (!tab || tab.private || !isWebUrl(tab.url)) return null;
  // Always a title: handlers such as "Add as a task" need one. The page's own, else its site.
  const title = (tab.title ?? "").trim() || hostOf(tab.url) || tab.url;
  const ex = (excerpt ?? "").replace(/\s+/g, " ").trim();
  return { url: tab.url, title: title.slice(0, 300), ...(ex ? { excerpt: ex.slice(0, 600) } : {}) };
}

/** "Take this with me" (`@mini/sdk/carry`): the page in front, for the person's phone, with the way back to it here. */
export function carryPage(tab: { url: string; title?: string; private?: boolean } | null | undefined): Carry | null {
  if (tab?.private) return { no: "This is a private page, so it stays here." };
  const page = shareData(tab);
  return page && { intent: "share.url", data: { ...page, back: { view: "main", params: { url: page.url } } } };
}

/**
 * The params that open the Agent's panel with a question, and with the Reader's article when one goes along. Null for a
 * private tab's article: its address, title and text never go to another app.
 */
export function askParams(q: string, article?: { url: string; title: string; text?: string }, tab?: { private?: boolean } | null): { prompt: string; page?: { url: string; title: string; text?: string } } | null {
  if (!article) return { prompt: q };
  if (tab?.private) return null;
  return { prompt: q, page: { url: article.url, title: article.title, text: article.text } };
}

/** How much of the Reader's text goes along with the page when the Agent opens beside it. */
export const AGENT_PAGE_TEXT_MAX = 40_000;

/**
 * The shell's Agent button in front of a Browser page (`browser.askAgent`, flow SHL-07): the params that open the Agent's
 * panel beside the page with the page attached and an empty draft, so the person asks about what they are looking at.
 * Only web pages go along, never a private tab's. Text is the Reader's, when it has read the page.
 */
export function pageAskParams(tab: { url: string; title?: string; private?: boolean } | null | undefined, text?: string): { prompt: string; page?: { url: string; title: string; text?: string } } {
  if (!tab || tab.private || !isWebUrl(tab.url)) return { prompt: "" };
  const title = ((tab.title ?? "").trim() || hostOf(tab.url) || tab.url).slice(0, 300);
  const body = (text ?? "").trim();
  return { prompt: "", page: { url: tab.url, title, ...(body ? { text: body.slice(0, AGENT_PAGE_TEXT_MAX) } : {}) } };
}

/** The URL an `open.url` intent asks the Browser to open, when it is one the Browser shows (http, https). */
export function openUrlOf(intent: { intent: string; data: unknown } | null | undefined): string | null {
  if (!intent || intent.intent !== "open.url") return null;
  const url = (intent.data as { url?: unknown } | null)?.url;
  return typeof url === "string" && isWebUrl(url) ? url : null;
}

/** Who a page goes to: one teammate, through a Portal workspace that only the people listed can see. */
export type ShareRecipient = { name: string; workspaceId: string; workspaceName: string; members: string[] };

/**
 * "Send to a teammate": a Browser reference sent as a Portal snapshot (`POST /orgs/{org}/snapshots`), scoped
 * to a workspace so only its members can open it, with the link handed over in a direct message. The snapshot
 * is the saved part (link + excerpt). The page itself is never copied, so the teammate opens the live source
 * in their own browser, with their own sign-in. `confirm` is what the sender reads before anything is sent.
 */
export function teammateShare(
  page: { url: string; title?: string; excerpt?: string } | null | undefined,
  to: ShareRecipient,
): { confirm: string[]; request: { kind: "note"; title: string; visibility: "org"; workspaceId: string; content: string }; message: (link: string) => string } | null {
  const data = shareData(page, page?.excerpt);
  if (!data) return null;
  const title = data.title ?? data.url;
  const live = `a link to the live page “${title}” (${hostOf(data.url)})`;
  return {
    confirm: [
      data.excerpt ? `Sending: ${live}, with a saved excerpt of what you saw.` : `Sending: ${live}. Nothing from the page is saved.`,
      `To: ${to.name} — the snapshot opens only for members of ${to.workspaceName} (${to.members.join(", ")}).`,
      `The page is not copied. ${to.name} opens it in their own browser, which may ask them to sign in.`,
    ],
    request: {
      kind: "note",
      title,
      visibility: "org",
      workspaceId: to.workspaceId,
      content: `Link to a live page (not a copy): ${data.url}${data.excerpt ? `\n\nSaved excerpt, as shared:\n${data.excerpt}` : ""}`,
    },
    message: (link) => `Shared with you: “${title}”\n${link}`,
  };
}

/** A clip keeps its source and the selected text, including code whitespace. */
export function clipText(page: { title: string; url: string }, text: string): string {
  return `${page.title}\n${page.url}\n\n${text.trim()}`;
}

// ---------------------------------------------------------------- research packet (Prompt 17)

/** Limits keep a packet readable and well under the Portal's 512 KB snapshot cap. */
export const PACKET_MAX_ENTRIES = 25;
export const PACKET_NOTE_MAX = 400;
export const PACKET_EXCERPT_MAX = 600;
export const PACKET_TITLE_MAX = 120;

/** A page the sender may put in a packet: an open tab or a saved reference. */
export interface PacketCandidate {
  url: string; title?: string; note?: string; excerpt?: string; addedAt?: number; private?: boolean;
  /** Evidence review (optional): what the saved text is, a fingerprint of the page text it came from (`pageFingerprint`) and who wrote an Agent summary. */
  kind?: EvidenceKind; capturedAt?: number; pageHash?: string; by?: string;
}
/** `kind`, `capturedAt`, `pageHash` and `by` are additive (Prompt 25): packets without them stay valid and render as before. */
export interface PacketEntry {
  url: string; title: string; note?: string; excerpt?: string; addedAt: number;
  kind?: EvidenceKind; capturedAt?: number; pageHash?: string; by?: string;
}
/** The snapshot body. `revision` counts the versions the sender has shared (a snapshot itself never changes). */
export interface ResearchPacket { type: "research-packet"; version: 1; title: string; revision: number; entries: PacketEntry[] }
export type ExcludeReason = "private" | "not-web" | "secret" | "duplicate" | "over-limit" | "quote-too-long";
export interface Excluded { label: string; reason: ExcludeReason }

const REASON_TEXT: Record<ExcludeReason, string> = {
  private: "private page",
  "not-web": "not a web page",
  secret: "looks like it carries a password, key or token",
  duplicate: "already in the packet",
  "over-limit": `more than ${PACKET_MAX_ENTRIES} pages`,
  "quote-too-long": `a quote longer than ${PACKET_EXCERPT_MAX} characters (a quote is never cut short)`,
};

const SECRET_PARAM = /^(access[_-]?token|id[_-]?token|refresh[_-]?token|token|api[_-]?key|apikey|key|secret|client[_-]?secret|password|passwd|pwd|auth|session|sessionid|sid|sig|signature|code)$/i;
const SECRET_TEXT: RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bgh[pousr]_[A-Za-z0-9]{30,}\b/,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/,
  /\bsk-[A-Za-z0-9_-]{20,}/,
  /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/,
  /\b(password|passwd|secret|api[_-]?key|token)\s*[:=]\s*\S{8,}/i,
];

/** Does this URL carry credentials (user:password@, or a token / key / password in the query or fragment)? */
export function urlLooksSecret(url: string): boolean {
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  if (u.username || u.password) return true;
  for (const [k, v] of [...u.searchParams, ...new URLSearchParams(u.hash.replace(/^#\/?/, ""))]) if (v && SECRET_PARAM.test(k)) return true;
  return SECRET_TEXT.some((re) => re.test(url));
}
export const textLooksSecret = (text: string): boolean => SECRET_TEXT.some((re) => re.test(text));

const squash = (s: string | undefined, max: number): string => (s ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const withoutHash = (url: string): string => url.split("#")[0];

/**
 * Turn what the sender picked into a packet, in the order picked. Private tabs, pages that are not on the web and
 * anything that looks like it carries a secret never go in; each is reported back so the sender sees what was left
 * out. Pure.
 */
export function buildPacket(
  candidates: readonly PacketCandidate[],
  opts: { title?: string; revision?: number; excerpts?: boolean; now?: number } = {},
): { packet: ResearchPacket; excluded: Excluded[] } {
  const now = opts.now ?? Date.now();
  const entries: PacketEntry[] = [];
  const excluded: Excluded[] = [];
  const seen = new Set<string>();
  for (const c of candidates) {
    const data = isWebUrl(c.url) ? shareData({ url: c.url, title: c.title }) : null;
    const label = data ? hostOf(data.url) || data.url : squash(c.title, 60) || "a page";
    const out = (reason: ExcludeReason) => excluded.push({ label: reason === "over-limit" || reason === "duplicate" ? squash(c.title, 60) || label : label, reason });
    if (c.private) { out("private"); continue; }
    if (!data) { out("not-web"); continue; }
    const note = squash(c.note, PACKET_NOTE_MAX);
    const isQuote = c.kind === "quote";
    // A person's quote is kept word for word (whitespace aside) or not at all; other excerpts are trimmed to fit.
    if (isQuote && opts.excerpts !== false && squash(c.excerpt, Infinity).length > PACKET_EXCERPT_MAX) { out("quote-too-long"); continue; }
    const excerpt = opts.excerpts === false ? "" : squash(c.excerpt, PACKET_EXCERPT_MAX);
    if (urlLooksSecret(data.url) || textLooksSecret(`${data.title} ${note} ${excerpt}`)) { out("secret"); continue; }
    // The same page may back several conclusions (a quote and an Agent summary of it): labelled entries are told apart
    // by label and saved text; an unlabelled entry is a page and is de-duplicated by page, as before.
    const key = isEvidenceKind(c.kind) ? `${withoutHash(data.url)}\u0000${c.kind}\u0000${excerpt}` : withoutHash(data.url);
    if (seen.has(key)) { out("duplicate"); continue; }
    if (entries.length >= PACKET_MAX_ENTRIES) { out("over-limit"); continue; }
    seen.add(key);
    // Evidence label: a "quote" with nothing saved is only a claim. Nothing is added to an entry the sender did not label.
    const kind: EvidenceKind | undefined = isEvidenceKind(c.kind) ? (isQuote && !excerpt ? "claim" : c.kind) : undefined;
    const by = kind === "summary" ? squash(c.by, 60) : "";
    const pageHash = kind && typeof c.pageHash === "string" && /^f1:[0-9a-f]{16}$/.test(c.pageHash) ? c.pageHash : "";
    const addedAt = c.addedAt ?? now;
    entries.push({
      url: data.url, title: (data.title ?? data.url).slice(0, 200), ...(note ? { note } : {}), ...(excerpt ? { excerpt } : {}), addedAt,
      ...(kind ? { kind, capturedAt: c.capturedAt ?? now } : {}), ...(pageHash ? { pageHash } : {}), ...(by ? { by } : {}),
    });
  }
  const title = squash(opts.title, PACKET_TITLE_MAX) || "Research packet";
  return { packet: { type: "research-packet", version: 1, title, revision: Math.max(1, Math.floor(opts.revision ?? 1)), entries }, excluded };
}

/** Where a packet goes: a Portal project, opened (read-only) by everyone who can view that project. */
export interface PacketTarget { projectId: string; projectName: string }

/**
 * "Send research packet": one project-scoped Portal snapshot (`POST /orgs/{org}/snapshots` with `projectId`) whose
 * content is the packet. A single reference is a one-item packet. Snapshots never change, so a revised packet is a
 * new snapshot and the earlier one stays as it was until it is revoked. `confirm` is what the sender reads first.
 * Returns null when nothing is left to send.
 */
export function packetShare(
  candidates: readonly PacketCandidate[],
  to: PacketTarget,
  opts: { title?: string; revision?: number; excerpts?: boolean; now?: number } = {},
): {
  packet: ResearchPacket;
  excluded: Excluded[];
  confirm: string[];
  request: { kind: "report"; title: string; visibility: "org"; projectId: string; content: string };
  message: (link: string) => string;
} | null {
  const { packet, excluded } = buildPacket(candidates, opts);
  if (!packet.entries.length) return null;
  const n = packet.entries.length;
  const saved = packet.entries.filter((e) => e.excerpt).length;
  const pages = `${n} page${n === 1 ? "" : "s"}`;
  const title = packet.revision > 1 ? `${packet.title} (v${packet.revision})` : packet.title;
  const confirm = [
    `Sending: “${title}” — ${pages}, as links to the live pages${saved ? `, with a saved excerpt for ${saved}` : " (no excerpts saved)"}.`,
    `To: everyone who can view the project “${to.projectName}” in the Portal. They open it read-only; nobody else can.`,
    "The pages are not copied. Each person opens a page in their own browser, which may ask them to sign in.",
    excluded.length ? `Left out (${excluded.length}): ${excluded.map((e) => `${e.label} (${REASON_TEXT[e.reason]})`).join("; ")}.` : "Nothing was left out.",
    packet.revision > 1
      ? `This is a new snapshot (revision ${packet.revision}). Earlier versions stay as they were until you revoke them.`
      : "A snapshot cannot be edited. Sending a revised packet later makes a new snapshot; the earlier one stays until you revoke it.",
  ];
  return {
    packet,
    excluded,
    confirm,
    request: { kind: "report", title, visibility: "org", projectId: to.projectId, content: JSON.stringify(packet) },
    message: (link) => `Research packet for ${to.projectName}: “${title}” (${pages})\n${link}`,
  };
}
