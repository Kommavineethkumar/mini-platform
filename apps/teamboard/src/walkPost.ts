// Stand-up to check-in (Labs, `labsWalkCheckin`, works inside Walk the board): the summary of a walk as a check-in to post
// through the Check-ins app's own action. Pure: what the form starts with, what may be sent, where it goes in words, and what
// Mini's answer means. useWalkPost.ts sends it and WalkCheckin.tsx draws it.
//
// Each task is one line with who has it on the line under it: that is how Check-ins reads a line back, so the task's own
// name still finds the task there and a blocker that is on the board already is not made into a second task.
import { assignedUserId, assigneeKind, assigneeName, dueInfo } from "./core";
import type { Person, Task } from "./core";
import { isBlocked, isOverdue, openBlockers } from "./triage";
import type { Stop } from "./walk";

export const POST_ACTION = "checkin.post.v1", LATEST_ACTION = "checkin.widget.latest.v1", CHECKIN_APP = "dev.mini.checkin";

export type Part = "done" | "next" | "blockers";
export type Words = Record<Part, string>;
export const PARTS: readonly { id: Part; title: string }[] = [{ id: "done", title: "Completed" }, { id: "next", title: "Up next" }, { id: "blockers", title: "Blockers" }];
export type Health = "on_track" | "at_risk" | "off_track";
export const HEALTHS: readonly { value: Health; label: string }[] = [{ value: "on_track", label: "On track" }, { value: "at_risk", label: "At risk" }, { value: "off_track", label: "Off track" }];

/** Tasks listed in one part before "and n more". */
const LISTED = 10;
const TITLE_MAX = 200;
/** The most characters the portal takes in one check-in, headings included. One kept on this device has no such limit. */
export const CHECKIN_MAX = 10_000;

const tidy = (s: string, max: number): string => {
  const chars = [...s.replace(/[\p{Cc}\s]+/gu, " ").trim()];
  return chars.length > max ? `${chars.slice(0, max - 1).join("").trimEnd()}…` : chars.join("");
};

interface Row { task: Task; why: string[]; /** Its place among one person's rows. */ depth: number }

/** The first few rows, taking turns between people so that nobody's work is left out only because their name comes last. */
function listed(rows: readonly Row[], cap: number): Row[] {
  if (rows.length <= cap + 1) return [...rows];
  const kept = new Set(rows.map((r, i) => ({ r, i })).sort((a, b) => a.r.depth - b.r.depth || a.i - b.i).slice(0, cap).map((x) => x.r));
  return rows.filter((r) => kept.has(r));
}

export interface PrefillInput { stops: readonly Stop[]; people: readonly Person[]; personal: boolean; today: string }
/** What the form starts with: every task the walk goes over, in its words, cut to a few per part with how many were left out. */
export function prefill({ stops, people, personal, today }: PrefillInput): Words {
  const names = new Map(people.map((p) => [p.id, p.name]));
  const who = (t: Task): string => {
    const id = assignedUserId(t), kind = assigneeKind(t);
    if (personal && (kind === null || kind === "user")) return "";
    return kind === null ? "Unassigned" : kind === "user" ? (id && names.get(id)) || assigneeName(t) : `Bot: ${assigneeName(t)}`;
  };
  const late = (t: Task): string[] => (isOverdue(t, today) ? [(dueInfo(t.due, today)?.label ?? "Overdue").toLowerCase()] : []);
  const waits = (t: Task): string => {
    const [first, ...rest] = openBlockers(t);
    return first ? `waits on “${tidy(first.title, 80)}”${rest.length ? ` and ${rest.length} more` : ""}` : "blocked";
  };
  const rows = (of: (s: Stop) => Omit<Row, "depth">[]): Row[] => stops.flatMap((s) => of(s).map((r, depth) => ({ ...r, depth })));
  // Late is not blocked: a late task nothing holds up is what comes next, first.
  const parts: Record<Part, Row[]> = {
    done: rows((s) => s.done.map((task) => ({ task, why: [] }))),
    next: rows((s) => [
      ...s.held.filter((t) => !isBlocked(t)).map((task) => ({ task, why: late(task) })),
      ...s.progress.map((task) => ({ task, why: ["in progress"] })),
      ...s.next.map((task) => ({ task, why: [] })),
    ]),
    blockers: rows((s) => s.held.filter(isBlocked).map((task) => ({ task, why: [waits(task), ...late(task)] }))),
  };
  const words = (cap: number): Words => {
    const text = (all: Row[]): string => {
      const some = listed(all, cap), more = all.length - some.length;
      return [...some.map(({ task, why }) => {
        const under = [who(task), ...why].filter(Boolean).map((w) => tidy(w, 120)).join(", ");
        return `- ${tidy(task.title, TITLE_MAX)}${under ? `\n  ${under}` : ""}`;
      }), ...(more ? [`and ${more} more on the board`] : [])].join("\n");
    };
    return { done: text(parts.done), next: text(parts.next), blockers: text(parts.blockers) };
  };
  // Very long names could fill a check-in by themselves: then fewer are listed, and the words still say how many are not.
  for (let cap = LISTED; ; cap--) {
    const w = words(cap);
    if (cap === 1 || lengthOf(w) <= CHECKIN_MAX * 0.8) return w;
  }
}

/** What is sent: the words without characters nobody can see, which the portal turns down. */
export const sendable = (w: Words): Words => {
  const clean = (s: string) => s.replace(/\r\n?/g, "\n").replace(/[^\P{Cc}\n\t]/gu, "").trim();
  return { done: clean(w.done), next: clean(w.next), blockers: clean(w.blockers) };
};
/** Characters in the text Check-ins makes of these words (its `markdown()`: three headings, and "None" for an empty part). */
export function lengthOf(words: Words): number {
  const w = sendable(words);
  return [...PARTS.map((p) => `## ${p.title}\n${w[p.id] || "None"}`).join("\n\n")].length;
}
/** Why it cannot be posted yet, in words, or "". `shared`: it goes to the portal. */
export function tooLong(w: Words, shared: boolean): string {
  const over = shared ? lengthOf(w) - CHECKIN_MAX : 0;
  return over > 0 ? `This is ${over.toLocaleString()} ${over === 1 ? "character" : "characters"} too long for a check-in. Shorten it to post it.` : "";
}
export const isEmpty = (w: Words): boolean => Object.values(sendable(w)).every((s) => !s);

// ---------------------------------------------------------------- where it goes

/** `project`: shared with a project. `device`: Check-ins keeps it on this device, for a personal board and for a whole workspace's. */
export interface Place { kind: "project" | "workspace" | "personal"; name?: string }
const named = (p: Place): string => (p.name?.trim() ? `“${p.name.trim()}”` : "this project");
export function placeWords(p: Place): string {
  if (p.kind === "project") return `Posted in your name to the check-ins of ${named(p)}, where everyone on it can read it.`;
  if (p.kind === "workspace") return "Kept in Check-ins on this device, where only you see it: this board is the whole workspace’s, and check-ins are shared in a project.";
  return "Kept in Check-ins on this device. Nobody else sees it.";
}
export const postedWords = (p: Place): string => (p.kind === "project" ? `Posted to the check-ins of ${named(p)}.` : "Kept in Check-ins on this device.");

// ---------------------------------------------------------------- what the answer means

export type Posted =
  | { is: "posted" }
  /** A rule of the person's asks first: wait for the answer to this request. */
  | { is: "ask"; request: string }
  /** This attempt did not happen. `early`: Mini stopped it before looking for an earlier try, so it says nothing about that one. */
  | { is: "refused"; message: string; early?: true }
  /** It may have happened. `over`: that attempt has ended, so asking for it again would only say the same. */
  | { is: "unsure"; over: boolean };

/** Answers that say the check-in was turned down. After any other failure it may have been posted all the same. */
const REFUSED = new Set(["conflict", "not_found", "invalid_input", "forbidden", "unauthenticated", "denied_by_rule", "request_denied", "request_expired", "capability_not_granted", "capability_not_declared", "unsupported_role", "rate_limited", "not_ready", "not_in_mini"]);
/** Those of them Mini may give before it looks at what the retry key has already done. */
const EARLY = new Set(["not_found", "forbidden", "unauthenticated", "request_denied", "request_expired", "denied_by_rule", "capability_not_granted", "capability_not_declared", "unsupported_role", "rate_limited", "not_ready", "not_in_mini"]);
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});

/** What Mini's answer to one keyed attempt means (CONTRACT § 4 "Retry key"). */
export function readPosted(answer: unknown): Posted {
  const o = rec(answer), error = rec(o.error), detail = rec(error.detail);
  if (o.status === "ok") return typeof rec(rec(o.output).update).id === "string" ? { is: "posted" } : { is: "unsure", over: true };
  if (o.status === "pending" && typeof o.request === "string") return { is: "ask", request: o.request };
  if (detail.reason === "already_ran") {
    if (detail.outcome === "ok") return { is: "posted" };
    return REFUSED.has(String(detail.errorCode)) ? { is: "refused", message: "Check-ins turned it down." } : { is: "unsure", over: true };
  }
  if (detail.reason === "in_progress") return { is: "unsure", over: false };
  if (detail.reason === "outcome_unknown" || detail.reason === "idempotency_key_reused") return { is: "unsure", over: true };
  return o.status === "denied" ? readFailure(o.error) : { is: "unsure", over: true };
}
/** What a call that threw means. Only when the host itself could not be reached is it open whether the attempt ran at all. */
export function readFailure(e: unknown): Posted {
  const { code, message, detail } = rec(e);
  if (!REFUSED.has(String(code))) return { is: "unsure", over: typeof code === "string" && code !== "network_error" };
  // A worker's own detail sits one level down.
  const secret = [rec(detail), rec(rec(detail).detail)].some((d) => d.reason === "secret_detected" || d.code === "secret_detected");
  if (secret) return { is: "refused", message: "It holds what looks like a secret. Take it out and post again." };
  return { is: "refused", message: typeof message === "string" && message.trim() ? message.trim() : "Mini did not say why.", ...(EARLY.has(String(code)) ? { early: true as const } : {}) };
}

/** Clocks of two machines differ a little. */
const SKEW_MS = 60_000;
/**
 * Whether Check-ins' own list of the newest ones shows this check-in: the time, the health and its first line have to fit,
 * and in a project the person's name. The list holds four, so not finding it proves nothing.
 */
export function shownIn(latest: unknown, sent: { input: Words & { health: Health }; since: number; me?: string }, shared: boolean): boolean {
  const { input, since, me } = sent, items = rec(latest).items;
  if (!Array.isArray(items)) return false;
  const parts = input.health === "on_track" ? [input.done, input.next, input.blockers] : [input.blockers, input.done, input.next];
  const first = (parts.find((s) => s) ?? "").split("\n").find((l) => l.trim())?.replace(/^\s*[-*•+]\s+/, "").replace(/\s+/g, " ").trim().slice(0, 60) ?? "";
  const health = HEALTHS.find((h) => h.value === input.health)?.label ?? "";
  return items.map(rec).some((i) => {
    const title = String(i.title ?? ""), sub = String(i.subtitle ?? "");
    return typeof i.time === "number" && i.time >= since - SKEW_MS && !!first && sub.startsWith(health)
      && (shared ? !!me && title === me && sub.includes(first) : title.includes(first));
  });
}
