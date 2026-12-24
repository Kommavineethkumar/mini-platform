// The Trust ledger (TRUST-SPEC.md 6), on screen "What you've allowed": a yes reads as a permission, a strike as Remove, a block as
// a rule under Blocked. The code keeps the spec's words. Every lasting yes as one sentence with a place, a source and an end. Pure, unit tested.
//
// The lines come from the host's read model (GET /api/v1/trust, TRUST-HOST.md), which keeps struck lines for 30 days and
// restores them under the same id. An older host without it (404) gets the PR 7 ledger: lines built from the rules it keeps
// (GET /api/v1/rules), with a struck line kept on this computer for 30 days so it can be made again.
import type { ActionKind, TrustLine as HostTrustLine, LeashMeta, LeashMetaProposal, LeashTick, Risk, Rule, TrustExport, TrustLineDraft, TrustRevokeBody } from "@mini/types";
import { onLinux } from "../../state/desktopWords";
import { KIND_TITLE, displayedRisk, lineFromHost, lineFromRule, riskForKind, vouchCountRows, vouchVerb, type TrustLine } from "../../state/trustModel";
import { LEASH_LEVEL_LABEL, defaultFormatDay, leashBecause, type LeashLevel, type LeashProposal } from "../../state/leash";
import { clock } from "../common/format";
import { dateWords } from "../../state/dateWords";

export const STRUCK_KEY = "mini.trust.struck.v1";
export const STRUCK_DAYS = 30;
const DAY = 86_400_000;

// Round two hundred and eighty's `dateWords` lives in `state/dateWords.ts` since round two hundred and eighty-three, shared with the
// earned leash; it is still exported from here.
export { dateWords };
// The same words as the leash's dates, from the same formatter.
const dayMonth = defaultFormatDay;
const clockWords = dateWords({ hour: "2-digit", minute: "2-digit" }, true);

export interface Struck { rule: Rule; struckAt: number }

export function parseStruck(raw: string | null, now: number): Struck[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    if (!Array.isArray(v)) return [];
    return v.filter((s): s is Struck => !!s && typeof s.struckAt === "number" && !!s.rule && typeof s.rule.id === "string" && typeof s.rule.actionPattern === "string"
      && now - s.struckAt < STRUCK_DAYS * DAY).slice(0, 200);
  } catch { return []; }
}

export type LedgerView = "yes" | "blocks";
export type LedgerSort = "expiry" | "newest" | "used";

export interface LedgerGroup { who: string; lines: TrustLine[] }

/** Every line from the host's read model, with its sentence and its status against `now`. */
export function hostLedgerLines(lines: HostTrustLine[], now: number, orgNameOf?: (id: string) => string | undefined): TrustLine[] {
  return lines.map((l) => lineFromHost(l, now, orgNameOf));
}

/** An older host's ledger: every rule as a line, and the lines struck on this computer (spec step 7 not there yet). */
export function ledgerLines(rules: Rule[], struck: Struck[], now: number, orgNameOf?: (id: string) => string | undefined): TrustLine[] {
  const live = rules.map((r) => lineFromRule(r, now, { orgNameOf }));
  const ids = new Set(rules.map((r) => r.id));
  const gone = struck.filter((s) => !ids.has(s.rule.id)).map((s) => lineFromRule(s.rule, now, { orgNameOf, revokedAt: s.struckAt }));
  return [...live, ...gone];
}

/**
 * Yeses (allow) by default; Blocks are the ask and deny lines (spec 6.1). An ask line the earned leash widened (it asks once per
 * task) is a yes, and so is one a rewind or an end took back to asking every time, for 30 days, so the row the person knew
 * changes in place instead of moving away (spec 6.12).
 */
export function viewLines(lines: TrustLine[], view: LedgerView, query = "", sort: LedgerSort = "expiry", now: number = Date.now(), source: SourceFilter = "all"): TrustLine[] {
  const q = query.trim().toLowerCase();
  const end = (l: TrustLine) => (l.expiresAt === null ? Number.MAX_SAFE_INTEGER : l.expiresAt);
  const by = (a: TrustLine, b: TrustLine): number =>
    sort === "expiry" ? end(a) - end(b)
      : sort === "newest" ? b.givenAt - a.givenAt
      // Round one hundred and ninety: the most recently used first; a line not used yet after every used one, soonest end first.
      : usedAt(b) - usedAt(a) || end(a) - end(b);
  return lines
    .filter((l) => (view === "yes") === isYesLine(l, now))
    .filter((l) => source === "all" || l.source === source)
    .filter((l) => !q || lineMatches(l, q, now, sort))
    .sort((a, b) =>
      Number(!!b.locked) - Number(!!a.locked)
      || Number(isGone(a)) - Number(isGone(b))
      || by(a, b)
      || a.sentence.localeCompare(b.sentence));
}

/**
 * Round one hundred and ninety-six: what a search reads on a line. Its sentence, place and action, as before, and now the words
 * the row is shown under and with: who set it (its group's heading, "Set by Northwind" for an organisation's line) and its source
 * chip (Task, Guest, Organisation, Wash...). A person who searched for a word they could read on the screen, an organisation's
 * name above its lines or a chip on a row, used to be told nothing in the ledger matched it.
 */
export function lineMatches(l: TrustLine, query: string, now: number = Date.now(), sort: LedgerSort = "expiry"): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  // Round two hundred and twenty-six: and what its Details shows (`detailSearchRows`).
  return rowMatches(l, q, now, sort) || detailSearchRows(l, now).some(([, words]) => holds(words, q));
}

const holds = (words: readonly string[], q: string): boolean => words.some((t) => t.toLowerCase().includes(q));
/** What a search reads on the row itself, with its Details shut: the sentence, the action, the heading and the chips. */
const rowMatches = (l: TrustLine, q: string, now: number, sort: LedgerSort): boolean =>
  holds([l.sentence, l.action, whoHeading(l), ...rowChipWords(l, now, sort)], q);

/**
 * Round two hundred and twenty-six: whether a search finds a line only in what its Details shows (its kind, risk, where it
 * applies, the day and the place it was given from, its uses, a payment's cap, the agent's name...), not in anything the row
 * shows with its Details shut. The ledger opens that row's Details while the search stands, so the person sees why it matched.
 */
export function matchesOnlyInDetails(l: TrustLine, query: string, now: number = Date.now(), sort: LedgerSort = "expiry"): boolean {
  const q = query.trim().toLowerCase();
  return !!q && !rowMatches(l, q, now, sort) && detailSearchRows(l, now).some(([, words]) => holds(words, q));
}

/** The labels of the Details rows a search finds words in ("Kind", "Given"), so the open Details can mark them. */
export function detailHits(l: TrustLine, query: string, now: number = Date.now()): string[] {
  const q = query.trim().toLowerCase();
  return q ? detailSearchRows(l, now).filter(([, words]) => holds(words, q)).map(([k]) => k) : [];
}

/**
 * Round two hundred and twenty-six: each Details row with the words a search reads in it. The values as Details shows them,
 * never the labels (every row has them, so "used" would find every line), and never an id: an external agent's row reads its
 * name and not the id beside it, an MCP session's row reads when it started and ends and not its id, and Recent IDs is not read,
 * as round two hundred and five keeps a session's id out of the search.
 */
export function detailSearchRows(l: TrustLine, now: number): [string, string[]][] {
  return detailRows(l, now).flatMap(([k, v]): [string, string[]][] => {
    if (k === "Recent IDs") return [];
    if (k === "Agent") return [[k, [l.who.name]]];
    if (k === "MCP session") return l.session ? [[k, [sessionWords(l.session, now, false)]]] : [];
    return [[k, [v]]];
  });
}

/**
 * Round two hundred and twenty-six: the summary line's words for the matches found only in Details, after the count: "1 matches
 * only in its details, which are open." Empty when there are none.
 * Round two hundred and twenty-nine: with `open` false, the words for matches whose Details the search left shut, because there
 * are more than `DETAILS_OPEN_MAX` of them: "9 match only in their details." The summary line then offers to open them.
 */
export function detailOnlyText(n: number, open = true): string {
  if (n <= 0) return "";
  const end = open ? ", which are open." : ".";
  return n === 1 ? ` 1 matches only in its details${end}` : ` ${n} match only in their details${end}`;
}

/**
 * Round two hundred and twenty-nine: the most lines a search opens the Details of by itself. A word most lines' Details hold (a
 * year, Everywhere, Medium) used to open every row's Details at once, so the list grew to many times its height and the rows the
 * person was looking for scrolled away. Past this many, the summary line says how many match only in their Details and offers
 * `DETAILS_OPEN_BUTTON`, one press that opens them for that search.
 */
export const DETAILS_OPEN_MAX = 3;
/** The press beside the summary line that opens the Details a search found its words in, once there are too many to open alone. */
export const DETAILS_OPEN_BUTTON = "Open their details";
/** Whether a search opens the Details of `n` lines it found only there by itself, without a press. */
export const detailsOpenAlone = (n: number): boolean => n <= DETAILS_OPEN_MAX;

/**
 * Round two hundred and five: the chips a row shows between its source and its place, the scope it was given for. A harness
 * line's conversation, a vouch record's one send, a connected agent's session and the channel it came over ("via MCP"). The
 * session's id is only the chip's tip, never its words, so a search never reads it.
 */
export interface RowChip { text: string; title?: string }
export function scopeChips(l: TrustLine): RowChip[] {
  const out: RowChip[] = [];
  if (isHarnessLine(l)) out.push({ text: l.scope?.label || "This conversation" });
  if (l.source === "vouch") out.push({ text: l.scope?.label || "This send only" });
  if (l.session) out.push({ text: l.scope?.label || "This MCP session", title: l.session.id });
  if (l.via === "mcp") out.push({ text: "via MCP" });
  return out;
}

/** The Given chip: "Given 2 Dec" (the day as this computer writes it). */
export const givenText = (l: Pick<TrustLine, "givenAt">): string => `Given ${shortDay(l.givenAt)}`;

/**
 * Round two hundred and five: every chip's words as the row shows them, in order: its source, its scope chips, its place, Given,
 * Used (only while sorted by last used, as the row shows it only then) and its end ("Ends in 2 days", "Struck 3 min ago",
 * "Ended 9 December. It asks again."). The search reads these, so a word a person reads on a row finds that row.
 */
export function rowChipWords(l: TrustLine, now: number, sort: LedgerSort = "expiry"): string[] {
  return [
    sourceChip(l),
    ...scopeChips(l).map((c) => c.text),
    l.whereLabel,
    givenText(l),
    ...(sort === "used" ? [usedText(l)] : []),
    endText(l, now),
  ];
}

/** When a line was last used, from the host's count (`core:trust-use`); 0 for a line not used yet or one an older host built. */
const usedAt = (l: Pick<TrustLine, "lastUsedAt">): number => (typeof l.lastUsedAt === "number" && l.lastUsedAt > 0 ? l.lastUsedAt : 0);
const usedOnce = (l: Pick<TrustLine, "uses" | "lastUsedAt">): boolean => usedAt(l) > 0 || (l.uses ?? 0) > 0;

/**
 * Round one hundred and ninety: the ledger's sort (spec 6.11 "sort by soonest expiry (default) or last used"). Last used is
 * offered only where the host counts uses (its read model); an older host's lines built from rules know nothing of them.
 */
export function sortOptions(usesKnown: boolean): { value: LedgerSort; label: string }[] {
  return [
    { value: "expiry", label: "Ends soonest" },
    { value: "newest", label: "Newest" },
    ...(usesKnown ? [{ value: "used" as const, label: "Last used" }] : []),
  ];
}

/** The chip a row shows while sorted by last used (spec 6.11 "Used {n} times, last {date}"): "Used 3 times, last 2 Dec". */
export function usedText(l: Pick<TrustLine, "uses" | "lastUsedAt">, fmt: (ms: number) => string = shortDay): string {
  if (!usedOnce(l)) return "Not used yet";
  const n = l.uses ?? 0;
  const at = usedAt(l);
  if (!n) return `Last used ${fmt(at)}`;
  const times = `Used ${n} ${n === 1 ? "time" : "times"}`;
  return at ? `${times}, last ${fmt(at)}` : times;
}
const shortDay = dateWords({ day: "numeric", month: "short" });

/**
 * The status line once the person sorts by last used, about the lines then shown: "Sorted by last used, most recent first.
 * 2 yeses not used yet come after them." Struck and ended lines still come last and are not counted.
 */
export function usedSortSaid(shown: readonly TrustLine[], view: LedgerView): string {
  const live = shown.filter((l) => !l.locked && !isGone(l));
  const unused = live.filter((l) => !usedOnce(l)).length;
  const head = "Sorted by last used, most recent first.";
  if (!unused) return head;
  if (unused === live.length) return `${head} ${unused === 1 ? `This ${view === "yes" ? "permission" : "rule"} has not` : `None of these ${countOf(view, unused)} has`} been used yet.`;
  return `${head} ${countOf(view, unused)} not used yet ${unused === 1 ? "comes" : "come"} after them.`;
}

/**
 * Round one hundred and ninety-three: the ledger's filter by source (spec 6.11 "filter by source and Blocks"). The words are the
 * row's own source chip, so a person picks what they already read on the rows: You, Task, Agent, Guest, Organisation, App, and
 * Vouch or Wash for a vouch record.
 */
export type SourceFilter = TrustLine["source"] | "all";
const SOURCE_WORD: Record<TrustLine["source"], string> = { you: "You", task: "Task", harness: "Agent", guest: "Guest", org: "Organisation", app: "App", vouch: "Vouch" };
/** The order sources are offered in: the organisation's first, as its lines lead the list, then the person's own. */
const SOURCE_ORDER: readonly TrustLine["source"][] = ["org", "you", "task", "harness", "guest", "app", "vouch"];

/** A row's source chip: "Wash" for a vouch record that was only a wash, else the source's word. */
export const sourceChip = (l: Pick<TrustLine, "source" | "vouch">): string =>
  (l.source === "vouch" && l.vouch && vouchVerb(l.vouch) === "Washed" ? "Wash" : SOURCE_WORD[l.source]);

/** A source's name in the filter: the chip words its lines show in this list, "Vouch or wash" when they show both. */
function sourceName(source: TrustLine["source"], of: readonly TrustLine[]): string {
  const words = [...new Set(of.map(sourceChip))];
  if (!words.length) return SOURCE_WORD[source];
  return words.map((w, i) => (i ? w.toLowerCase() : w)).join(" or ");
}

/** The sources a list holds, in the order offered, each with its lines (every status, as they are all shown). */
function sourcesIn(lines: readonly TrustLine[], view: LedgerView, now: number): { source: TrustLine["source"]; lines: TrustLine[] }[] {
  const here = lines.filter((l) => (view === "yes") === isYesLine(l, now));
  return SOURCE_ORDER.map((source) => ({ source, lines: here.filter((l) => l.source === source) })).filter((g) => g.lines.length);
}

/**
 * The Source list beside Sort: "All sources", then each source the list on screen holds with its count ("Task (2)"). Empty, so
 * nothing shows, when the list holds fewer than two sources and none is picked (a choice with one option is not a choice). A
 * picked source the list no longer holds stays offered, with its count of 0, so the person can see what is picked and undo it.
 */
export function sourceOptions(lines: readonly TrustLine[], view: LedgerView, picked: SourceFilter, now: number = Date.now()): { value: SourceFilter; label: string }[] {
  const held = sourcesIn(lines, view, now);
  if (held.length < 2 && picked === "all") return [];
  const opts = held.map((g) => ({ value: g.source as SourceFilter, label: `${sourceName(g.source, g.lines)} (${g.lines.length})` }));
  if (picked !== "all" && !held.some((g) => g.source === picked)) opts.push({ value: picked, label: `${SOURCE_WORD[picked]} (0)` });
  return [{ value: "all", label: "All sources" }, ...opts];
}

/** The name a picked source is said by, from the lines of this list (its chip words). */
export const sourceLabel = (lines: readonly TrustLine[], view: LedgerView, source: TrustLine["source"], now: number = Date.now()): string =>
  sourceName(source, sourcesIn(lines, view, now).find((g) => g.source === source)?.lines ?? []);

/** The status line once a source is picked: "Showing 2 yeses marked Task." or "Showing all sources." */
export function sourceSaid(shown: number, view: LedgerView, source: SourceFilter, label: string): string {
  if (source === "all") return "Showing all sources.";
  return `Showing ${countOf(view, shown)} marked ${label}.`;
}

/** Where the list would be when the picked source has nothing here: "Nothing under Yeses is marked Task." */
export function sourceEmptyText(view: LedgerView, label: string, query: string): string {
  const q = query.trim();
  return q ? `Nothing marked ${label} under ${VIEW_NAME[view]} matches “${saidQuery(q)}”.` : `Nothing under ${VIEW_NAME[view]} is marked ${label}.`;
}

/** The one button beside those words. It clears only the source; the search and the list stay. */
export const SOURCE_ALL_BUTTON = "Show all sources";

/**
 * Round one hundred and eighty-seven: when a search finds nothing in the list on screen, what it finds in the other one. A yes
 * searched for under Blocks, or a block under Yeses, used to read only "Nothing matches.", as if the ledger did not hold it.
 * `undefined` with no search or when the list on screen has a match; a count of 0 when neither list has one.
 */
export interface SearchElsewhere { view: LedgerView; count: number; query: string; struck?: number; ended?: number }
export function searchElsewhere(lines: TrustLine[], view: LedgerView, query: string, now: number = Date.now(), sort: LedgerSort = "expiry"): SearchElsewhere | undefined {
  const q = query.trim();
  if (!q || viewLines(lines, view, q, sort, now).length) return undefined;
  const other: LedgerView = view === "yes" ? "blocks" : "yes";
  const found = viewLines(lines, other, q, sort, now);
  // Round two hundred and twenty-three: the struck and ended lines among them, only when there are some.
  const { struck, ended } = goneCount(found);
  return { view: other, count: found.length, query: q, ...(struck ? { struck } : {}), ...(ended ? { ended } : {}) };
}

/**
 * Round two hundred and twenty-three: how many of the lines a search found are struck or ended. They match like any other line
 * (a person may search for one to restore or renew it), but they no longer apply, so a count that took them for live yeses
 * said more was allowed than is. Struck is a struck line (one that ended while struck too), ended is a line that ended, the
 * same words a group's count uses ("1 · 1 struck").
 */
export interface GoneCount { struck: number; ended: number }
export function goneCount(lines: readonly Pick<TrustLine, "status">[]): GoneCount {
  return { struck: lines.filter((l) => l.status === "revoked").length, ended: lines.filter((l) => l.status === "expired").length };
}

/**
 * The words after a count of matches that say how many no longer apply: ", 1 of them struck", ", 2 of them struck and 1 ended",
 * or for one match ". It is struck" or ". It has ended". Empty when every match is live. The caller ends the sentence.
 */
export function goneWords(count: number, g: Partial<GoneCount>): string {
  const struck = g.struck ?? 0;
  const ended = g.ended ?? 0;
  if (!struck && !ended) return "";
  if (count === 1) return struck ? ". It was removed" : ". It has ended";
  if (struck && ended) return `, ${struck} of them removed and ${ended} ended`;
  return struck ? `, ${struck} of them removed` : `, ${ended} of them ended`;
}

/**
 * Round two hundred and twenty-three: the summary line under the bar while a search has matches, in place of the whole ledger's
 * count, which said nothing of the search: "3 yeses match “notes”, 1 of them struck." The struck and ended matches already sort
 * after the live ones, in the sort picked, so the count and the order agree. `shown` is the list on screen.
 */
export function searchMatchText(shown: readonly TrustLine[], view: LedgerView, query: string): string {
  const n = shown.length;
  return `${countOf(view, n)} ${n === 1 ? "matches" : "match"} “${saidQuery(query.trim())}”${goneWords(n, goneCount(shown))}.`;
}

const VIEW_NAME: Record<LedgerView, string> = { yes: "Allowed", blocks: "Blocked" };
/** The search as said back, cut so a pasted paragraph does not fill the line. */
export const SAID_QUERY_MAX = 40;
const saidQuery = (q: string): string => (q.length > SAID_QUERY_MAX ? `${q.slice(0, SAID_QUERY_MAX - 1).trimEnd()}…` : q);
const countOf = (view: LedgerView, n: number): string =>
  view === "yes" ? `${n} ${n === 1 ? "permission" : "permissions"}` : `${n} ${n === 1 ? "rule" : "rules"}`;

/** The words where the list would be: "Nothing under Yeses matches “notes”. 2 blocks do." */
export function searchElsewhereText(e: SearchElsewhere): string {
  const here: LedgerView = e.view === "yes" ? "blocks" : "yes";
  const q = saidQuery(e.query);
  if (!e.count) return `Nothing under ${VIEW_NAME.yes} or ${VIEW_NAME.blocks} matches “${q}”.`;
  return `Nothing under ${VIEW_NAME[here]} matches “${q}”. ${countOf(e.view, e.count)} ${e.count === 1 ? "does" : "do"}${goneWords(e.count, e)}.`;
}

/** The one button beside those words: to the other list ("Show blocks"), or Clear search when neither has a match. */
export function searchElsewhereButton(e: SearchElsewhere): string {
  return e.count ? `Show ${VIEW_NAME[e.view]}` : "Clear search";
}

/** The status line once the button is pressed: "Showing 2 blocks that match “notes”." or "Search cleared." */
export function searchElsewhereSaid(e: SearchElsewhere): string {
  return e.count ? `Showing ${countOf(e.view, e.count)} that ${e.count === 1 ? "matches" : "match"} “${saidQuery(e.query)}”${goneWords(e.count, e)}.` : "Search cleared.";
}

/** A line that no longer applies: struck, or ended (TRUST-HOST.md Part 6 lists ended lines for 30 days). It sorts last. */
const isGone = (l: TrustLine): boolean => l.status === "revoked" || l.status === "expired";

/** The heading a line is grouped under: "Set by Northwind" for an organisation's line, else who the yes is for ("The agent"). */
export const whoHeading = (l: Pick<TrustLine, "locked" | "who">): string =>
  (l.locked ? `Set by ${l.locked.orgName}` : l.who.name.charAt(0).toUpperCase() + l.who.name.slice(1));

/** Grouped by who the yes is for, org lines in their own group first. */
export function groupLines(lines: TrustLine[]): LedgerGroup[] {
  const out: LedgerGroup[] = [];
  const at = new Map<string, LedgerGroup>();
  for (const l of lines) {
    const who = whoHeading(l);
    let g = at.get(who);
    if (!g) { g = { who, lines: [] }; at.set(who, g); out.push(g); }
    g.lines.push(l);
  }
  return out;
}

/** A group's count beside its name, agreeing with the summary: struck and ended lines are not counted as yeses ("1 · 1 struck"). */
export function groupCount(lines: TrustLine[]): string {
  const struck = lines.filter((l) => l.status === "revoked").length;
  const ended = lines.filter((l) => l.status === "expired").length;
  const live = lines.length - struck - ended;
  const parts = [...(live || (!struck && !ended) ? [String(live)] : []), ...(struck ? [`${struck} removed`] : []), ...(ended ? [`${ended} ended`] : [])];
  return parts.join(" · ");
}

/** "12 yeses, 3 end this week, 2 show no end" (spec 6.11 Many). */
export function summary(lines: TrustLine[], now: number): string {
  const yes = lines.filter((l) => l.decision === "allow" && !isGone(l));
  if (!yes.length) return "No permissions yet.";
  const week = yes.filter((l) => l.expiresAt !== null && l.expiresAt - now <= 7 * DAY && l.expiresAt > now).length;
  const never = yes.filter(showsNoEnd).length;
  const parts = [`${yes.length} ${yes.length === 1 ? "permission" : "permissions"}`];
  if (week) parts.push(`${week} end this week`);
  if (never) parts.push(`${never} show no end`);
  return parts.join(", ");
}

/** The words for a line's end, spoken as a date and a duration where there is one (spec 5.5 rule 8). */
export function endText(l: TrustLine, now: number): string {
  if (l.locked) return "Until your organisation changes it";
  if (l.status === "revoked") return expiredWhileStruck(l, now) ? "Ended after you removed it" : l.revokedAt ? `Removed ${agoWords(now - l.revokedAt)}` : "Removed";
  // An ended harness line (`?include=ended`, its end set to when it ended) reads like any ended line, below.
  if (isHarnessLine(l) && l.status !== "expired") return "Ends with the conversation";
  if (isConnectionLine(l) && l.status !== "expired") return "Until you disconnect it";
  if (l.endsWith === "task" && (l.expiresAt === null || l.expiresAt > now)) return l.session ? "Ends with the MCP session" : "Ends with the task";
  // An ask line the earned leash knows: it has no end because it asks every time.
  if (l.expiresAt === null && l.decision === "ask" && l.leash) return LEASH_LEVEL_LABEL[1];
  if (l.expiresAt === null && l.endsWith === "revoke") return "Until you take it back";
  if (l.expiresAt === null) return l.legacy ? "Made before permissions had an end date" : "No end date shown";
  const date = dayMonth(l.expiresAt);
  if (l.expiresAt <= now) return `Ended ${date}. It asks again.`;
  const days = Math.ceil((l.expiresAt - now) / DAY);
  return days <= 3 ? `Ends in ${days} ${days === 1 ? "day" : "days"}` : `Until ${date} (${days} days)`;
}

function agoWords(ms: number): string {
  const m = Math.round(ms / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}

/** The end chip's look: amber when it ends soon or shows no end (a legacy line included), muted once struck or ended. */
export function endTone(l: TrustLine): string {
  if (l.status === "revoked") return l.status;
  // A task yes always ends within hours (the 8-hour cap): it is not amber for that.
  if (l.endsWith === "task") return l.status === "expiring" ? "active" : l.status;
  // A harness line ends with its conversation: it has no date, and that is not a missing end.
  if (isHarnessLine(l)) return l.status === "expired" ? l.status : "active";
  // A guest's connection lasts until it is disconnected: that is its end, not a missing one.
  if (isConnectionLine(l)) return l.status === "expired" ? l.status : "active";
  if (l.expiresAt === null && l.decision === "ask" && l.leash) return "active";
  if (l.expiresAt === null && l.endsWith === "revoke") return "active";
  if (l.expiresAt === null && !l.locked) return "never";
  return l.status;
}

/** A line with no end that the person should look at: a legacy yes, or one whose end Mini can't read (older host). */
export const showsNoEnd = (l: TrustLine): boolean =>
  l.decision === "allow" && l.expiresAt === null && !l.locked && l.status !== "revoked" && l.endsWith !== "task" && l.endsWith !== "revoke" && !isHarnessLine(l) && !isConnectionLine(l);

/**
 * A guest's connection (TRUST-HOST.md Part 5, `agent:<id>`): the external agent's token, lasting until the person disconnects it.
 * Its strike is Disconnect (the token stops working and the agent's pane scopes are struck), and it can't be restored.
 */
export const isConnectionLine = (l: Pick<TrustLine, "ref" | "endsWith">): boolean => l.ref?.store === "agent" || l.endsWith === "disconnect";

/**
 * A harness line (TRUST-HOST.md Part 3): an agent's "Allow for this conversation", kept until its process ends. Striking it ends
 * the agent, after this turn or now, and it can't be restored.
 */
export const isHarnessLine = (l: Pick<TrustLine, "source" | "revocable" | "endsWith">): boolean =>
  l.source === "harness" || l.revocable === "end-session" || l.endsWith === "session";

/** The two ways to strike a harness line, the default first (TRUST-HOST.md Part 3). */
export const HARNESS_ENDS: readonly { when: TrustRevokeBody["when"]; label: string }[] = [
  { when: "after_turn", label: "End after this turn" },
  { when: "now", label: "End now" },
];

/** The static row for Pi (TRUST-SPEC.md 6.11 "Harness only"): Pi is started without tools, so it never asks. */
export const PI_ROW = "Pi runs without tools. Nothing to allow.";

/** The plain words for a refused restore; `undefined` for any other error (the usual message is shown). */
export function restoreRefusal(e: unknown): string | undefined {
  const d = (e as { detail?: unknown } | null)?.detail;
  const reason = d && typeof d === "object" ? (d as { reason?: unknown }).reason : undefined;
  if (reason === "expired_while_struck") return "This permission reached its end after you removed it, so it can't come back. The agent will ask next time, and you can allow it again then.";
  if (reason === "harness_cannot_restore") return "This agent was ended, so its permission can't come back. It will ask again.";
  if (reason === "agent_cannot_restore") return "This agent was disconnected, so it can't come back from here. It will ask to connect again.";
  if (reason === "vouch_cannot_restore") return "This record was for one send, so there is nothing to put back.";
  return undefined;
}

/** What a strike announces (spec 6.11): the sentence and what happens next. A harness line says when the agent ends. */
export const struckMessage = (l: TrustLine, when?: TrustRevokeBody["when"]): string => {
  if (isConnectionLine(l)) return `Disconnected ${l.who.name}. It will ask to connect again.`;
  // A vouch record (Stain): the send it was for has happened; striking it forgets the record and changes no send.
  if (l.source === "vouch") return `Forgot: ${l.sentence}. Its one send has already gone; this changes no other send.`;
  // An ask line the earned leash widened (TRUST-HOST.md Part 6): the strike ends the widening, and the line asks every time.
  if (l.decision === "ask") return `Removed: ${l.sentence}. It asks every time again.`;
  if (!isHarnessLine(l)) return `Removed: ${l.sentence}. It will ask next time.`;
  const name = l.who.name.charAt(0).toUpperCase() + l.who.name.slice(1);
  return when === "now"
    ? `Removed: ${l.sentence}. Mini ended ${l.who.name}. ${name} will ask again.`
    : `Removed: ${l.sentence}. Mini ends ${l.who.name} after this turn. ${name} will ask again.`;
};

/** The rule to create again on Restore: the same pattern, place, who and decision. */
export const restoreBody = (r: Rule): Omit<Rule, "id" | "createdAt" | "source"> => ({
  actorKind: r.actorKind, actionPattern: r.actionPattern, where: r.where || "*", decision: r.decision, ...(r.scope ? { scope: r.scope } : {}),
});

// ---------------------------------------------------------------- Add a line (spec 6.8, TRUST-HOST.md Part 2)
//
// The only way to make a high-risk line, a capped pay line or a low-risk line with no end. Every field is typed out, the host
// builds the sentence (`POST /api/v1/trust/lines/preview`), and the person types it back before the line is made.

/** The kinds whose action must be one exact id (no `*`) and whose place is required (spec 9 rule 2). */
export const EXACT_KINDS: readonly ActionKind[] = ["send", "pay", "delete", "share", "install"];
/** The kinds the sheet offers, in the order of the matrix. */
export const LINE_KINDS: readonly ActionKind[] = ["send", "pay", "delete", "edit", "run", "site", "share", "install", "guest", "credential", "other"];
export const LINE_KIND_OPTIONS = LINE_KINDS.map((k) => ({ value: k, label: KIND_TITLE[k] }));

export type LineEnd = number | "never";
export interface LineForm {
  who: "agent" | "external";
  action: string;
  where: string;
  kind: ActionKind;
  /** The person's own reading; the line's risk is the higher of it and the kind's floor. */
  risk: Risk;
  /** Days, or "never" (low risk only). Unset: the risk's default end. */
  end?: LineEnd;
  amount: string;
  currency: string;
}

export const emptyLineForm = (): LineForm => ({ who: "agent", action: "", where: "", kind: "edit", risk: "medium", amount: "", currency: "" });

/** The line's risk: never below the kind's floor (pay and saved logins are high; a send is never low). */
export const lineRisk = (kind: ActionKind, risk: Risk): Risk => riskForKind(kind, displayedRisk(kind, risk));

/** The ends the person may pick at a risk (TRUST-HOST.md Part 2): high 1, 7 or 30 days (7 by default); medium up to 30; low up to 90, or never. */
export function lineEnds(risk: Risk): { choices: LineEnd[]; defaultEnd: LineEnd } {
  if (risk === "high") return { choices: [1, 7, 30], defaultEnd: 7 };
  if (risk === "medium") return { choices: [1, 7, 30], defaultEnd: 30 };
  return { choices: [1, 7, 30, 90, "never"], defaultEnd: 90 };
}

/** The end to use: the one the person picked when the risk allows it, otherwise the risk's default. */
export function lineEnd(f: LineForm): LineEnd {
  const { choices, defaultEnd } = lineEnds(lineRisk(f.kind, f.risk));
  return f.end !== undefined && choices.includes(f.end) ? f.end : defaultEnd;
}

export const endLabel = (e: LineEnd): string => (e === "never" ? "Never" : `${e} ${e === 1 ? "day" : "days"}`);

const needsPlace = (f: LineForm) => EXACT_KINDS.includes(f.kind) || lineRisk(f.kind, f.risk) === "high";

/** What still stops the line, in plain words, field by field. Empty when the draft can be previewed. */
export function lineProblems(f: LineForm): Partial<Record<"action" | "where" | "amount" | "currency", string>> {
  const out: Partial<Record<"action" | "where" | "amount" | "currency", string>> = {};
  const action = f.action.trim();
  if (!action) out.action = "Name the action, like mail.send.v1.";
  else if (/\s/.test(action)) out.action = "An action id has no spaces.";
  else if (EXACT_KINDS.includes(f.kind) && action.includes("*")) out.action = `${KIND_TITLE[f.kind]} needs one exact action, with no *.`;
  const where = f.where.trim();
  if (needsPlace(f) && (!where || where === "*")) out.where = "Name the place it covers: a site, a folder or an address.";
  else if (where.includes("*") && where !== "*") out.where = "Name one place, with no *.";
  if (f.kind === "pay") {
    const n = Number(f.amount.trim());
    if (!f.amount.trim() || !Number.isFinite(n) || n <= 0) out.amount = "Set the most it may pay each time.";
    if (!/^[A-Za-z]{3}$/.test(f.currency.trim())) out.currency = "Use a three-letter currency code, like GBP.";
  }
  return out;
}

/** The draft the host previews and makes, or `undefined` while something is missing. */
export function lineDraft(f: LineForm): TrustLineDraft | undefined {
  if (Object.keys(lineProblems(f)).length) return undefined;
  const risk = lineRisk(f.kind, f.risk);
  const end = lineEnd(f);
  const where = f.where.trim() || "*";
  return {
    who: f.who, action: f.action.trim(), where, kind: f.kind, risk,
    ...(end === "never" ? { never: true } : { expiresInMs: end * DAY }),
    ...(f.kind === "pay" ? { amountMax: { value: Number(f.amount.trim()), currency: f.currency.trim().toUpperCase() } } : {}),
  };
}

/** Whether what the person typed is the sentence, exactly (only spaces at the ends are forgiven). */
export const typedBack = (typed: string, sentence: string | undefined): boolean => !!sentence && typed.trim() === sentence;

/**
 * A refused line in plain words (TRUST-HOST.md Part 2). `confirm_mismatch` is the one reason the contract names; for any other
 * refusal the host's own message is used, which is written in plain words.
 */
export function lineRefusal(e: unknown): string | undefined {
  const d = (e as { detail?: unknown } | null)?.detail;
  const reason = d && typeof d === "object" ? (d as { reason?: unknown }).reason : undefined;
  if (reason === "confirm_mismatch") {
    return mismatchSentence(e)
      ? "Mini's sentence for this permission is now the one shown. Type it again exactly as it reads."
      : "The sentence you typed is not the one shown. Type it again exactly as it reads.";
  }
  return undefined;
}

/**
 * The host's own sentence on a `confirm_mismatch` refusal (`detail.sentence`, TRUST-HOST.md Part 2), so the sheet can show it
 * and the person can type it again. `undefined` for any other error or a host that did not send one.
 */
export function mismatchSentence(e: unknown): string | undefined {
  const d = (e as { detail?: unknown } | null)?.detail;
  if (!d || typeof d !== "object") return undefined;
  const { reason, sentence } = d as { reason?: unknown; sentence?: unknown };
  return reason === "confirm_mismatch" && typeof sentence === "string" && sentence.trim() ? sentence.trim() : undefined;
}

// ---------------------------------------------------------------- the row menu (spec 6.11): Renew, Disconnect, Details

/** A rule's line as the ledger's own: the read model's, for the person or for guests, not locked. */
const ownRuleLine = (l: TrustLine): boolean =>
  !!l.fromHost && l.ref.store === "rule" && (l.source === "you" || l.source === "guest") && !l.locked && l.decision === "allow"
  && (l.who.kind === "agent" || l.who.kind === "external");

/** A struck line whose end passed while it was struck (spec 6.6): it can't be restored, only renewed. */
export const expiredWhileStruck = (l: TrustLine, now: number): boolean => l.status === "revoked" && l.expiresAt !== null && l.expiresAt <= now;

/**
 * Whether a line can be renewed here (spec 6.4, 6.6, 6.11; TRUST-HOST.md Part 6): a yes of your own or a guest's that ends within
 * 3 days, ended while it was struck, or ended (listed for 30 days). The host renews it in place, so it keeps its id, its limits and
 * its use count (`POST /api/v1/trust/{id}/renew`), and a line only the ledger may make has its sentence typed back. A renewal is
 * never a one-click extend of a line that runs a while yet. Not for a line the earned leash widened: its Renew is the proposal
 * card (`proposalFor`).
 */
export function canRenew(l: TrustLine, now: number): boolean {
  if (!ownRuleLine(l) || !(l.status === "expiring" || l.status === "expired" || expiredWhileStruck(l, now))) return false;
  return !isEarnedLine(l);
}

/** Whether a live yes already covers the same who, action and place: a line that ended and was made again needs no second Renew. */
export const hasLiveTwin = (l: TrustLine, lines: readonly TrustLine[]): boolean =>
  lines.some((x) => x !== l && !isGone(x) && x.decision === "allow" && x.who.kind === l.who.kind && x.action === l.action && x.where === l.where);

/** The days from `now` to a renewed line's end, rounded, for "Renew for 30 days". */
export const renewDaysTo = (expiresAt: number, now: number): number => Math.max(1, Math.round((expiresAt - now) / DAY));

/** What a renewal announces: the sentence and the day it now ends. */
export const renewedMessage = (l: TrustLine, expiresAt: number | null | undefined): string =>
  `Renewed: ${l.sentence}.${typeof expiresAt === "number" ? ` It ends on ${dayWords(expiresAt)}.` : ""}`;

/**
 * Round two hundred and forty-four: the yes the expiring banner's Renew opens (spec 6.11 "a banner when any line ends within 3 days
 * with Renew"). Of the yeses that end within 3 days and can be renewed here, the one that ends first, preferring one the list shows
 * (a search or a source can hide the rest), so the press never jumps past a line the person can see.
 */
export function soonestToRenew(expiring: readonly TrustLine[], shown: readonly TrustLine[]): TrustLine | undefined {
  const onScreen = new Set(shown.map((l) => l.id));
  const byEnd = [...expiring].sort((a, b) => (a.expiresAt ?? Number.POSITIVE_INFINITY) - (b.expiresAt ?? Number.POSITIVE_INFINITY));
  return byEnd.find((l) => onScreen.has(l.id)) ?? byEnd[0];
}

/** The expiring banner's words: how many yeses end within 3 days, and that Renew takes them one at a time, the soonest first. */
export const expiringText = (n: number): string => (n === 1
  ? "1 permission ends within 3 days. Renew it if you still need it. Nothing renews on its own."
  : `${n} permissions end within 3 days. Renew any you still need, the soonest first. Nothing renews on its own.`);

/** The banner's Renew, named by the line it opens ("Renew: Let the agent edit … Ends in 2 days"), its seen word first. */
export const renewSoonLabel = (l: TrustLine, now: number): string => `Renew: ${l.sentence}. ${endText(l, now)}`;

/**
 * Round two hundred and seventy-four: the name a row's control is heard by, its own words then the line it acts on ("Strike: Let
 * the agent do anything in Notes"), as the banner's Renew already is, so a list of the page's buttons is not "Strike" over and
 * over with no line named. The words shown stay as they were and come first, so saying or typing what is seen still finds it.
 */
export const rowControlLabel = (words: string, l: Pick<TrustLine, "sentence">): string => `${words}: ${l.sentence}`;

/** What the status line says as the banner's Renew opens a line's renewal, so a screen reader hears which line it is. */
export const renewingSaid = (l: TrustLine, now: number): string => `Renewing: ${l.sentence}. ${endText(l, now)}.`;

/** Round two hundred and seventy-seven: what the status line says as a row's menu opens its Details, which open in place below the
 *  row's chips and are otherwise not heard, so a screen reader knows which line's Details it is now on. */
export const detailsOpenSaid = (l: Pick<TrustLine, "sentence">): string => `Details open: ${l.sentence}.`;

/** A refused renewal in plain words (TRUST-HOST.md Part 6); `undefined` for any other error (the usual message is shown). */
export function renewRefusal(e: unknown): string | undefined {
  if ((e as { status?: number } | null)?.status === 404 && !reasonOf(e)) return RENEW_MISSING;
  const reason = reasonOf(e);
  if (reason === "gone") return RENEW_GONE;
  if (reason === "confirm_mismatch") return lineRefusal(e);
  if (reason === "renew_by_proposal") return "The earned leash widened this permission, so it renews only when you accept a new proposal.";
  if (reason === "use_restore") return "This permission was removed and can still be restored. Use Restore instead.";
  if (reason === "not_renewable") return "This permission can't be renewed here.";
  if (reason === "bad_expiry") return "That end is too long for this permission.";
  return undefined;
}

/** What the ledger says to a host that has no renew endpoint (404). */
export const RENEW_MISSING = "This version of Mini can't renew permissions here yet.";

/**
 * Round two hundred and sixty-two: what the ledger says when the host no longer knows the line it was asked to renew (404 with
 * `detail.reason: "gone"`, `plan_renew`): it ended or was removed for good meanwhile. The ledger then reads its lines again, so
 * the row goes. A 404 with no reason is still an older host (`RENEW_MISSING`).
 */
export const RENEW_GONE = "This permission is no longer in the list, so there is nothing to renew.";

/** Whether a refused renewal means the line has gone from the host (round two hundred and sixty-two). */
export const renewGone = (e: unknown): boolean => (e as { status?: number } | null)?.status === 404 && reasonOf(e) === "gone";

const reasonOf = (e: unknown): unknown => {
  const d = (e as { detail?: unknown } | null)?.detail;
  return d && typeof d === "object" ? (d as { reason?: unknown }).reason : undefined;
};

/** The agent Disconnect ends (spec 6.5 "guest"): an external agent the line names. Lines for every external agent name none. */
export function disconnectTarget(l: TrustLine): { id: string; name: string } | undefined {
  if (l.who.kind !== "external" || !l.who.id || l.locked) return undefined;
  return { id: l.who.id, name: l.who.name };
}

const dayWords = dateWords({ day: "numeric", month: "long", year: "numeric" });

/** Details of a line (spec 6.11): what it covers and where it came from, in words. No inputs and no previews. */
export function detailRows(l: TrustLine, now: number): [string, string][] {
  const via = l.givenVia ? VIA_WORD[l.givenVia] ?? l.givenVia : undefined;
  const rows: [string, string][] = [
    ["Action", l.action],
    ["Kind", KIND_TITLE[l.kind]],
    ...(l.risk ? [["Risk", `${l.risk.charAt(0).toUpperCase()}${l.risk.slice(1)}`] as [string, string]] : []),
    ["Place", l.whereLabel],
    ...(l.scope ? [["Applies in", l.scope.label] as [string, string]] : []),
    ["Given", `${dayWords(l.givenAt)}${via ? `, ${via}` : ""}`],
    ["Used", l.uses ? `${l.uses} ${l.uses === 1 ? "time" : "times"}${l.lastUsedAt ? `, last on ${dayWords(l.lastUsedAt)}` : ""}` : "Not yet"],
    ["Ends", expiredWhileStruck(l, now) ? "Ended after you removed it" : endText(l, now)],
  ];
  const cap = l.constraints?.amountMax;
  if (cap) rows.push(["Most per payment", `${cap.value.toFixed(2)} ${cap.currency}`]);
  // A guest's line (TRUST-HOST.md Part 5): which agent, over what, and the MCP session it was given in.
  if (l.who.kind === "external" && l.who.id) rows.push(["Agent", `${l.who.name} (${l.who.id})`]);
  if (l.via) rows.push(["Comes in", l.via === "mcp" ? "Over MCP" : l.via]);
  // A vouch record (Labs Stain): how many of the send's marked values the person vouched for, and washed.
  if (l.source === "vouch" && l.vouch) rows.push(...vouchCountRows(l.vouch));
  if (l.session) rows.push(["MCP session", sessionWords(l.session, now)]);
  // Agent IDs (Labs): the IDs Mini issued for this line's agent and its `wag` server. Read-only.
  if (l.agentIds) {
    const [count, recent] = agentIdWords(l.agentIds, now);
    rows.push(["Agent IDs", count]);
    if (recent) rows.push(["Recent IDs", recent]);
  }
  return rows;
}

/**
 * A line's Agent IDs in words: "3 for tickets in the last 24 hours, the last 5 min ago" (or "None for tickets in the last 24
 * hours"), and the newest few: "agent/dev.mini.agent 5 min ago in local:ws_work; …". On a line over several servers the
 * count names them ("for tickets and docs") and each ID says which ("… 5 min ago for docs in local:ws_work").
 */
export function agentIdWords(a: NonNullable<TrustLine["agentIds"]>, now: number): [string, string | undefined] {
  const last = a.lastIssuedAt !== undefined ? `, the last ${agoWords(now - a.lastIssuedAt)}` : "";
  const count = a.count24h > 0 ? `${a.count24h} for ${a.server} in the last 24 hours${last}` : `None for ${a.server} in the last 24 hours${last}`;
  const recent = (a.recent ?? []).slice(0, 3).map((r) => `${r.agent} ${agoWords(now - r.at)}${r.server ? ` for ${r.server}` : ""}${r.workspace ? ` in ${r.workspace}` : ""}${r.scope ? ` (${r.scope})` : ""}`);
  return [count, recent.length ? recent.join("; ") : undefined];
}

/** An MCP session in words: its id, how long ago Mini first saw it, and when the yes ends with it. The search reads it without the id. */
export function sessionWords(s: NonNullable<TrustLine["session"]>, now: number, withId = true): string {
  const parts = withId ? [s.id] : [];
  if (s.startedAt !== undefined) parts.push(`started ${agoWords(now - s.startedAt)}`);
  if (s.endsAt !== undefined) parts.push(s.endsAt > now ? `ends ${clockWords(s.endsAt)}` : "ended");
  return parts.join(", ");
}

const VIA_WORD: Record<string, string> = {
  main: "from the main window", island: "from the island", menubar: onLinux("from the tray", "from the menu bar"), phone: "from your phone", portal: "from the portal", settings: "in Settings",
};

// ---------------------------------------------------------------- Export (spec 6.10)

export const EXPORT_FORMAT = "mini-trust.v1";

/** One exported line: what it covers, who it is for and when it ends. Never inputs, previews, request ids or secrets. */
export interface ExportLine {
  id: string; sentence: string; source: TrustLine["source"]; decision: TrustLine["decision"]; who: { kind: string; name: string };
  kind: ActionKind; action: string; where: string; whereLabel: string; scope?: string; risk?: Risk;
  givenAt: number; givenVia?: string; expiresAt: number | null; endsWith?: string; legacy?: boolean; status: TrustLine["status"];
  revokedAt?: number; uses?: number; lastUsedAt?: number; amountMax?: { value: number; currency: string }; lockedBy?: string;
}

const exportLine = (l: TrustLine): ExportLine => ({
  id: l.id, sentence: l.sentence, source: l.source, decision: l.decision, who: { kind: l.who.kind, name: l.who.name },
  kind: l.kind, action: l.action, where: l.where, whereLabel: l.whereLabel,
  ...(l.scope ? { scope: l.scope.label } : {}), ...(l.risk ? { risk: l.risk } : {}),
  givenAt: l.givenAt, ...(l.givenVia ? { givenVia: l.givenVia } : {}), expiresAt: l.expiresAt,
  ...(l.endsWith ? { endsWith: l.endsWith } : {}), ...(l.legacy ? { legacy: true } : {}), status: l.status,
  ...(l.revokedAt ? { revokedAt: l.revokedAt } : {}), ...(l.uses !== undefined ? { uses: l.uses } : {}), ...(l.lastUsedAt ? { lastUsedAt: l.lastUsedAt } : {}),
  ...(l.constraints?.amountMax ? { amountMax: { ...l.constraints.amountMax } } : {}), ...(l.locked ? { lockedBy: l.locked.orgName } : {}),
});

/** The `mini-trust.v1` file of the lines on screen (spec 6.10), as JSON. */
export function exportJson(lines: TrustLine[], now: number): string {
  return JSON.stringify({ format: EXPORT_FORMAT, exportedAt: new Date(now).toISOString(), lines: lines.map(exportLine) }, null, 2);
}

/**
 * The host's `mini-trust.v1` file (`GET /api/v1/trust/export`) cut to the lines on screen, each with its sentence as the ledger
 * shows it. The host already leaves request ids and proposals out.
 */
export function exportHostJson(file: TrustExport, shown: readonly TrustLine[]): string {
  const sentence = new Map(shown.map((l) => [l.id, l.sentence]));
  const lines = file.lines.filter((l) => sentence.has(l.id)).map((l) => ({ ...l, sentence: sentence.get(l.id) }));
  return JSON.stringify({ ...file, exportedAt: new Date(file.exportedAt).toISOString(), lines }, null, 2);
}

const CSV_HEAD = ["Sentence", "Who", "Source", "Kind", "Action", "Place", "Applies in", "Risk", "Given", "Ends", "Status", "Uses", "Last used"];
const iso = (ms: number | null | undefined) => (typeof ms === "number" ? new Date(ms).toISOString() : "");
/** One CSV cell: quoted, and a cell a spreadsheet would read as a formula starts with a quote mark instead. */
const cell = (v: string | number | undefined): string => {
  let s = v === undefined ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
};

/** The same lines as CSV, one row each, with a header row. */
export function exportCsv(lines: TrustLine[]): string {
  const rows = lines.map((l) => [
    l.sentence, l.who.name, l.source, l.kind, l.action, l.whereLabel, l.scope?.label, l.risk, iso(l.givenAt),
    l.expiresAt === null ? (l.endsWith ?? "") : iso(l.expiresAt), l.status, l.uses, iso(l.lastUsedAt),
  ].map(cell).join(","));
  return `${[CSV_HEAD.map(cell).join(","), ...rows].join("\r\n")}\r\n`;
}

/** The file name for an export made on `now`'s day: `mini-trust-2026-12-09.json`. */
export const exportName = (now: number, ext: "json" | "csv"): string => `mini-trust-${new Date(now).toISOString().slice(0, 10)}.${ext}`;

/** The element id of a line's row, so a link from a step ("the mark left after a permission", spec 5.9) can open it. */
export const ledgerRowId = (lineId: string): string => `tl-line-${lineId.replace(/[^A-Za-z0-9_-]/g, "_")}`;

/** What the ledger says when a link names a line it no longer lists. */
export const GONE_LINE = "That permission is no longer in the list. It may have ended or been removed.";

/**
 * Round one hundred and seventy-two: the app and the areas (capability ids) the Library's line about an area the map does not
 * draw names, carried to the ledger in memory as the settings param `areasOf`. Never shown; only used to find lines.
 */
export interface LedgerAreas {
  app: string;
  areas: string[];
  /**
   * Round one hundred and eighty-one: when the button was pressed (unix ms). A second press for the same areas while Settings
   * stays open at them carries a new one, so the ledger shows and lights the lines again; never shown.
   */
  at?: number;
}

/** The `areasOf` param read back: an app id and at least one area id, else nothing; the press's time only when it is a number. */
export function ledgerAreasFrom(v: unknown): LedgerAreas | undefined {
  if (!v || typeof v !== "object") return undefined;
  const o = v as { app?: unknown; areas?: unknown; at?: unknown };
  if (typeof o.app !== "string" || !o.app || !Array.isArray(o.areas)) return undefined;
  const areas = [...new Set(o.areas.filter((a): a is string => typeof a === "string" && a.length > 0))];
  if (!areas.length) return undefined;
  return typeof o.at === "number" && Number.isFinite(o.at) ? { app: o.app, areas, at: o.at } : { app: o.app, areas };
}

/**
 * Round one hundred and eighty-one: what makes one open of the ledger at an app's areas differ from another, so the lines are
 * shown and lit once per press: the app, the areas and the press's time. Empty with no areas.
 */
export const ledgerAreasKey = (a: LedgerAreas | undefined): string => (a ? [a.app, ...a.areas, a.at === undefined ? "" : String(a.at)].join("\n") : "");

/** What a line needs to be matched to an app's area (the host's wire line and the shell's line both have it). */
type AreaLine = { ref: { store: string }; who: { kind: string; id?: string }; action: string; decision: string };

/**
 * The ledger's lines for those areas of that app: a grant the person gave on a request (`grant:<id>`, an `app` line whose
 * action is `cap:<area>`), live or struck. Taking access back on the app's map strikes exactly these (`revokeFromMap`); a
 * grant from the install review has no line, so it never matches.
 */
export function areaLines<L extends AreaLine>(lines: readonly L[], at: LedgerAreas): L[] {
  const caps = new Set(at.areas.map((a) => `cap:${a}`));
  return lines.filter((l) => l.ref.store === "grant" && l.who.kind === "app" && l.who.id === at.app && l.decision === "allow" && caps.has(l.action));
}

/** A line struck in the last 30 days that Restore can still put back: one that did not end while it was struck. */
export const restorableAreaLine = (l: { status: string; revocable: string; expiresAt: number | null }, now: number): boolean =>
  l.status === "revoked" && l.revocable === "now" && (l.expiresAt === null || l.expiresAt > now);

/** What the ledger says when the Library's button names areas no line matches; it opens as before otherwise. */
export const noAreaLine = (areas: number): string => `Nothing you allowed matches ${areas === 1 ? "that area" : "those areas"}.`;

/** What the ledger says over the lines it lit for those areas, and that Restore puts the access back where it can. */
export function areaLinesSaid(found: readonly TrustLine[], areas: number, now: number): string {
  const lead = `${found.length === 1 ? "This is the permission" : "These are the permissions"} for ${areas === 1 ? "that area" : "those areas"}.`;
  return found.some((l) => restorableAreaLine(l, now)) ? `${lead} Restore puts that access back.` : lead;
}

/**
 * Where a link to one line shows it and what the ledger says. The view is the one the line is listed in (`viewLines`), so
 * a yes a rewind took back to asking every time (Replay's note opens it) is found under Yeses, not Blocks. A block line
 * opened from a refusal (Pre-mended) says it stopped it; a line a rewind shortened or struck says so with its because.
 */
export function linkedLine(l: TrustLine, now: number): { view: LedgerView; said: string } {
  const view: LedgerView = isYesLine(l, now) ? "yes" : "blocks";
  if (l.decision === "deny") return { view, said: `This is the rule that stopped it: ${l.sentence}.` };
  const because = leashOf(l)?.because;
  if (because && /^Because you rewound/.test(because) && (wasShortened(l, now) || l.status === "revoked")) {
    return { view, said: `Your rewind took this permission back: ${l.sentence}. ${because}` };
  }
  if (because && wasShortened(l, now)) return { view, said: `This permission asks every time again now: ${l.sentence}. ${because}` };
  return { view, said: `This is the permission that allowed it: ${l.sentence}.` };
}

// ---------------------------------------------------------------- Legacy yeses (spec 6.11 "Never", step 13)

/** Days a legacy yes gets when the person keeps it (spec 6.11: "Keep 30 days", "Set all to 30 days"). */
export const LEGACY_KEEP_DAYS = 30;

/** A local yes made before yeses had an end, as the read model marks it. Nothing changes it until the person acts. */
export const isLegacyLine = (l: TrustLine): boolean =>
  !!l.fromHost && !!l.legacy && l.ref.store === "rule" && l.decision === "allow" && !l.locked && l.status !== "revoked" && l.expiresAt === null;

/** The end keeping legacy yeses gave them: the latest end the host sent back, else 30 days from the press. */
export function keptEnd(kept: readonly { expiresAt?: number | null }[], at: number): number {
  const ends = kept.map((k) => k.expiresAt).filter((e): e is number => typeof e === "number");
  return ends.length ? Math.max(...ends) : at + LEGACY_KEEP_DAYS * DAY;
}

/** What keeping one legacy yes from its row announces: the line and the day it now ends. */
export const keptLineMessage = (l: Pick<TrustLine, "sentence">, end: number): string =>
  `Kept for ${LEGACY_KEEP_DAYS} days: ${l.sentence}. It ends on ${dayWords(end)}.`;

/** What "Give them 30 days" announces: how many, and the day they now end. One row's Keep that kept nothing says so too. */
export function gaveMessage(done: number, total: number, end: number): string {
  if (done === 0) return total === 1 ? "This permission could not be kept. Remove it if you don't need it." : "None of these permissions could be kept. Remove any you don't need.";
  const yeses = (n: number) => `${n} ${n === 1 ? "permission" : "permissions"}`;
  const ends = `${done === 1 ? "It ends" : "They end"} on ${dayWords(end)}.`;
  if (done === total) return `Gave ${yeses(done)} ${LEGACY_KEEP_DAYS} days. ${ends}`;
  return `Gave ${done} of ${yeses(total)} ${LEGACY_KEEP_DAYS} days. ${ends} The rest still have no end.`;
}

// ---------------------------------------------------------------- Earned leash (spec 6.12, step 9c; TRUST-HOST.md Part 4)
//
// The host reads each line's level off the rule and its history and sends it as `leash` on `/trust` (ask lines only with
// `?include=blocks`, which the ledger always asks for). A proposal is a card the person accepts or refuses; nothing here widens
// anything. The shell only refuses to show a proposal that breaks a rule the host should already keep (past the line's ceiling,
// or ending more than 30 days on), and writes the because sentence again from the counters, so the words and numbers agree.

/** The days an earned widening lasts. Never longer, and never renewed except by a new proposal the person accepts. */
export const LEASH_DAYS = 30;
/** The accept button's words. There is never an Always. */
export const LEASH_ACCEPT_LABEL = `Widen for ${LEASH_DAYS} days`;
/** A minute's slack for clocks, as the host allows. */
const LEASH_MAX_MS = LEASH_DAYS * DAY + 60_000;
/** How long a line a rewind or an end took back to asking stays among the yeses. */
const SHORTENED_SHOWN_MS = 30 * DAY;

const leashOf = (l: Pick<TrustLine, "leash">): LeashMeta | undefined => l.leash ?? undefined;

/** A level 1 line that was wider before: a rewind or an end took it back to asking every time (its level holds since then). */
export function wasShortened(l: TrustLine, now: number): boolean {
  const m = leashOf(l);
  return !!m && m.level === 1 && l.decision === "ask" && !!m.because && m.since > l.givenAt && now - m.since < SHORTENED_SHOWN_MS;
}

/** Whether a line is a yes: an allow line, an ask line widened to ask once per task, or one recently shortened. */
export function isYesLine(l: TrustLine, now: number): boolean {
  if (l.decision === "allow") return true;
  const m = leashOf(l);
  return l.decision === "ask" && !!m && (m.level === 2 || wasShortened(l, now));
}

/**
 * Whether the row shows the leash glyph: a line the leash widened, shortened, ended or answered, or one with a proposal. A plain
 * yes the leash never touched keeps its row as it was (every allow line is level 3, and three beads on each would say nothing).
 */
export function showsLeash(l: TrustLine): boolean {
  const m = leashOf(l);
  return !!m && !l.locked && l.status !== "revoked" && (m.level === 2 || !!m.because || !!m.proposal);
}

/** What the row says of its leash: the level in words, the end date, and the newest because sentence. */
export function leashRow(l: TrustLine, now: number, fmt: (ms: number) => string = defaultFormatDay): { level: LeashLevel; label: string; ends?: string; because?: string } | undefined {
  const m = leashOf(l);
  if (!m || !showsLeash(l)) return undefined;
  const level = m.level;
  const ends = level > 1 && m.endsAt !== null && m.endsAt > now ? `Ends ${fmt(m.endsAt)}` : undefined;
  // A line with a proposal says why from its counters (the proposal's own row is that same sentence); others say the host's.
  const p = m.proposal;
  const because = p ? leashBecause(p.counters, fmt) : m.because;
  return { level, label: LEASH_LEVEL_LABEL[level], ...(ends ? { ends } : {}), ...(because ? { because } : {}) };
}

/**
 * A line's proposal as the card shows it, or undefined when there is none or it breaks a rule: it widens one level, never past
 * the line's ceiling, and never ends more than 30 days from now. The because sentence and the Undo cell are written again
 * from the counters and the end, and the accept button always reads "Widen for 30 days".
 */
export function proposalFor(l: TrustLine, now: number, fmt: (ms: number) => string = defaultFormatDay): LeashProposal | undefined {
  const m = leashOf(l);
  const p: LeashMetaProposal | undefined = m?.proposal;
  if (!m || !p || l.locked || l.status === "revoked" || l.status === "expired") return undefined;
  if (p.to !== p.from + 1 || p.to > m.max || p.from !== m.level) return undefined;
  if (!(p.endsAt > now) || p.endsAt - now > LEASH_MAX_MS) return undefined;
  return {
    ...p,
    because: leashBecause(p.counters, fmt),
    undo: { text: `Ends ${fmt(p.endsAt)}`, sub: `${LEASH_DAYS} days. A rewind shortens it at once.` },
    acceptLabel: LEASH_ACCEPT_LABEL,
  };
}

/** Every line with a proposal to show, oldest offer first. */
export function proposalsFor(lines: readonly TrustLine[], now: number, fmt?: (ms: number) => string): { line: TrustLine; proposal: LeashProposal }[] {
  return lines.flatMap((line) => { const proposal = proposalFor(line, now, fmt); return proposal ? [{ line, proposal }] : []; })
    .sort((a, b) => a.proposal.offeredAt - b.proposal.offeredAt);
}

/** The strip's heading: "1 proposal", "2 proposals". */
export const proposalCount = (n: number): string => `${n} ${n === 1 ? "proposal" : "proposals"}`;

/** The id of a line's card in the strip, so Renew on the row can move focus to it. */
export const leashCardId = (lineId: string): string => `leash-card-${lineId.replace(/[^A-Za-z0-9_-]/g, "-")}`;

/** What an accept announces: the card's title and the host's sentence (when it ends). */
export function widenedMessage(p: LeashProposal, after: Pick<HostTrustLine, "leash"> | undefined, fmt: (ms: number) => string = defaultFormatDay): string {
  const end = after?.leash?.endsAt ?? p.endsAt;
  return `Widened: ${p.title}. It ends ${fmt(end)}, and a rewind shortens it at once.`;
}

/** What Not now announces: the host's sentence, which says what changed (a widened line now ends within a week). */
export function notNowMessage(p: LeashProposal, after: Pick<HostTrustLine, "leash"> | undefined): string {
  const because = after?.leash?.because;
  return `Not now: ${p.title}. ${because ?? "Mini won't propose this again until 3 more clean uses."}`;
}

/** A refused answer in plain words, and whether the lines should be read again. Undefined for any other error. */
export function leashRefusal(e: unknown): { text: string; reload: boolean } | undefined {
  const d = (e as { detail?: unknown } | null)?.detail;
  const reason = d && typeof d === "object" ? (d as { reason?: unknown }).reason : undefined;
  if (reason === "proposal_changed") return { text: "This proposal changed. Look at it again before you answer.", reload: true };
  if (reason === "no_proposal") return { text: "This proposal is no longer open. Nothing changed.", reload: true };
  if (reason === "surface_not_allowed") return { text: "Answer this in Mini's main window or in Settings.", reload: false };
  if (reason === "not_a_leash_line") return { text: "This permission can't be widened.", reload: true };
  // The line itself is gone (struck or deleted since the card was drawn): the host answers a plain 404 with no reason.
  const gone = (e as { status?: unknown; code?: unknown } | null);
  if (gone?.status === 404 || gone?.code === "not_found") return { text: "This permission is no longer in the list. Nothing changed.", reload: true };
  return undefined;
}

/**
 * What changed in the leash between two reads of the lines, to announce: a line whose level went down (a rewind, an end, a
 * Not now that cut it) says so with the host's because sentence. Lines that only grew are announced by the answer itself.
 */
export function leashDrops(before: readonly TrustLine[], after: readonly TrustLine[]): string[] {
  const was = new Map(before.map((l) => [l.id, l.leash?.level]));
  const out: string[] = [];
  for (const l of after) {
    const prev = was.get(l.id);
    const level = l.leash?.level;
    if (prev === undefined || level === undefined || level >= prev) continue;
    out.push(`Shortened: ${l.sentence}. ${l.leash?.because ?? `It ${LEASH_LEVEL_LABEL[level].toLowerCase()} again.`}`);
  }
  return out;
}

// ---------------------------------------------------------------- A change made elsewhere (round two hundred and forty-one)
//
// The ledger reads its lines again whenever the host says the rules or the ledger changed (`trust.changed`), so a yes given on
// a card in another pane, a revoke on the Library's map, a task that ended or a strike in another window changes the rows while
// the ledger is open. These say what changed, so the person is not left to spot it; the person's own presses in the ledger
// say their own words and are left out (`ownChange`).

/** How one line changed between two reads of the lines. */
export type LedgerChangeKind = "added" | "struck" | "ended" | "restored" | "renewed" | "removed";
export interface LedgerChange { kind: LedgerChangeKind; line: TrustLine }

/** How long a line the person pressed on in the ledger counts as theirs, so its change is said by their press alone. */
export const OWN_CHANGE_MS = 15_000;
/** Past this many changes the status line counts them by kind instead of naming each. */
export const CHANGES_NAMED_MAX = 2;

/**
 * What changed between two reads of the lines, in the order of `after` (then the lines that left): a new line that applies,
 * a line struck or ended, one restored or renewed, and one that is no longer in the ledger at all. A line that only moved, or
 * whose end, uses or leash changed, is not a change here (the leash says its own, `leashDrops`). `mine` leaves out the lines
 * the person's own presses changed.
 */
export function ledgerChanges(before: readonly TrustLine[], after: readonly TrustLine[], mine: (l: TrustLine) => boolean = () => false): LedgerChange[] {
  const was = new Map(before.map((l) => [l.id, l]));
  const still = new Set(after.map((l) => l.id));
  const out: LedgerChange[] = [];
  for (const l of after) {
    if (mine(l)) continue;
    const prev = was.get(l.id);
    const gone = isGone(l);
    if (!prev) { if (!gone) out.push({ kind: "added", line: l }); continue; }
    const wasGone = isGone(prev);
    if (!wasGone && l.status === "revoked") out.push({ kind: "struck", line: l });
    else if (!wasGone && l.status === "expired") out.push({ kind: "ended", line: l });
    else if (wasGone && !gone) out.push({ kind: prev.status === "revoked" ? "restored" : "renewed", line: l });
  }
  for (const l of before) if (!still.has(l.id) && !isGone(l) && !mine(l)) out.push({ kind: "removed", line: l });
  return out;
}

const CHANGE_WORDS: Record<LedgerChangeKind, { lead: string; count: string }> = {
  added: { lead: "Added elsewhere", count: "added" },
  struck: { lead: "Removed elsewhere", count: "removed" },
  ended: { lead: "Ended", count: "ended" },
  restored: { lead: "Restored elsewhere", count: "restored" },
  renewed: { lead: "Renewed elsewhere", count: "renewed" },
  removed: { lead: "No longer in the list", count: "gone from the list" },
};
const CHANGE_ORDER: LedgerChangeKind[] = ["added", "struck", "ended", "restored", "renewed", "removed"];

/**
 * The status line's words for changes made elsewhere: each named for one or two ("Struck elsewhere: Let the agent do anything
 * in Notes. Added elsewhere: …"; an ended line also says "It asks again."), else counted by kind ("4 lines changed while the
 * ledger was open: 2 added, 1 struck, 1 ended."). Empty for none.
 */
export function changedElsewhereText(changes: readonly LedgerChange[]): string {
  if (!changes.length) return "";
  if (changes.length <= CHANGES_NAMED_MAX) {
    return changes.map((c) => `${CHANGE_WORDS[c.kind].lead}: ${c.line.sentence}.${c.kind === "ended" ? " It asks again." : ""}`).join(" ");
  }
  const parts = CHANGE_ORDER.map((k) => [k, changes.filter((c) => c.kind === k).length] as const)
    .filter(([, n]) => n > 0).map(([k, n]) => `${n} ${CHANGE_WORDS[k].count}`);
  return `${changes.length} permissions changed while this list was open: ${parts.join(", ")}.`;
}

/**
 * Whether the person's own press in the ledger changed this line in the last `OWN_CHANGE_MS`: by its id, by its sentence (a
 * line made with Add a line, or an older host's Restore, which makes the rule again under a new id), or by the agent it names
 * (Disconnect strikes that agent's pane lines too). `marks` holds `id:`, `s:` and `who:` keys with the time of the press.
 */
export function ownChange(l: Pick<TrustLine, "id" | "sentence" | "who">, marks: ReadonlyMap<string, number>, now: number): boolean {
  const fresh = (k: string): boolean => { const at = marks.get(k); return at !== undefined && now - at < OWN_CHANGE_MS; };
  return fresh(`id:${l.id}`) || fresh(`s:${l.sentence}`) || (!!l.who.id && fresh(`who:${l.who.id}`));
}

/**
 * Whether the row offers Strike: a yes that still applies, or an ask line the earned leash widened (level 2, it asks once per
 * task). Striking that one ends the widening and keeps the line asking every time; it never removes the ask (TRUST-HOST.md
 * Part 6), so a strike only ever tightens.
 */
export function canStrike(l: TrustLine): boolean {
  if (l.locked || isGone(l)) return false;
  if (l.decision === "allow") return true;
  return l.decision === "ask" && (l.leash?.level ?? 1) === 2;
}

/** The rewinds a row shows as ticks (spec 6.12), oldest first: an unforgiven one can be forgiven, a forgiven one shows a ring. */
export function rewindTicks(l: TrustLine): LeashTick[] {
  if (l.locked || isGone(l) || !l.fromHost) return [];
  return [...(l.leash?.ticks ?? [])].filter((t) => typeof t.at === "number").sort((a, b) => a.at - b.at);
}

/** A tick's words, for its button or its ring. */
export const tickLabel = (t: LeashTick, fmt: (ms: number) => string = defaultFormatDay): string =>
  t.forgiven ? `Rewind on ${fmt(t.at)}, forgiven` : `Forgive the rewind on ${fmt(t.at)}`;

/** A run id the Agent's Replay takes (apps/agent core/replay-ledger.ts reads the same form). */
const REPLAY_RUN = /^[A-Za-z0-9_.:-]{1,128}$/;
/** At most this many rewound runs get their own Replay button on a row. */
export const REPLAY_RUNS_MAX = 3;

/**
 * The runs a row's rewinds came from, newest first, each once (CRITIQUE: "drag across ticks to open those runs in Replay").
 * Only ticks that name a run in the form the Agent takes are kept, at most `REPLAY_RUNS_MAX`. Forgiven rewinds count too:
 * forgiving changes the count, not what happened.
 */
export function replayRuns(l: TrustLine): { run: string; at: number }[] {
  const out: { run: string; at: number }[] = [];
  for (const t of [...rewindTicks(l)].reverse()) {
    if (out.length >= REPLAY_RUNS_MAX) break;
    if (typeof t.run === "string" && REPLAY_RUN.test(t.run) && !out.some((r) => r.run === t.run)) out.push({ run: t.run, at: t.at });
  }
  return out;
}

/** A Replay button's words: one run is "See it in Replay", several are told apart by their day. */
export const replayRunLabel = (r: { at: number }, several: boolean, fmt: (ms: number) => string = defaultFormatDay): string =>
  several ? `See ${fmt(r.at)} in Replay` : "See it in Replay";

/** The Agent's view params that open Replay at a rewound run. It only opens the chat there; nothing is rewound or changed. */
export const replayRunParams = (run: string): { replay: { runId: string; from: "ledger" } } => ({ replay: { runId: run, from: "ledger" } });

/** What forgiving a rewind announces. It counts as clean again; nothing widens by it (a proposal still waits for the person). */
export const forgivenMessage = (l: Pick<TrustLine, "sentence">, t: LeashTick, fmt: (ms: number) => string = defaultFormatDay): string =>
  `Forgave the rewind on ${fmt(t.at)}: ${l.sentence}. It counts as clean; nothing is widened.`;

/** A refused forgive in plain words, and whether to read the lines again. Undefined for any other error. */
export function forgiveRefusal(e: unknown): { text: string; reload: boolean } | undefined {
  if (reasonOf(e) === "no_rewind") return { text: "That rewind is already forgiven, or it is no longer counted.", reload: true };
  return leashRefusal(e);
}

/** An earned line is renewed only by a new proposal the person accepts (spec 6.12), never by the ledger's sheet. */
export const isEarnedLine = (l: TrustLine): boolean => showsLeash(l) && (l.leash?.level ?? 1) > 1;

/**
 * Round two hundred and fifty: when the first read of the ledger fails (TRUST-SPEC 6.11 "Error": the standard `ErrorState` with
 * retry), its title and what the failure did not change, in the words Settings' other failed reads use ("Mini cannot load the
 * rules", "Your rules were not changed, and they still apply.").
 */
export const LOAD_FAILED_TITLE = "Mini cannot load what you've allowed";
export const LOAD_FAILED_SAFE = "Your permissions were not changed, and they still apply.";
/** What the status line says once a read after a failed one has worked, and after a Try again that failed again. */
export const LOADED_AFTER_FAILING = "The list loaded. Every permission is shown now.";
export const STILL_FAILING = "The list still cannot load.";

/**
 * Round two hundred and fifty: the summary line while the ledger cannot be read. Only the lines Mini can build from the rules it
 * already has are shown (task, agent, guest and app yeses are not among them), so the line says so instead of counting them as
 * the ledger: "Until the ledger loads, only the 2 yeses from your rules are shown." With none, it never says there are no
 * lasting yeses, which nobody knows until the ledger loads.
 */
export function loadFailedText(lines: TrustLine[], view: LedgerView, now: number = Date.now()): string {
  const n = viewLines(lines, view, "", "expiry", now).length;
  if (!n) return `Until the list loads, only your rules can be read, and they hold no ${view === "yes" ? "permission" : "blocked action"}.`;
  return `Until the list loads, only the ${countOf(view, n)} from your rules ${n === 1 ? "is" : "are"} shown.`;
}

/**
 * Round two hundred and fifty-three: what the status line says once a read works after a later one failed (the lines shown were
 * whole, only old, so it says they are up to date rather than that every line is shown now).
 */
export const LOADED_AGAIN = "The list loaded again. Every permission is up to date now.";

/**
 * Round two hundred and fifty-three: the summary line while a later read fails. The lines on screen are the whole ledger as Mini
 * last read it, so the line says so, with the time of that read when Mini has it, and that a change since (a strike just pressed,
 * a yes given on a card) may not show yet: "Until the ledger loads again, the 2 yeses are shown as Mini last read them at 15:32.
 * A change since then may not show yet." With none, it says the list was empty then, never that it is now.
 */
export function lateFailedText(lines: TrustLine[], view: LedgerView, readAt: number | undefined, now: number = Date.now(), clockOf: (ms: number) => string = clock): string {
  const n = viewLines(lines, view, "", "expiry", now).length;
  const at = readAt ? ` at ${clockOf(readAt)}` : "";
  const since = "A change since then may not show yet.";
  if (!n) return `Until the list loads again, it is shown as Mini last read it${at}, when it held no ${view === "yes" ? "permission" : "blocked action"}. ${since}`;
  return `Until the list loads again, the ${countOf(view, n)} ${n === 1 ? "is" : "are"} shown as Mini last read ${n === 1 ? "it" : "them"}${at}. ${since}`;
}
