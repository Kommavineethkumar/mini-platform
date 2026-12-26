// What a phrase about when found, as the launcher's rows: one group whose heading says what was understood ("Notes from last
// week"), then ordinary found rows, so Return, the preview, the Actions menu and picking several work as after any search. Each
// says when. Nothing found is one plain line that offers a wider time. The phrase: state/byTime.ts; asking: state/byTimeAsk.ts.
import type { ByKind, ByTime, ByTimeReading, ByWhat, Said } from "../../state/byTime";
import { widerPhrase } from "../../state/byTime";
import type { ByTimeAnswer, TimedHit } from "../../state/byTimeAsk";
import type { CrossHit, CrossKind } from "../../state/crossSearch";
import { dayWords, whenWords } from "../../state/crossSources";
import { dateWords } from "../../state/dateWords";
import { clockSaid, startOfDay } from "../../state/quickAdd";
import type { PaletteItem } from "../../state/rank";
import type { PaletteGroup } from "./bar";
import { dayName } from "./glance";
import { hiddenWords } from "./onlyYours";

export const BYTIME_GROUP_KEY = "launcher:bytime";
const PREFIX = "bytime:";
export const BYTIME_ROWS = 10;
/** The most the group ever lists: past that, words narrow it better than scrolling. */
export const BYTIME_MOST = 60;
/** Of these, "what did I do" lists only a few before the others have had their turn: a day holds dozens. */
const FEW: Partial<Record<CrossKind, number>> = { history: 2, file: 3 };
const FEW_ELSE = 4;

/** A row of the group that is no found thing. `typed`: what Return puts in the field instead. */
export type ByTimeRow = { byTime: "looking" } | { byTime: "none"; typed: string | null } | { byTime: "more" };
export const byTimeOf = (it: PaletteItem | undefined): ByTimeRow | null => (it?.kind === "view" && it.id.startsWith(PREFIX) ? (it.data as ByTimeRow) : null);
export const byTimeVerb = (d: ByTimeRow): string => (d.byTime === "looking" || (d.byTime === "none" && !d.typed) ? "do nothing" : d.byTime === "more" ? "show them" : "look there");

// ---------------------------------------------------------------- words

const month = dateWords({ month: "long" }), monthYear = dateWords({ month: "long", year: "numeric" }), farDay = dateWords({ day: "numeric", month: "short", year: "numeric" });
const sameYear = (a: number, b: number): boolean => new Date(a).getFullYear() === new Date(b).getFullYear();
const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** "last week", "Monday 21 Dec", "December". */
const named = (s: Said, now: number): string => (s.day !== undefined ? dayName(s.day, now) : s.month !== undefined ? (sameYear(s.month, now) ? month : monthYear)(s.month) : s.text ?? "");
/** "from last week", "since Monday 21 Dec". */
const fromSaid = (s: Said, now: number): string => `${s.prep === "since" ? "since" : "from"} ${named(s, now)}`;
/** "last week", "on Monday 21 Dec", "in December". A day that is today or tomorrow takes no "on". */
export const atSaid = (s: Said, now: number): string => { const n = named(s, now); return s.prep && !/^(?:today|tomorrow|yesterday)$/.test(n) ? `${s.prep} ${n}` : n; };

const NOUN: Record<Exclude<ByKind, "any">, string> = { note: "Notes", file: "Files", pdf: "PDFs", picture: "Pictures", task: "Tasks", page: "Pages", bookmark: "Bookmarks", chat: "Agent chats", notebook: "Notebook pages", event: "Events", session: "Sessions" };
const DID: Record<ByWhat, string> = { "": "", changed: "changed", made: "written", opened: "opened", done: "finished", due: "due" };

/** What was understood, as the group's heading. */
export function byTimeTitle(b: ByTime, now: number): string {
  const with_ = b.words ? ` with “${b.words}”` : "", at = b.span ? atSaid(b.span.said, now) : "", from = b.span ? fromSaid(b.span.said, now) : "";
  if (b.kind === "any") return b.words ? `“${b.words}” ${from}` : b.what === "changed" ? `Changed ${at}` : `What you did ${at}`;
  if (b.kind === "task") {
    const whose = b.mine ? "Your " : "", noun = b.late ? "overdue tasks" : b.what === "due" || b.what === "changed" || b.what === "done" ? "tasks" : "open tasks";
    return `${capital(`${whose}${noun}`)}${with_}${DID[b.what] && !b.late ? ` ${DID[b.what]}` : b.late && b.span ? ", due" : ""}${at ? ` ${at}` : ""}`;
  }
  const noun = `${NOUN[b.kind]}${with_}`;
  if (b.kind === "event" || b.kind === "session") return `${noun} ${at}`;
  if (b.kind === "page") return `${noun} visited ${at}`;
  // Files keep the time of their last change and no other.
  const did = b.kind === "file" || b.kind === "picture" ? "changed" : b.kind === "bookmark" ? "" : DID[b.what];
  return did ? `${noun} ${did} ${at}` : `${noun} ${from}`;
}

/** "Yesterday at 16:20"; "12 Dec 2025 at 09:10" for another year. */
const momentSaid = (at: number, now: number): string => (sameYear(at, now) ? whenWords(at, now) : `${farDay(at)} at ${clockSaid(at)}`);
const lower = (s: string): string => s.replace(/^(?:Today|Yesterday|Tomorrow)\b/, (w) => w.toLowerCase());

/** What a row says happened, where more than one kind is listed. */
function didSaid(t: TimedHit): string {
  switch (t.hit.kind) {
    case "note": return t.what === "made" ? "Written" : "Edited";
    case "task": return t.what === "done" ? "Finished" : "Changed";
    case "history": return "Visited";
    case "bookmark": return "Bookmarked";
    case "document": return "Read";
    case "file": case "notebook": return "Changed";
    default: return "";
  }
}
function lineOf(t: TimedHit, b: ByTime, now: number): string {
  const { hit } = t;
  // An event's own line is when it is, and so is that of a session that is on or to come.
  const own = hit.kind === "event" || (hit.kind === "live" && (t.at > now || !!hit.facts?.on));
  const said = own ? hit.sub ?? "" : !Number.isFinite(t.at) ? "" : t.day ? `${t.at < startOfDay(now) ? "Was due" : "Due"} ${dayName(t.at, now, true)}` : momentSaid(t.at, now);
  const did = b.kind === "any" || (b.kind === "pdf" && !b.what) || (b.kind === "task" && b.what === "changed" && t.what === "done") ? didSaid(t) : "";
  const rest = own ? "" : hit.kind === "task" ? (hit.sub ?? "").split(" · ").filter((p) => !/^due /i.test(p)).join(" · ")
    // The day a session was is in its own words too.
    : hit.kind === "live" ? (hit.sub ?? "").split(" · ").filter((p) => p !== dayWords(t.at, now)).join(" · ")
    // A note's words begin with its title, which the row already says.
    : hit.kind === "note" && hit.sub?.startsWith(hit.title) ? hit.sub.slice(hit.title.length).trim() : hit.sub ?? "";
  return [did ? `${did} ${lower(said)}` : said, rest].filter(Boolean).join(" · ");
}

// ---------------------------------------------------------------- rows

/** A few of each kind first, newest first; then whatever else there is, until the list is full. */
function calm(found: readonly TimedHit[], b: ByTime): TimedHit[] {
  if (b.kind !== "any" || found.length <= BYTIME_ROWS) return found.slice(0, BYTIME_ROWS);
  const n = new Map<string, number>(), first = new Set<TimedHit>();
  for (const t of found) { const k = t.hit.kind, had = n.get(k) ?? 0; if (first.size < BYTIME_ROWS && had < (FEW[k] ?? FEW_ELSE)) { n.set(k, had + 1); first.add(t); } }
  for (const t of found) if (first.size < BYTIME_ROWS) first.add(t);
  return found.filter((t) => first.has(t));
}

const row = (id: string, title: string, icon: string, data: ByTimeRow, sub?: string): PaletteItem => ({ id: `${PREFIX}${id}`, kind: "view", title, ...(sub ? { sub } : {}), icon, data });

/** The rows for `b`. `answer`: null while the apps are being asked. `all`: past the first ones too. `make`: a found thing as the launcher's row. `hide`: somebody else may see the screen. */
export function byTimeItems(b: ByTime, answer: ByTimeAnswer | null, r: ByTimeReading, all: boolean, make: (hits: readonly CrossHit[]) => PaletteItem[], hide = false): PaletteItem[] {
  if (!answer) return b.quiet ? [] : [row("looking", "Looking…", "clock", { byTime: "looking" })];
  const found = hide ? answer.found.filter((t) => !t.hit.facts?.private) : answer.found, kept = answer.found.length - found.length;
  if (!found.length && kept) return b.quiet ? [] : [row("none", hiddenWords(kept, "thing"), "clock", { byTime: "none", typed: null })];
  if (!found.length) {
    // An app that did not answer may hold some: nothing is said to be missing, and the notice names it.
    if (b.quiet || answer.failed.length) return [];
    const wide = widerPhrase(b, r), said = b.span ? (b.what === "due" ? `Nothing due ${atSaid(b.span.said, r.now)}` : b.kind === "event" || b.kind === "session" || b.what === "done" ? `Nothing ${b.what === "done" ? "finished " : ""}${atSaid(b.span.said, r.now)}` : `Nothing ${fromSaid(b.span.said, r.now)}`) : b.late ? "Nothing is overdue" : b.mine ? "No open tasks for you" : "No open tasks";
    return [row("none", `${said}.${wide ? ` Show ${wide.says}` : ""}`, wide ? "search" : "clock", { byTime: "none", typed: wide?.typed ?? null })];
  }
  const shown = all ? found.slice(0, BYTIME_MOST) : calm(found, b), left = Math.min(found.length, BYTIME_MOST) - shown.length;
  // The found thing keeps its own line: where it was opened from is remembered with it, and "today" would not be true tomorrow.
  const rows = make(shown.map((t) => t.hit)).map((it, i) => { const t = shown[i]; return t ? { ...it, sub: lineOf(t, b, r.now) } : it; });
  return left > 0 ? [...rows, row("more", `Show ${left} more`, "more", { byTime: "more" })] : rows;
}

const LAST: ReadonlySet<string> = new Set(["agent", "web"]);
/** The group leads, after an answer and an alias (`keep` groups); words with no kind come after what they name. What it lists is listed once. */
export function placeByTime(groups: PaletteGroup[], b: ByTime | null, items: readonly PaletteItem[], now: number, keep = 0): PaletteGroup[] {
  if (!b || !items.length) return groups;
  // A year that may be a part of a name: what has the name keeps its place, and only the others are listed for their time.
  if (b.quiet && b.kind !== "any") {
    const have = new Set(groups.flatMap((g) => g.items.map((i) => i.id))), others = items.filter((i) => !have.has(i.id));
    if (others.every((i) => byTimeOf(i))) return groups;
    if (others.length < items.length) return placeByTime(groups, b, others, now, keep);
  }
  const ids = new Set(items.map((i) => i.id));
  const rest = groups.map((g) => ({ ...g, items: g.items.filter((i) => !ids.has(i.id)) })).filter((g) => g.items.length);
  let at = Math.min(keep, rest.length);
  while (rest[at] && (rest[at]?.kind === "calc" || rest[at]?.kind === "quicklink")) at++;
  if (b.quiet) { const i = rest.findIndex((g, n) => n >= at && LAST.has(g.kind)); at = i < 0 ? rest.length : i; }
  return [...rest.slice(0, at), { kind: "view", key: BYTIME_GROUP_KEY, title: byTimeTitle(b, now), items: [...items] }, ...rest.slice(at)];
}
