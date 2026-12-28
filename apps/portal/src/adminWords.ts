// The admin pages' plain words for what the portal records in its own terms: activity log actions ("task.create"), what
// an action was about, operating systems, months and the server's health states. Pure, unit-tested in adminWords.test.ts.
// The recorded names stay one step away (a tooltip, Technical details, the CSV), because filters and exports use them.
import { ago } from "@mini/kit";
import { auditTargetLabel } from "./csv";
import { fmtTime } from "./util";
import type { SectionId } from "./perms";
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
/** More of what the portal records, by everything in the name before its verb ("compute.job"). Kept apart from `NOUN`: a
 *  word there is sent to the portal as it is typed, and these are looked for in the words on the page instead. */
const THING: Record<string, string> = {
  "agent.action.fixture": "an example of an agent's work", "agent_service.stewardship": "a handover of an agent service", "board.template": "a board template",
  boundary_release: "a release to another team", "bot.member": "a bot of their own", "compute.job": "a compute job", "compute.pool": "shared computers",
  decision: "a decision", deliverable: "a deliverable", document_review: "a document review",
  handoff: "a run handoff", kit: "a workspace kit", "knowledge.repo": "the knowledge source", milestone: "a milestone", partner_share: "a share with a partner",
  playbook: "a playbook", portfolio: "a portfolio", "portfolio.goal": "a portfolio goal", release_record: "a release record",
  review_source: "an outside review service", "task.review.coverage": "cover for a review", webhook: "a webhook", webhook_inbox: "an incoming webhook", work_order: "a work order",
};
const MORE_VERB: Record<string, string> = {
  ...VERB, accept: "Accepted", agree: "Agreed to", complete: "Completed", connect: "Connected", decline: "Declined", deliver: "Delivered", disconnect: "Disconnected",
  finish: "Finished", freeze: "Froze", offer: "Offered", open: "Opened", propose: "Proposed", read: "Read", refuse: "Refused",
  reply: "Replied to", review: "Reviewed", share: "Shared", start: "Started", submit: "Submitted", test: "Tested", veto: "Stopped",
};
/** Actions whose noun and verb do not read as a sentence. */
const WHOLE: Record<string, string> = {
  "announcement.publish": "Posted an announcement", "announcement.plan": "Planned an announcement", "announcement.edit": "Changed an announcement", "announcement.delete": "Deleted an announcement",
  "announcement.take_down": "Took down an announcement", "announcement.put_back": "Put back an announcement", "announcement.remind": "Reminded people of an announcement", "announcement.hold": "Held back a planned announcement",
  "agent_request.create": "Asked for approval", "board.template.apply": "Applied a board template", "invite.accept": "Accepted an invitation", "invite.create": "Invited someone", "invite.revoke": "Took back an invitation",
  "listing.request": "Asked to list an app", "member.auto_join": "Joined the organisation", "member.role": "Changed a role", "member.profile": "Changed their profile",
  "member.reports": "Changed a reporting line", "policy.draft": "Saved a policy draft", "project.members": "Changed project members",
  "project.access_request": "Asked to join a project", "task.work": "Worked on a task", "task.reaction": "Reacted to a comment",
  "user.operator": "Changed a server operator", "workspace.members": "Changed workspace members",
  "workspace.access_request": "Asked to join a workspace",
  "auth.login": "Signed in", "auth.logout": "Signed out", "auth.register": "Created an account", "auth.password_changed": "Changed their password",
  "auth.recovery_issued": "Made a password reset link", "auth.recovery_completed": "Reset their password", "auth.sessions_revoked": "Signed out everywhere",
  "sso.update": "Changed single sign-on",
  "idp.mappings": "Changed the sign-in groups", "idp.grant": "Gave access through a sign-in group", "idp.revoke": "Took away access through a sign-in group", "idp.remove": "Removed a member through a sign-in group",
  "project.access_change": "Changed access to a project", "project.access_request.decide": "Answered a request to join a project", "project.access_request.withdraw": "Withdrew a request to join a project",
  "workspace.access_request.decide": "Answered a request to join a workspace", "workspace.access_request.withdraw": "Withdrew a request to join a workspace",
  "project_check.publish": "Published a project check", "board.columns": "Changed a board's columns",
  "task.dependency.add": "Linked a task to one it waits for", "task.dependency.remove": "Unlinked a task from one it waited for", "task.approval.request": "Asked for approval of a task", "task.approval.decide": "Answered an approval for a task",
  "task.review.complete": "Finished a task's review", "task.review_link": "Linked a review to a task", "task.review_unlink": "Unlinked a review from a task", "task.proposals.apply": "Applied suggested tasks",
  "task.dispatch_paused": "Paused agents on a task", "task.dispatch_resumed": "Let agents go on with a task", "task.assignedAgent.admit": "Let an agent start a task", "task.review.coverage.access_ended": "Ended cover for a review",
  "listing.people": "Changed who has an app", "package.download": "Downloaded an app package", "appconfig.update": "Changed an app's settings", "kit.retract": "Took back a workspace kit",
  "rollout.check": "Checked an app rollout", "rollout.promote": "Offered an app rollout to everyone", "rollout.pause": "Paused an app rollout", "rollout.resume": "Resumed an app rollout", "rollout.stop": "Stopped an app rollout", "rollout.rollback": "Went back to the earlier version of an app",
  "agent.action.fixture.rehearse": "Tried an example of an agent's work", "agent_service.pilot_plan_shared": "Shared a trial plan for an agent service", "agent_service.pilot_plan_decision": "Answered a trial plan for an agent service",
  "agent_service.rehearsal_publish": "Shared a practice run of an agent service", "agent_service.rehearsal_decision": "Answered a practice run of an agent service",
  "bot.member.register": "Added a bot of their own", "bot.member.unregister": "Removed a bot of their own",
  "gateway.usage_estimate_corrected": "Corrected an AI cost estimate", "gateway.usage_hold_charge_recorded": "Recorded an AI charge", "gateway.usage_hold_released": "Released money held for AI use", "gateway.usage_review_closed": "Closed a review of AI use",
  "compute.grant.put": "Gave access to shared computers", "compute.grant.remove": "Took away access to shared computers", "compute.job.lease_expired": "A compute job stopped answering", "compute.pool.status": "Changed whether shared computers are on",
  "compute.runner.register": "Added a shared computer", "compute.runner.drain": "Stopped new work on a shared computer",
  "handoff.prepare": "Prepared a run handoff", "handoff.cancel_prepare": "Cancelled preparing a run handoff", "handoff.close_unconfirmed": "Closed a run handoff nobody confirmed", "handoff.expire": "A run handoff ran out of time",
  "joint_run.propose": "Proposed a run with partners", "joint_run.decline": "Declined a run with partners", "joint_run.attempt": "Recorded a try of a run with partners", "joint_run.reconcile": "Settled the cost of a run with partners", "joint_run.capacity_blocked": "Found too little budget for a run with partners",
  "conversation.join": "Joined a conversation", "conversation.members": "Changed who is in a conversation", "collab.room.delete": "Deleted an app's shared space",
  "snapshot.pin": "Pinned a page", "snapshot.unpin": "Unpinned a page", "knowledge.entry.read": "Read a knowledge entry", "knowledge.update": "Brought the knowledge up to date",
  "decision.registered": "Asked for a decision", "decision.resolved": "Settled a decision", "decision.suggest": "Suggested a change to a decision",
  "escalation.created": "Passed a waiting decision on", "escalation.acknowledged": "Said they have seen a waiting decision", "escalation.owners_set": "Chose who decides", "escalation.primary_away": "Changed whether the person who decides is away", "escalation.rerouted": "Sent a waiting decision to someone else",
  "project.share_offer": "Offered a project to another workspace", "project.share_accept": "Took part in another workspace's project", "project.share_decline": "Said no to a project they were offered", "project.share_withdraw": "Took back the offer of a project", "project.share_level": "Changed what another workspace can do in a project", "project.share_end": "Stopped sharing a project with another workspace",
  "time_away.add": "Added time away", "time_away.change": "Changed their time away", "time_away.cancel": "Cancelled their time away", "time_away.cover_declined": "Said they cannot cover for someone",
  "evidence_grant.create": "Lent a run's evidence to another team", "evidence_grant.read": "Read a run's evidence", "evidence_grant.revoke": "Took back a run's evidence",
  "deliverable.verification_propose": "Offered to check a deliverable", "deliverable.verification_review": "Reviewed the check of a deliverable", "deliverable.revise": "Asked for changes to a deliverable", "deliverable.reject": "Rejected a deliverable",
  "work_order.assignment_transferred": "Gave a work order to someone else", "work_order.clarify": "Asked a question about a work order",
  "release_record.decision": "Decided on a release", "release_record.items": "Changed what is in a release", "release_record.signoff": "Signed off a release", "release_record.sync": "Brought a release record up to date",
  "research_packet.correction_requested": "Asked for a correction to a pack of pages", "research_packet.correction_responded": "Answered a correction to a pack of pages",
  "playbook.successor.withdraw": "Withdrew a newer version of a playbook", "portfolio.dependency.add": "Linked two items in a portfolio", "portfolio.goal.acceptance_hold": "Held a portfolio goal before accepting it", "portfolio.goal.acceptance_hold_released": "Released the hold on a portfolio goal", "portfolio.goal.team_decision": "Answered a portfolio goal for a team",
  "partner_share.open_refused": "Refused to open a share with a partner", "partner_share.pilot": "Changed whether sharing with partners is on", "federation.policy": "Changed the rules for partner organisations",
  "policy.preview": "Looked at what a policy would change", "health.policy": "Changed how old a backup may be", "health.restore_proof": "Recorded a test of restoring a backup", "portal.settings": "Changed the server's settings",
};

const sentence = (s: string): string => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/** "task.create" reads "Created a task". An action without words of its own keeps its name, spaced out. */
export function auditWords(action: string): string {
  const whole = WHOLE[action];
  if (whole) return whole;
  const [noun = "", verb = "", ...rest] = action.split(".");
  if (!rest.length && NOUN[noun] && VERB[verb]) return `${VERB[verb]} ${NOUN[noun]}`;
  const cut = action.lastIndexOf("."), thing = THING[action.slice(0, cut)] ?? NOUN[action.slice(0, cut)], did = MORE_VERB[action.slice(cut + 1)];
  if (thing && did) return `${did} ${thing}`;
  return sentence(action.replace(/[._]+/g, " ").trim());
}

/** One event as a sentence: "Sara Okafor removed a member: Kofi Mensah." An action these pages have no words for keeps its
 *  name, and one that says itself who did it ("A compute job stopped answering") needs nobody in front. */
export function auditSentence(who: string, action: string, about = ""): string {
  const words = auditWords(action), known = words !== sentence(action.replace(/[._]+/g, " ").trim());
  const what = known && !/^An? /.test(words) ? `${who} ${words.charAt(0).toLowerCase()}${words.slice(1)}` : words;
  return `${what}${about ? `: ${about.replace(/[.\s]+$/, "")}` : ""}.`;
}

/** Where in Portal something has a page of its own: a section and what it opens there. */
export interface AuditPlace { section: SectionId; params: Record<string, string> }
export interface AuditSpot { name: string; to?: AuditPlace }
const placeOf = (kind: string, id: string): AuditPlace | undefined => {
  const own = bareId(id);
  if (kind === "workspace") return { section: "adminws", params: { workspace: own } };
  if (kind === "project") return { section: "projects", params: { project: own } };
  if (kind === "user") return { section: "people", params: { person: own } };
  if (kind === "agent_request") return { section: "approvals", params: { id } };
  if (kind === "joint_run") return { section: "jointruns", params: { jointRun: id } };
  if (kind === "snapshot") return { section: "shared", params: { tab: "snapshots", snapshot: id } };
  return undefined;
};

/** The workspace and the project an event happened in, by name: none that the row does not say or already names. */
export function auditWhere(r: Pick<AuditRow, "targetKind" | "detail">, known: AuditNames, about = ""): AuditSpot[] {
  const d = r.detail ?? {};
  return [["workspace", d.workspaceId], ["project", d.projectId]].flatMap(([kind, id]) => {
    const name = typeof id === "string" && kind !== r.targetKind ? known(String(kind), id) : "";
    return name && !about.includes(name) ? [{ name, to: placeOf(String(kind), String(id)) }] : [];
  });
}

/** The thing an event was about, when it has a page to open: a person, workspace or project still here, an approval, a shared page or a run. */
export function auditThing(r: AuditRow, known: AuditNames): AuditSpot | undefined {
  if (/\.(delete|remove)$/.test(r.action)) return undefined;
  const named = r.targetKind === "user" || r.targetKind === "workspace" || r.targetKind === "project";
  const name = named ? known(r.targetKind, r.targetId) : auditTargetLabel(r) || kindWords(r.targetKind);
  const to = placeOf(r.targetKind, r.targetId);
  return name && to ? { name, to } : undefined;
}

/** True for the first word of a recorded action, or a recorded kind of target, that these pages have words for ("member", "device"). */
export const isAuditNoun = (word: string): boolean => Object.hasOwn(NOUN, word);

/** The name this page knows for a recorded person ("user"), workspace or project, or "" when it knows none. */
export type AuditNames = (kind: string, id: string) => string;

/** Kinds of thing whose recorded word is not one people use. */
const KIND: Record<string, string> = {
  collab: "Shared space", snapshot: "Page", org: "Organisation", idp: "Sign-in groups", sso: "Single sign-on", appconfig: "App settings", blocked_decision: "Waiting decision",
  boundary_release: "Release to another team", research_packet: "Pack of pages", kit: "Workspace kit", joint_run: "Run with partners", portal: "Server", bot_member: "Bot", gateway: "AI budgets", compute_pool: "Shared computers",
};

const kindWords = (kind: string): string => KIND[kind] ?? sentence(kind.replace(/_/g, " "));

/** The app an activity row names by its package id alone, or "": what the catalog is asked the name of. */
export function auditPackage(r: Pick<AuditRow, "targetKind" | "targetId" | "detail">): string {
  const d = r.detail ?? {}, subject = d.subject as { kind?: unknown; id?: unknown } | null | undefined;
  if (r.targetKind === "package") return r.targetId;
  const id = d.packageId ?? d.appId ?? (subject?.kind === "app" ? subject.id : undefined);
  return typeof id === "string" ? id : "";
}

/** What an activity row was about: its name, or the kind of thing when it was recorded without one. Never a record id;
 *  `appName` names an app by its package, `known` a person, workspace or project the portal recorded by id alone. */
export function auditAbout(r: AuditRow, appName: (id: string) => string = (id) => id, known: AuditNames = () => ""): string {
  const d = r.detail ?? {};
  const app = auditPackage(r), called = app && appName(app);
  // An app that only `appId` names may be one of Mini's own, which no catalog lists: its id is nobody's name for it.
  const label = auditTargetLabel(r) || [called === d.appId ? "" : called, d.version ?? d.toVersion].filter((v) => typeof v === "string" && v).join(" ");
  if (label) return label;
  if (r.targetKind === "webhook" && (d.description || d.url)) return String(d.description || d.url);
  const name = known(r.targetKind, r.targetId);
  const person = r.targetKind !== "user" && typeof d.userId === "string" ? known("user", d.userId) : "";
  if (r.targetKind === "device" && person) return `${person}’s device`;
  // Adding someone to a workspace or project is about both of them.
  if (name) return person ? `${person} · ${name}` : name;
  return kindWords(r.targetKind);
}

const bareId = (id: string): string => id.slice(id.lastIndexOf("/") + 1);
const isSelf = (r: AuditRow, id: unknown): boolean => r.actorKind === "user" && !!r.actorUserId && typeof id === "string" && bareId(id) === bareId(r.actorUserId);

/** What an activity row was about, for the row itself, where Who already names the person: "" when they acted on their own
 *  account, or when it would only repeat the action's own words, and only the workspace or project when they added themselves to it. */
export function auditBeyond(r: AuditRow, appName?: (id: string) => string, known: AuditNames = () => ""): string {
  if (r.targetKind === "user" && isSelf(r, r.targetId)) return "";
  // Their own id names nobody new, wherever in the row it was recorded.
  const about = auditAbout(r, appName, (kind, id) => (kind === "user" && isSelf(r, id) ? "" : known(kind, id)));
  // "Tested a webhook: Webhook" says one thing twice.
  return about === kindWords(r.targetKind) && auditWords(r.action).toLowerCase().includes(about.toLowerCase()) ? "" : about;
}

/** The person an activity row was done to, and what else the row names ("Kofi", "Design"), or undefined when it was not
 *  about someone else this page can name. */
export function auditPerson(r: AuditRow, known: AuditNames): { id: string; name: string; also: string } | undefined {
  const id = r.targetKind === "user" ? r.targetId : r.targetKind === "workspace" || r.targetKind === "project" ? r.detail?.userId : undefined;
  if (typeof id !== "string" || !id || isSelf(r, id)) return undefined;
  const name = known("user", id);
  // A row with a label of its own ("Kofi, now an admin") keeps it whole.
  const about = auditAbout(r, undefined, known);
  if (!name || (about !== name && !about.startsWith(`${name} · `))) return undefined;
  return { id, name, also: about.slice(name.length + 3) };
}

/** One row of the log, or several the same in a row by one person, which the page shows as one line. */
export interface AuditRun { key: string; /** The newest of `rows`. */ first: AuditRow; rows: AuditRow[] }
/** Two of the same are still read at a glance; from three on they push everything else off the page. */
const RUN = 3;
const sameDeed = (a: AuditRow, b: AuditRow): boolean => a.action === b.action && a.actorKind === b.actorKind && (a.actorUserId ?? "") === (b.actorUserId ?? "");

/** Rows with every run of `RUN` or more equal actions by one person put together, in the order given. The oldest row names
 *  the run, so one that is open stays open when a newer event joins it. */
export function auditRuns(rows: readonly AuditRow[]): AuditRun[] {
  const same: { first: AuditRow; last: AuditRow; rows: AuditRow[] }[] = [];
  for (const r of rows) {
    const run = same[same.length - 1];
    if (run && sameDeed(run.first, r)) { run.rows.push(r); run.last = r; } else same.push({ first: r, last: r, rows: [r] });
  }
  return same.flatMap(({ first, last, rows: run }): AuditRun[] => (run.length >= RUN ? [{ key: `run ${last.id}`, first, rows: run }] : run.map((r) => ({ key: r.id, first: r, rows: [r] }))));
}

/** Words for one thing that have a simple plural: "a task" and "tasks". The rest are counted with "times". */
const MANY: Record<string, string> = {
  "a bot": "bots", "a conversation": "conversations", "a decision": "decisions", "a deliverable": "deliverables", "a device": "devices", "a document review": "document reviews",
  "a knowledge entry": "knowledge entries", "a member": "members", "a message": "messages", "a milestone": "milestones", "a page": "pages", "a playbook": "playbooks", "a policy": "policies",
  "a project": "projects", "a project update": "project updates", "a skill": "skills", "a task": "tasks", "a webhook": "webhooks", "a work order": "work orders", "a workspace": "workspaces",
  "an access review": "access reviews", "an agent request": "agent requests", "an app listing": "app listings", "an app package": "app packages", "an app rollout": "app rollouts",
  "an app template": "app templates", "an invitation": "invitations", someone: "people",
};
/** "Created 12 tasks" for a run about 12 different things, "Updated a task 12 times" for one thing again and again. */
export function runWords(run: AuditRun): string {
  const n = run.rows.length, words = auditWords(run.first.action);
  if (n === 1) return words;
  if (new Set(run.rows.map((r) => `${r.targetKind} ${r.targetId}`)).size === n) {
    const one = Object.keys(MANY).find((w) => words.endsWith(` ${w}`));
    if (one) return `${words.slice(0, -one.length)}${n} ${MANY[one]}`;
  }
  return `${words} ${n} times`;
}
/** What a run was about: the names in it, the first two in full ("Fix sign-in, Write the guide and 10 more"). */
export function runAbout(names: readonly string[]): string {
  const all = [...new Set(names.filter(Boolean))];
  return all.length <= 2 ? all.join(" and ") : `${all.slice(0, 2).join(", ")} and ${all.length - 2} more`;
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
