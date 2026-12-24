// "What needs me" in the launcher: which words ask for it, and one list of what waits, the most pressing first. Pure: the launcher
// hands in what the shell already holds for the inbox, the approvals and Home (frame/palette/useNeedsYou.ts), so nothing is fetched.
import type { ApprovalRequest } from "@mini/types";
import type { AgentGroup, AgentRow } from "./agentAttentionLogic";
import { entryTitle, nowRows, type EntryRowKind } from "./home";
import type { InboxGroup, InboxView } from "./inboxLogic";
import type { Went } from "./reminderWent";
import { isSnoozed, type SbEntry } from "./sidebarModel";

/** `needs`: all of it. `inbox`: the inbox by its name. `asks`: what waits for an answer. `mentions`, `unread`: only those. */
export type NeedsAsk = "needs" | "inbox" | "asks" | "mentions" | "unread";

const SHOW = "(?:(?:please )?(?:show|see|check)(?: me)? )?(?:(?:my|the|all) )*";
const WAITS = "(?:needs?|(?:is |are )?waiting (?:for|on)|waits? (?:for|on)|wants?)";
const ASKS: readonly (readonly [NeedsAsk, RegExp])[] = [
  ["needs", new RegExp(`^(?:(?:show me )?(?:what(?:'?s| is| else)?|who(?:'?s| is)?|which|anything|anyone|things?|everything)(?: that)? )?${WAITS} (?:me|my (?:attention|answer|reply|ok))(?: (?:now|today|right now))?$`)],
  ["needs", /^(?:what(?:'?s| is) )?waiting$|^what do i (?:need|have) to answer$/],
  ["inbox", new RegExp(`^${SHOW}inbox$`)],
  ["asks", new RegExp(`^${SHOW}(?:pending |open |waiting )?(?:approvals?|requests)$`)],
  ["mentions", new RegExp(`^${SHOW}(?:new |unread )?@?mentions$|^who mentioned me$`)],
  ["unread", new RegExp(`^${SHOW}unread(?: messages?| things)?$|^${SHOW}new messages$|^what(?:'?s| is) unread$`)],
];

/** What the whole of what is typed asks for, or null: a sentence with anything more in it is a search. */
export function readNeedsAsk(typed: string): NeedsAsk | null {
  const line = typed.trim().toLowerCase().replace(/[’`]/g, "'").replace(/\s+/g, " ").replace(/[ ?.!]+$/, "");
  return ASKS.find(([, re]) => re.test(line))?.[0] ?? null;
}

export type Need =
  /** Something waits for the person's yes or no. It is only ever opened from here. */
  | { kind: "request"; id: string; at: number; request: ApprovalRequest }
  /** An agent that needs the person without a request, or a run that ended. */
  | { kind: "agent"; id: string; at: number; row: AgentRow }
  /** A row of the sidebar that waits, stopped early, or finished with nobody looking. */
  | { kind: "row"; id: string; at: number; is: Exclude<EntryRowKind, "working">; entry: SbEntry; title: string }
  | { kind: "note"; id: string; at: number; view: InboxView }
  | { kind: "reminder"; id: string; at: number; went: Went };

export interface NeedsInput {
  requests: readonly ApprovalRequest[];
  entries: readonly SbEntry[];
  agents: readonly AgentGroup[];
  /** The inbox in its own order and words (`group`), with what is muted and snoozed already out. */
  inbox: readonly InboxGroup[];
  /** The inbox rows the bell counts, by `InboxView.id`. */
  counted: ReadonlySet<string>;
  /** The reminder that came last and was not answered. */
  went: Went | null;
  now: number;
}

const isTalk = (v: InboxView): boolean => v.item.note.kind === "message" || v.item.note.kind === "task";

/**
 * What waits: requests (the longest waiting first, since they lapse), then agents and sessions that ask, what was given to the
 * person, a reminder nobody answered, runs that stopped early, then news: mentions and messages, and work that finished.
 */
export function gatherNeeds(i: NeedsInput, ask: NeedsAsk): Need[] {
  const { rows } = nowRows(i.entries, i.requests, i.now);
  const requests: Need[] = [], waits: Need[] = [], stopped: Need[] = [], done: Need[] = [];
  const has: Record<"waits" | "ended", Set<string>> = { waits: new Set(), ended: new Set() };
  for (const r of rows) {
    if (r.kind === "request") {
      requests.push({ kind: "request", id: r.key, at: r.at, request: r.request });
      if (r.request.actor.kind === "agent") has.waits.add(r.request.actor.appId);
    } else if (r.kind === "needs" || r.kind === "stopped" || r.kind === "done") {
      if (r.kind !== "needs" && isSnoozed(r.entry, i.now)) continue;
      (r.kind === "needs" ? waits : r.kind === "stopped" ? stopped : done).push({ kind: "row", id: `row/${r.key}`, at: r.at, is: r.kind, entry: r.entry, title: entryTitle(r.entry) });
      has[r.kind === "needs" ? "waits" : "ended"].add(r.entry.appId);
    }
  }
  // An app's own word about itself, where none of its rows says it already.
  for (const row of i.agents.flatMap((g) => g.rows)) {
    if (row.requestId && requests.some((r) => r.kind === "request" && r.request.id === row.requestId)) continue;
    const need: Need = { kind: "agent", id: `agent/${row.key}`, at: row.at, row };
    if (row.group === "needs" && !row.requestId && !has.waits.has(row.appId)) waits.push(need);
    else if (row.group === "finished" && !has.ended.has(row.appId)) (/ · (?:failed|stopped)$/.test(row.text) ? stopped : done).push(need);
  }
  const fresh = i.inbox.filter((g) => g.id !== "earlier").flatMap((g) => g.items).filter((v) => v.unread);
  const note = (v: InboxView): Need => ({ kind: "note", id: `note/${v.id}`, at: v.item.note.createdAt, view: v });
  const yours = fresh.filter((v) => v.yours), news = fresh.filter((v) => !v.yours);
  const went: Need[] = i.went ? [{ kind: "reminder", id: "reminder", at: i.went.at, went: i.went }] : [];
  switch (ask) {
    case "mentions": return fresh.filter(isTalk).map(note);
    case "unread": return [...fresh.map(note), ...done];
    // A task somebody gave is work to do, not a question.
    case "asks": return [...requests, ...waits, ...yours.filter((v) => v.item.note.kind !== "task_assigned").map(note)];
    case "inbox": return [...requests, ...waits, ...yours.map(note), ...stopped, ...news.map(note), ...done];
    default: return [...requests, ...waits, ...yours.map(note), ...went, ...stopped, ...news.filter((v) => i.counted.has(v.id)).map(note), ...done];
  }
}
