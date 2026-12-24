// "All your projects' check-ins in one page" (Labs, this app's `labsAcrossProjects` setting, off by default): each project of the
// organisation this person can see, with what its latest check-in says. Pure: useAcross.ts reads, AcrossPage.tsx draws.
import { bare, healthLabel, oneLine, type Context, type Health, type Update } from "./core";
import { isAutomatic, newestFirst, parseCheckin } from "./checkinBody";
import { dateWords, dayWords, localDay } from "./days";

/** Without a check-in for this many days a project counts as quiet. */
export const QUIET_DAYS = 7;
export interface Project { id: string; name: string; workspace: string; workspaceName: string }
/** `update`: undefined while it is read, null when there is none. `problem`: why it could not be read. */
export interface Row { project: Project; update?: Update | null; problem?: string }
/** Where a project stands; each is in one group, in the order they are listed. */
export type Standing = "off_track" | "at_risk" | "quiet" | "on_track";
export const STANDINGS: readonly Standing[] = ["off_track", "at_risk", "quiet", "on_track"];
export const standingLabel = (s: Standing): string => (s === "quiet" ? "Quiet" : healthLabel(s));

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.map(rec) : []);
const text = (v: unknown): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");

/** The projects of the organisation in front, as the portal lists them for the signed-in person (`GET /me`), by name. */
export function readProjects(me: unknown, org: string | undefined): Project[] {
  const home = list(rec(me).orgs).find(o => bare(text(o.id)) === bare(org));
  if (!home) throw new Error("The portal did not list your projects here.");
  return list(home.workspaces).flatMap(w => list(w.projects).flatMap((p): Project[] => {
    const id = bare(text(p.id)), workspace = bare(text(w.id));
    return id && workspace ? [{ id, name: text(p.name) || "Untitled project", workspace, workspaceName: text(w.name) }] : [];
  })).sort((a, b) => a.name.localeCompare(b.name));
}
/** The ids of projects that are finished or put away, in what a workspace's list of projects answers. Nobody checks in there. */
export const closedProjects = (answer: unknown): string[] => list(rec(answer).projects).filter(p => p.status === "completed" || p.status === "archived").map(p => bare(text(p.id)));
/** The newest check-in a person wrote; what Mini posts by itself is passed over. */
export const latestOf = (feed: readonly Update[]): Update | null => newestFirst(feed).find(u => !isAutomatic(u)) ?? null;
/** Where to open a project's own check-ins. */
export const contextOf = (p: Project, c: Context): Context => ({ ...(c.account ? { account: c.account } : {}), ...(c.org ? { org: c.org } : {}), workspace: c.account ? `${c.account}/${p.workspace}` : p.workspace, project: p.id });

const daysSince = (at: number, now: number) => Math.max(0, localDay(now) - localDay(at));
/** Null while it is read, or when it could not be. */
export function standingOf(row: Row, now: number): Standing | null {
  if (row.problem || row.update === undefined) return null;
  const u = row.update;
  return u && u.health !== "on_track" ? u.health : !u || daysSince(u.createdAt, now) >= QUIET_DAYS ? "quiet" : "on_track";
}
/** "No check-in for 12 days", or nothing when there is a recent one. */
export function quietWords(u: Update | null, now: number): string {
  if (!u) return "No check-in yet";
  const n = daysSince(u.createdAt, now);
  return n >= QUIET_DAYS ? `No check-in for ${n} days` : "";
}
/** "Asha, yesterday"; for a quiet project, whose the last one was: "Last by Asha on 12 Dec". */
export function byWords(u: Update, now: number): string {
  const name = text(u.author?.name);
  if (daysSince(u.createdAt, now) >= QUIET_DAYS) return `Last${name ? ` by ${name}` : ""} on ${dateWords(u.createdAt, now)}`;
  const day = dayWords(u.createdAt, now);
  return name ? `${name}, ${day}` : day.replace(/^./, c => c.toUpperCase());
}

export interface Said { label: string; text: string; more: number }
/** The first line of each part that says something. A check-in in another form gives its first line. */
export function firstLines(u: Update): Said[] {
  const parts = parseCheckin(u.body);
  if (!parts) {
    const line = u.body.split("\n").map(l => l.replace(/^#+\s*/, "").trim()).find(Boolean);
    return line ? [{ label: "Says", text: oneLine(line, 200), more: 0 }] : [];
  }
  return ([["Completed", parts.done], ["Up next", parts.next], [parts.blockers.length > 1 ? "Blockers" : "Blocker", parts.blockers]] as const)
    .flatMap(([label, all]) => (all[0] ? [{ label, text: oneLine(all[0].text, 200), more: all.length - 1 }] : []));
}

/** Off track first, then at risk, then quiet for longest (never comes before long ago); what is not known yet, or cannot be, last. */
export function inOrder(rows: readonly Row[], now: number): Row[] {
  const group = (r: Row) => { const s = standingOf(r, now); return s ? STANDINGS.indexOf(s) : r.problem ? STANDINGS.length : STANDINGS.length + 1; };
  // Within off track and at risk the news comes first; a quiet one is more pressing the longer it is.
  const at = (r: Row) => r.update?.createdAt ?? 0;
  return [...rows].sort((a, b) => group(a) - group(b) || (group(a) < 2 ? at(b) - at(a) : at(a) - at(b)) || a.project.name.localeCompare(b.project.name));
}
export function standingCounts(rows: readonly Row[], now: number): { standing: Standing; count: number }[] {
  const all = rows.map(r => standingOf(r, now));
  return STANDINGS.map(standing => ({ standing, count: all.filter(s => s === standing).length })).filter(c => c.count > 0);
}
const projects = (n: number) => `${n} ${n === 1 ? "project" : "projects"}`;
/** "7 projects: 1 off track, 2 at risk, 1 quiet, 3 on track." */
export function countWords(rows: readonly Row[], now: number): string {
  const parts = standingCounts(rows, now).map(c => `${c.count} ${standingLabel(c.standing).toLowerCase()}`), failed = rows.filter(r => r.problem).length;
  if (failed) parts.push(`${failed} not read`);
  return `${projects(rows.length)}${parts.length ? `: ${parts.join(", ")}` : ""}.`;
}

/** The page as text for a message: the same projects, order and lines as on screen. */
export function asText(rows: readonly Row[], now: number, several: boolean): string {
  const block = (r: Row): string => {
    const name = `${r.project.name}${several && r.project.workspaceName ? ` (${r.project.workspaceName})` : ""}`;
    if (r.problem) return `${name}: could not be read`;
    const u = r.update;
    if (!u) return `${name}: ${u === null ? "no check-in yet" : "still being read"}`;
    const quiet = quietWords(u, now), by = byWords(u, now);
    return [`${name}: ${healthLabel(u.health as Health).toLowerCase()}. ${[quiet, by].filter(Boolean).join(". ")}`,
      ...firstLines(u).map(l => `- ${l.label}: ${l.text}${l.more ? ` (and ${l.more} more)` : ""}`)].join("\n");
  };
  return [`Where things stand, ${dateWords(now, now, true)}`, ...rows.map(block)].join("\n\n");
}
