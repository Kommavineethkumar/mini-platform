// @vitest-environment happy-dom
// Team rules, with real people on one Portal (tools/e2e/two-people.ts): Asha sets a rule, Ben finishes a task and his own Mini does the
// rest as him, a task of his that is late is seen to, and Vera, who may only look, and a guest see it and change nothing. Opt in with a binary, after
// `pnpm build`:
//   MINI_E2E_BINARY=/path/to/mini pnpm --filter @mini/shell exec vitest run src/state/teamRules.e2e.test.ts
import { expect, it, vi } from "vitest";
import type { ContextsTree, MiniEvent } from "@mini/types";
import { missingIn } from "@mini/types/teamRules";
import { pollKey, pollPickId, pollPickValue, pollsOf, pollValue } from "@mini/types/teamPolls";
import { team, until } from "../../../../tools/e2e/two-people";

type Call = (method: string, path: string, body?: unknown) => Promise<unknown>;
const as = vi.hoisted(() => ({ call: null as Call | null }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const req = async (method: string, path: string, body?: unknown) => {
    try { return await as.call?.(method, path.replace(/^\/api\/v1/, ""), body); }
    catch (e) { const status = Number(/\b(4\d\d|5\d\d)\b/.exec(String(e))?.[1] ?? 500); throw new m.HostError(status, { code: "failed", message: String(e) } as never); }
  };
  return { ...m, req, api: { ...m.api, portal: (account: string, method: string, path: string, body?: unknown) => req(method, `/api/v1/portal/${account}/${path}`, body) } };
});

import { coreRoomPath, readCoreRoom, teamRoomPath } from "./coreRooms";
import { activeTeamScope } from "./itemDiscussions";
import { apps, connection, contexts, toasts } from "./store";
import { fitHere, placesNear, rulesNear, takeRules } from "./ruleElsewhere";
import { lookForFree, lookForLate } from "./teamRulesLate";
import { lookForDays } from "./teamRulesTime";
import { lookForEnds, resetEndsForTests } from "./teamRulesEnds";
import { lookForJoined } from "./teamRulesJoined";
import { lookForRows, resetRowsForTests } from "./teamRulesRows";
import { keepGoal, markReached, readGoals } from "./goalsStore";
import { happened, heard, resetRulesForTests, undoRun } from "./teamRulesRun";
import { mayRow, ruleMayStart } from "./teamRulesOpen";
import { dropRule, keepRule, readRules, rulesForMe, turnRule } from "./teamRulesStore";
import { keepForTeam, resetShelfForTests } from "./teamShelf";

type Board = { board: { columns: { id: string }[] }; tasks: { id: string; title: string; column: string; assignee: string | null }[] };

it.skipIf(!process.env.MINI_E2E_BINARY)("one sets a rule, another's work sets it off as them, and somebody who may only look sees it", async () => {
  const t = await team({ people: [{ name: "Asha", role: "admin" }, "Ben", { name: "Vera", role: "viewer" }, { name: "Gus", role: "guest" }], apps: ["dev.mini.teamboard", "dev.mini.notes", "dev.mini.schedule", "dev.mini.tables"] });
  const sockets: WebSocket[] = [];
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), vera = t.of("Vera"), gus = t.of("Gus");
    const be = async (p: typeof asha) => {
      as.call = p.call as Call; localStorage.clear(); resetRulesForTests(); resetShelfForTests(); toasts.value = [];
      connection.value = "online"; apps.value = [];
      contexts.value = (await p.call("GET", "/contexts")) as ContextsTree;
      const scope = activeTeamScope.value;
      if (!scope) throw new Error("no team");
      return scope;
    };
    // Ben's own window hears what his host does, as the shell does.
    const events: MiniEvent[] = [];
    const { token } = (await ben.call("GET", "/dev/shell-token")) as { token: string };
    const ws = new WebSocket(`${ben.url.replace("http", "ws")}/api/v1/events?token=${encodeURIComponent(token)}`);
    sockets.push(ws);
    ws.onmessage = (m) => { const all = JSON.parse(String(m.data)) as MiniEvent | MiniEvent[]; for (const e of Array.isArray(all) ? all : [all]) { events.push(e); if (ruleMayStart(e)) heard(e); } };
    await until("Ben's events", () => ws.readyState === 1);

    let scope = await be(asha);
    const at = (p: typeof asha) => `/portal/${p.account}/workspaces/${scope.workspaceId?.split("/")[1]}`;
    const board = async (p: typeof asha) => (await p.call("GET", `${at(p)}/board`)) as Board;
    const { place } = await readRules(scope), who = (name: string) => { const p = place.people.find((x) => x.name === name); if (!p) throw new Error(name); return p; };
    const made = async (p: typeof asha, title: string) => ((await p.call("POST", `${at(p)}/tasks`, { title })) as { task: { id: string } }).task.id;
    const first = await made(asha, "Launch page");
    await keepRule(scope, { when: { on: "done" }, does: [{ do: "task", title: "Check it", to: who("Asha"), days: 1 }, { do: "say", text: "Please look", to: who("Asha") }, { do: "shelf" }] }, null);

    // Ben finishes the task by hand: his Mini adds the next one, writes on it and keeps it, as him and marked as a rule's.
    scope = await be(ben);
    const done = place.columns.at(-1)?.id;
    await ben.call("PATCH", `/portal/${ben.account}/tasks/${first}`, { column: done });
    const run = await until("the rule", async () => (await readRules(scope)).runs.find((r) => r.state === "done"), 20_000);
    expect(run.steps.map((s) => s.words)).toEqual(["Added the task “Check it: Launch page” for Asha", "Wrote “Please look” on it and told Asha", "Put it on the team shelf"]);
    expect(run.who.id).toBe(ben.id);
    const next = (await board(asha)).tasks.find((x) => x.title === "Check it: Launch page");
    expect(next?.assignee).toBe(`user:${asha.id}`);
    const talk = (await asha.call("GET", `/portal/${asha.account}/tasks/${first}`)) as { comments: { body: string; via?: string }[] };
    expect(talk.comments.at(-1)).toMatchObject({ via: "Team rule" });
    // What the rule itself did came back to Ben's window as his, and started nothing.
    await new Promise((ok) => setTimeout(ok, 4000));
    expect(events.some((e) => (e as unknown as { detail?: { via?: string } }).detail?.via === "Team rule")).toBe(true);
    expect((await readRules(scope)).runs).toHaveLength(1);

    // Taken back: the task nobody touched is gone, and the first one is still finished.
    expect(await undoRun(scope, run)).toBe("Taken back, except what was written");
    expect((await board(asha)).tasks.map((x) => x.title)).toEqual(["Launch page"]);

    // A note goes on the shelf: the task for it leads back to it, and a time to talk is on the team's Schedule.
    apps.value = ["dev.mini.notes", "dev.mini.schedule", "dev.mini.teamboard"].map((id) => ({ id, enabled: true, manifest: { id, name: id } })) as never;
    await keepRule(scope, { when: { on: "kept" }, does: [{ do: "task", title: "Read it", to: who("Asha") }, { do: "say", text: "Worth a read", to: who("Asha") }, { do: "event", title: "Talk about it", days: 1, at: 600 }] }, null);
    const note = { scope, appId: "dev.mini.notes", viewId: "main", key: "n-1", title: "Offsite plan" };
    expect(await keepForTeam(note)).toBe(true);
    happened(note, { m: "kept" });
    const kept = await until("the rule about the shelf", async () => (await readRules(scope)).runs.find((r) => r.state === "done" && r.item.key === "n-1"), 20_000);
    expect(kept.steps.map((s) => s.words)).toEqual(["Added the task “Read it: Offsite plan” for Asha", "Wrote “Worth a read” on it and told Asha", expect.stringMatching(/^Put “Talk about it: Offsite plan” on the Schedule for /)]);
    const read = (await board(asha)).tasks.find((x) => x.title === "Read it: Offsite plan");
    expect(JSON.stringify(await asha.call("GET", `/portal/${asha.account}/tasks/${read?.id}`))).toContain("mini://open");
    const day = async () => JSON.stringify(await asha.call("GET", (teamRoomPath(scope, "dev.mini.schedule", "schedule") ?? "").replace("/api/v1", "").replaceAll(ben.account, asha.account)));
    expect(await day()).toContain("Talk about it: Offsite plan");
    expect(await undoRun(scope, kept)).toBe("Taken back, except what was written");
    expect(await day()).not.toContain("Talk about it");
    expect((await board(asha)).tasks.map((x) => x.title)).toEqual(["Launch page"]);
    for (const r of (await readRules(scope)).rules.slice(1)) await dropRule(scope, r);

    // Two days later a task of Ben's is late: his Mini gives it the label the team looks for, once, and the other of his labels stays.
    await keepRule(scope, { when: { on: "late", label: "Client" }, does: [{ do: "label", label: "Late" }] }, null);
    const day2 = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const mine = async (title: string, more: object) => ((await asha.call("POST", `${at(asha)}/tasks`, { title, due: day2(new Date()), assignee: `user:${ben.id}`, ...more })) as { task: { id: string } }).task.id;
    const late = await mine("Send the draft", { labels: ["client"] });
    await mine("Tidy up", {});
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 2 * 864e5 });
    try { await lookForLate(); await lookForLate(); } finally { vi.useRealTimers(); }
    const seenTo = (await readRules(scope)).runs.filter((r) => r.day === "late");
    expect(seenTo.map((r) => [r.item.title, r.who.id, r.steps.map((x) => x.words)])).toEqual([["Send the draft", ben.id, ["Added the label Late"]]]);
    expect(JSON.stringify(((await asha.call("GET", `/portal/${asha.account}/tasks/${late}`)) as { task: { labels: string[] } }).task.labels)).toBe('["client","Late"]');
    for (const r of (await readRules(scope)).rules.slice(1)) await dropRule(scope, r);
    // The day before one is due, a rule for that sees to it, and to nothing else.
    await keepRule(scope, { when: { on: "soon" }, does: [{ do: "say", text: "Is anything in the way?" }] }, null);
    await mine("Book the room", { due: day2(new Date(Date.now() + 2 * 864e5)) });
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 864e5 });
    try { await lookForLate(); await lookForLate(); } finally { vi.useRealTimers(); }
    expect((await readRules(scope)).runs.filter((r) => r.day === "soon").map((r) => [r.item.title, r.who.id, r.steps[0]?.ok])).toEqual([["Book the room", ben.id, true]]);
    for (const r of (await readRules(scope)).rules.slice(1)) await dropRule(scope, r);

    // Three days with nothing on a task in its column: asked once, and once more three days after somebody has written on it.
    const stuck = await mine("Write the brief", {}), its = ((await asha.call("GET", `/portal/${asha.account}/tasks/${stuck}`)) as { task: { column: string } }).task.column;
    await keepRule(scope, { when: { on: "still", column: { id: its, name: "To do" }, days: 3, label: "Brief" }, does: [{ do: "say", text: "Is anything in the way?" }, { do: "label", label: "Stuck" }] }, null);
    await ben.call("PATCH", `/portal/${ben.account}/tasks/${stuck}`, { labels: ["Brief"] });
    const lookIn = async (days: number) => { vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + days * 864e5 }); try { await lookForLate(); await lookForLate(); } finally { vi.useRealTimers(); } return (await readRules(scope)).runs.filter((r) => r.day === "still").map((r) => [r.item.title, r.who.id, r.steps.map((s) => s.ok).join()]); };
    expect(await lookIn(2)).toEqual([]);
    expect(await lookIn(3.1)).toEqual([["Write the brief", ben.id, "true,true"]]);
    expect(await lookIn(4)).toHaveLength(1);
    await asha.call("POST", `/portal/${asha.account}/tasks/${stuck}/comments`, { body: "Waiting for the photos" });
    expect(await lookIn(3.1)).toHaveLength(2);
    for (const r of (await readRules(scope)).rules.slice(1)) await dropRule(scope, r);

    // Two days nobody takes a task Asha added: Ben's Mini, which is open, gives it to her, once.
    const open = await mine("Fix the printer", { assignee: null });
    await keepRule(scope, { when: { on: "free", column: { id: its, name: "To do" }, days: 2 }, does: [{ do: "give", to: who("Asha") }] }, null);
    await lookForFree();
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 2.1 * 864e5 });
    try { await lookForFree(); await lookForFree(); } finally { vi.useRealTimers(); }
    expect((await readRules(scope)).runs.filter((r) => r.day === "free" && r.item.title === "Fix the printer").map((r) => [r.who.id, r.steps[0]?.ok])).toEqual([[ben.id, true]]);
    expect(((await asha.call("GET", `/portal/${asha.account}/tasks/${open}`)) as { task: { assignee: string } }).task.assignee).toBe(`user:${asha.id}`);
    for (const r of (await readRules(scope)).rules.slice(1)) await dropRule(scope, r);

    // Every week on the day after tomorrow, whoever has Mini open then adds a task for Asha, once.
    const then = new Date(Date.now() + 2 * 864e5);
    await keepRule(scope, { when: { on: "time", each: "week", day: then.getDay() }, does: [{ do: "task", title: "Plan the week", to: who("Asha") }, { do: "ask", text: "Ready for the week?", answers: ["Yes", "No"], days: 2 }] }, null);
    await lookForDays();
    vi.useFakeTimers({ toFake: ["Date"], now: then.getTime() });
    try { await lookForDays(); localStorage.removeItem("mini.rules.day"); await lookForDays(); } finally { vi.useRealTimers(); }
    expect((await readRules(scope)).runs.filter((r) => r.day === "time").map((r) => [r.who.id, r.steps.map((s) => s.ok)])).toEqual([[ben.id, [true, true]]]);
    // The question is one everybody can answer, asked as Ben by a rule.
    expect(pollsOf((await readCoreRoom(scope, "asked"))?.entries ?? [], Date.now()).open.map((c) => [c.poll.by, c.poll.via, c.poll.question.text])).toEqual([[ben.id, "Team rule", "Ready for the week?"]]);
    expect((await board(asha)).tasks.filter((x) => x.title.startsWith("Plan the week"))).toHaveLength(1);
    for (const r of (await readRules(scope)).rules.slice(1)) await dropRule(scope, r);

    // Asha's poll closes and Ben says a goal is reached: his Mini adds what comes of the poll for her, and one look back for all.
    await keepRule(scope, { when: { on: "closed" }, does: [{ do: "task", title: "Carry out", to: "who" }] }, null);
    await keepRule(scope, { when: { on: "reached" }, does: [{ do: "look" }] }, null);
    const lunch = { question: { text: "Lunch on Friday?", answers: ["Yes", "No"], several: false }, byName: "Asha", asked: Date.now() }, inAsked = (p: typeof asha) => (coreRoomPath(scope, "asked", "/ops") ?? "").replace("/api/v1", "").replaceAll(ben.account, p.account);
    const asAsker = (value: object) => asha.call("POST", inAsked(asha), { session: "a", ops: [{ op: "set", id: pollKey("lunch", asha.id), value }] });
    expect(await asAsker(pollValue(lunch))).toMatchObject({ rejected: [] });
    const lunchPoll = pollsOf((await readCoreRoom(scope, "asked"))?.entries ?? [], Date.now()).open.find((c) => c.poll.id === "lunch")?.poll;
    if (!lunchPoll) throw new Error("no poll");
    expect(await ben.call("POST", inAsked(ben), { session: "b", ops: [{ op: "set", id: pollPickId(lunchPoll, ben.id), value: pollPickValue(lunchPoll, [0]) }] })).toMatchObject({ rejected: [] });
    expect(await asAsker(pollValue({ ...lunch, closed: { people: 1 } }))).toMatchObject({ rejected: [] });
    await keepGoal(scope, { title: "Open the shop", tasks: [], milestones: [], shelf: [] }, null);
    const [aim] = (await readGoals(scope)).open;
    if (!aim) throw new Error("no goal");
    await markReached(scope, aim, true);
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 60_000 });
    try { await lookForEnds(); await lookForEnds(); } finally { vi.useRealTimers(); resetEndsForTests(); }
    expect((await readRules(scope)).runs.filter((r) => r.day === "closed" || r.day === "reached").map((r) => [r.day, r.who.id, r.steps[0]?.words]).sort()).toEqual([["closed", ben.id, "Added the task “Carry out: Lunch on Friday? Yes” for Asha"], ["reached", ben.id, "Started a look back on “Open the shop”"]]);
    expect((await board(asha)).tasks.filter((x) => x.title === "Carry out: Lunch on Friday? Yes").map((x) => x.assignee)).toEqual([`user:${asha.id}`]);
    expect(pollsOf((await readCoreRoom(scope, "asked"))?.entries ?? [], Date.now()).over.find((c) => c.poll.id === "lunch")?.made).toHaveLength(1);
    for (const r of (await readRules(scope)).rules.slice(1)) await dropRule(scope, r);

    // Vera may only look, until Asha lets her work here: then she is new, and Ben's Mini gets her a first task, once.
    await keepRule(scope, { when: { on: "joined" }, does: [{ do: "task", title: "Read how we work", to: "who" }] }, null);
    const letVera = (role: string) => asha.call("POST", `${at(asha)}/members`, { userId: vera.id, role }), first1 = async () => (await board(asha)).tasks.filter((x) => x.title.startsWith("Read how we work")).map((x) => [x.title, x.assignee]);
    await lookForJoined();
    expect(await first1()).toEqual([]);
    await letVera("member"); await new Promise((r) => setTimeout(r, 400));
    await lookForJoined(); await lookForJoined();
    expect(await first1()).toEqual([["Read how we work: Vera", `user:${vera.id}`]]);
    await letVera("viewer");
    for (const r of (await readRules(scope)).rules.slice(1)) await dropRule(scope, r);

    // Asha writes two orders in a table the team shares, and one is paid: Ben's Mini gets a task for that one, once, with what the row says.
    const orders = "orders1", write = async (room: string, id: string, value: object | null, by = asha) => { const r = (await by.call("POST", `${(teamRoomPath(scope, "dev.mini.tables", room, "/ops") ?? "").replace("/api/v1", "").replaceAll(ben.account, by.account)}`, { ops: [value ? { op: "set", id, value } : { op: "del", id }] })) as { rejected: unknown[] }; expect(r.rejected).toEqual([]); };
    await write("tables", `t:${orders}`, { name: "Orders", columns: [{ id: "c1", name: "Customer" }, { id: "c2", name: "Status" }], by: { id: asha.id, name: "Asha" }, at: Date.now(), rows: 3 });
    await write(`table-${orders}`, "r:aaaa", { o: "a0", c1: "Ada", c2: "Paid" });
    const spot0 = (await readRules(scope)).place;
    expect(spot0.tables).toEqual([{ id: orders, name: "Orders", columns: [{ id: "c1", name: "Customer" }, { id: "c2", name: "Status" }] }]);
    await keepRule(scope, { when: { on: "row", table: { id: orders, name: "Orders" }, where: { id: "c2", name: "Status", is: "Paid" } }, does: [{ do: "task", title: "Pack it", to: "who" }] }, null);
    const pack = async () => (await board(asha)).tasks.filter((x) => x.title.startsWith("Pack it")).map((x) => [x.title, x.assignee]);
    await lookForRows();
    await write(`table-${orders}`, "r:bbbb", { o: "a1", c1: "Lin", c2: "paid" }); await write(`table-${orders}`, "r:cccc", { o: "a2", c1: "Cy", c2: "Open" });
    await until("word of the row", () => events.some((e) => mayRow(e) && JSON.stringify(e.target ?? "").includes(`table-${orders}`)));
    await lookForRows();
    expect(await pack()).toEqual([]);
    const later = async () => { vi.useFakeTimers({ now: Date.now() + 121_000, toFake: ["Date"] }); try { await lookForRows(); await lookForRows(); } finally { vi.useRealTimers(); resetRowsForTests(); } };
    await later();
    const packed = [["Pack it: Lin, paid", `user:${asha.id}`]];
    expect(await pack()).toEqual(packed);
    // What Vera wrote sets nothing off once she may only look: no rule does for her what she may no longer do.
    await letVera("member"); await until("Vera's row", () => write(`table-${orders}`, "r:dddd", { o: "a3", c1: "Dee", c2: "Paid" }, vera).then(() => true)); await letVera("viewer");
    await later();
    expect(await pack()).toEqual(packed);
    // Asha takes the table off for the team: the rule does nothing, and says what is gone.
    await write(`table-${orders}`, "r:eeee", { o: "a4", c1: "Eli", c2: "Paid" }); await write("tables", `t:${orders}`, null);
    await later();
    expect(await pack()).toEqual(packed);
    const gone = await readRules(scope), forRows = gone.rules.find((r) => r.when.on === "row");
    expect(forRows && missingIn(forRows, gone.place)).toBe("The table Orders is no longer shared here.");
    for (const r of (await readRules(scope)).rules.slice(1)) await dropRule(scope, r);

    // One rule gives a finished task to Asha, another follows tasks given to her: the first does not set off the second, in anybody's Mini.
    await keepRule(scope, { when: { on: "added", label: "Pass on" }, does: [{ do: "give", to: who("Asha") }] }, null);
    await keepRule(scope, { when: { on: "given", to: who("Asha") }, does: [{ do: "say", text: "Yours now" }] }, null);
    const had = (await readRules(scope)).runs.length, passed = ((await ben.call("POST", `${at(ben)}/tasks`, { title: "Pass it on", labels: ["Pass on"] })) as { task: { id: string } }).task.id;
    await until("the task to be passed on", async () => (await readRules(scope)).runs.find((r) => r.state === "done" && r.item.key === passed), 20_000);
    const given = await until("word of it", () => events.find((e) => (e as unknown as Record<string, unknown>).action === "task.assigned" && (e as unknown as Record<string, unknown>).targetId === passed));
    expect(ruleMayStart(given)).toBe(false);
    await new Promise((ok) => setTimeout(ok, 4000));
    expect((await readRules(scope)).runs).toHaveLength(had + 1);
    await ben.call("DELETE", `/portal/${ben.account}/tasks/${passed}`);
    for (const r of (await readRules(scope)).rules.slice(1)) await dropRule(scope, r);

    // The last two tasks of a milestone are finished: one look back for everybody, once, and it goes again while nobody has written.
    const mark = ((await asha.call("POST", `${at(asha)}/milestones`, { title: "Launch" })) as { milestone: { id: string } }).milestone.id;
    const pair = [await mine("Write it", { milestoneId: mark }), await mine("Send it", { milestoneId: mark })];
    const spot = (await readRules(scope)).place;
    expect(spot.milestones).toEqual([{ id: mark, name: "Launch" }]);
    await keepRule(scope, { when: { on: "all", milestone: { id: mark, name: "Launch" } }, does: [{ do: "look" }] }, null);
    for (const id of pair) await ben.call("PATCH", `/portal/${ben.account}/tasks/${id}`, { column: done });
    const looked = await until("the look back", async () => (await readRules(scope)).runs.find((r) => r.state === "done" && r.steps[0]?.words === "Started a look back on “Launch”"), 20_000);
    const asked = async () => JSON.stringify(await asha.call("GET", (coreRoomPath(scope, "asked") ?? "").replace("/api/v1", "").replaceAll(ben.account, asha.account)));
    expect(await asked()).toContain('"about":"Launch"');
    await new Promise((ok) => setTimeout(ok, 3000));
    expect((await readRules(scope)).runs.filter((r) => r.rule === looked.rule)).toHaveLength(1);
    expect(await undoRun(scope, looked)).toBe("What the rule did is taken back");
    expect(await asked()).not.toContain('"about":"Launch"');
    for (const r of (await readRules(scope)).rules.slice(1)) await dropRule(scope, r);
    // A task without a day gets one; one that has a day keeps it.
    await keepRule(scope, { when: { on: "added", label: "Ask" }, does: [{ do: "due", days: 2 }] }, null);
    const ask = ((await ben.call("POST", `${at(ben)}/tasks`, { title: "A question", labels: ["Ask"] })) as { task: { id: string } }).task.id;
    const timed = await until("a day for it", async () => (await readRules(scope)).runs.find((r) => r.state === "done" && r.item.key === ask), 20_000);
    const dueOf = async () => ((await asha.call("GET", `/portal/${asha.account}/tasks/${ask}`)) as { task: { due?: string | null } }).task.due ?? null;
    expect(await dueOf()).toBe(day2(new Date(Date.now() + 2 * 864e5)));
    await undoRun(scope, timed);
    expect(await dueOf()).toBeNull();
    for (const id of [ask, ...pair]) await asha.call("DELETE", `/portal/${asha.account}/tasks/${id}`);
    for (const r of (await readRules(scope)).rules.slice(1)) await dropRule(scope, r);
    const before = (await readRules(scope)).runs.length;

    // Off for Ben, which is his to say, then off for everybody: nothing runs.
    await rulesForMe(scope, false);
    const asAsha = (coreRoomPath(scope, "rules", "/ops") ?? "").replace("/api/v1", "").replaceAll(ben.account, asha.account);
    expect(await asha.call("POST", asAsha, { session: "a", ops: [{ op: "del", id: `off-${ben.id}` }] })).toMatchObject({ applied: [], rejected: [{ code: "not_yours" }] });
    const second = await made(ben, "Beta");
    await ben.call("PATCH", `/portal/${ben.account}/tasks/${second}`, { column: done });
    await new Promise((ok) => setTimeout(ok, 4000));
    expect((await readRules(scope)).runs).toHaveLength(before);
    await rulesForMe(scope, true);
    const now = await readRules(scope);
    await turnRule(scope, now.rules[0] as never, false);
    const third = await made(ben, "Gamma");
    await ben.call("PATCH", `/portal/${ben.account}/tasks/${third}`, { column: done });
    await new Promise((ok) => setTimeout(ok, 4000));
    expect((await readRules(scope)).runs).toHaveLength(before);

    // Asha makes a project and uses the workspace's rule there, on its own board and switched on; the workspace keeps its own.
    await asha.call("POST", `${at(asha)}/projects`, { name: "Website" });
    const project = await until("the project", async () => { scope = await be(asha); return placesNear(scope).find((s) => s.kind === "project"); });
    expect(await rulesNear(scope)).toEqual([]);
    const [near] = await rulesNear(project), site = await readRules(project);
    expect(near?.scope.key).toBe(scope.key);
    const fits = fitHere(near?.rules[0] as never, site.place, site.rules, "project");
    const { undo } = await takeRules(project, [fits.words as never]);
    expect((await readRules(project)).rules.map((r) => [r.on, r.by.id, r.does.length])).toEqual([[true, asha.id, 3]]);
    await expect(takeRules(project, [fits.words as never])).rejects.toThrow(/already/);
    await undo();
    expect([(await readRules(project)).rules.length, (await readRules(scope)).rules.length]).toEqual([0, 1]);

    // Vera reads the rules and what they did, and changes neither.
    scope = await be(vera);
    const seen = await readRules(scope);
    expect([seen.rules.length, seen.runs.length, seen.rules[0]?.on]).toEqual([1, before, false]);
    await expect(turnRule(scope, seen.rules[0] as never, true)).rejects.toThrow(/not change it/);
    await expect(rulesForMe(scope, false)).rejects.toThrow(/not change it/);

    // A guest reads what they can open anyway, and changes nothing.
    scope = await be(gus);
    const theirs = await readRules(scope);
    expect(theirs.rules).toHaveLength(1);
    await expect(turnRule(scope, theirs.rules[0] as never, true)).rejects.toThrow(/not change it/);
  } finally { for (const s of sockets) s.close(); await t.end(); }
}, 180_000);
