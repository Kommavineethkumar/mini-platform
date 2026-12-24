// The admin pages' plain words for what the portal records in its own terms: activity log actions ("task.create"), what
// an action was about, operating systems, months and the server's health states. Pure, unit-tested in adminWords.test.ts.
// The recorded names stay one step away (a tooltip, Technical details, the CSV), because filters and exports use them.
import { ago } from "@mini/kit";
import { auditTargetLabel } from "./csv";
import { fmtTime } from "./util";
import type { AuditRow } from "./types";

const NOUN: Record<string, string> = {
  access: "access settings", access_review: "an access review", agent_request: "an agent request", agent_service: "an agent service",
  bot: "a bot", conversation: "a conversation", message: "a message", device: "a device", gateway: "AI budgets", invite: "an invitation", joint_run: "a run with partners",
  knowledge: "a knowledge entry", listing: "an app listing", member: "a member", org: "the organisation", package: "an app package",
  policy: "a policy", project: "a project", project_update: "a project update", rollout: "an app rollout", skill: "a skill",
  snapshot: "a page", task: "a task", template: "an app template", workspace: "a workspace",
};
const VERB: Record<string, string> = {
  add: "Added", approve: "Approved", assign: "Assigned", block: "Blocked", cancel: "Cancelled", close: "Closed", comment: "Commented on",
  create: "Created", decide: "Decided", delete: "Deleted", import: "Imported", export: "Exported", move: "Moved", offboard: "Offboarded",
  publish: "Published", register: "Registered", reject: "Sent back", remove: "Removed", restore: "Restored", retire: "Retired",
  retract: "Took back", revise: "Revised", revoke: "Revoked", unblock: "Unblocked", update: "Updated", upload: "Uploaded", withdraw: "Withdrew",
};
/** Actions whose noun and verb do not read as a sentence. */
const WHOLE: Record<string, string> = {
  "agent_request.create": "Asked for approval", "board.template.apply": "Applied a board template", "invite.accept": "Accepted an invitation", "invite.create": "Invited someone",
  "listing.request": "Asked to list an app", "member.auto_join": "Joined the organisation", "member.role": "Changed a role",
  "member.reports": "Changed a reporting line", "policy.draft": "Saved a policy draft", "project.members": "Changed project members",
  "project.access_request": "Asked to join a project", "task.work": "Worked on a task", "task.reaction": "Reacted to a comment",
  "user.operator": "Changed a server operator", "workspace.members": "Changed workspace members",
  "workspace.access_request": "Asked to join a workspace",
};

const sentence = (s: string): string => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/** "task.create" reads "Created a task". An action without words of its own keeps its name, spaced out: "Compute job submit". */
export function auditWords(action: string): string {
  const whole = WHOLE[action];
  if (whole) return whole;
  const [noun = "", verb = "", ...rest] = action.split(".");
  if (!rest.length && NOUN[noun] && VERB[verb]) return `${VERB[verb]} ${NOUN[noun]}`;
  return sentence(action.replace(/[._]+/g, " ").trim());
}

/** True for the first word of a recorded action, or a recorded kind of target, that these pages have words for ("member", "device"). */
export const isAuditNoun = (word: string): boolean => Object.hasOwn(NOUN, word);

/** The name this page knows for a recorded person ("user"), workspace or project, or "" when it knows none. */
export type AuditNames = (kind: string, id: string) => string;

/** What an activity row was about: its name, or the kind of thing when it was recorded without one. Never a record id;
 *  `appName` names an app by its package, `known` a person, workspace or project the portal recorded by id alone. */
export function auditAbout(r: AuditRow, appName: (id: string) => string = (id) => id, known: AuditNames = () => ""): string {
  const d = r.detail ?? {};
  const label = auditTargetLabel(r) || [typeof d.packageId === "string" ? appName(d.packageId) : "", d.version].filter((v) => typeof v === "string" && v).join(" ");
  if (label) return label;
  const name = known(r.targetKind, r.targetId);
  const person = r.targetKind !== "user" && typeof d.userId === "string" ? known("user", d.userId) : "";
  if (r.targetKind === "device" && person) return `${person}’s device`;
  // Adding someone to a workspace or project is about both of them.
  if (name) return person ? `${person} · ${name}` : name;
  return sentence(r.targetKind.replace(/_/g, " "));
}

/** "12 min ago" on the day it happened, the date and time after that. */
const DAY = 86_400_000;
const dayStart = (at: number): number => new Date(at).setHours(0, 0, 0, 0);
/** "Today", "Yesterday", "Monday, December 21", and the year too once it is another one: the heading over a day of events. */
export function dayWords(at: number, now = Date.now(), locale?: string): string {
  // Rounded, since the night the clocks change is not 24 hours long.
  const back = Math.round((dayStart(now) - dayStart(at)) / DAY);
  if (back === 0) return "Today";
  if (back === 1) return "Yesterday";
  const sameYear = new Date(at).getFullYear() === new Date(now).getFullYear();
  return new Date(at).toLocaleDateString(locale, { weekday: "long", month: "long", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) });
}
/** Rows by the day they happened on this person's clock, in the order given. */
export function byDay<T extends { at: number }>(rows: readonly T[]): { day: number; rows: T[] }[] {
  const days = new Map<number, T[]>();
  for (const r of rows) {
    const day = dayStart(r.at), had = days.get(day);
    if (had) had.push(r); else days.set(day, [r]);
  }
  return [...days].map(([day, list]) => ({ day, rows: list }));
}
/** When, for a row under its day's heading: "5 min ago" today, else the time of day. */
export const timeWords = (at: number, now = Date.now()): string => (dayStart(at) === dayStart(now) ? ago(at, now) : new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }));

export const whenWords = (at: number, now = Date.now()): string => (now - at < 86_400_000 ? ago(at, now) : fmtTime(at));

const OS: Record<string, string> = { linux: "Linux", macos: "macOS", darwin: "macOS", windows: "Windows", ios: "iOS", ipados: "iPadOS", android: "Android" };
export const osName = (os: string | undefined): string => OS[(os ?? "").toLowerCase()] ?? (os || "Unknown");

/** "2026-12" reads "December 2026"; anything else is left as it is. */
export function monthWords(month: string | undefined): string {
  const m = /^(\d{4})-(\d{2})$/.exec(month ?? "");
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, 1).toLocaleDateString("en-GB", { month: "long", year: "numeric" }) : month ?? "";
}

const HEALTH: Record<string, string> = { healthy: "Healthy", degraded: "Needs attention", stale: "Out of date", down: "Down", unknown: "Not checked yet" };
export const healthWords = (status: string): string => HEALTH[status] ?? sentence(status);

/** Server sentences count with "stream(s)"; the number in front says which: "1 stream", "4 streams". */
export const plainCount = (text: string): string => text.replace(/(\d+) (\w+)\(s\)/g, (_, n: string, word: string) => `${n} ${word}${n === "1" ? "" : "s"}`);

/** "3 files, 1049 bytes unpacked" reads "3 files, 1.0 KB unpacked". */
export const plainSize = (text: string): string => text.replace(/(\d+) bytes/g, (_, n: string) =>
  Number(n) >= 1_048_576 ? `${(Number(n) / 1_048_576).toFixed(1)} MB` : Number(n) >= 1024 ? `${(Number(n) / 1024).toFixed(1)} KB` : `${n} bytes`);
