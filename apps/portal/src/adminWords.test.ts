import { describe, expect, it } from "vitest";
import { auditAbout, auditBeyond, auditPackage, auditRuns, auditSentence, auditThing, auditWhere, auditWords, byDay, dayWords, healthWords, monthWords, osName, plainCount, plainSize, runAbout, runWords, timeWords, whenWords } from "./adminWords";
import type { AuditRow } from "./types";

const row = (o: Partial<AuditRow>): AuditRow => ({ id: "a1", actorKind: "user", action: "task.create", targetKind: "task", targetId: "tsk_01a2", detail: {}, at: 0, ...o });

/** Every action name in crates/mini-portal's calls to `audit`, on 2026-12-24. */
const RECORDED = `
access.update access_review.close access_review.create access_review.decide access_review.remove agent.action.fixture.publish agent.action.fixture.rehearse
agent.action.fixture.retire agent_request.create agent_request.decide agent_service.pilot_plan_decision agent_service.pilot_plan_shared agent_service.publish
agent_service.rehearsal_decision agent_service.rehearsal_publish agent_service.retire agent_service.revise agent_service.stewardship.accept
agent_service.stewardship.close agent_service.stewardship.decline agent_service.stewardship.offer appconfig.update auth.login auth.logout auth.password_changed
auth.recovery_completed auth.recovery_issued auth.register auth.sessions_revoked board.columns board.template.apply board.template.create board.template.delete bot.delete
bot.member.register bot.member.unregister bot.member.update bot.publish bot.update boundary_release.approve boundary_release.propose boundary_release.revise
boundary_release.veto collab.room.delete compute.grant.put compute.grant.remove compute.job.cancel compute.job.finish compute.job.lease_expired compute.job.submit
compute.pool.create compute.pool.status compute.runner.drain compute.runner.register conversation.create conversation.join conversation.members decision.approve
decision.decline decision.registered decision.resolved decision.review decision.suggest deliverable.accept deliverable.agree deliverable.propose deliverable.reject
deliverable.revise deliverable.submit deliverable.verification_propose deliverable.verification_review device.approve device.register device.revoke
document_review.comment document_review.reply document_review.revise document_review.share escalation.acknowledged escalation.created escalation.owners_set
escalation.primary_away escalation.rerouted evidence_grant.create evidence_grant.read evidence_grant.revoke federation.policy gateway.update
gateway.usage_estimate_corrected gateway.usage_hold_charge_recorded gateway.usage_hold_released gateway.usage_review_closed handoff.accept handoff.cancel_prepare
handoff.close_unconfirmed handoff.decline handoff.expire handoff.finish handoff.offer handoff.prepare handoff.refuse handoff.start handoff.withdraw health.policy
health.restore_proof idp.grant idp.mappings idp.remove idp.revoke invite.accept invite.create invite.revoke joint_run.approve joint_run.attempt joint_run.cancel
joint_run.capacity_blocked joint_run.decline joint_run.propose joint_run.reconcile kit.publish kit.retract knowledge.entry.read knowledge.repo.connect
knowledge.repo.disconnect knowledge.update listing.approve listing.block listing.people listing.reject listing.request listing.withdraw member.add member.auto_join
member.offboard member.remove member.reports member.restore member.role member.update milestone.create milestone.delete milestone.update org.create org.update
package.block package.download package.unblock package.upload partner_share.create partner_share.open partner_share.open_refused partner_share.pilot partner_share.revoke
playbook.publish playbook.retire playbook.successor.withdraw policy.draft policy.preview policy.publish portal.settings portfolio.create portfolio.dependency.add
portfolio.goal.acceptance_hold portfolio.goal.acceptance_hold_released portfolio.goal.propose portfolio.goal.share portfolio.goal.team_decision portfolio.review
portfolio.share portfolio.withdraw project.access_change project.access_request project.access_request.decide project.access_request.withdraw project.create
project.delete project.export project.import project.members project.update project_check.publish project_update.create project_update.delete release_record.create
release_record.decision release_record.freeze release_record.items release_record.signoff release_record.sync research_packet.correction_requested
research_packet.correction_responded review_source.connect review_source.disconnect rollout.check rollout.create rollout.pause rollout.promote rollout.resume
rollout.rollback rollout.stop skill.publish skill.retract snapshot.create snapshot.pin snapshot.revoke snapshot.unpin snapshot.update sso.update task.approval.decide
task.approval.request task.assign task.assignedAgent.admit task.comment task.create task.delete task.dependency.add task.dependency.remove task.dispatch_paused
task.dispatch_resumed task.move task.proposals.apply task.reaction task.review.complete task.review.coverage.accept task.review.coverage.access_ended
task.review.coverage.decline task.review.coverage.offer task.review.coverage.withdraw task.review_link task.review_unlink task.update task.work template.create
template.delete template.update user.operator webhook.create webhook.delete webhook.test webhook.update webhook_inbox.create webhook_inbox.delete work_order.accept
work_order.assignment_transferred work_order.clarify work_order.decline work_order.deliver work_order.submit work_order.withdraw workspace.access_request
workspace.access_request.decide workspace.access_request.withdraw workspace.create workspace.delete workspace.members workspace.update
`.trim().split(/\s+/);

describe("activity words", () => {
  it("says an action as a sentence and keeps an unknown one readable", () => {
    expect(auditWords("task.create")).toBe("Created a task");
    expect(auditWords("board.template.apply")).toBe("Applied a board template");
    expect(auditWords("listing.reject")).toBe("Sent back an app listing");
    expect(auditWords("member.role")).toBe("Changed a role");
    expect(auditWords("auth.login")).toBe("Signed in");
    expect(auditWords("compute.job.submit")).toBe("Submitted a compute job");
    expect(auditWords("something.brand_new")).toBe("Something brand new");
  });
  it("has words of its own for everything the portal records", () => {
    const spaced = (a: string) => a.replace(/[._]+/g, " ").toLowerCase();
    expect(RECORDED.filter((a) => auditWords(a).toLowerCase() === spaced(a))).toEqual([]);
    // Nothing of the recorded name shows through, and no two things are said the same way.
    expect(RECORDED.filter((a) => /[._]/.test(auditWords(a)))).toEqual([]);
    const said = new Map<string, string>();
    for (const a of RECORDED) { expect(`${a}: ${said.get(auditWords(a)) ?? ""}`).toBe(`${a}: `); said.set(auditWords(a), a); }
  });
  it("names what it was about without an id", () => {
    expect(auditAbout(row({ detail: { title: "Board" } }))).toBe("Board");
    expect(auditAbout(row({ targetKind: "listing", detail: { packageId: "dev.a.b", version: "0.1.0" } }))).toBe("dev.a.b 0.1.0");
    expect(auditAbout(row({ targetKind: "listing", detail: { packageId: "dev.a.b", version: "0.1.0" } }), () => "Standup")).toBe("Standup 0.1.0");
    expect(auditAbout(row({ targetKind: "agent_request" }))).toBe("Agent request");
  });
  it("asks the catalog for the app of a package, a rollout or its settings, and leaves out one it does not know by name", () => {
    const names = (id: string) => (id === "dev.a.b" ? "Standup" : id);
    const about = (o: Partial<AuditRow>) => { const r = row(o); return [auditPackage(r), auditAbout(r, names)]; };
    expect(about({ targetKind: "package", targetId: "dev.a.b", detail: { version: "0.2.0", note: null } })).toEqual(["dev.a.b", "Standup 0.2.0"]);
    expect(about({ targetKind: "rollout", targetId: "rol_1", detail: { subject: { kind: "app", id: "dev.a.b" }, toVersion: "0.3.0" } })).toEqual(["dev.a.b", "Standup 0.3.0"]);
    expect(about({ targetKind: "rollout", targetId: "rol_1", detail: { stage: "broad" } })).toEqual(["", "Rollout"]);
    expect(about({ targetKind: "collab", targetId: "x/y", detail: { appId: "dev.a.b", room: "y" } })).toEqual(["dev.a.b", "Standup"]);
    expect(about({ targetKind: "collab", targetId: "x/y", detail: { appId: "docs", room: "y" } })).toEqual(["docs", "Shared space"]);
  });
  it("names the person, workspace or project recorded by id alone", () => {
    const names: Record<string, string> = { "user:usr_1": "Sara Okafor", "workspace:ws_1": "Design" };
    const known = (kind: string, id: string) => names[`${kind}:${id}`] ?? "";
    const about = (o: Partial<AuditRow>) => auditAbout(row(o), undefined, known);
    expect(about({ action: "member.remove", targetKind: "user", targetId: "usr_1", detail: { tokensRevoked: 2 } })).toBe("Sara Okafor");
    expect(about({ action: "workspace.members", targetKind: "workspace", targetId: "ws_1", detail: { userId: "usr_1", role: "admin" } })).toBe("Sara Okafor · Design");
    expect(about({ action: "workspace.update", targetKind: "workspace", targetId: "ws_1" })).toBe("Design");
    expect(about({ action: "device.approve", targetKind: "device", targetId: "dev_1", detail: { userId: "usr_1" } })).toBe("Sara Okafor’s device");
    // Nobody the session knows: the kind of thing, never the id.
    expect(about({ action: "member.remove", targetKind: "user", targetId: "usr_9" })).toBe("User");
    expect(about({ action: "device.approve", targetKind: "device", targetId: "dev_1", detail: { userId: "usr_9" } })).toBe("Device");
    // A recorded name wins: it is what the thing was called then.
    expect(about({ targetKind: "workspace", targetId: "ws_1", detail: { name: "Old design" } })).toBe("Old design");
  });
  it("is relative for a day, then dated", () => {
    const now = Date.UTC(2026, 11, 24, 12);
    expect(whenWords(now - 5 * 60_000, now)).toBe("5 min ago");
    expect(whenWords(now - 3 * 86_400_000, now)).toContain("21");
  });
});

it("writes systems, months, health and sizes the way people do", () => {
  expect(osName("linux")).toBe("Linux");
  expect(osName("macos")).toBe("macOS");
  expect(osName("Haiku")).toBe("Haiku");
  expect(monthWords("2026-12")).toBe("December 2026");
  expect(monthWords(undefined)).toBe("");
  expect(healthWords("unknown")).toBe("Not checked yet");
  expect(plainCount("4 stream(s) open and delivering.")).toBe("4 streams open and delivering.");
  expect(plainCount("1 stream(s) open; one fell behind.")).toBe("1 stream open; one fell behind.");
  expect(plainSize("3 files, 1049 bytes unpacked")).toBe("3 files, 1.0 KB unpacked");
  expect(plainSize("1 file, 80 bytes unpacked")).toBe("1 file, 80 bytes unpacked");
});

describe("the days of the activity log", () => {
  const now = new Date(2026, 11, 24, 10, 0).getTime();
  const at = (day: number, hour: number) => new Date(2026, 11, day, hour, 5).getTime();
  it("names a day the way a person would", () => {
    expect(dayWords(at(24, 0), now, "en-US")).toBe("Today");
    expect(dayWords(at(23, 23), now, "en-US")).toBe("Yesterday");
    expect(dayWords(at(21, 9), now, "en-US")).toBe("Monday, December 21");
    expect(dayWords(new Date(2025, 11, 24).getTime(), now, "en-US")).toBe("Wednesday, December 24, 2025");
  });
  it("groups events by the day on this clock, not by 24 hours, in their order", () => {
    const rows = [{ id: "a", at: at(24, 8) }, { id: "b", at: at(24, 0) }, { id: "c", at: at(23, 23) }, { id: "d", at: at(21, 9) }];
    expect(byDay(rows).map((d) => d.rows.map((r) => r.id))).toEqual([["a", "b"], ["c"], ["d"]]);
  });
  it("says how long ago for today and the time of day under any other heading", () => {
    expect(timeWords(now - 5 * 60_000, now)).toBe("5 min ago");
    expect(timeWords(at(23, 23), now)).toMatch(/11:05|23:05/);
  });
});

describe("the Activity rows", () => {
  const known = (kind: string, id: string) => ({ "user usr_a": "Ana Ruiz", "user usr_b": "Ben Ode", "workspace ws_d": "Design" } as Record<string, string>)[`${kind} ${id}`] ?? "";
  const by = (o: Partial<AuditRow>) => row({ actorUserId: "usr_a", ...o });

  it("does not repeat the name of someone who acted on their own account", () => {
    expect(auditBeyond(by({ action: "auth.login", targetKind: "user", targetId: "usr_a", detail: { name: "Ana Ruiz" } }), undefined, known)).toBe("");
    // An id may carry the account it belongs to.
    expect(auditBeyond(by({ action: "auth.login", targetKind: "user", targetId: "acct/usr_a" }), undefined, known)).toBe("");
    expect(auditBeyond(by({ targetKind: "workspace", targetId: "ws_d", detail: { userId: "usr_a" } }), undefined, known)).toBe("Design");
    expect(auditBeyond(by({ targetKind: "workspace", targetId: "ws_d", detail: { userId: "usr_b" } }), undefined, known)).toBe("Ben Ode · Design");
    expect(auditBeyond(by({ targetKind: "user", targetId: "usr_b" }), undefined, known)).toBe("Ben Ode");
    // The portal itself is nobody's account.
    expect(auditBeyond(row({ actorKind: "system", targetKind: "user", targetId: "usr_a" }), undefined, known)).toBe("Ana Ruiz");
  });

  it("puts three or more equal actions in a row by one person together", () => {
    const t = (id: string, o: Partial<AuditRow> = {}) => by({ id, targetId: `tsk_${id}`, ...o });
    const runs = auditRuns([t("5"), t("4"), t("3"), t("2", { actorUserId: "usr_b" }), t("1"), t("0")]);
    expect(runs.map((r) => r.rows.length)).toEqual([3, 1, 1, 1]);
    // A newer event joins the run without giving it another key, so an open one stays open.
    expect(auditRuns([t("6"), t("5"), t("4"), t("3")])[0]?.key).toBe(runs[0]?.key);
    expect(auditRuns([])).toEqual([]);
  });

  it("counts a run by things when each is another one, and by times when it is the same one", () => {
    const run = (action: string, ids: string[], kind = "task") => ({ key: "k", first: by({ action }), rows: ids.map((id) => by({ action, targetKind: kind, targetId: id })) });
    expect(runWords(run("task.create", ["a", "b", "c"]))).toBe("Created 3 tasks");
    expect(runWords(run("invite.create", ["a", "b", "c"], "invite"))).toBe("Invited 3 people");
    expect(runWords(run("knowledge.entry.read", ["a", "b", "c"], "knowledge"))).toBe("Read 3 knowledge entries");
    expect(runWords(run("task.update", ["a", "a", "a"]))).toBe("Updated a task 3 times");
    expect(runWords(run("auth.login", ["a", "b", "c"], "user"))).toBe("Signed in 3 times");
    expect(runWords(run("task.create", ["a"]))).toBe("Created a task");
    expect(runAbout(["One", "Two", "Two", "", "Three", "Four"])).toBe("One, Two and 2 more");
    expect(runAbout(["One", "Two"])).toBe("One and Two");
    expect(runAbout(["", ""])).toBe("");
  });
});

describe("one event in full", () => {
  it("is a sentence with who, what and about what", () => {
    expect(auditSentence("Sara Okafor", "member.remove", "Kofi Mensah")).toBe("Sara Okafor removed a member: Kofi Mensah.");
    expect(auditSentence("Sara Okafor", "auth.login")).toBe("Sara Okafor signed in.");
    // It says itself who did it, or these pages have no words for it: nobody is put in front.
    expect(auditSentence("The system", "compute.job.lease_expired")).toBe("A compute job stopped answering.");
    expect(auditSentence("Sara Okafor", "later.thing", "Plan v1.")).toBe("Later thing: Plan v1.");
  });
  it("says where only when the row has a place the sentence does not name", () => {
    const known = (kind: string, id: string) => (kind === "workspace" && id === "ws_1" ? "Design" : kind === "project" && id === "p_1" ? "Launch" : "");
    expect(auditWhere(row({ detail: { workspaceId: "ws_1", projectId: "p_1" } }), known).map((w) => w.name)).toEqual(["Design", "Launch"]);
    expect(auditWhere(row({ detail: { projectId: "acct/p_1" } }), (k) => (k === "project" ? "Launch" : ""))).toEqual([{ name: "Launch", to: { section: "projects", params: { project: "p_1" } } }]);
    expect(auditWhere(row({ detail: { workspaceId: "ws_1" } }), known, "Kofi · Design")).toEqual([]);
    expect(auditWhere(row({ detail: { workspaceId: "ws_unknown" } }), known)).toEqual([]);
  });
});

describe("an event says a thing once", () => {
  const nobody = () => "";
  const said = (over: Partial<AuditRow>) => { const r = row(over); return auditSentence("The system", r.action, auditBeyond(r, undefined, nobody)); };
  it("leaves out a kind the action already names", () => {
    expect(said({ action: "webhook.test", targetKind: "webhook", targetId: "wh_1", detail: { deliveryId: "d" } })).toBe("The system tested a webhook.");
    expect(said({ action: "project.delete", targetKind: "project", targetId: "p_1", detail: {} })).toBe("The system deleted a project.");
    expect(said({ action: "snapshot.create", targetKind: "snapshot", targetId: "s_1", detail: {} })).toBe("The system created a page.");
  });
  it("keeps a name, and a kind the action does not say", () => {
    expect(said({ action: "webhook.create", targetKind: "webhook", targetId: "wh_1", detail: { url: "https://siem.example.test/in", description: "" } })).toBe("The system created a webhook: https://siem.example.test/in.");
    expect(said({ action: "gateway.usage_estimate_corrected", targetKind: "gateway", targetId: "g", detail: {} })).toBe("The system corrected an AI cost estimate: AI budgets.");
  });
});

describe("auditThing", () => {
  const known = (kind: string, id: string) => (kind === "project" && id === "p_1" ? "Launch" : kind === "user" && id === "usr_b" ? "Ben Ode" : "");
  it("opens a person, a project, an approval and a shared page", () => {
    expect(auditThing(row({ action: "project.update", targetKind: "project", targetId: "p_1", detail: {} }), known)).toEqual({ name: "Launch", to: { section: "projects", params: { project: "p_1" } } });
    expect(auditThing(row({ action: "member.role", targetKind: "user", targetId: "usr_b", detail: {} }), known)?.to).toEqual({ section: "people", params: { person: "usr_b" } });
    expect(auditThing(row({ action: "agent_request.create", targetKind: "agent_request", targetId: "ar_1", detail: { summary: "Send the report" } }), known)).toEqual({ name: "Send the report", to: { section: "approvals", params: { id: "ar_1" } } });
    expect(auditThing(row({ action: "snapshot.create", targetKind: "snapshot", targetId: "s_1", detail: {} }), known)).toEqual({ name: "Page", to: { section: "shared", params: { tab: "snapshots", snapshot: "s_1" } } });
  });
  it("opens nothing for what is gone, unknown or has no page", () => {
    expect(auditThing(row({ action: "project.delete", targetKind: "project", targetId: "p_1", detail: { name: "Launch" } }), known)).toBeUndefined();
    expect(auditThing(row({ action: "project.update", targetKind: "project", targetId: "p_gone", detail: { name: "Old" } }), known)).toBeUndefined();
    expect(auditThing(row({ action: "webhook.test", targetKind: "webhook", targetId: "wh", detail: {} }), known)).toBeUndefined();
  });
});
