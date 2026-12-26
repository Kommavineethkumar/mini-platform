// The Check-ins widget (CONTRACT § 3.7): what waits for this person first, then the newest check-ins with what was said in them.
// Pure: the worker reads, this draws. Your own check-ins stay on this device, so one line may be written here. A check-in to a
// project is read by everyone in it and cannot be taken back, so that is written in the app, where its health is chosen too.
import { type Update, bare, healthLabel, type Context } from "./core";
import { answersIn, isAutomatic, newestFirst, parseCheckin } from "./checkinBody";
import { localDay } from "./days";
import { RUN_ACTION, type CheckRun, type ProjectCheck } from "./projectcheck";
import type { Way } from "./places";
import type { Wait, WaitKind } from "./waits";

const APP_ID = "dev.mini.checkin";
const POST = "checkin.post.v1";
const DAY = 86_400_000;
/** Check-ins listed; what waits and the release come on top of these. */
const LISTED = 4;
/** What waits for this person that is named. More than these is a count, and all of it is in the app. */
const NAMED = 3;
const TITLE_MAX = 120, GLANCE_MAX = 24;

type Tint = "ok" | "warn" | "danger";
interface Open { app: string; view: string; params?: { waits?: string } & Partial<Way> }
interface Item { id: string; title: string; subtitle: string; icon?: string; tint?: Tint; time?: number; open: Open; action?: { id: string; label: string; input: { checkId: string; trigger: "retry"; retryPeriod: string }; done: string } }
export interface CheckinWidget {
  kind: "list" | "empty"; title: string; updatedAt: number;
  /** Check-ins in the last seven days. */
  value?: number; subtitle?: string;
  items?: Item[]; empty?: { text: string }; footer?: { text: string; open: Open };
  add?: { id: string; label: string; field: string; input: { health: "on_track" }; done: string };
  glance?: { text: string; icon: string };
}
export interface Weekly { check: ProjectCheck; runs: CheckRun[] }
export interface Release { id: string; title: string; words: string }
/** New thanks for this person: "Asha and Ben thanked you", and what for or what they wrote. */
export interface Thanked { title: string; words: string; at: number }
export interface WidgetInput { feed: readonly Update[]; /** The list is a project's, read by everyone in it. */ shared: boolean; /** What waits for this person, what matters most first (waits.ts). */ waits?: readonly Wait[]; thanked?: Thanked; weekly?: readonly Weekly[]; release?: Release; now: number }

const open: Open = { app: APP_ID, view: "main" };
const TINT: Record<Update["health"], Tint> = { on_track: "ok", at_risk: "warn", off_track: "danger" };
const oneLine = (s: string): string => { const t = s.replace(/\s+/g, " ").trim(); return t.length > TITLE_MAX ? `${t.slice(0, TITLE_MAX - 1)}…` : t; };

/** What a check-in says, in one line: a blocker when it is not on track, else what got done, and an answer when that is all there is. Empty when it says nothing. */
export function gist(u: Update): string {
  const parts = parseCheckin(u.body);
  if (!parts) return oneLine(u.body.replace(/^#+\s*/gm, "").split("\n").find((l) => l.trim()) ?? "");
  const order = u.health === "on_track" ? [parts.done, parts.next, parts.blockers] : [parts.blockers, parts.done, parts.next];
  const said = [...order, answersIn(u.body).flatMap((a) => a.entries)].find((p) => p.length) ?? [];
  const [first] = said;
  return first ? oneLine(`${first.text}${said.length > 1 ? `, and ${said.length - 1} more` : ""}`) : "";
}

const ICON: Record<WaitKind, string> = { round: "users", need: "user", hand: "users", sorted: "clock", day: "check" };
/** The words are cut, and never how old they are. */
const waitSays = ({ more, asOf }: Wait): string => { const end = asOf ? ` · as of ${asOf}` : "", t = oneLine(more); return `${t.length + end.length > TITLE_MAX ? `${t.slice(0, TITLE_MAX - end.length - 1).trimEnd()}…` : t}${end}`; };
/** What waits for this person. A press opens the app at that line: a worker cannot reach the project's shared rooms, so nothing here says it answers. */
const waited = (waits: readonly Wait[]): Item[] => waits.slice(0, NAMED).map((w) => ({
  id: w.id, title: oneLine(w.title), subtitle: waitSays(w), icon: ICON[w.kind], ...(w.kind === "day" ? {} : { tint: "warn" as const }), ...(w.at === undefined ? {} : { time: w.at }), open: { ...open, params: { waits: w.id } },
}));
/** "Rico needs you", or how many when it is more than one, the name is long, or it is nothing for others to read. */
function waitedGlance(waits: readonly Wait[]): string {
  const [first] = waits, n = waits.length, one = n === 1 && first?.glance ? first.glance : "";
  if (!n || (one && one.length <= GLANCE_MAX)) return one;
  const what = waits.every((w) => w.kind === "need") ? ["blocker needs you", "blockers need you"] : ["thing waits for you", "things wait for you"];
  return `${n} ${what[n === 1 ? 0 : 1]}`;
}

/** Weekly checks of the place the person is in whose newest run waits for them: to approve it, or to try it again. */
function waiting(weekly: readonly Weekly[]): Item[] {
  return weekly.flatMap(({ check, runs }): Item[] => {
    const run = runs[0]; // kept newest first (`upsertRun`)
    if (!run) return [];
    const row = { id: `check:${check.id}`, title: check.title, icon: "clock", open };
    // Approving is done in the app: it shows who will read the digest, and that is what is approved.
    if (run.status === "awaiting_approval" || run.status === "held_scope") return [{ ...row, subtitle: "Waits for your approval", tint: "warn" }];
    if (run.failure?.retryable && (run.status === "failed" || run.status === "publishing")) {
      return [{ ...row, subtitle: "Did not finish this week", tint: "danger", action: { id: RUN_ACTION, label: "Try again", input: { checkId: check.id, trigger: "retry", retryPeriod: run.period }, done: "Tried again" } }];
    }
    return [];
  });
}

/** Whether a weekly check belongs to the workspace, and the project when there is one, that the widget shows. */
export const checkIsHere = (check: ProjectCheck, c: Context): boolean =>
  bare(check.scope.workspace) === bare(c.workspace) && (!c.project || bare(check.scope.project) === bare(c.project));

export function checkinWidget({ feed, shared, waits = [], thanked, weekly = [], release, now }: WidgetInput): CheckinWidget {
  const posts = newestFirst(feed), rest = waits.length - NAMED;
  const base = {
    title: "Check-ins", updatedAt: now,
    ...(shared ? { footer: { text: rest > 0 ? `${rest} more ${rest === 1 ? "waits" : "wait"} for you` : "Write a check-in", open } }
      : { add: { id: POST, label: "What got done today?", field: "done", input: { health: "on_track" as const }, done: "Checked in" } }),
  };
  const row = (u: Update): Item => {
    const said = gist(u), health = healthLabel(u.health);
    const by = u.title || u.author?.name || "Check-in";
    return {
      id: u.id, title: shared || isAutomatic(u) ? by : said || health,
      subtitle: shared && said && !u.title ? `${health} · ${said}` : health, tint: TINT[u.health], ...(u.health === "on_track" ? {} : { icon: "warn" }), time: u.createdAt, open,
    };
  };
  const items = [
    ...waited(waits), ...waiting(weekly),
    ...(thanked ? [{ id: "thanks", title: oneLine(thanked.title), subtitle: oneLine(thanked.words), icon: "star", tint: "ok" as const, time: thanked.at, open: { ...open, params: { place: "highlights" as const } } }] : []),
    ...posts.slice(0, LISTED).map(row),
    ...(release ? [{ id: `release:${release.id}`, title: release.title, subtitle: release.words, icon: "flag", open }] : []),
  ];
  if (!items.length) return { ...base, kind: "empty", empty: { text: shared ? "No check-ins in this project yet." : "No check-ins yet. What you write stays on this device." } };
  const week = posts.filter((u) => now - u.createdAt < 7 * DAY && !isAutomatic(u));
  const off = week.filter((u) => u.health !== "on_track").length;
  // For your own list the question is whether today has one; for a project's, whether something is off.
  const text = waitedGlance(waits) || (shared ? (off ? `${off} not on track` : `${week.length} this week`)
    : posts.some((u) => localDay(u.createdAt) === localDay(now)) ? "Checked in today" : "No check-in yet today");
  return { ...base, kind: "list", value: week.length, subtitle: `this week${shared && off ? `, ${off} not on track` : ""}`, items, glance: { text: text.slice(0, GLANCE_MAX), icon: waits.length ? "user" : "check" } };
}
