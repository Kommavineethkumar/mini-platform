// NTF-11: Home's "Needs you" list says what each inbox row is (a mention, work handed to you, a review, something from
// your bots), filters by that, and notices a new mention that arrives while it is open. Pure; the section only renders it.
import { notificationWords, type OrgNotification } from "@mini/types";
import { conversationPhrase } from "@mini/types/itemDiscussion";
import { QUESTION_SUBJECT, parseQuestion, withoutPeople } from "@mini/types/itemQuestion";

export type InboxKind = "mention" | "handoff" | "review" | "work";
export type InboxFilter = "all" | InboxKind;
export const INBOX_FILTERS: readonly InboxFilter[] = ["all", "mention", "handoff", "review", "work"];
export const FILTER_LABEL: Record<InboxFilter, string> = { all: "All", mention: "Mentions", handoff: "Handed to you", review: "Reviews", work: "From your bots" };
export const KIND_PILL: Record<InboxKind, { label: string; tone: "warn" | "progress" | "agent" | "neutral" }> = {
  mention: { label: "Mention", tone: "neutral" },
  handoff: { label: "Handed to you", tone: "progress" },
  review: { label: "Review", tone: "agent" },
  work: { label: "From your bots", tone: "neutral" },
};

/** The pill of a row. A reply and a direct message are told apart from a mention, and are found under Mentions. Amber is for what went wrong,
 *  as on a late task: someone who wrote to you is no warning. */
export const noticePill = (n: OrgNotification): (typeof KIND_PILL)[InboxKind] => {
  const pill = KIND_PILL[inboxKind(n)];
  return n.kind === "message" && n.why ? { ...pill, ...(n.why === "unsent" ? { tone: "warn" as const } : {}), label: n.why === "reply" ? "Reply" : n.why === "saved" ? "Reminder" : n.why === "unsent" ? "Not sent" : n.why === "thanks" ? "Thanks" : "Message" } : pill;
};

/** What a row is: a mention in a comment or message, work handed to the reader, a review to give or read, or bot work. */
export function inboxKind(n: Pick<OrgNotification, "kind">): InboxKind {
  switch (n.kind) {
    case "task_assigned": return "handoff";
    case "task_work": return "work";
    case "review_requested": case "assigned_plan_changes": case "assigned_plan_revision_ready": case "assigned_plan_revision_decided":
    case "assigned_plan_successor_ready": case "assigned_plan_successor_decided": return "review";
    default: return "mention";
  }
}

/** Unread rows per filter. "All" counts every unread row. */
export function filterCounts(rows: readonly Pick<OrgNotification, "kind" | "readAt">[]): Record<InboxFilter, number> {
  const c: Record<InboxFilter, number> = { all: 0, mention: 0, handoff: 0, review: 0, work: 0 };
  for (const r of rows) if (!r.readAt) { c.all++; c[inboxKind(r)]++; }
  return c;
}

/** The chips worth showing: All, and each kind that has a row (read or not). With one kind only, no chips at all. */
export function visibleFilters(rows: readonly Pick<OrgNotification, "kind">[]): InboxFilter[] {
  const present = new Set(rows.map(inboxKind));
  return present.size < 2 ? [] : INBOX_FILTERS.filter((f) => f === "all" || present.has(f));
}

export const applyFilter = <T extends Pick<OrgNotification, "kind">>(rows: readonly T[], f: InboxFilter): T[] =>
  f === "all" ? [...rows] : rows.filter((r) => inboxKind(r) === f);

/**
 * Unread mentions that were not in the last list the inbox read: the ones to announce. `seen` is null before the first
 * read, so the mentions already waiting when the inbox opens are not announced.
 */
export function newMentions<T extends Pick<OrgNotification, "id" | "kind" | "readAt">>(seen: ReadonlySet<string> | null, rows: readonly T[]): T[] {
  if (!seen) return [];
  return rows.filter((r) => !r.readAt && inboxKind(r) === "mention" && !seen.has(r.id));
}

/**
 * What the row is about, as the person should read it: a channel Mini keeps for an item is called what the item is called
 * (`item`, once that is known), else, like a canvas's chat, it is said in words.
 */
export const noticeTitle = (r: Told, item?: string | null): string | null =>
  (r.kind === "message" ? item || conversationPhrase(r.title) : null) ?? r.title ?? (r.why === "unsent" ? "a conversation" : r.why ? "a message" : null);
type Told = { kind?: OrgNotification["kind"]; title: string | null; why?: Extract<OrgNotification, { kind: "message" }>["why"] };

const NAMED = /^(?:@\{[^{}\s]+\}[,:]?\s*)+/;
/**
 * What somebody wrote, for a row that already says "mentioned you": without the people it starts with, the reader among them, and with
 * the answers of a question on a line of their own, as its discussion lists them. Anything else is as it was written.
 */
export function rowWords(n: Pick<OrgNotification, "kind"> & { question?: true }, body: string, me: string): { text: string; answers: string[] } {
  const q = n.kind === "message" && n.question ? parseQuestion({ from: "user:-", subject: QUESTION_SUBJECT, body }) : null;
  const said = q?.text ?? body;
  const named = NAMED.exec(said)?.[0] ?? "";
  const text = named.includes(`{user:${me}}`) || named.includes(`{${me}}`) ? withoutPeople(said).replace(/^\p{Ll}/u, (c) => c.toUpperCase()) : said;
  return { text, answers: q?.answers ?? [] };
}

/** "Marcus Lee mentioned you in #atlas-release". */
export const mentionToast = (r: Told & { sender: string }, item?: string | null): string => {
  const title = noticeTitle(r, item);
  if (r.why) { const w = notificationWords(r as OrgNotification); return `${w.who} ${w.action} ${title}`; }
  return title ? `${r.sender} mentioned you in ${title}` : `${r.sender} mentioned you`;
};
