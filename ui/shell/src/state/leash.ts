// Earned leash (TRUST-SPEC.md 6.12, the pure half of build step 9b): a lasting yes can grow, for a limited time, from the
// record of how it behaved. This is a proposal engine on top of the ledger, not a second permission system: it never
// changes a leash by itself. It reads a line's history, derives the counters, and returns a proposal (a card the person
// accepts or refuses) or nothing. Pure, no I/O, unit tested in leash.test.ts.
//
// The ceiling comes from the approval card's matrix (5.4) through `matrixCell`, and every end date from `expiryFor`, so a
// change to either moves this model with it. The host (step 9b, TRUST-HOST.md Part 4) runs the Rust twin and sends each line's
// proposal on `/trust`; the ledger and the Requests page show it (step 9c, `frame/LeashStrip.tsx`).
import type { Risk } from "@mini/types";
import { expiryFor, matrixCell, riskForKind, type ActionKind, type TrustSource, type TrustStatus } from "./trustModel";
import { dateWords } from "./dateWords";

// ---------------------------------------------------------------- levels

export type LeashLevel = 1 | 2 | 3;

/** What each level means, in the ledger's words (screen 04). */
export const LEASH_LEVEL_LABEL: Record<LeashLevel, string> = { 1: "Asks every time", 2: "Asks once per task", 3: "Runs without asking" };
const LEVEL_PHRASE: Record<LeashLevel, string> = { 1: "asks every time", 2: "asks once per task", 3: "runs without asking" };

/**
 * The highest leash a kind may earn at a risk, read off the 5.4 matrix: 3 where the cell offers Always (A), 2 where it
 * offers a task yes (T or T·) but no Always, 1 otherwise. High risk is always 1, whatever its cell says (credential's high
 * cell has a bound task yes, but a lasting yes at high risk is only ever made in the ledger, 6.8). So send and delete stop
 * at 2, and pay, install and anything high are 1: no proposal at all.
 */
export function maxLeash(kind: ActionKind, risk: Risk): LeashLevel {
  const r = riskForKind(kind, risk);
  if (r === "high") return 1;
  const cell = matrixCell(kind, r).split(" ");
  if (cell.includes("A")) return 3;
  if (cell.includes("T") || cell.includes("T·")) return 2;
  return 1;
}

/** Clean uses needed to propose the next level (6.12 "Pure function"). */
export const LEASH_STREAK_FOR: Record<2 | 3, number> = { 2: 3, 3: 8 };
/** Clean uses Mini waits for after "Not now" or a rewind before it proposes again (6.12 Events). */
export const LEASH_COOL_USES = 3;

// ---------------------------------------------------------------- history and counters

/**
 * One row of `leash_history` (6.12 "Data it needs"), append-only; the counters are derived from it. The spec's events,
 * plus three that reset the streak which the spec names in prose but not in its event type: `struck` (a strike, 6.5),
 * `denied` (a Don't allow on a card for this kind and place) and `reported` (an error the person flagged on a step).
 */
export type LeashEvent =
  | "used" | "rewound" | "forgiven" | "proposed" | "widened" | "declined" | "shortened" | "expired"
  | "struck" | "denied" | "reported";

export interface LeashHistoryEntry {
  at: number;
  event: LeashEvent;
  runId?: string;
  because?: string;
  /** On `used`: the run was flagged by the guard (rule 3). The use does not count, and while it is the last use, it blocks. */
  flaggedRun?: boolean;
  /** On `forgiven`: the `at` of the rewind it forgives. A forgiven rewind counts as clean and never widens anything. */
  of?: number;
  /** The (kind, place) the entry belongs to, when one history holds several lines (`leashKey`). */
  key?: string;
}

/** The key of a streak: one per kind and place. */
export const leashKey = (kind: ActionKind, place: string): string => `${kind}|${place}`;
/** The entries of one (kind, place), in time order. Entries without a key are taken to belong to the caller's line. */
export function historyFor(entries: readonly LeashHistoryEntry[], kind: ActionKind, place: string): LeashHistoryEntry[] {
  const k = leashKey(kind, place);
  return entries.filter((e) => e.key === undefined || e.key === k).slice().sort((a, b) => a.at - b.at);
}

export interface LeashCounters {
  /** Every use, flagged or not. */
  uses: number;
  /** Rewinds that were not forgiven. */
  rewinds: number;
  forgiven: number;
  /** Clean uses since the last reset (an unforgiven rewind, a strike, a denial, a reported error). */
  cleanStreak: number;
  /** When the first use of the current streak was made, or null with no streak. */
  streakSince: number | null;
  /** Forgiven rewinds inside the current streak, for the because sentence. */
  forgivenInStreak: number;
  /** Clean uses still needed before a new proposal, after "Not now" or a rewind. */
  coolUntilClean: number;
  /** The last use came from a run the guard flagged. */
  lastUseFlagged: boolean;
}

// `shortened` is not a reset of its own: the rewind that caused it already is, and a later forgive must still count it clean.
const RESETS: ReadonlySet<LeashEvent> = new Set(["rewound", "struck", "denied", "reported"]);
const COOLS: ReadonlySet<LeashEvent> = new Set(["rewound", "declined"]);

/** The counters, derived from the history so the words and the numbers cannot disagree. */
export function leashCounters(history: readonly LeashHistoryEntry[]): LeashCounters {
  const sorted = history.slice().sort((a, b) => a.at - b.at);
  const forgivenAt = new Set(sorted.filter((e) => e.event === "forgiven" && e.of !== undefined).map((e) => e.of as number));
  const c: LeashCounters = { uses: 0, rewinds: 0, forgiven: 0, cleanStreak: 0, streakSince: null, forgivenInStreak: 0, coolUntilClean: 0, lastUseFlagged: false };
  for (const e of sorted) {
    const forgivenRewind = e.event === "rewound" && forgivenAt.has(e.at);
    if (e.event === "used") {
      c.uses++;
      c.lastUseFlagged = !!e.flaggedRun;
      if (!e.flaggedRun) {
        if (c.cleanStreak === 0) c.streakSince = e.at;
        c.cleanStreak++;
        c.coolUntilClean = Math.max(0, c.coolUntilClean - 1);
      }
      continue;
    }
    if (e.event === "rewound") {
      if (forgivenRewind) { c.forgiven++; if (c.cleanStreak > 0) c.forgivenInStreak++; continue; }
      c.rewinds++;
    }
    if (RESETS.has(e.event)) { c.cleanStreak = 0; c.streakSince = null; c.forgivenInStreak = 0; }
    if (COOLS.has(e.event)) c.coolUntilClean = LEASH_COOL_USES;
  }
  return c;
}

// ---------------------------------------------------------------- end dates (reusing the card's expiry rules)

const DAY = 86_400_000;
/**
 * How long an earned widening lasts: the longest a card may give at medium risk (30 days, `expiryFor`), and never longer
 * than the line's own risk allows. Shorter than the 90-day low-risk default on purpose (6.12: "always 30 days"). High risk
 * has no expiry from a card, so it earns nothing.
 */
export function earnedLeashMs(risk: Risk): number | undefined {
  const own = expiryFor(risk);
  const earned = expiryFor("medium");
  if (!own || !earned) return undefined;
  return Math.min(own.maxMs, earned.maxMs);
}
/** "Not now" on a widened line shortens it to at most a week (6.12 Events), the card's one-week choice in `EXPIRY_CHOICES`. */
export const NOT_NOW_CAP_MS = 7 * DAY;

// ---------------------------------------------------------------- the proposal

/** The line a proposal is about. Kind, risk and place are the line's; `level` is its current `meta.leash` (1 with none). */
export interface LeashSubject {
  kind: ActionKind;
  risk: Risk;
  source: TrustSource;
  status: TrustStatus;
  level: LeashLevel;
  /** Who the yes is for, in words ("the agent", "Claude Code"). */
  who: string;
  /** The place in words, as the ledger shows it ("Notes", "~/Projects/mini-docs"). */
  whereLabel: string;
  /** The line's end, when it has one (a widened line always does). */
  endsAt?: number | null;
}

export interface LeashProposalOpts {
  /** An org `limit_mode` or `agent.highRisk` ceiling covers this line (rule 5): no proposal. */
  orgCeiling?: boolean;
  /** Formats a day for the sentences; defaults to the person's locale ("3 January"). */
  formatDay?: (ms: number) => string;
}

export interface LeashCell { text: string; sub?: string }
export interface LeashProposal {
  from: LeashLevel;
  to: 2 | 3;
  /** The card's title: imperative, names the object, no question mark (5.5 rule 1). */
  title: string;
  /** Made from the same counters as `counters`, so the words and the numbers cannot disagree. */
  because: string;
  /** The four cells (6.12 Events, Proposal): What, Where, Cost, Undo. */
  what: LeashCell; where: LeashCell; cost: LeashCell; undo: LeashCell;
  /** The accept button's words. There is never an Always. */
  acceptLabel: string;
  offeredAt: number;
  /** When the widening would end if accepted now. */
  endsAt: number;
  counters: LeashCounters;
}

/**
 * A day as the ledger writes it ("9 December", as `toLocaleDateString` with these options writes it). Round two hundred and
 * eighty-three: from one formatter made on first use and kept (`dateWords`), not a new one for every date written.
 */
export const defaultFormatDay = dateWords({ day: "numeric", month: "long" });

/** The verb phrase for a kind in the proposal's title ("edit files"); the ledger's sentence keeps its own words. */
const VERB: Record<ActionKind, string> = {
  send: "send messages", pay: "pay", delete: "delete", edit: "edit files", run: "run commands", site: "open pages",
  share: "share data", install: "install apps", guest: "work in the pane", credential: "fill saved logins",
  connect: "connect", update: "update apps", other: "act",
};

/** Sources that may earn a leash, and the most each may earn: harness, org and vouch records never; guest and task lines only level 2. */
const SOURCE_CAP: Record<TrustSource, LeashLevel> = { you: 3, guest: 2, task: 2, harness: 1, org: 1, app: 1, vouch: 1 };

/** The level a line holds now: an ended or expired line asks every time again. */
export function leashLevelAt(level: LeashLevel, endsAt: number | null | undefined, now: number): LeashLevel {
  if (level === 1) return 1;
  if (endsAt == null || endsAt <= now) return 1;
  return level;
}

/**
 * The because sentence of a proposal, made only from the counters, so the words and the numbers cannot disagree. The ledger
 * uses it too, to check a proposal's words against its counters before it shows them.
 */
export function leashBecause(c: Pick<LeashCounters, "cleanStreak" | "streakSince" | "forgivenInStreak">, fmt: (ms: number) => string = defaultFormatDay): string {
  const forgave = c.forgivenInStreak === 0 ? "no rewinds" : c.forgivenInStreak === 1 ? "one rewind you forgave" : `${c.forgivenInStreak} rewinds you forgave`;
  const since = c.streakSince !== null ? ` since ${fmt(c.streakSince)}` : "";
  return `Because the last ${c.cleanStreak} runs went clean: ${c.cleanStreak} ${c.cleanStreak === 1 ? "use" : "uses"}${since}, ${forgave}. Nothing widens until you accept, and it ends on its own.`;
}

/**
 * The proposal for a line, or null. Level 1 to 2 needs 3 clean uses in a row; 2 to 3 needs 8; one step at a time. None when
 * the ceiling (`maxLeash`, the source's cap) is not higher, the line is overridden by an org ceiling or not active, Mini is
 * cooling down after "Not now" or a rewind, or the last use came from a run the guard flagged.
 */
export function leashProposal(
  line: LeashSubject, history: readonly LeashHistoryEntry[], ceiling: LeashLevel = maxLeash(line.kind, line.risk),
  now: number = Date.now(), opts: LeashProposalOpts = {},
): LeashProposal | null {
  if (opts.orgCeiling) return null;
  if (line.status === "overridden" || line.status === "revoked" || line.status === "ended") return null;
  const cap = Math.min(ceiling, maxLeash(line.kind, line.risk), SOURCE_CAP[line.source]) as LeashLevel;
  const from = leashLevelAt(line.level, line.endsAt, now);
  if (from >= cap) return null;
  const to = (from + 1) as 2 | 3;
  const c = leashCounters(history);
  if (c.lastUseFlagged || c.coolUntilClean > 0 || c.cleanStreak < LEASH_STREAK_FOR[to]) return null;
  const ms = earnedLeashMs(line.risk);
  if (ms === undefined) return null;
  const fmt = opts.formatDay ?? defaultFormatDay;
  const endsAt = now + ms;
  const days = Math.round(ms / DAY);
  const verb = VERB[line.kind];
  const where = line.whereLabel && line.whereLabel !== "Anywhere" ? ` in ${line.whereLabel}` : "";
  const title = to === 3 ? `Let ${line.who} ${verb}${where} without asking` : `Let ${line.who} ${verb}${where}, asking once per task`;
  const because = leashBecause(c, fmt);
  return {
    from, to, title, because,
    what: { text: `Widen to ${LEVEL_PHRASE[to]}`, sub: `From ${LEVEL_PHRASE[from]}` },
    where: { text: line.whereLabel || "Anywhere", sub: line.whereLabel && line.whereLabel !== "Anywhere" ? "This place only" : undefined },
    cost: { text: "Nothing" },
    undo: { text: `Ends ${fmt(endsAt)}`, sub: `${days} days. A rewind shortens it at once.` },
    acceptLabel: `Widen for ${days} days`,
    offeredAt: now, endsAt, counters: c,
  };
}

// ---------------------------------------------------------------- what answering does (6.12 Events)

export interface LeashState { level: LeashLevel; since: number | null; endsAt: number | null }
export interface LeashChange { state: LeashState; event: LeashEvent; because: string }

/** Accept: the level rises, `since` is now, and the line ends after the earned length (never longer). */
export function acceptLeash(p: LeashProposal, risk: Risk, now: number, formatDay = defaultFormatDay): LeashChange | null {
  const ms = earnedLeashMs(risk);
  if (ms === undefined) return null;
  const endsAt = now + ms;
  return {
    state: { level: p.to, since: now, endsAt }, event: "widened",
    because: `You widened this to ${LEVEL_PHRASE[p.to]} on ${formatDay(now)}. It ends ${formatDay(endsAt)}.`,
  };
}

/** Not now: the level stays; a widened line ends within a week at most; Mini waits for 3 clean uses before it asks again. */
export function declineLeash(s: LeashState, now: number, formatDay = defaultFormatDay): LeashChange {
  if (s.level > 1 && s.endsAt !== null && s.endsAt > now + NOT_NOW_CAP_MS) {
    const endsAt = now + NOT_NOW_CAP_MS;
    return { state: { ...s, endsAt }, event: "declined", because: `Because you said not now, this ends ${formatDay(endsAt)} (was ${formatDay(s.endsAt)}).` };
  }
  return { state: s, event: "declined", because: `Because you said not now, Mini won't propose again until ${LEASH_COOL_USES} more clean uses.` };
}

/** A rewind of a step this line approved: back to asking every time at once, with no end date. */
export function rewindLeash(now: number, formatDay = defaultFormatDay): LeashChange {
  return { state: { level: 1, since: null, endsAt: null }, event: "shortened", because: `Because you rewound it on ${formatDay(now)}, it asks every time again.` };
}

/**
 * Whether a rewound step touches a line: only when the step's `approvedBy` names that line (`rule:<id>`, or a bound task
 * yes's id). A step nobody approved for longer than once (a plain Allow once) touches no line.
 */
export function rewindTouches(approvedBy: string | undefined, lineId: string): boolean {
  return !!approvedBy && approvedBy === lineId;
}

/** Where a proposal may be shown and answered (rule 7): never the island, menu bar, phone, lock screen or portal. */
export type LeashSurface = "main" | "ledger" | "requests" | "island" | "menubar" | "phone" | "lock" | "portal" | "run";
const PROPOSAL_SURFACES: ReadonlySet<LeashSurface> = new Set(["main", "ledger", "requests"]);
export const mayShowLeashProposal = (s: LeashSurface): boolean => PROPOSAL_SURFACES.has(s);
/** The `via` the host takes for an answer given on a surface, or undefined where no answer may be given (TRUST-HOST.md Part 4). */
export function leashVia(s: LeashSurface): "main" | "ledger" | "requests" | undefined {
  return s === "main" || s === "ledger" || s === "requests" ? s : undefined;
}
