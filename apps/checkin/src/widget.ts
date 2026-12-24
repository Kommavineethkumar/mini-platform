// The Check-ins widget (CONTRACT § 3.7): what waits for this person first, then the newest check-ins with what was said in them.
// Pure: the worker reads, this draws. Your own check-ins stay on this device, so one line may be written here. A check-in to a
// project is read by everyone in it and cannot be taken back, so that is written in the app, where its health is chosen too.
import type { Need } from "./askHelp";
import { type Update, bare, healthLabel, type Context } from "./core";
import { answersIn, isAutomatic, newestFirst, parseCheckin } from "./checkinBody";
import { localDay } from "./days";
import { RUN_ACTION, type CheckRun, type ProjectCheck } from "./projectcheck";

const APP_ID = "dev.mini.checkin";
const POST = "checkin.post.v1";
const DAY = 86_400_000;
/** Check-ins listed; what waits and the release come on top of these. */
const LISTED = 4;
const TITLE_MAX = 120, GLANCE_MAX = 24;

type Tint = "ok" | "warn" | "danger";
interface Open { app: string; view: string }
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
export interface WidgetInput { feed: readonly Update[]; /** The list is a project's, read by everyone in it. */ shared: boolean; /** Blockers a teammate asked this person about. */ needs?: readonly Need[]; weekly?: readonly Weekly[]; release?: Release; now: number }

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

/** What teammates wait for from this person. Answering is done in the app: it says who else was asked, and what others said. */
const asked = (needs: readonly Need[]): Item[] => needs.slice(0, LISTED).map(({ b, at }) => ({ id: `need:${b.key}`, title: oneLine(`${b.name} needs you`), subtitle: oneLine(b.text), icon: "user", tint: "warn", time: at, open }));
/** "Rico needs you", or how many when it is more than one or the name is long. */
function askedGlance(needs: readonly Need[]): string {
  const [first] = needs, one = first && needs.length === 1 ? `${first.b.name} needs you` : "";
  return one && one.length <= GLANCE_MAX ? one : needs.length ? `${needs.length} ${needs.length === 1 ? "blocker needs" : "blockers need"} you` : "";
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

export function checkinWidget({ feed, shared, needs = [], weekly = [], release, now }: WidgetInput): CheckinWidget {
  const posts = newestFirst(feed);
  const base = {
    title: "Check-ins", updatedAt: now,
    ...(shared ? { footer: { text: "Write a check-in", open } }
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
    ...asked(needs), ...waiting(weekly), ...posts.slice(0, LISTED).map(row),
    ...(release ? [{ id: `release:${release.id}`, title: release.title, subtitle: release.words, icon: "flag", open }] : []),
  ];
  if (!items.length) return { ...base, kind: "empty", empty: { text: shared ? "No check-ins in this project yet." : "No check-ins yet. What you write stays on this device." } };
  const week = posts.filter((u) => now - u.createdAt < 7 * DAY && !isAutomatic(u));
  const off = week.filter((u) => u.health !== "on_track").length;
  // For your own list the question is whether today has one; for a project's, whether something is off.
  const text = askedGlance(needs) || (shared ? (off ? `${off} not on track` : `${week.length} this week`)
    : posts.some((u) => localDay(u.createdAt) === localDay(now)) ? "Checked in today" : "No check-in yet today");
  return { ...base, kind: "list", value: week.length, subtitle: `this week${shared && off ? `, ${off} not on track` : ""}`, items, glance: { text: text.slice(0, GLANCE_MAX), icon: needs.length ? "user" : "check" } };
}
