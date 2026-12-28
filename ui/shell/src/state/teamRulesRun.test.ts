// @vitest-environment happy-dom
// What a team's rules do, against a small stand-in for the Portal: when one runs and when it does not, once for each thing done, what
// it writes, and taking it back. teamRules.e2e.test.ts does the same with several people on the real Portal.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { firstFrom, ruleId, ruleValue, rulesOf, runValue, runsOf, undoable, type RuleWords, type Run } from "@mini/types/teamRules";

type Entry = { value: unknown; seq: number; by: string; at: number };
type Task = Record<string, unknown> & { id: string; title: string; column: string; assignee: string | null; updatedAt: number; createdAt: number; commentCount: number };
const portal = vi.hoisted(() => ({ rooms: {} as Record<string, Record<string, Entry>>, tasks: {} as Record<string, Task>, words: {} as Record<string, object[]>, people: [] as object[], members: [] as object[], inProject: null as object[] | null, seq: 0, me: "u_ben", calls: [] as string[], bodies: [] as Record<string, unknown>[], refuse: {} as Record<string, number>, down: false, before: null as (() => void) | null }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const req = async (method: string, path: string, body?: { ops: { op: string; id: string; value?: unknown; ifSeq?: number }[] }) => {
    if (portal.down) throw new m.HostError(502, { code: "upstream_error", message: "down" } as never);
    const name = /\/([a-z0-9.-]+)(?:\/ops)?(?:\?|$)/.exec(path)?.[1] ?? "";
    portal.rooms[name] ??= {};
    const room = portal.rooms[name];
    if (method === "GET") return { head: portal.seq, entries: structuredClone(room) };
    const applied: object[] = [], rejected: object[] = [];
    (body?.ops ?? []).forEach((op, i) => {
      if (op.ifSeq !== undefined && op.ifSeq !== (room[op.id]?.seq ?? 0)) { rejected.push({ i, code: "conflict" }); return; }
      portal.seq++;
      if (op.op === "set") room[op.id] = { value: op.value, seq: portal.seq, by: portal.me, at: Date.now() }; else delete room[op.id];
      applied.push({ i, seq: portal.seq });
    });
    return { applied, rejected };
  };
  const NAMES: Record<string, string> = { todo: "To do", review: "Review", done: "Done" };
  const call = async (_a: string, method: string, path: string, sent?: Record<string, unknown>) => {
    const [, id, more] = /^tasks\/([^/]+)(\/comments)?$/.exec(path) ?? [], what = more ? "COMMENT" : method;
    if (method !== "GET") { portal.calls.push(`${what} ${path}`); portal.bodies.push(sent ?? {}); }
    const no = portal.down ? 502 : portal.refuse[what];
    if (no) throw new m.HostError(no, { code: no === 502 ? "upstream_error" : no === 403 ? "forbidden" : "blocked_by_dependencies", message: "This task waits for another one." } as never);
    if (path.endsWith("/members")) return { members: structuredClone((path.startsWith("projects/") && portal.inProject) || portal.members) };
    if (path.startsWith("orgs/")) return { tasks: Object.values(portal.tasks).filter((t) => t.assignee === "user:u_ben").map((t) => ({ ...t, done: t.column === "done", scope: { workspace: { id: "ws" }, project: null } })) };
    if (method === "GET" && path.split("?")[0]?.endsWith("/board")) return { people: structuredClone(portal.people), board: { columns: [{ id: "todo" }, { id: "review" }, { id: "done" }] }, tasks: structuredClone(Object.values(portal.tasks)) };
    if (id && method === "GET") reads.push(id);
    if (!id) { const t = { commentCount: 0, assignee: null, column: "todo", ...sent, id: `new${++portal.seq}`, updatedAt: portal.seq, createdAt: Date.now() } as Task; portal.tasks[t.id] = t; return { task: t }; }
    const t = portal.tasks[id];
    if (!t) throw new m.HostError(404, { code: "not_found", message: "gone" } as never);
    if (more) { t.commentCount++; portal.words[id] = [...(portal.words[id] ?? []), { createdAt: Date.now(), ...(sent?.via ? { via: sent.via } : {}) }]; return {}; }
    if (method === "PATCH") { const b = portal.before; portal.before = null; b?.(); }
    const { base, ...body } = sent ?? {};
    for (const [k, was] of Object.entries(base ?? {})) if (k in body && JSON.stringify(was) !== JSON.stringify(t[k] ?? (k === "labels" ? [] : null))) throw new m.HostError(409, { code: "conflict", message: `A teammate changed ${k}.`, detail: { reason: "field_conflict", field: k } } as never);
    if (method === "PATCH") Object.assign(t, body, { updatedAt: Date.now() - 1000 + ++portal.seq });
    if (method === "DELETE") { delete portal.tasks[id]; return {}; }
    return { task: structuredClone(t), comments: structuredClone(portal.words[id] ?? []), standing: { done: t.column === "done", columnName: NAMES[t.column] ?? t.column } };
  };
  return { ...m, req, api: { ...m.api, portal: call } };
});

// The discussion of an item that is no task: itemThread's own tests and teamRules.e2e.test.ts have the real one.
const reads = vi.hoisted(() => [] as string[]);
const talk = vi.hoisted(() => ({ said: [] as string[], no: null as string | null }));
vi.mock("./itemThread", async (orig) => ({
  ...(await orig<typeof import("./itemThread")>()),
  answerThread: async (i: { key: string }, text: string, _id: string, via?: string) => { if (!talk.no) talk.said.push(`${i.key}: ${text} (${via})`); return talk.no; },
  handQuietly: async (i: { key: string }, to: { id: string }, note: string, _id: string, via?: string) => { if (talk.no) return { ok: false, message: talk.no }; talk.said.push(`${i.key} to ${to.id}: ${note} (${via})`); return { ok: true }; },
}));

import { looksGoodNote, type HandoverComment } from "@mini/briefs/handover";
import { activeTeamScope } from "./itemDiscussions";
import { apps, contexts, status, toasts } from "./store";
import { rulesSheet } from "./teamRulesOpen";
import { happened, heard, resetRulesForTests, resumeRules, runRule, undoRun } from "./teamRulesRun";
import { lookForFree, lookForLate } from "./teamRulesLate";
import { lookForDays } from "./teamRulesTime";
import { already, alreadyWords, doForThese, idFor, saidOn } from "./teamRulesAlready";
import { looksOf } from "@mini/types/lookBacks";
import { goalId, goalValue } from "@mini/types/teamGoals";
import { parsePoll, pollKey, pollPickId, pollPickValue, pollValue, pollsOf } from "@mini/types/teamPolls";
import { fitHere } from "./ruleElsewhere";
import { forgetRules } from "./teamRulesStore";
import { ROWS_KEY, mayEnd, mayJoin, mayRow, ruleMayStart } from "./teamRulesOpen";
import { END_SETTLE_MS, endHeard, lookForEnds, resetEndsForTests } from "./teamRulesEnds";
import { JOIN_SETTLE_MS, joinHeard, lookForJoined, resetJoinedForTests } from "./teamRulesJoined";
import { OWED_KEY } from "./teamRulesOwed";
import { ROW_OTHERS_MS, ROW_REST_MS, lookForRows, resetRowsForTests, rowsAnew, rowsHeard } from "./teamRulesRows";
import { resetShelfForTests } from "./teamShelf";

const PRIYA = { id: "u_priya", name: "Priya" }, BEN = { id: "u_ben", name: "Ben" };
const tree = (role = "member") => ({
  active: { account: "acc", org: "org", workspace: "acc/ws" }, local: [{ id: "local:me", name: "Mine" }],
  accounts: [{ id: "acc", status: "online", user: { id: "u_ben", name: "Ben" }, orgs: [{ id: "org", name: "Acme", role: "member", workspaces: [{ id: "acc/ws", name: "Design", role, projects: [] }] }] }],
}) as never;
const rule = (id: string, words: RuleWords, on = true, at = 0) => { portal.rooms.rules ??= {}; portal.rooms.rules[ruleId(id)] = { value: ruleValue({ ...words, on, by: PRIYA, pos: ++portal.seq }), seq: portal.seq, by: "u_priya", at }; forgetRules(); };
const task = (id: string, o: Partial<Task> = {}) => { portal.tasks[id] = { id, title: `Task ${id}`, column: "todo", assignee: null, updatedAt: 1, createdAt: 1, commentCount: 0, ...o }; };
const ev = (action: string, targetId: string, detail: object = {}, o: object = {}) => ({ type: "portal.event", mine: true, account: "acc", orgId: "org", workspaceId: "ws", seq: ++portal.seq, ts: Date.now(), action, targetId, detail, ...o }) as never;
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const settle = async () => { await wait(2600); await wait(1200); };
const move = async (id: string, column: string, o: object = {}) => { (portal.tasks[id] as Task).column = column; heard(ev("task.moved", id, { from: "Before", to: NAMES[column] }, o)); await settle(); };
const NAMES: Record<string, string> = { todo: "To do", review: "Review", done: "Done" };
const runs = () => runsOf(Object.entries(portal.rooms.ruleruns ?? {}).map(([id, e]) => ({ id, ...e })));
const did = () => runs().map((r) => r.steps.map((s) => s.words));
const REVIEW = { id: "review", name: "Review" };

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2027-03-01T09:00:00") });
  localStorage.clear(); resetRulesForTests(); resetShelfForTests(); resetEndsForTests(); resetJoinedForTests(); resetRowsForTests();
  Object.assign(portal, { people: [], members: [], inProject: null, rooms: {}, tasks: {}, words: {}, seq: 0, calls: [], bodies: [], refuse: {}, down: false, before: null, me: "u_ben" });
  Object.assign(talk, { said: [], no: null }); apps.value = [];
  status.value = "online" as never; toasts.value = []; rulesSheet.value = null; contexts.value = tree();
});
afterEach(() => { vi.useRealTimers(); });

describe("when it runs", () => {
  it("does each step for the one who did it, says it was a rule, and writes down what it did", async () => {
    rule("r", { when: { on: "done" }, does: [{ do: "task", title: "Check it", to: PRIYA, days: 1 }, { do: "say", text: "Please look", to: PRIYA }, { do: "shelf" }] });
    task("t1", { title: "Launch page" });
    await move("t1", "done");
    expect(portal.calls).toEqual(["POST workspaces/ws/tasks", "COMMENT tasks/t1/comments"]);
    expect(portal.bodies).toEqual([{ title: "Check it: Launch page", via: "Team rule", assignee: "user:u_priya", due: "2027-03-02" }, { body: "@{user:u_priya} Team rule: Please look", via: "Team rule" }]);
    expect(did()).toEqual([["Added the task “Check it: Launch page” for Priya", "Wrote “Please look” on it and told Priya", "Put it on the team shelf"]]);
    expect(runs()[0]).toMatchObject({ rule: "r", state: "done", who: BEN, item: { key: "t1", title: "Launch page" }, words: "When a task is finished, add a task “Check it” for Priya, due the next day, write “Please look” on it and tell Priya, and put it on the team shelf" });
    expect(Object.values(portal.rooms.shelf ?? {})[0]?.value).toMatchObject({ key: "t1", via: "Team rule" });
    expect(toasts.value[0]?.text).toBe("Team rule for “Launch page”: added the task “Check it: Launch page” for Priya. Wrote “Please look” on it and told Priya. Put it on the team shelf");
  });
  it("waits until the task has come to rest, and runs only for where it is then", async () => {
    rule("a", { when: { on: "moved", column: REVIEW }, does: [{ do: "give", to: PRIYA }] });
    rule("b", { when: { on: "done" }, does: [{ do: "shelf" }] });
    task("t1");
    portal.tasks.t1 = { ...(portal.tasks.t1 as Task), column: "review" };
    heard(ev("task.moved", "t1", { from: "To do", to: "Review" }));
    await wait(1000);
    await move("t1", "done");
    expect(did()).toEqual([["Put it on the team shelf"]]);
  });
  it("runs for a task that is added, and for one that is given to somebody", async () => {
    rule("a", { when: { on: "added" }, does: [{ do: "say", text: "Who takes this?" }] });
    rule("g", { when: { on: "given", to: PRIYA }, does: [{ do: "move", column: REVIEW }] });
    task("t1", { createdAt: Date.now(), assignee: "user:u_priya" });
    heard(ev("task.created", "t1", { assignee: "user:u_priya" }));
    await settle();
    expect(did().flat().sort()).toEqual(["Moved it to Review", "Wrote “Who takes this?” on it"]);
    // Put back after it was deleted, it is not new; the task it adds itself has no second rule.
    task("t2", { createdAt: Date.now() - 5 * 864e5 });
    heard(ev("task.created", "t2"));
    await settle();
    expect(runs().filter((r) => r.item.key === "t2")).toEqual([]);
  });
  it("never writes in that person's own voice: their answer to somebody stays theirs to give", async () => {
    rule("r", { when: { on: "done" }, does: [{ do: "say", text: "Looks good." }] });
    task("t1");
    await move("t1", "done");
    expect(portal.bodies.map((b) => b.body)).toEqual(["Team rule: Looks good."]);
    const read = (body: string) => looksGoodNote({ id: "c", author: BEN, body, createdAt: 1 } satisfies HandoverComment);
    expect([read("Looks good."), read(String(portal.bodies[0]?.body))]).toEqual(["", undefined]);
  });
  it("tells nobody who has no access any more, and says so", async () => {
    rule("r", { when: { on: "done" }, does: [{ do: "say", text: "Please look", to: PRIYA }] });
    const say = async (id: string) => { task(id); await move(id, "done"); return [portal.bodies.at(-1)?.body, did()[0]?.[0], runs()[0]?.steps[0]?.ok]; };
    const told = ["@{user:u_priya} Team rule: Please look", "Wrote “Please look” on it and told Priya", true];
    portal.people = [BEN];
    expect(await say("t1")).toEqual(["Team rule: Please look", "Wrote “Please look” on it, and told nobody: Priya is no longer here", false]);
    // Whoever may only look is among the members, not among the board's people.
    portal.members = [{ userId: "u_priya", name: "Priya", role: "viewer" }];
    expect(await say("t2")).toEqual(told);
    portal.people = [BEN, PRIYA]; portal.members = [];
    expect(await say("t3")).toEqual(told);
  });
  it("leaves out what is so already, and says nothing when that is all", async () => {
    rule("r", { when: { on: "moved", column: REVIEW }, does: [{ do: "give", to: PRIYA }] });
    task("t1", { assignee: "user:u_priya" });
    await move("t1", "review");
    expect([runs(), toasts.value, portal.calls]).toEqual([[], [], []]);
  });
});

describe("when it does not", () => {
  const DONE: RuleWords = { when: { on: "done" }, does: [{ do: "shelf" }] };
  it("does not have the check of a task checked, and that one again", async () => {
    rule("r", { when: { on: "done" }, does: [{ do: "task", title: "Check it", to: "none" }] }); task("t1", { title: "Launch page" });
    await move("t1", "done");
    const [made] = Object.values(portal.tasks).filter((t) => t.title === "Check it: Launch page");
    await move(made?.id ?? "", "done");
    expect([Object.keys(portal.tasks).length, runs().length]).toEqual([2, 1]);
  });
  it("does nothing while it is off, for what was done before it was on, or for somebody who does not want it", async () => {
    rule("off", DONE, false); rule("later", DONE, true, Date.now() + 60_000);
    task("t1");
    await move("t1", "done");
    expect(runs()).toEqual([]);
    rule("on", DONE);
    portal.rooms.rules = { ...portal.rooms.rules, "off-u_ben": { value: { v: 1, off: true }, seq: 99, by: "u_ben", at: 0 } };
    await move("t1", "done");
    expect(runs()).toEqual([]);
  });
  it("does nothing for somebody who may only look, or in a place they are not in", async () => {
    rule("on", DONE); task("t1");
    contexts.value = tree("viewer");
    await move("t1", "done");
    contexts.value = tree();
    await move("t1", "done", { workspaceId: "other" });
    expect([runs(), portal.calls]).toEqual([[], []]);
  });
  it("never starts from what a rule did, or from what a teammate did", () => {
    const may = (o: object, detail: object = {}) => ruleMayStart(ev("task.moved", "t1", detail, o));
    expect([may({}), may({}, { via: "Team rule" }), may({ mine: false }), may({ action: "comment.created" }), may({ type: "portal.collab.ops" })]).toEqual([true, false, false, false, false]);
  });
  it("leaves what a teammate has done to the task since: that is theirs, and their Mini sees to it", async () => {
    rule("d", DONE); rule("g", { when: { on: "given" }, does: [{ do: "shelf" }] });
    // Ben moved it to Review and gave it to Zoe a while ago; Priya has finished it and given it on.
    task("t1", { column: "done", assignee: "user:u_priya" });
    heard(ev("task.moved", "t1", { from: "To do", to: "Review" })); heard(ev("task.assigned", "t1", { assignee: "user:u_zoe" }));
    await settle();
    expect(runs()).toEqual([]);
  });
  it("does not take a rule's own giving for this person's, from a Portal that does not say so", async () => {
    rule("m", { when: { on: "moved", column: REVIEW }, does: [{ do: "give", to: PRIYA }] }); rule("g", { when: { on: "given" }, does: [{ do: "say", text: "Yours now" }] });
    task("t1");
    await move("t1", "review");
    heard(ev("task.assigned", "t1", { assignee: "user:u_priya" }));
    await settle();
    expect(portal.calls).toEqual(["PATCH tasks/t1"]);
    // By hand it is somebody's.
    await wait(61_000); heard(ev("task.assigned", "t1", { assignee: "user:u_priya" })); await settle();
    expect(portal.calls).toEqual(["PATCH tasks/t1", "COMMENT tasks/t1/comments"]);
  });
  it("does not run for a new place in the same column", async () => {
    rule("on", DONE); task("t1", { column: "done" });
    heard(ev("task.moved", "t1", { from: "Done", to: "Done" }));
    await settle();
    expect(runs()).toEqual([]);
  });
});

describe("once", () => {
  const DONE: RuleWords = { when: { on: "done" }, does: [{ do: "task", title: "Check it", to: "none" }] };
  it("leaves it to the other computer of the same person that began first", async () => {
    rule("on", DONE); task("t1", { column: "done" });
    const same = ev("task.moved", "t1", { from: "To do", to: "Done" });
    heard(same); await settle();
    resetRulesForTests();
    heard(same); await settle();
    expect([runs().length, portal.calls.length]).toEqual([1, 1]);
  });
  it("does not do it again when the task goes back and forth, and does after a while", async () => {
    rule("on", DONE); task("t1");
    await move("t1", "done"); await move("t1", "todo"); await move("t1", "done");
    expect(runs()).toHaveLength(1);
    await wait(11 * 60_000);
    await move("t1", "todo"); await move("t1", "done");
    expect(runs()).toHaveLength(2);
  });
  it("rests after many at once, and says so one time", async () => {
    rule("on", { when: { on: "done" }, does: [{ do: "say", text: "Done" }] });
    for (let i = 0; i < 25; i++) { task(`t${i}`, { column: "done" }); heard(ev("task.moved", `t${i}`, { from: "To do", to: "Done" })); }
    await settle();
    expect(runs()).toHaveLength(20);
    expect(toasts.value.filter((t) => /resting for a minute/.test(t.text))).toHaveLength(1);
    expect(toasts.value.some((t) => t.text === "Your team’s rules did 20 things")).toBe(true);
  });
  it("counts those it is still asking about, and not those it did not begin", async () => {
    rule("on", { when: { on: "done" }, does: [{ do: "say", text: "Done" }] });
    const about = (key: string) => ({ item: { app: "dev.mini.teamboard", key, title: key }, words: key, now: null }), scope = activeTeamScope.value as never, r = { ...rulesOf(Object.entries(portal.rooms.rules ?? {}).map(([id, e]) => ({ id, ...e })))[0] } as never;
    const all = await Promise.all(Array.from({ length: 25 }, (_, i) => runRule(scope, r, `x${i}`, about(`t${i}`))));
    expect(all.filter(Boolean)).toHaveLength(20);
    await wait(61_000);
    await Promise.all(Array.from({ length: 19 }, () => runRule(scope, r, "same", about("same"), true)));
    expect(await runRule(scope, r, "other", about("other"))).toBe(true);
  });
});

describe("a run that was left half done", () => {
  const TWO: RuleWords = { when: { on: "done" }, does: [{ do: "task", title: "Check it", to: PRIYA }, { do: "say", text: "Please look" }] };
  const about = { item: { app: "dev.mini.teamboard", key: "t1", title: "Launch page" }, words: "Launch page", now: null }, scope = () => activeTeamScope.value as never;
  const go = (again = true) => { const [r] = rulesOf(Object.entries(portal.rooms.rules ?? {}).map(([id, e]) => ({ id, ...e }))); if (!r) throw new Error("no rule"); return runRule(scope(), r, "x", about, again); };
  /** As it was when Mini was closed, by Priya, `min` minutes ago. */
  const left = (o: Partial<Run>, min = 6) => { const [r] = runs(); if (!r) throw new Error("no run"); portal.rooms.ruleruns = { [r.id]: { value: runValue({ ...r, state: "doing", who: PRIYA, at: Date.now() - min * 60_000, ...o }), seq: ++portal.seq, by: "u_priya", at: Date.now() - min * 60_000 } }; };
  beforeEach(async () => { rule("r", TWO); task("t1", { title: "Launch page" }); await go(); });
  it("goes on where it stopped, and does nothing twice", async () => {
    const [first] = runs()[0]?.steps ?? [];
    left({ steps: first ? [first] : [], next: 1 });
    portal.calls = [];
    expect(await go()).toBe(true);
    expect(portal.calls).toEqual(["COMMENT tasks/t1/comments"]);
    expect(runs()[0]).toMatchObject({ state: "done", who: BEN });
    expect(did()).toEqual([["Added the task “Check it: Launch page” for Priya", "Wrote “Please look” on it"]]);
    expect(await go()).toBe(false);
  });
  it("finds the task it had added, though nothing says so", async () => {
    Object.assign(Object.values(portal.tasks).find((t) => t.title.startsWith("Check it")) as object, { createdAt: Date.now() - 6 * 60_000 + 500 });
    left({ steps: [] }); portal.calls = [];
    expect(await go()).toBe(true);
    expect(portal.calls).toEqual(["COMMENT tasks/t1/comments"]);
    expect(did()).toEqual([["Added the task “Check it: Launch page”", "Wrote “Please look” on it"]]);
  });
  it("is left alone while its Mini may still be at it, and when the rule says something else by now", async () => {
    left({ steps: [] }, 1); portal.calls = [];
    expect(await go()).toBe(false);
    // What this person did stays written down until it is known.
    await expect(go(false)).rejects.toThrow();
    left({ steps: [], words: "When a task is finished, put it on the team shelf" });
    expect(await go()).toBe(false);
    expect(portal.calls).toEqual([]);
  });
});

describe("what somebody says of a task's look", () => {
  const GOOD: RuleWords = { when: { on: "good" }, does: [{ do: "shelf" }] }, CHANGES: RuleWords = { when: { on: "changes" }, does: [{ do: "say", text: "Back to work" }] };
  const add = (id: string, body: string) => { portal.words.t1 = [...(portal.words.t1 ?? []), { id, body, createdAt: ++portal.seq }]; };
  const says = async (body: string, o: object = {}) => { const id = `c${++portal.seq}`; add(id, body); heard(ev("task.commented", "t1", { commentId: id, ...o })); await settle(); };
  beforeEach(() => { task("t1"); });
  it("starts a rule, from the board or the inbox, by the words both write", async () => {
    rule("g", GOOD); rule("c", CHANGES);
    await says("Looks good to me as far as I can tell"); await says("Shall we wait?");
    expect(runs()).toEqual([]);
    await says("Looks good. @{u_priya}");
    expect(did()).toEqual([["Put it on the team shelf"]]);
    await says("Not finished yet. @{u_priya}\nThe last page is empty.");
    expect(did()[0]).toEqual(["Wrote “Back to work” on it"]);
  });
  it("is found among other words, and is not a bot's, nor for a rule about another app", async () => {
    rule("g", GOOD); rule("n", { ...GOOD, when: { on: "good", app: { id: "dev.mini.notes", name: "Notes" } } });
    await says("Looks good.", { from: "bot:x" });
    expect(runs()).toEqual([]);
    add("first", "Looks good. @{u_priya}");
    heard(ev("task.commented", "t1", { commentId: "first" })); await says("Thanks for this!");
    expect(runs().map((r) => r.rule)).toEqual(["g"]);
  });
});

describe("when the Portal does not answer", () => {
  const DONE: RuleWords = { when: { on: "done" }, does: [{ do: "say", text: "Done" }] };
  it("looks again, once it does, and does it once", async () => {
    rule("on", DONE); task("t1"); portal.down = true;
    await move("t1", "done");
    expect(runs()).toEqual([]);
    portal.down = false; await wait(26_000);
    expect(did()).toEqual([["Wrote “Done” on it"]]);
    expect(localStorage.getItem(OWED_KEY)).toBeNull();
  });
  it("sees to what was done just before Mini was closed, when it opens again, for a day", async () => {
    rule("on", DONE); rule("g", { when: { on: "good" }, does: [{ do: "say", text: "Good" }] }); task("t1", { column: "done" }); task("t2", { column: "done" });
    const good = () => happened({ scope: activeTeamScope.value, appId: "dev.mini.notes", key: "n1", title: "Plan" } as never, { m: "good" });
    heard(ev("task.moved", "t1", { from: "To do", to: "Done" })); good();
    const kept = localStorage.getItem(OWED_KEY) ?? "";
    resetRulesForTests(); await wait(3600_000);
    expect(runs()).toEqual([]);
    resumeRules(); await settle();
    expect(did().flat().sort()).toEqual(["Wrote “Done” on it", "Wrote “Good” on it"]);
    expect(localStorage.getItem(OWED_KEY)).toBeNull();
    // Taken back before Mini was closed, or too long ago, it is left.
    good(); happened({ scope: activeTeamScope.value, appId: "dev.mini.notes", key: "n1", title: "Plan" } as never, null);
    expect(localStorage.getItem(OWED_KEY)).toBeNull();
    localStorage.setItem(OWED_KEY, kept.replaceAll("t1", "t2")); await wait(25 * 3600_000);
    resumeRules(); await settle();
    expect([runs().length, localStorage.getItem(OWED_KEY)]).toEqual([2, null]);
  });
  it("does not ask again when it was told no", async () => {
    rule("on", DONE); task("t1"); portal.refuse.GET = 403;
    await move("t1", "done");
    portal.refuse = {}; await wait(90_000);
    expect([runs(), localStorage.getItem(OWED_KEY)]).toEqual([[], null]);
  });
});

describe("when a step does not go through", () => {
  it("says why, still does the next one, and lists both", async () => {
    rule("r", { when: { on: "moved", column: REVIEW }, does: [{ do: "give", to: PRIYA }, { do: "say", text: "Look" }] });
    task("t1"); portal.refuse.PATCH = 403;
    await move("t1", "review");
    expect(did()).toEqual([["Not given to Priya: you may not do that here", "Wrote “Look” on it"]]);
    expect(runs()[0]?.steps.map((s) => s.ok)).toEqual([false, true]);
    portal.refuse = { PATCH: 409 }; task("t2");
    await move("t2", "review");
    expect(did()[0]?.[0]).toBe("Not given to Priya: This task waits for another one");
  });
});

describe("labels", () => {
  it("leaves a task with whoever a teammate gives it to between the look and the write", async () => {
    rule("g", { when: { on: "moved", column: REVIEW }, does: [{ do: "give", to: PRIYA }] }); task("t2");
    portal.before = () => { (portal.tasks.t2 as Task).assignee = "user:u_zoe"; };
    await move("t2", "review");
    expect([portal.tasks.t2?.assignee, did()[0]]).toEqual(["user:u_zoe", ["Not given to Priya: somebody else passed it on meanwhile"]]);
  });
  it("runs only for a task that has the label, and adds one beside those it has", async () => {
    rule("r", { when: { on: "moved", column: REVIEW, label: "Design" }, does: [{ do: "label", label: "Look" }] }); task("t1", { labels: ["web"] }); task("t2", { labels: ["design", "web"] });
    await move("t1", "review");
    expect(runs()).toEqual([]);
    await move("t2", "review");
    expect([portal.tasks.t2?.labels, did()]).toEqual([["design", "web", "Look"], [["Added the label Look"]]]);
    (portal.tasks.t2 as Task).labels = ["design", "look", "new"];
    const t = toasts.value.find((x) => x.action === "Undo"); t?.onAction?.(); await wait(200);
    expect(portal.tasks.t2?.labels).toEqual(["design", "new"]);
  });
  it("keeps the one a teammate adds at the same moment", async () => {
    rule("r", { when: { on: "moved", column: REVIEW }, does: [{ do: "label", label: "Look" }] }); task("t1", { labels: ["web"] });
    portal.before = () => { (portal.tasks.t1 as Task).labels = ["web", "urgent"]; };
    await move("t1", "review");
    expect([portal.tasks.t1?.labels, did()]).toEqual([["web", "urgent", "Look"], [["Added the label Look"]]]);
  });
});

describe("when a whole set of tasks is finished", () => {
  const LAUNCH = { id: "m1", name: "Launch" }, looks = () => Object.values(portal.rooms).flatMap((r) => Object.entries(r)).filter(([id]) => id.startsWith("look:"));
  it("runs with the last one, once for the same tasks, and is about the set", async () => {
    rule("r", { when: { on: "all", milestone: LAUNCH }, does: [{ do: "task", title: "Thank everybody for", to: "none" }] });
    for (const id of ["t1", "t2"]) task(id, { milestoneId: "m1" });
    task("t3");
    await move("t1", "done");
    expect(runs()).toEqual([]);
    await move("t2", "done");
    expect(did()).toEqual([["Added the task “Thank everybody for: Launch”"]]);
    expect(runs()[0]).toMatchObject({ item: { key: "t2" } });
    await move("t2", "todo");
    await wait(20 * 60_000);
    await move("t2", "done");
    expect(runs()).toHaveLength(1);
    // Another one in it is another set.
    task("t4", { milestoneId: "m1" });
    await move("t4", "done");
    expect(runs()).toHaveLength(2);
  });
  it("does nothing for a task outside it", async () => {
    rule("r", { when: { on: "all", label: "Design" }, does: [{ do: "look" }] });
    task("t1", { labels: ["Design"], column: "done" }); task("t2", { labels: ["Web"] });
    await move("t2", "done");
    expect(runs()).toEqual([]);
  });
  it("starts a look back that says a rule did, and takes it back while nobody has written", async () => {
    rule("r", { when: { on: "all", label: "Design" }, does: [{ do: "look" }] });
    task("t1", { labels: ["design"] });
    await move("t1", "done");
    expect(did()).toEqual([["Started a look back on “Design”"]]);
    const [[id, e] = []] = looks();
    expect(e?.value).toMatchObject({ about: "Design", via: "Team rule", name: "Ben" });
    expect(id).toBeTruthy();
    const [run] = runs();
    if (!run) throw new Error("no run");
    await undoRun(activeTeamScope.value as never, run);
    expect([looks(), runs()[0]?.state]).toEqual([[], "undone"]);
  });
  it("starts none while three are open, and says so", async () => {
    rule("r", { when: { on: "done" }, does: [{ do: "look" }] });
    for (const id of ["t1", "t2", "t3", "t4"]) { task(id); await move(id, "done"); }
    expect(did().flat().filter((w) => w.startsWith("Started"))).toHaveLength(3);
    expect(did().flat().find((w) => w.startsWith("No look back was started: "))).toBeTruthy();
  });
});

describe("a day for a task", () => {
  it("is given to one that has none, and taken away again while it is still that day", async () => {
    rule("r", { when: { on: "moved", column: REVIEW }, does: [{ do: "due", days: 2 }] });
    task("t1"); task("t2", { due: "2027-03-20" }); task("t3");
    for (const id of ["t1", "t2", "t3"]) await move(id, "review");
    expect(did()).toHaveLength(2);
    expect([portal.tasks.t1?.due, portal.tasks.t2?.due]).toEqual(["2027-03-03", "2027-03-20"]);
    (portal.tasks.t3 as Task).due = "2027-03-09";
    for (const r of runs()) await undoRun(activeTeamScope.value as never, r);
    expect([portal.tasks.t1?.due, portal.tasks.t3?.due]).toEqual([null, "2027-03-09"]);
  });
  it("is said to be taken back already when this person's other window was first, not to be somebody's change", async () => {
    rule("r", { when: { on: "moved", column: REVIEW }, does: [{ do: "due", days: 2 }] });
    task("t1"); await move("t1", "review");
    const [run] = runs();
    if (!run) throw new Error("no run");
    expect(await undoRun(activeTeamScope.value as never, run)).toBe("What the rule did is taken back");
    expect(await undoRun(activeTeamScope.value as never, run)).toBe("It is taken back already");
    expect(runs()[0]?.state).toBe("undone");
  });
});

describe("a task nothing happens to", () => {
  const STILL = (does: RuleWords["does"], days = 3): RuleWords => ({ when: { on: "still", column: { id: "review", name: "Review" }, days }, does }), ASK = STILL([{ do: "say", text: "Is anything in the way?" }]);
  const look = async () => { await lookForLate(); await wait(1200); }, at = (day: string) => vi.setSystemTime(new Date(`${day}T09:00:00`)), ms = (day: string) => new Date(`${day}T08:00:00`).getTime();
  const old = ms("2027-02-20"), mine = (id: string, day: string, o: Partial<Task> = {}) => task(id, { column: "review", assignee: "user:u_ben", updatedAt: ms(day), ...o });
  it("is seen to once by the Mini of whoever has it, in that column only", async () => {
    rule("r", ASK, true, old); mine("t1", "2027-02-26"); mine("fresh", "2027-02-27"); mine("elsewhere", "2027-02-26", { column: "todo" }); mine("priyas", "2027-02-26", { assignee: "user:u_priya" });
    await look(); await look();
    expect(portal.calls).toEqual(["COMMENT tasks/t1/comments"]);
    expect(runs()[0]).toMatchObject({ day: "still", since: ms("2027-02-26"), who: { id: "u_ben" }, item: { title: "Task t1" } });
    // The rule's own comment is nothing that happened: days later it does not ask again.
    at("2027-03-05"); await look();
    expect(portal.calls.filter((c) => c.includes("t1/"))).toHaveLength(1);
  });
  it("starts the days again when somebody writes on it or changes it", async () => {
    rule("r", ASK, true, old); mine("t1", "2027-02-20", { commentCount: 1 }); portal.words.t1 = [{ createdAt: ms("2027-02-27") }]; mine("t2", "2027-02-25", { commentCount: 1 }); portal.words.t2 = [{ createdAt: ms("2027-02-28"), via: "Team rule" }];
    await look();
    expect(portal.calls).toEqual(["COMMENT tasks/t2/comments"]);
    at("2027-03-02"); await look();
    expect(portal.calls).toEqual(["COMMENT tasks/t2/comments", "COMMENT tasks/t1/comments"]);
    (portal.tasks.t2 as Task).updatedAt = ms("2027-03-03"); at("2027-03-05"); await look();
    expect(portal.calls).toHaveLength(2);
    at("2027-03-06"); await look();
    expect(portal.calls[2]).toBe("COMMENT tasks/t2/comments");
  });
  it("goes by what people did, not by what a rule changed", async () => {
    rule("r", STILL([{ do: "label", label: "Stuck" }]), true, old); rule("week", STILL([{ do: "say", text: "A week now" }], 7), true, old); mine("t1", "2027-02-26");
    await look();
    expect(portal.tasks.t1?.labels).toEqual(["Stuck"]);
    at("2027-03-04"); await look();
    expect(portal.calls).toEqual(["PATCH tasks/t1"]);
    at("2027-03-06"); await look(); await look();
    expect(portal.calls).toEqual(["PATCH tasks/t1", "COMMENT tasks/t1/comments"]);
  });
  it("leaves what stood still before the rule, for weeks, or has another label, and a task a rule before it moved away", async () => {
    rule("new", ASK, true, new Date("2027-03-01T08:30:00").getTime()); mine("t1", "2027-02-26"); await look();
    rule("weeks", { ...ASK, does: [{ do: "say", text: "Weeks" }] }, true, 0); mine("old", "2027-02-10");
    rule("label", { when: { ...ASK.when, label: "Client" } as RuleWords["when"], does: [{ do: "say", text: "Labelled" }] }, true, old);
    portal.tasks.t1 = { ...(portal.tasks.t1 as Task), updatedAt: ms("2027-02-20") - 864e5 };
    await look();
    expect(portal.calls).toEqual([]);
    rule("a", STILL([{ do: "move", column: { id: "todo", name: "To do" } }]), true, old); mine("t2", "2027-02-26"); delete portal.rooms.rules?.["rule-weeks"]; forgetRules();
    await look(); await look();
    expect(portal.calls).toEqual(["PATCH tasks/t2"]);
  });
  it("does nothing for somebody who may only look", async () => {
    rule("r", ASK, true, old); mine("t1", "2027-02-26"); contexts.value = tree("viewer"); await look();
    expect(portal.calls).toEqual([]);
  });
});

describe("a task nobody takes", () => {
  const FREE = (does: RuleWords["does"]): RuleWords => ({ when: { on: "free", column: { id: "todo", name: "To do" }, days: 3 }, does }), ms = (day: string) => new Date(`${day}T08:00:00`).getTime(), old = ms("2027-02-20");
  const look = async () => { await lookForFree(); await wait(1200); };
  it("is seen to once, in the first Mini that is open, whatever is said about it", async () => {
    rule("r", FREE([{ do: "say", text: "Who can take this?" }]), true, old); task("t1", { updatedAt: ms("2027-02-26"), commentCount: 1 }); portal.words.t1 = [{ createdAt: ms("2027-02-28") }];
    task("bens", { updatedAt: ms("2027-02-26"), assignee: "user:u_ben" }); task("fresh", { updatedAt: ms("2027-02-27") }); task("review", { updatedAt: ms("2027-02-26"), column: "review" });
    await look(); await look();
    expect(portal.calls).toEqual(["COMMENT tasks/t1/comments"]);
    expect(runs()[0]).toMatchObject({ day: "free", since: ms("2027-02-26"), who: { id: "u_ben" } });
  });
  it("is given to somebody by one rule only, and can be taken back", async () => {
    rule("r", FREE([{ do: "give", to: PRIYA }]), true, old); rule("s", FREE([{ do: "give", to: BEN }]), true, old); task("t1", { updatedAt: ms("2027-02-26") });
    await look(); await look();
    expect(portal.calls).toEqual(["PATCH tasks/t1"]);
    expect(portal.tasks.t1?.assignee).toMatch(/^user:/);
    await undoRun(activeTeamScope.value as never, runs()[0] as never);
    expect(portal.tasks.t1?.assignee).toBeNull();
    // Somebody wanted it so: the days start again.
    await look();
    expect(portal.calls).toHaveLength(2);
  });
  it("is left alone by a Mini whose person may only look, or wants no rules", async () => {
    rule("r", FREE([{ do: "say", text: "Who?" }]), true, old); task("t1", { updatedAt: ms("2027-02-26") });
    contexts.value = tree("viewer"); await look();
    contexts.value = tree(); if (portal.rooms.rules) portal.rooms.rules["off-u_ben"] = { value: { v: 1, off: true }, seq: ++portal.seq, by: "u_ben", at: 1 }; forgetRules(); await look();
    expect(portal.calls).toEqual([]);
  });
});

describe("a task that is late", () => {
  const LATE: RuleWords = { when: { on: "late" }, does: [{ do: "say", text: "What does it need?", to: PRIYA }] };
  const look = async () => { await lookForLate(); await wait(1200); };
  const before = new Date("2027-02-20T09:00:00").getTime();
  it("is seen to once by the Mini of whoever has it, and again for another day", async () => {
    rule("r", LATE, true, before); task("t1", { due: "2027-02-28", assignee: "user:u_ben" }); task("priyas", { due: "2027-02-28", assignee: "user:u_priya" }); task("nobodys", { due: "2027-02-28" }); task("today", { due: "2027-03-01", assignee: "user:u_ben" });
    await look(); await look();
    expect(portal.calls).toEqual(["COMMENT tasks/t1/comments"]);
    expect(runs()[0]).toMatchObject({ day: "late", who: { id: "u_ben" }, item: { title: "Task t1" } });
    // Undone or not, that day is seen to. A new day is another one.
    vi.setSystemTime(new Date("2027-03-04T09:00:00")); (portal.tasks.t1 as Task).due = "2027-03-03";
    await look();
    expect(portal.calls.filter((c) => c.includes("t1/"))).toHaveLength(2);
  });
  it("is not even read when it has not the label, or has already all that the rule gives", async () => {
    rule("a", { ...LATE, when: { on: "late", label: "Client" } }, true, before); rule("b", { when: { on: "late" }, does: [{ do: "label", label: "Late" }] }, true, before);
    task("t1", { due: "2027-02-28", assignee: "user:u_ben", labels: ["late"] }); reads.length = 0;
    await look();
    expect(reads).toEqual([]);
    task("t1", { due: "2027-02-28", assignee: "user:u_ben", labels: ["client", "late"] });
    await look();
    expect(did()).toEqual([["Wrote “What does it need?” on it and told Priya"]]);
  });
  it("is seen to the day before it is due too, and once it is late by the other rule", async () => {
    rule("s", { when: { on: "soon" }, does: [{ do: "say", text: "Is anything in the way?" }] }, true, before); rule("r", LATE, true, before);
    task("t1", { due: "2027-03-02", assignee: "user:u_ben" }); task("far", { due: "2027-03-04", assignee: "user:u_ben" });
    await look(); await look();
    expect(runs().map((r) => [r.day, r.item.title])).toEqual([["soon", "Task t1"]]);
    vi.setSystemTime(new Date("2027-03-02T09:00:00")); await look();
    expect(runs()).toHaveLength(1);
    vi.setSystemTime(new Date("2027-03-03T09:00:00")); await look();
    expect(runs().map((r) => `${r.day} ${r.item.title}`).sort()).toEqual(["late Task t1", "soon Task far", "soon Task t1"]);
  });
  it("leaves what was late before the rule, for weeks, or has another label", async () => {
    rule("new", LATE, true, new Date("2027-03-01T08:00:00").getTime()); task("t1", { due: "2027-02-28", assignee: "user:u_ben" });
    await look();
    rule("r", { ...LATE, when: { on: "late", label: "Design" } }, true, 0); task("old", { due: "2027-02-10", labels: ["Design"], assignee: "user:u_ben" });
    await look();
    expect(portal.calls).toEqual([]);
    (portal.tasks.t1 as Task).labels = ["design"];
    await look();
    expect(portal.calls).toEqual(["COMMENT tasks/t1/comments"]);
  });
  it("does nothing for somebody who may only look, or who wants no rules", async () => {
    rule("r", LATE, true, before); task("t1", { due: "2027-02-28", assignee: "user:u_ben" });
    contexts.value = tree("viewer"); await look();
    contexts.value = tree(); if (portal.rooms.rules) portal.rooms.rules["off-u_ben"] = { value: { v: 1, off: true }, seq: ++portal.seq, by: "u_ben", at: 1 }; forgetRules();
    await look();
    expect(portal.calls).toEqual([]);
  });
  it("takes many a few at a time", async () => {
    rule("r", LATE, true, before);
    for (let i = 0; i < 14; i++) task(`t${i}`, { due: "2027-02-28", assignee: "user:u_ben" });
    await look();
    expect(portal.calls).toHaveLength(10);
    await wait(61_000); await look();
    expect(portal.calls).toHaveLength(14);
  });
});

describe("a day that comes", () => {
  // It is Monday, 1 March 2027.
  const PLAN: RuleWords = { when: { on: "time", each: "week", day: 1 }, does: [{ do: "task", title: "Plan the week", to: PRIYA, days: 0 }] };
  const look = async () => { await lookForDays(); await wait(1200); };
  const at = (day: string) => vi.setSystemTime(new Date(`${day}T09:00:00`)), before = new Date("2027-02-26T09:00:00").getTime();
  const elsewhere = () => localStorage.removeItem("mini.rules.day");
  it("is seen to once, by the first Mini that is open, and again when it comes again", async () => {
    rule("r", PLAN, true, before);
    await look(); await look(); elsewhere(); await look();
    expect(portal.bodies).toEqual([{ title: "Plan the week: Mar 1", via: "Team rule", assignee: "user:u_priya", due: "2027-03-01" }]);
    expect(runs()[0]).toMatchObject({ day: "time", who: BEN, item: { title: "Monday, March 1" }, words: "Every Monday, add a task “Plan the week” for Priya, due the same day" });
    expect(toasts.value[0]?.text).toBe("Team rule: added the task “Plan the week: Mar 1” for Priya");
    for (const d of ["2027-03-02", "2027-03-05", "2027-03-08"]) { at(d); await look(); }
    expect(portal.bodies.map((b) => b.title)).toEqual(["Plan the week: Mar 1", "Plan the week: Mar 8"]);
  });
  it("is seen to on Tuesday when nobody was there on Monday, and not by Friday", async () => {
    rule("r", PLAN, true, before);
    at("2027-03-02"); await look();
    expect(portal.bodies.map((b) => b.title)).toEqual(["Plan the week: Mar 1"]);
    at("2027-03-12"); await look();
    expect(portal.bodies).toHaveLength(1);
  });
  it("does not start on the day the rule is written, nor after a teammate's Mini did it", async () => {
    rule("new", PLAN, true, new Date("2027-03-01T08:00:00").getTime());
    await look();
    expect(portal.bodies).toEqual([]);
    at("2027-03-08"); await look();
    const theirs = runs()[0];
    expect(theirs).toBeDefined(); elsewhere();
    await look();
    expect(portal.bodies).toHaveLength(1);
  });
  it("does not start where that day has yet to begin for whoever wrote it, but a teammate's Mini is already there", async () => {
    // Priya writes it on Sunday evening, her time. Here it is Monday already.
    rule("r", PLAN, true, before);
    const e = portal.rooms.rules?.[ruleId("r")];
    if (!e) throw new Error("no rule");
    e.value = { ...(e.value as object), ...firstFrom(PLAN.when, "2027-03-01") }; forgetRules();
    await look();
    expect(portal.bodies).toEqual([]);
    at("2027-03-08"); await look();
    expect(portal.bodies.map((b) => b.title)).toEqual(["Plan the week: Mar 8"]);
  });
  it("starts a look back on the time behind the team", async () => {
    rule("r", { when: { on: "time", each: "week", day: 1 }, does: [{ do: "look" }] }, true, before);
    await look();
    const { open } = looksOf(Object.entries(portal.rooms.asked ?? {}).map(([id, e]) => ({ id, ...e })), Date.now());
    expect(open.map((l) => l.look.about)).toEqual(["The week to Mar 1"]);
  });
  it("asks everybody a question that says a rule did, and takes it back until somebody has answered", async () => {
    const polls = () => pollsOf(Object.entries(portal.rooms.asked ?? {}).map(([id, e]) => ({ id, ...e })), Date.now()).open;
    rule("r", { when: { on: "time", each: "week", day: 1 }, does: [{ do: "ask", text: "How did this week go?", answers: ["Well", "So so"], days: 2 }] }, true, before);
    await look();
    expect(did()).toEqual([["Asked everybody “How did this week go?”"]]);
    const [asked] = polls();
    expect(asked?.poll).toMatchObject({ by: "u_ben", via: "Team rule", question: { text: "How did this week go?", answers: ["Well", "So so"], several: false }, until: expect.any(Number) });
    expect((asked?.poll.until ?? 0) - (asked?.poll.asked ?? 0)).toBeLessThanOrEqual(2 * 864e5);
    const [run] = runs();
    if (!run || !asked) throw new Error("no run");
    const pick = pollPickId(asked.poll, "u_priya"), room = portal.rooms.asked ?? {};
    room[pick] = { value: pollPickValue(asked.poll, [0]), seq: ++portal.seq, by: "u_priya", at: Date.now() };
    expect(await undoRun(activeTeamScope.value as never, run)).toBe("Nothing was taken back: somebody has changed it since");
    delete room[pick];
    expect(await undoRun(activeTeamScope.value as never, run)).toBe("What the rule did is taken back");
    expect(polls()).toEqual([]);
  });
  it("ends a question before it asks the next one", async () => {
    rule("r", { when: { on: "time", each: "workday" }, does: [{ do: "ask", text: "What is in your way?", answers: ["Nothing", "Something"], days: 7 }] }, true, before);
    await look();
    const { open } = pollsOf(Object.entries(portal.rooms.asked ?? {}).map(([id, e]) => ({ id, ...e })), Date.now());
    expect(open.map((c) => c.poll.until)).toEqual([new Date("2027-03-02T00:00").getTime()]);
  });
  it("does nothing for somebody who may only look or wants no rules, and looks again after the Portal was away", async () => {
    rule("r", PLAN, true, before);
    contexts.value = tree("viewer"); await look();
    contexts.value = tree(); portal.down = true; await look(); portal.down = false;
    if (portal.rooms.rules) portal.rooms.rules["off-u_ben"] = { value: { v: 1, off: true }, seq: ++portal.seq, by: "u_ben", at: 1 }; forgetRules();
    await look();
    expect(portal.bodies).toEqual([]);
    delete portal.rooms.rules?.["off-u_ben"]; forgetRules(); elsewhere(); portal.down = true; await look(); portal.down = false; await look();
    expect(portal.bodies).toHaveLength(1);
  });
  it("can be taken back", async () => {
    rule("r", PLAN, true, before);
    await look();
    const [run] = runs();
    expect(run && await undoRun(activeTeamScope.value as never, run)).toBe("What the rule did is taken back");
    expect(portal.tasks).toEqual({});
  });
});

describe("somebody who joins", () => {
  const JOINED: RuleWords = { when: { on: "joined" }, does: [{ do: "task", title: "Read how we work", to: "who", days: 2 }] };
  const crew = (...names: string[]) => { portal.members = names.map((n) => ({ userId: `u_${n.toLowerCase()}`, name: n, role: n === "Vera" ? "viewer" : "member" })); };
  const look = async () => { const p = lookForJoined(); await wait(1200); await p; };
  const made = () => portal.bodies.map((b) => [b.title, b.assignee]);

  it("learns who is there first, then gets each new person their first task, once", async () => {
    crew("Ben", "Priya"); rule("r", JOINED, true, 5);
    await look();
    expect(portal.bodies).toEqual([]);
    crew("Ben", "Priya", "Zoe"); await look(); await look();
    expect(portal.bodies).toEqual([{ title: "Read how we work: Zoe", notes: "Zoe joined.", via: "Team rule", assignee: "user:u_zoe", due: "2027-03-03" }]);
    expect(did()).toEqual([["Added the task “Read how we work: Zoe” for Zoe"]]);
    expect(runs()[0]).toMatchObject({ day: "joined", who: BEN, item: { app: "core", key: "member:u_zoe", title: "Zoe" }, words: "When somebody joins, add a task “Read how we work” for whoever joined, due 2 days later" });
    // Another Mini that sees them later finds it done; somebody who leaves and comes back in these weeks is not new.
    crew("Ben", "Priya"); await look(); crew("Ben", "Priya", "Zoe"); await look();
    expect(made()).toHaveLength(1);
  });
  it("leaves alone who came before the rule was set or changed, whoever may only look, and what it cannot tell any more", async () => {
    crew("Ben"); rule("r", JOINED, true, 5); await look();
    crew("Ben", "Zoe"); rule("r", JOINED, true, 6); await look();
    expect(made()).toEqual([]);
    crew("Ben", "Zoe", "Vera"); await look();
    expect(made()).toEqual([]);
    await wait(40 * 864e5); crew("Ben", "Zoe", "Max"); await look();
    expect(made()).toEqual([]);
    crew("Ben", "Zoe", "Max", "Ida"); await look();
    expect(made()).toEqual([["Read how we work: Ida", "user:u_ida"]]);
  });
  it("sees to a whole class over a few looks, and to somebody again when the Portal did not answer", async () => {
    crew("Ben"); rule("r", JOINED, true, 5); await look();
    crew("Ben", ...Array.from({ length: 13 }, (_, i) => `P${i}`));
    const p = lookForJoined(); await wait(3000); await p;
    expect(made()).toHaveLength(10);
    await wait(65_000);
    expect(new Set(made().map(([t]) => t)).size).toBe(13);
    crew("Ben", "Zoe"); portal.down = true; await look(); portal.down = false; await look();
    expect(made()).toHaveLength(14);
  });
  it("does nothing for somebody who may only look, or wants no rules", async () => {
    crew("Ben"); rule("r", JOINED, true, 5); await look();
    crew("Ben", "Zoe"); contexts.value = tree("viewer"); await look(); contexts.value = tree();
    portal.rooms.rules = { ...portal.rooms.rules, "off-u_ben": { value: { v: 1, off: true }, seq: ++portal.seq, by: "u_ben", at: Date.now() } }; forgetRules(); await look();
    expect(runs()).toEqual([]);
  });
  it("is about who was added to the place itself: the rest of the workspace is not new in a project that has lost its only other person", async () => {
    crew("Ben", "Priya", "Zoe"); portal.inProject = portal.members.slice(0, 2); rule("r", JOINED, true, 5);
    const at = { ...(activeTeamScope.value as object), kind: "project", projectId: "acc/p1", key: "acc|org|p1" } as never;
    const inIt = async () => { const p = lookForJoined(at); await wait(1200); await p; };
    await inIt(); portal.inProject = portal.members.slice(0, 1); await inIt();
    expect(made()).toEqual([]);
    portal.inProject = [...portal.inProject, portal.members[2] ?? {}]; await inIt();
    expect(made()).toEqual([["Read how we work: Zoe", "user:u_zoe"]]);
  });
  it("is heard from who is in a place, and from such a rule, and looks a moment later", async () => {
    const heardOf = (id: string, value: object) => ({ type: "portal.collab.ops", account: "acc", orgId: "org", scope: { kind: "workspace", workspaceId: "acc/ws", projectId: null }, target: { kind: "collab", id: "core/rules" }, data: { head: 9, ops: [{ op: "set", id, value, seq: 9, by: "u_ben", at: 1 }] } }) as never;
    const members = { type: "portal.invalidate", account: "acc", orgId: "org", scopes: ["members"] } as never;
    expect([members, { type: "portal.invalidate", account: "acc", scopes: ["tasks"] } as never, heardOf("rule-1", { when: { on: "joined" } }), heardOf("rule-1", { when: { on: "done" } }), ev("task.moved", "t1")].map(mayJoin)).toEqual([true, false, true, false, false]);
    crew("Ben"); rule("r", JOINED, true, 5);
    joinHeard(heardOf("rule-1", { when: { on: "joined" } })); await wait(JOIN_SETTLE_MS + 11_000);
    crew("Ben", "Zoe"); joinHeard(members); joinHeard({ ...(members as object), workspaceIds: ["ws2"], projectIds: [] } as never); joinHeard(members); await wait(JOIN_SETTLE_MS - 1000);
    expect(made()).toEqual([]);
    await wait(13_000);
    expect(made()).toEqual([["Read how we work: Zoe", "user:u_zoe"]]);
  });
});

describe("a row that is written in a table", () => {
  const T = "orders1", ORDERS = { id: T, name: "Orders" }, STATUS = { id: "c3", name: "Status" };
  const ANY: RuleWords = { when: { on: "row", table: ORDERS }, does: [{ do: "task", title: "Pack it", to: "who" }] };
  const PAID: RuleWords = { when: { on: "row", table: ORDERS, where: { ...STATUS, is: "Paid" } }, does: [{ do: "task", title: "Pack it", to: "none" }] };
  const put = (room: string, id: string, value: unknown, by: string, at: number) => { portal.rooms[room] = { ...portal.rooms[room], [id]: { value, seq: ++portal.seq, by, at } }; };
  const row = (id: string, cells: Record<string, string>, by = "u_ben", at = Date.now()) => put(`table-${T}`, `r:${id}`, { o: 1, ...cells }, by, at);
  const look = async () => { const p = lookForRows(); await wait(1200); await p; };
  const made = () => portal.bodies.map((b) => [b.title, b.assignee]);
  beforeEach(() => {
    portal.people = [BEN, PRIYA];
    put("tables", `t:${T}`, { name: "Orders", columns: [{ id: "c1", name: "Customer" }, { id: "c2", name: "Item" }, STATUS] }, "u_priya", Date.now());
  });

  it("learns which rows are there first, then sees to each new one a minute after it was written, once", async () => {
    row("aaaa", { c1: "Ada" }); rule("r", ANY, true, 5); await look();
    await wait(1000); row("bbbb", { c1: "Lin", c2: "A blue  lamp" }); await look();
    expect(made()).toEqual([]);
    await wait(ROW_REST_MS); await look();
    expect(portal.bodies).toEqual([{ title: "Pack it: Lin, A blue lamp", notes: expect.stringMatching(/^A row in Orders: \S+\nCustomer: Lin\nItem: A blue lamp$/), via: "Team rule", assignee: "user:u_ben" }]);
    expect(runs()[0]).toMatchObject({ day: "row", who: BEN, item: { app: "dev.mini.tables", key: T, title: "Lin, A blue lamp" }, words: "When a row is added to Orders, add a task “Pack it” for whoever wrote it" });
    // Changing it later, or an older one, makes neither new. An empty one is not written yet.
    row("bbbb", { c1: "Lin", c2: "Two lamps" }); row("aaaa", { c1: "Ada B" }); row("cccc", { c1: " " }); await wait(200_000); await look();
    expect(made()).toHaveLength(1);
  });
  it("leaves a teammate's row to their own Mini for a while, and does not do what another Mini did", async () => {
    rule("r", ANY, true, 5); await look();
    row("bbbb", { c1: "Lin" }, "u_priya"); await wait(ROW_REST_MS + 1000); await look();
    expect(made()).toEqual([]);
    await wait(ROW_OTHERS_MS); expect(made()).toEqual([["Pack it: Lin", "user:u_priya"]]);
    localStorage.setItem(ROWS_KEY, (localStorage.getItem(ROWS_KEY) ?? "").replace("bbbb", "")); await look(); await wait(200_000);
    expect(made()).toHaveLength(1);
  });
  it("runs only for a row that says so, however it is written, and when it says so later", async () => {
    row("aaaa", { c1: "Ada", c3: "Open" }); row("bbbb", { c1: "Bo", c3: "Paid" }); rule("r", PAID, true, 5); await look();
    row("cccc", { c1: "Cy", c3: "Unpaid" }); row("aaaa", { c1: "Ada", c3: " paid" }); await wait(ROW_REST_MS + 1000); await look();
    expect(made()).toEqual([["Pack it: Ada, paid", undefined]]);
    expect(runs()[0]?.words).toBe("When a row in Orders says “Paid” under Status, add a task “Pack it”");
  });
  it("takes many rows of one moment as brought in, and sees to a busy table over a few looks", async () => {
    rule("r", ANY, true, 5); await look();
    for (let i = 0; i < 11; i++) row(`imp${i}x`, { c1: `I${i}` });
    await wait(ROW_REST_MS + 1000); await look();
    expect(made()).toEqual([]);
    for (let i = 0; i < 13; i++) { row(`own${i}x`, { c1: `O${i}` }); await wait(2000); }
    await wait(ROW_REST_MS); const p = lookForRows(); await wait(3000); await p;
    expect(made()).toHaveLength(10);
    await wait(130_000);
    expect(new Set(made().map(([t]) => t)).size).toBe(13);
  });
  it("leaves alone what was written before the rule was set or changed, or while rules were off, and a table that is gone", async () => {
    rule("r", ANY, true, 5); await look();
    row("bbbb", { c1: "Lin" }); await wait(1000); rule("r", ANY, true, Date.now()); await wait(ROW_REST_MS); await look();
    expect(made()).toEqual([]);
    put("rules", "off-u_priya", { v: 1, off: true }, "u_priya", Date.now()); forgetRules();
    row("cccc", { c1: "Cy" }, "u_priya"); await wait(300_000); await look();
    expect(made()).toEqual([]);
    row("dddd", { c1: "Di" }); rowsAnew(activeTeamScope.value as never); await wait(200_000);
    expect(made()).toEqual([]);
    put("tables", `t:${T}`, { name: "Orders", columns: [{ id: "c1", name: "Customer" }] }, "u_priya", Date.now()); rule("r", PAID, true, Date.now()); await look();
    row("ffff", { c1: "Flo", c3: "Paid" }); await wait(ROW_REST_MS + 1000); await look();
    expect(made()).toEqual([]);
    portal.rooms.tables = {}; row("eeee", { c1: "Ed" }); await wait(ROW_REST_MS + 1000); await look();
    expect(runs()).toEqual([]);
  });
  it("is found by name in another place", () => {
    const there = { columns: [], done: null, people: [], tables: [{ id: "elsewhere", name: "orders", columns: [{ id: "c9", name: "status" }] }] };
    expect(fitHere(PAID, there, [], "workspace").words?.when).toEqual({ on: "row", table: { id: "elsewhere", name: "orders" }, where: { id: "c9", name: "status", is: "Paid" } });
    expect(fitHere(ANY, { ...there, tables: [] }, [], "workspace")).toMatchObject({ why: "There is no table Orders here." });
  });
  it("does nothing for a row of somebody who may no longer change things here", async () => {
    portal.people = [BEN]; rule("r", ANY, true, 5); await look();
    row("bbbb", { c1: "Lin" }, "u_priya"); await wait(300_000); await look();
    expect(runs()).toEqual([]);
    portal.people = [BEN, PRIYA]; row("cccc", { c1: "Cy" }, "u_priya"); await wait(300_000); await look();
    expect(made()).toEqual([["Pack it: Cy", "user:u_priya"]]);
  });
  it("does nothing for somebody who may only look, and tries again when the Portal did not answer", async () => {
    rule("r", ANY, true, 5); await look(); row("bbbb", { c1: "Lin" }); await wait(ROW_REST_MS + 1000);
    contexts.value = tree("viewer"); await look(); contexts.value = tree();
    expect(made()).toEqual([]);
    portal.down = true; await look(); portal.down = false; await look();
    expect(made()).toEqual([["Pack it: Lin", "user:u_ben"]]);
  });
  it("is heard from a table a rule waits for, and from such a rule", async () => {
    const heardOf = (target: string, ops: object[] = []) => ({ type: "portal.collab.ops", account: "acc", orgId: "org", scope: { kind: "workspace", workspaceId: "acc/ws", projectId: null }, target: { kind: "collab", id: target }, data: { head: 9, ops } }) as never;
    const set = heardOf("core/rules", [{ op: "set", id: "rule-1", value: { when: { on: "row" } }, seq: 9, by: "u_priya", at: 1 }]), wrote = heardOf(`dev.mini.tables/table-${T}`);
    expect([set, wrote, heardOf("core/rules", [{ op: "set", id: "rule-1", value: { when: { on: "done" } }, seq: 9, by: "u_priya", at: 1 }])].map(mayRow)).toEqual([true, false, false]);
    rule("r", ANY, true, 5); rowsHeard(set); await wait(6000);
    expect([wrote, heardOf("dev.mini.tables/table-other1"), heardOf(`dev.mini.notes/table-${T}`)].map(mayRow)).toEqual([true, false, false]);
    row("bbbb", { c1: "Lin" }); rowsHeard(wrote); await wait(ROW_REST_MS + 3000);
    expect(made()).toEqual([["Pack it: Lin", "user:u_ben"]]);
    // A row from a phone while this computer slept: no word of it came, only that some may be missing.
    const back = (account: string) => ({ type: "portal.resync", account }) as never;
    row("cccc", { c1: "Cy" }, "u_priya"); await wait(200_000); rowsHeard(back("other")); await wait(6000);
    expect(made()).toHaveLength(1);
    rowsHeard(back("acc")); await wait(6000);
    expect(made()).toEqual([["Pack it: Lin", "user:u_ben"], ["Pack it: Cy", "user:u_priya"]]);
    expect(mayRow(back("acc"))).toBe(true);
    localStorage.removeItem(ROWS_KEY);
    expect(mayRow(back("acc"))).toBe(false);
  });
});

describe("a goal that is reached and a poll that closes", () => {
  const DAY = 864e5, SETTLE = END_SETTLE_MS + 1000;
  const put = (room: string, id: string, value: unknown, by: string, at = Date.now()) => { portal.rooms[room] = { ...portal.rooms[room], [id]: { value, seq: ++portal.seq, by, at } }; };
  const goal = (id: string, title: string, reached?: number, by = "u_priya") => put("goals", goalId(id), goalValue({ title, tasks: [], milestones: [], shelf: [], pos: 1, ...(reached ? { reached } : {}) }), by);
  const Q = { text: "Where do we meet?", answers: ["Here", "At the lake"], several: false };
  const poll = (o: { asked?: number; until?: number; closed?: { people: number }; via?: string } = {}, by = "u_priya", id = "p1") => put("asked", pollKey(id, by), pollValue({ question: Q, byName: "Priya", asked: Date.now(), ...o }), by);
  const polls = () => pollsOf(Object.entries(portal.rooms.asked ?? {}).map(([id, e]) => ({ id, ...e })), Date.now());
  const pick = (who: string, n: number, id = "p1") => { const e = Object.entries(portal.rooms.asked ?? {}).find(([k]) => k.startsWith(`poll:${id}:`)); const p = e && parsePoll({ id: e[0], ...e[1] }); if (!p) throw new Error("no poll"); put("asked", pollPickId(p, who), pollPickValue(p, [n]), who); };
  const look = async () => { await lookForEnds(); await wait(1200); };
  const REACHED: RuleWords = { when: { on: "reached" }, does: [{ do: "look" }, { do: "task", title: "Tell everybody", to: PRIYA }] };
  const CLOSED: RuleWords = { when: { on: "closed" }, does: [{ do: "task", title: "Carry out", to: "who", days: 1 }] };
  const before = new Date("2027-02-20T09:00:00").getTime();

  it("sees to a goal once, a moment after somebody said so, in whoever's Mini is open", async () => {
    rule("r", REACHED, true, before); goal("g1", "Launch in spring", Date.now());
    await look();
    expect(portal.bodies).toEqual([]);
    await wait(SETTLE); await look(); await look();
    expect(portal.bodies).toEqual([{ title: "Tell everybody: Launch in spring", notes: "About the goal “Launch in spring”.", via: "Team rule", assignee: "user:u_priya" }]);
    expect(did()).toEqual([["Started a look back on “Launch in spring”", "Added the task “Tell everybody: Launch in spring” for Priya"]]);
    expect(runs()[0]).toMatchObject({ day: "reached", who: BEN, item: { app: "core", key: "goal:g1", title: "Launch in spring" }, words: expect.stringMatching(/^When a goal is reached, start a look back on it/) });
  });
  it("leaves alone a goal that is not reached after all, one from before the rule, and one of long ago", async () => {
    goal("old", "From before", Date.now() - 1000); await wait(10);
    rule("r", REACHED, true, Date.now()); rule("b", { when: { on: "reached" }, does: [{ do: "look" }] }, true, before);
    goal("ago", "Long ago", Date.now() - 9 * DAY);
    delete portal.rooms.goals?.[goalId("old")];
    goal("g1", "Launch", Date.now()); await wait(5000); goal("g1", "Launch");
    await wait(SETTLE); await look();
    expect(runs()).toEqual([]);
    goal("late", "Before", Date.now() - 60_000); const e = portal.rooms.goals?.[goalId("late")]; if (e) e.at = Date.now() - 60_000;
    await look();
    expect(runs().map((r) => r.rule)).toEqual(["b"]);
  });
  it("makes a task of a poll for whoever asked, says what came out, and notes it on the poll", async () => {
    rule("r", CLOSED, true, before); poll(); pick("u_zoe", 1); pick("u_ben", 1);
    await look(); await wait(SETTLE); await look();
    expect(portal.bodies).toEqual([]);
    poll({ asked: Date.now() - 50_000, closed: { people: 2 } }); await wait(SETTLE); await look(); await look();
    expect(portal.bodies).toEqual([{ title: "Carry out: Where do we meet? At the lake", notes: expect.stringMatching(/^From the poll “Where do we meet\?”\. .*At the lake/), via: "Team rule", assignee: "user:u_priya", due: "2027-03-02" }]);
    expect(did()).toEqual([["Added the task “Carry out: Where do we meet? At the lake” for Priya"]]);
    expect(runs()[0]).toMatchObject({ day: "closed", who: BEN, item: { app: "core", key: "poll:p1:u_priya", title: "Where do we meet?" } });
    expect(polls().over[0]?.made?.map((m) => [m.by, m.title])).toEqual([["u_ben", "Carry out: Where do we meet? At the lake"]]);
    // Taken back, the poll offers to make a task again.
    const [r] = runs();
    if (r) await undoRun(activeTeamScope.value as never, r);
    expect([Object.keys(portal.tasks), polls().over[0]?.made]).toEqual([[], undefined]);
  });
  it("hears that a poll closes by itself while Mini is open, without a further look at every place", async () => {
    rule("r", CLOSED, true, before); poll({ until: Date.now() + 3600_000 }); pick("u_zoe", 0);
    await look(); await wait(3600_000);
    expect(portal.bodies).toEqual([]);
    await wait(SETTLE + 2000);
    expect(portal.bodies.map((b) => b.title)).toEqual(["Carry out: Where do we meet? Here"]);
  });
  it("leaves alone a poll nobody answered, one a rule asked, and what somebody ended who has rules off", async () => {
    rule("r", CLOSED, true, before); rule("g", REACHED, true, before);
    poll({ closed: { people: 0 } }); await wait(SETTLE); await look();
    poll({ via: "Team rule" }, "u_priya", "p2"); pick("u_zoe", 0, "p2"); poll({ via: "Team rule", closed: { people: 1 } }, "u_priya", "p2");
    put("rules", "off-u_zoe", { v: 1, off: true }, "u_zoe"); forgetRules(); goal("g1", "Launch", Date.now(), "u_zoe");
    await wait(SETTLE); await look();
    expect(runs()).toEqual([]);
  });
  it("does nothing for somebody who may only look, or wants no rules", async () => {
    rule("r", REACHED, true, before); goal("g1", "Launch", Date.now()); await wait(SETTLE);
    contexts.value = tree("viewer"); await look(); contexts.value = tree();
    put("rules", "off-u_ben", { v: 1, off: true }, "u_ben"); forgetRules(); await look();
    expect(runs()).toEqual([]);
    delete portal.rooms.rules?.["off-u_ben"]; forgetRules(); await look();
    expect(runs()).toHaveLength(1);
  });
  it("is heard from what this person did, in a goal, a poll or a rule, and from nothing else", async () => {
    const heardOf = (room: string, id: string, value: object, by = "u_ben") => ({ type: "portal.collab.ops", account: "acc", orgId: "org", scope: { kind: "workspace", workspaceId: "acc/ws", projectId: null }, target: { kind: "collab", id: `core/${room}` }, data: { head: 9, ops: [{ op: "set", id, value, seq: 9, by, at: 1 }] } }) as never;
    expect([heardOf("goals", "goal-1", { reached: 5 }), heardOf("goals", "goal-1", {}), heardOf("goals", "goal-1", { reached: 5 }, "u_priya"), heardOf("asked", "poll:p1:u_ben", {}), heardOf("asked", "pick:p1:u_ben", {}), heardOf("rules", "rule-1", {}), heardOf("rules", "off-u_ben", {}), heardOf("shelf", "x", {}), ev("task.moved", "t1")].map(mayEnd)).toEqual([true, false, false, true, false, true, false, false, false]);
    rule("r", REACHED, true, before); goal("g1", "Launch", Date.now(), "u_ben");
    endHeard(heardOf("goals", goalId("g1"), { reached: 5 })); await wait(SETTLE + 2000);
    expect(runs()).toHaveLength(1);
  });
  it("can be taken back", async () => {
    rule("r", REACHED, true, before); goal("g1", "Launch", Date.now()); await wait(SETTLE); await look();
    const [run] = runs();
    expect(run && await undoRun(activeTeamScope.value as never, run)).toBe("What the rule did is taken back");
    expect(portal.tasks).toEqual({});
  });
});

describe("taking it back", () => {
  const ALL: RuleWords = { when: { on: "moved", column: REVIEW }, does: [{ do: "task", title: "Check it", to: "none" }, { do: "give", to: PRIYA }, { do: "shelf" }] };
  const undo = async () => { const t = toasts.value.find((x) => x.action === "Undo"); t?.onAction?.(); await wait(200); };
  it("takes out the task, gives the first one back and clears the shelf", async () => {
    rule("r", ALL); task("t1", { assignee: "user:u_ben" });
    await move("t1", "review");
    expect(Object.keys(portal.tasks)).toHaveLength(2);
    await undo();
    expect(Object.keys(portal.tasks)).toEqual(["t1"]);
    expect(portal.tasks.t1?.assignee).toBe("user:u_ben");
    expect(portal.rooms.shelf).toEqual({});
    expect(runs()[0]?.state).toBe("undone");
    expect(toasts.value.at(-1)?.text).toBe("What the rule did is taken back");
  });
  it("gives a task back to the bot that had it", async () => {
    rule("r", { when: { on: "moved", column: REVIEW }, does: [{ do: "give", to: PRIYA }] }); task("t1", { assignee: "bot:u_ben/triage" });
    await move("t1", "review");
    expect(portal.tasks.t1?.assignee).toBe("user:u_priya");
    await undo();
    expect(portal.tasks.t1?.assignee).toBe("bot:u_ben/triage");
  });
  it("leaves on the shelf what a teammate had there, or has written a line on since", async () => {
    rule("r", { when: { on: "moved", column: REVIEW }, does: [{ do: "shelf" }] }); task("t1");
    await move("t1", "review");
    const e = Object.values(portal.rooms.shelf ?? {})[0] as Entry;
    e.value = { ...(e.value as object), note: "For Monday" }; e.seq = ++portal.seq; resetShelfForTests();
    await undo();
    expect([Object.keys(portal.rooms.shelf ?? {}).length, toasts.value.at(-1)?.text]).toEqual([1, "Nothing was taken back: somebody has changed it since"]);
  });
  it("does not offer to put a task back among the finished ones: that is a person's to say", async () => {
    rule("r", { when: { on: "done" }, does: [{ do: "move", column: { id: "todo", name: "To do" } }] }); task("t1");
    await move("t1", "done");
    expect([did(), runs()[0]?.steps[0]?.back, toasts.value.some((t) => t.action === "Undo")]).toEqual([[["Moved it to To do"]], undefined, false]);
  });
  it("can be asked again when Mini could not reach the team, for what is left", async () => {
    rule("r", ALL); task("t1");
    await move("t1", "review");
    portal.down = true;
    await undo();
    expect([toasts.value.at(-1)?.text, runs()[0]?.state]).toEqual(["Nothing was taken back: Mini could not reach your team. Try again in a moment", "done"]);
    portal.down = false; portal.refuse.PATCH = 502;
    expect(await undoRun(activeTeamScope.value as never, runs()[0] as never)).toBe("Only part of it was taken back: Mini could not reach your team. Take back the rest in a moment");
    expect([Object.keys(portal.tasks), portal.tasks.t1?.assignee, runs()[0]?.steps.map((s) => !!s.back)]).toEqual([["t1"], "user:u_priya", [false, true, false]]);
    portal.refuse = {};
    expect(await undoRun(activeTeamScope.value as never, runs()[0] as never)).toBe("What the rule did is taken back");
    expect([portal.tasks.t1?.assignee, runs()[0]?.state]).toEqual([null, "undone"]);
  });
  it("does not give back what a teammate passes on in that moment, and does not say it was taken back", async () => {
    rule("r", { when: { on: "moved", column: REVIEW }, does: [{ do: "give", to: PRIYA }] }); task("t1");
    await move("t1", "review");
    portal.before = () => { (portal.tasks.t1 as Task).assignee = "user:u_zoe"; };
    await undo();
    expect(portal.tasks.t1?.assignee).toBe("user:u_zoe");
    expect(toasts.value.at(-1)?.text).toBe("Nothing was taken back: somebody has changed it since");
    expect(runs().map((r) => [r.state, undoable(r)])).toEqual([["done", false]]);
  });
  it("leaves what somebody has worked on since", async () => {
    rule("r", ALL); task("t1");
    await move("t1", "review");
    for (const t of Object.values(portal.tasks)) t.updatedAt += 1000;
    (portal.tasks.t1 as Task).assignee = "user:u_zoe";
    await undo();
    expect(Object.keys(portal.tasks)).toHaveLength(2);
    expect(portal.tasks.t1?.assignee).toBe("user:u_zoe");
    expect(toasts.value.at(-1)?.text).toBe("Taken back, except what somebody has changed since");
  });
});

describe("about any item", () => {
  const NOTE = "dev.mini.notes";
  const note = (o: object = {}) => ({ scope: activeTeamScope.value, appId: NOTE, key: "n1", title: "Offsite plan", ...o }) as never;
  const act = async (moment: Parameters<typeof happened>[1], o: object = {}) => { happened(note(o), moment); await settle(); };
  it("runs only for items of the app it names", async () => {
    rule("r", { when: { on: "good", app: { id: "dev.mini.canvas", name: "Canvas" } }, does: [{ do: "task", title: "Print it", to: "none" }] });
    await act({ m: "good" });
    expect(runs()).toEqual([]);
    await act({ m: "good" }, { appId: "dev.mini.canvas", key: "b1", title: "Poster" });
    expect(runs().map((r) => [r.item.title, r.words])).toEqual([["Poster", "When somebody says that something in Canvas looks good, add a task “Print it”"]]);
  });
  const here = (...ids: string[]) => { apps.value = ids.map((id) => ({ id, manifest: { id, name: id }, enabled: true })) as never; };
  it("adds a task that leads back to it, writes on it and hands it over", async () => {
    rule("r", { when: { on: "good" }, does: [{ do: "task", title: "Send it out", to: PRIYA }, { do: "say", text: "Ready to go", to: PRIYA }, { do: "hand", to: PRIYA }] });
    await act({ m: "good" });
    expect(portal.calls).toEqual(["POST workspaces/ws/tasks"]);
    expect(portal.bodies[0]).toMatchObject({ title: "Send it out: Offsite plan", assignee: "user:u_priya", via: "Team rule" });
    expect(portal.bodies[0]?.notes).toMatch(/^About “Offsite plan”: mini:\/\/open/);
    expect(talk.said).toEqual(["n1: @{user:u_priya} Team rule: Ready to go (Team rule)", "n1 to u_priya: a team rule passed this on. (Team rule)"]);
    expect(did()).toEqual([["Added the task “Send it out: Offsite plan” for Priya", "Wrote “Ready to go” on it and told Priya", "Handed it to Priya"]]);
    const t = toasts.value.find((x) => x.action === "Undo"); t?.onAction?.(); await wait(200);
    expect(toasts.value.at(-1)?.text).toBe("Taken back, except what was written and who it was handed to");
  });
  it("counts only the last word: an answer that is changed or taken back is not one", async () => {
    rule("g", { when: { on: "good" }, does: [{ do: "say", text: "Good" }] }); rule("c", { when: { on: "changes" }, does: [{ do: "say", text: "Changes" }] });
    happened(note(), { m: "good" }); await wait(500); await act({ m: "changes" });
    expect(talk.said).toEqual(["n1: Team rule: Changes (Team rule)"]);
    happened(note({ key: "n2" }), { m: "good" }); await wait(500); await act(null, { key: "n2" });
    expect(talk.said).toHaveLength(1);
  });
  it("names a task after what was decided, once for each decision", async () => {
    rule("d", { when: { on: "decided" }, does: [{ do: "task", title: "Carry out", to: "who" }] });
    await act({ m: "decided", text: "We meet in Lisbon" });
    await act({ m: "decided", text: "We fly on Monday" });
    expect(portal.bodies.map((b) => b.title)).toEqual(["Carry out: We meet in Lisbon", "Carry out: We fly on Monday"]);
    expect(runs().map((r) => r.item.title)).toEqual(["Offsite plan", "Offsite plan"]);
  });
  it("does nothing for what is no longer on the shelf, or for somebody who may only look", async () => {
    rule("k", { when: { on: "kept" }, does: [{ do: "say", text: "New on the shelf" }] });
    await act({ m: "kept" });
    expect(talk.said).toEqual([]);
    rule("s", { when: { on: "settled" }, does: [{ do: "shelf" }] });
    contexts.value = tree("viewer");
    await act({ m: "settled" });
    expect(runs()).toEqual([]);
  });
  it("does not start from its own hand-over, and says so where there is no discussion", async () => {
    rule("g", { when: { on: "good" }, does: [{ do: "hand", to: PRIYA }] }); rule("h", { when: { on: "handed" }, does: [{ do: "say", text: "Yours now" }] });
    await act({ m: "good" });
    expect(talk.said).toEqual(["n1 to u_priya: a team rule passed this on. (Team rule)"]);
    await act({ m: "good" }, { key: "c1", appId: "dev.mini.canvas", discussion: false });
    expect(did()[0]).toEqual(["Not handed to Priya: it has no discussion"]);
    talk.no = "You can read this discussion but not write in it.";
    await act({ m: "handed", to: PRIYA }, { key: "n3" });
    expect(did()[0]).toEqual(["Nothing was written on it: you can read this discussion but not write in it"]);
  });
  it("starts a note and puts a time on the Schedule, and takes both back while nobody has changed them", async () => {
    here(NOTE, "dev.mini.schedule", "dev.mini.teamboard");
    rule("r", { when: { on: "done" }, does: [{ do: "note", title: "Notes on" }, { do: "event", title: "Look at it together", days: 1, at: 14 * 60 + 30 }] });
    task("t1", { title: "Launch page" });
    await move("t1", "done");
    const [n] = Object.values(portal.rooms.notes ?? {}), [e] = Object.values(portal.rooms.schedule ?? {});
    expect(JSON.stringify(n?.value)).toContain("Notes on: Launch page");
    expect(e?.value).toMatchObject({ title: "Look at it together: Launch page", start: new Date("2027-03-02T14:30:00").getTime(), end: new Date("2027-03-02T15:00:00").getTime(), attendees: [] });
    expect(Object.keys(portal.rooms["board.work"] ?? {})).toHaveLength(2);
    expect(did()[0]?.[1]).toMatch(/^Put “Look at it together: Launch page” on the Schedule for Tuesday, Mar 2 at /);
    (e as Entry).seq = 9999;
    const t = toasts.value.find((x) => x.action === "Undo"); t?.onAction?.(); await wait(300);
    expect([Object.keys(portal.rooms.notes ?? {}).length, Object.keys(portal.rooms.schedule ?? {}).length, Object.keys(portal.rooms["board.work"] ?? {}).length]).toEqual([0, 1, 1]);
  });
  it("says when the app is not on", async () => {
    rule("r", { when: { on: "decided" }, does: [{ do: "note", title: "Notes on" }, { do: "event", title: "Talk", days: 1, at: 600 }] });
    await act({ m: "decided", text: "Yes" });
    expect(did()).toEqual([["No note was started: Notes is not on in your Mini", "Nothing was put on the Schedule: it is not on in your Mini"]]);
  });
});

describe("what is so already when a rule is written", () => {
  const PLACE = { done: "done", people: [BEN, PRIYA] }, TODO = { id: "todo", name: "To do" }, DAY = 864e5, SAY = [{ do: "say", text: "Look" }] as const;
  const find = (w: RuleWords) => already(w, idFor(w, null), { tasks: structuredClone(Object.values(portal.tasks)) }, PLACE, runs(), (id) => saidOn(must(activeTeamScope.value), id));
  const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not there"); return v; };
  const ids = async (w: RuleWords["when"], does: RuleWords["does"] = [...SAY]) => (await find({ when: w, does })).map((f) => f.id);
  it("finds the late ones somebody has, however long ago, the last to become late first", async () => {
    task("old", { due: "2026-11-02", assignee: "user:u_priya" }); task("new", { due: "2027-02-27", assignee: "user:u_ben", labels: ["Web"] });
    task("nobody", { due: "2027-02-27" }); task("bot", { due: "2027-02-27", assignee: "bot:x" }); task("today", { due: "2027-03-01", assignee: "user:u_ben" }); task("done", { due: "2027-02-27", assignee: "user:u_ben", column: "done" });
    expect(await ids({ on: "late" })).toEqual(["new", "old"]);
    expect(await ids({ on: "late", label: "web" })).toEqual(["new"]);
    expect(await ids({ on: "soon" })).toEqual(["today"]);
    // One the rule would change nothing about is not counted.
    expect(await ids({ on: "late" }, [{ do: "give", to: PRIYA }])).toEqual(["new"]);
    expect(await ids({ on: "done" })).toEqual([]);
    expect(await ids({ on: "added" })).toEqual([]);
  });
  it("finds what stands in a column, what stands still there, and what nobody takes", async () => {
    const at = Date.now();
    task("a", { column: "review", updatedAt: at - 5 * DAY, assignee: "user:u_priya" }); task("b", { column: "review", updatedAt: at - DAY, assignee: "user:u_ben" }); task("c", { updatedAt: at - 40 * DAY });
    task("d", { column: "review", updatedAt: at - 5 * DAY, assignee: "user:u_priya", commentCount: 1 }); portal.words.d = [{ createdAt: at - DAY }];
    expect(await ids({ on: "moved", column: REVIEW })).toEqual(["b", "a", "d"]);
    expect(await ids({ on: "still", column: REVIEW, days: 3 })).toEqual(["a"]);
    expect(await ids({ on: "free", column: TODO, days: 3 })).toEqual(["c"]);
    expect(alreadyWords({ when: { on: "free", column: TODO, days: 7 }, does: [] }, 1)).toBe("the task in To do that nobody has taken for a week");
    expect(alreadyWords({ when: { on: "late" }, does: [] }, 3)).toBe("the 3 tasks that are late already");
    expect(alreadyWords({ when: { on: "moved", column: REVIEW }, does: [] }, 23)).toBe("the last 10 tasks that are in Review now");
  });
  it("does it for those once, for whoever has each, and not again by itself", async () => {
    task("t", { title: "Draft", due: "2027-02-20", assignee: "user:u_priya" }); task("gone", { due: "2027-02-20", assignee: "user:u_priya" });
    const words: RuleWords = { when: { on: "late" }, does: [{ do: "task", title: "Ask about", to: "who" }] }, id = idFor(words, null), found = await find(words);
    rule(id, words, true, Date.now());
    (portal.tasks.gone as Task).due = "2027-04-01";
    await doForThese(must(activeTeamScope.value), id, found); await wait(1200);
    expect(did()).toEqual([["Added the task “Ask about: Draft” for Priya"]]);
    expect(runs()[0]).toMatchObject({ asked: true, day: "late", who: BEN, item: { key: "t" } });
    expect(await find(words)).toEqual([]);
    (portal.tasks.t as Task).assignee = "user:u_ben";
    await lookForLate(); await wait(1200);
    expect(runs()).toHaveLength(1);
  });
  it("leaves a task that somebody wrote on while the form was open: something happened to it", async () => {
    const at = Date.now();
    for (const id of ["quiet", "said"]) task(id, { column: "review", updatedAt: at - 5 * DAY, assignee: "user:u_priya" });
    const words: RuleWords = { when: { on: "still", column: REVIEW, days: 3 }, does: [...SAY] }, id = idFor(words, null), found = await find(words);
    expect(found.map((f) => f.id).sort()).toEqual(["quiet", "said"]);
    rule(id, words);
    // A comment does not change when the task was changed.
    portal.words.said = [{ createdAt: at }]; (portal.tasks.said as Task).commentCount = 1;
    await doForThese(must(activeTeamScope.value), id, found); await wait(1200);
    expect(runs().map((r) => r.item?.key)).toEqual(["quiet"]);
  });
  it("leaves the rest when the rule is taken back, and does ten at most", async () => {
    for (let i = 0; i < 12; i++) task(`t${i}`, { column: "review", updatedAt: i + 1 });
    const words: RuleWords = { when: { on: "moved", column: REVIEW }, does: [...SAY] }, id = idFor(words, null), found = await find(words), scope = must(activeTeamScope.value);
    await doForThese(scope, id, found);
    expect(runs()).toHaveLength(0);
    rule(id, words);
    await doForThese(scope, id, found); await wait(1200);
    expect(runs()).toHaveLength(10);
    expect(await find(words)).toHaveLength(2);
  });
});
