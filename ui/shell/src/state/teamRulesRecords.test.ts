// @vitest-environment happy-dom
// Rules for the records an app made in Builder shares, against a small stand-in for the Portal that tells every write to the window, as the
// real one does: a lead becomes Won and the next task is there, once, for one record or a hundred, with nothing going round in circles.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { effect } from "@preact/signals";
import type { MiniEvent } from "@mini/types";
import { ruleId, ruleValue, runsOf, type RuleWords } from "@mini/types/teamRules";

type Entry = { value: unknown; seq: number; by: string; at: number };
type Task = Record<string, unknown> & { id: string; title: string; column: string; assignee: string | null; updatedAt: number };
const portal = vi.hoisted(() => ({ rooms: {} as Record<string, Record<string, Entry>>, tasks: {} as Record<string, Task>, seq: 0, me: "u_ben", viewer: false, down: false, bodies: [] as Record<string, unknown>[], tell: null as ((e: object) => void) | null, short: false }));
const table = vi.hoisted(() => (app: string, name: string, one: string, many: string, team: string | null, fields: Record<string, string>, enums: Record<string, string[]>, required: string[] = [], links: Record<string, string> = {}) => [
  { id: `${app}.${name}.list.v1`, appId: app, appName: app.replace("local.", "").replace(/^./, (c) => c.toUpperCase()), sideEffect: "none", input: { type: "object", properties: Object.fromEntries([...Object.entries(enums).map(([k, v]) => [k, { type: "string", enum: v }]), ...Object.entries(links).map(([k, v]) => [k, { type: "string", description: `Filled in on the page of a ${v}: the exact name of a ${v}, or its id` }])]) },
    output: { type: "object", "x-record": { one, many, title: "name", ...(team ? { team } : {}), fields }, properties: { items: { type: "array", items: { type: "object", properties: { createdAt: { type: "integer" }, updatedAt: { type: "integer" } } } } } } },
  { id: `${app}.${name}.add.v1`, appId: app, sideEffect: "write", input: { type: "object", properties: {}, required } },
]);
const APPS = vi.hoisted(() => ({ on: true, /** The names that fields of the leads had before. */ moved: undefined as Record<string, string[]> | undefined, /** What the visits say of their fields. */ says: undefined as object | undefined, leads: undefined as object | undefined }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const down = () => { if (portal.down) throw new m.HostError(502, { code: "upstream_error", message: "down" } as never); };
  const req = async (method: string, path: string, body?: { session?: string; ops: { op: string; id: string; value?: unknown; ifSeq?: number }[] }) => {
    down();
    const [, kind = "", id = "", name = ""] = /collab\/(\w+)\/([^/]+)\/([a-z0-9._-]+)(?:\/ops)?\?/.exec(path.replace("acc%2F", "")) ?? [], app = /app_id=([^&]+)/.exec(path)?.[1] ?? "", key = `${kind}/${id} ${app} ${name}`;
    portal.rooms[key] ??= {};
    const room = portal.rooms[key];
    if (method === "GET") return { head: portal.seq, entries: structuredClone(room) };
    if (portal.viewer) throw new m.HostError(403, { code: "forbidden", message: "no" } as never);
    const applied: object[] = [], rejected: object[] = [], ops: object[] = [];
    (body?.ops ?? []).forEach((op, i) => {
      if (op.ifSeq !== undefined && op.ifSeq !== (room[op.id]?.seq ?? 0)) { rejected.push({ i, code: "conflict" }); return; }
      const seq = ++portal.seq, entry = { value: op.value, seq, by: portal.me, at: Date.now() };
      if (op.op === "set") room[op.id] = entry; else delete room[op.id];
      applied.push({ i, seq }); ops.push(op.op === "set" ? { op: "set", id: op.id, ...structuredClone(entry) } : { op: "del", id: op.id, seq });
    });
    const data = { head: portal.seq, session: body?.session ?? "", ...(portal.short ? {} : { ops }) };
    if (ops.length) portal.tell?.({ type: "portal.collab.ops", mine: true, account: "acc", orgId: "org", scope: { kind, workspaceId: "ws", ...(kind === "project" ? { projectId: id } : {}) }, target: { id: `${app}/${name}` }, data });
    return { applied, rejected };
  };
  const NAMES: Record<string, string> = { todo: "To do", doing: "Doing", done: "Done" };
  const event = (action: string, targetId: string, detail: object) => portal.tell?.({ type: "portal.event", mine: true, account: "acc", orgId: "org", workspaceId: "ws", seq: ++portal.seq, ts: Date.now(), action, targetId, detail });
  const call = async (_a: string, method: string, path: string, sent?: Record<string, unknown>) => {
    down();
    if (path.endsWith("/members")) return { members: [{ userId: "u_ben", name: "Ben", role: "member" }, { userId: "u_priya", name: "Priya", role: "member" }] };
    if (path.split("?")[0]?.endsWith("/board")) return { people: [{ id: "u_ben", name: "Ben" }, { id: "u_priya", name: "Priya" }], board: { columns: Object.entries(NAMES).map(([id, name]) => ({ id, name })), reviewWorkflow: { doneColumn: "done" } }, tasks: Object.values(portal.tasks) };
    if (method === "POST" && path.endsWith("/tasks")) { portal.bodies.push(sent ?? {}); const t = { column: "todo", assignee: null, commentCount: 0, ...sent, id: `new${++portal.seq}`, updatedAt: portal.seq, createdAt: Date.now() } as unknown as Task; portal.tasks[t.id] = t; event("task.created", t.id, { via: sent?.via }); return { task: t }; }
    const id = /^tasks\/([^/]+)/.exec(path)?.[1] ?? "", t = portal.tasks[id];
    if (!t) throw new m.HostError(404, { code: "not_found", message: "gone" } as never);
    if (method === "PATCH") {
      // As the Portal: only a person finishes a task.
      if (sent?.via && sent.column === "done") throw new m.HostError(403, { code: "forbidden", message: "Only a person can move a task to the last column; an agent or app writing for them cannot.", detail: { reason: "via_cannot_finish" } } as never);
      const from = NAMES[t.column]; Object.assign(t, { ...sent, base: undefined, via: t.via, updatedAt: ++portal.seq });
      if (sent?.column) event("task.moved", id, { from, to: NAMES[t.column], ...(sent.via ? { via: sent.via } : {}) });
    }
    if (method === "DELETE") delete portal.tasks[id];
    return { task: structuredClone(t), comments: [], standing: { done: t.column === "done", columnName: NAMES[t.column] } };
  };
  const actions = async () => (APPS.on ? [
    ...table("local.pipeline", "leads", "Lead", "Leads", "k3y9k3y9", { name: "text", stage: "choice", source: "choice", paid: "yesno", call: "date", owner: "text" }, { stage: ["New", "Talking", "Won", "Lost"], source: ["Website", "Friend"] }).map((a) => (APPS.moved && a.output ? { ...a, output: { ...a.output, "x-record": { ...a.output["x-record"], moved: APPS.moved, ...(APPS.leads ? { says: APPS.leads } : {}) } } } : a)),
    ...table("local.pipeline", "notes", "Note", "Notes", "k3y9k3y9", { name: "long", lead: "link" }, {}, ["name", "lead"], { lead: "lead" }),
    ...table("local.visits", "visits", "Visit", "Visits", "v1s1ts00", { name: "text", day: "date", host: "text", state: "choice" }, { state: ["Planned", "Done"] }, ["name", "day"]).map((a) => (APPS.says && a.output ? { ...a, output: { ...a.output, "x-record": { ...a.output["x-record"], says: APPS.says } } } : a)),
    ...table("local.mine", "things", "Thing", "Things", null, { name: "text" }, {}),
  ] : []);
  return { ...m, req, api: { ...m.api, portal: call, actions } };
});

import { api } from "../api/client";
import { addRecord, setRecord, sharedTables } from "./madeRecords";
import { fitHere } from "./ruleElsewhere";
import { activeTeamScope } from "./itemDiscussions";
import { linksSettle, missed, opsHeard, taskHeard } from "./recordLinks";
import { mayBeLinked, mayBeRecords } from "./recordLinksOpen";
import { contexts, eventTaps, status, toasts } from "./store";
import { RECORD_RULES_KEY, mayBeRecord, ruleMayStart } from "./teamRulesOpen";
import { OWED_KEY } from "./teamRulesOwed";
import { BULK, readyForRecords, recordsWritten, resetRecordRulesForTests } from "./teamRulesRecords";
import { heard, resetRulesForTests, resumeRules, undoRun } from "./teamRulesRun";
import { forgetRules } from "./teamRulesStore";

const APP = "local.pipeline", LEADS = "k3y9k3y9.t-leads", VISITS = "v1s1ts00.t-visits";
const PRIYA = { id: "u_priya", name: "Priya" }, LEAD = { app: { id: APP, name: "Pipeline" }, table: "leads", one: "lead" }, VISIT = { app: { id: "local.visits", name: "Visits" }, table: "visits", one: "visit" };
const tree = (role = "member", me = "Ben") => ({ active: { account: "acc", org: "org", workspace: "acc/ws" }, local: [], accounts: [{ id: "acc", status: "online", user: { id: `u_${me.toLowerCase()}`, name: me }, orgs: [{ id: "org", name: "Acme", role: "member", workspaces: [{ id: "acc/ws", name: "Sales", role, projects: [] }] }] }] }) as never;
const room = (app: string, name: string) => (portal.rooms[`workspace/ws ${app} ${name}`] ??= {});
const here = () => activeTeamScope.value as never;
const rule = (id: string, words: RuleWords, at = 0) => { room("core", "rules")[ruleId(id)] = { value: ruleValue({ ...words, on: true, by: PRIYA, pos: ++portal.seq }), seq: portal.seq, by: "u_priya", at }; forgetRules(); };
const runs = () => runsOf(Object.entries(room("core", "ruleruns")).map(([id, e]) => ({ id, ...e })));
const did = () => runs().map((r) => r.steps.map((s) => s.words));
const WON: RuleWords = { when: { on: "record", ...LEAD, is: "becomes", field: "stage", words: "stage", value: "Won" }, does: [{ do: "task", title: "Send the contract", to: PRIYA, days: 1 }] };
const ADDED: RuleWords = { when: { on: "record", ...LEAD, is: "added" }, does: [{ do: "say", text: "Who takes this?", to: PRIYA }] };
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const settle = () => wait(6000);
/** What the app's own page writes, as whoever is using it. */
const saves = async (all: Record<string, object | null>, app = APP, name = LEADS) => {
  const { req } = await import("../api/client");
  await req("POST", `/api/v1/collab/workspace/ws/${name}/ops?app_id=${app}`, { session: "page_1", ops: Object.entries(all).map(([id, value]) => (value ? { op: "set", id, value } : { op: "del", id })) });
};
const lead = (o: object = {}) => ({ name: "Acme", stage: "Talking", source: "Website", createdAt: Date.now(), addedBy: "Ben", addedById: "u_ben", ...o });
const old = (id: string, o: object = {}) => { room(APP, LEADS)[id] = { value: lead({ createdAt: 5, ...o }), seq: ++portal.seq, by: "u_priya", at: 5 }; };
const said = (id: string, name = LEADS, app = APP) => room(app, name)[id]?.value as Record<string, unknown> | undefined;
const titles = () => portal.bodies.map((b) => b.title);
/** Every notice there was: one goes away again after a while. */
const told: string[] = [];
effect(() => { for (const t of toasts.value) if (!told.includes(t.text)) told.push(t.text); });
/** Everything this window has forgotten: another computer, or Mini opened again. */
const anew = () => { resetRulesForTests(); resetRecordRulesForTests(); };

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2027-03-01T09:00:00") }); linksSettle.ms = 10; localStorage.clear(); anew(); APPS.on = true; APPS.moved = undefined; APPS.says = undefined; APPS.leads = undefined;
  for (const tap of eventTaps) tap({ type: "apps.changed" } as never);
  Object.assign(portal, { rooms: {}, tasks: {}, seq: 0, me: "u_ben", viewer: false, down: false, bodies: [], short: false });
  // The window's two ears, as main.tsx wires them.
  portal.tell = (e) => { const ev = e as MiniEvent; if (mayBeRecord(ev)) void recordsWritten(ev); if (mayBeRecords(ev)) opsHeard(ev); if (ruleMayStart(ev)) heard(ev); if (mayBeLinked(ev)) taskHeard(ev); };
  status.value = "online" as never; toasts.value = []; told.length = 0; contexts.value = tree();
  missed({ type: "portal.resync" } as never);
});
afterEach(() => { vi.useRealTimers(); });

describe("a record that becomes something", () => {
  it("goes by what it is, and not by its name, while somebody there may not see it", async () => {
    room(APP, LEADS.replace(/\.t-.*$/, ".sharing")).roles = { value: { all: "edit", owner: { id: "u_ben", name: "Ben" } }, seq: ++portal.seq, by: "u_ben", at: 5 };
    room(APP, LEADS.replace(/\.t-.*$/, ".sharing"))["role-u_vic"] = { value: { can: "none", name: "Vic" }, seq: ++portal.seq, by: "u_ben", at: 5 };
    old("r1"); rule("won", WON); await readyForRecords();
    await saves({ r1: { ...said("r1"), stage: "Won" } }); await settle();
    expect(portal.bodies).toMatchObject([{ title: "Send the contract: A lead" }]);
    expect(JSON.stringify([portal.bodies, runs()])).not.toContain("Acme");
  });
  it("has the rule run once, as whoever did it, and everyone sees what it did", async () => {
    old("r1"); rule("won", WON); await readyForRecords();
    await saves({ r1: { ...said("r1"), stage: "Won" } }); await settle();
    expect(portal.bodies).toEqual([expect.objectContaining({ title: "Send the contract: Acme", via: "Team rule", assignee: "user:u_priya", due: "2027-03-02", notes: expect.stringContaining("record%3Aleads%3Ar1") })]);
    expect(runs()).toMatchObject([{ who: { id: "u_ben" }, item: { app: APP, key: "record:leads:r1", title: "Acme" }, words: "When a lead in Pipeline becomes Won, add a task “Send the contract” for Priya, due the next day", state: "done" }]);
    expect(told).toEqual(["Team rule for “Acme”: added the task “Send the contract: Acme” for Priya"]);
    // Saved again with nothing new about its stage, it did not become Won.
    await saves({ r1: { ...said("r1"), source: "Friend" } }); await settle();
    expect(titles()).toHaveLength(1);
  });
  it("counts too when it stands under the name the field had before, and a change is kept under both", async () => {
    APPS.moved = { stage: ["phase"] }; for (const tap of eventTaps) tap({ type: "apps.changed" } as never);
    old("r1", { stage: undefined, phase: "Talking" }); rule("won", WON); await readyForRecords();
    await saves({ r1: { ...said("r1"), phase: "Won" } }); await settle();
    expect(portal.bodies).toHaveLength(1);
    const place = here();
    expect(await setRecord(place, APP, "record:leads:r1", { stage: "Lost" }, { stage: "Won" })).toMatchObject({ ok: true, was: { stage: "Won" } });
    expect(said("r1")).toMatchObject({ stage: "Lost", phase: "Lost" });
  });
  it("is seen to in one Mini: not in a teammate's, nor again in this person's other computer", async () => {
    old("r1"); rule("won", WON); await readyForRecords();
    const heardIt: object[] = []; const tell = portal.tell; portal.tell = (e) => { heardIt.push(e); };
    await saves({ r1: { ...said("r1"), stage: "Won" } }); portal.tell = tell;
    const [ev] = heardIt as MiniEvent[];
    if (!ev) throw new Error("nothing told");
    // The other computer, which read the table before too.
    for (const [me, mine] of [["Priya", false], ["Ben", true], ["Ben", true]] as const) {
      anew(); contexts.value = tree("member", me); portal.me = `u_${me.toLowerCase()}`;
      const now = said("r1"); (room(APP, LEADS).r1 as Entry).value = { ...now, stage: "Talking" }; (room(APP, LEADS).r1 as Entry).seq -= 1;
      await readyForRecords(); (room(APP, LEADS).r1 as Entry).value = now; (room(APP, LEADS).r1 as Entry).seq += 1;
      await recordsWritten({ ...(ev as object), mine } as never); await settle();
      expect(titles(), me).toHaveLength(me === "Priya" ? 0 : 1);
    }
  });
  it("counts only when it was not so before, is so when it has come to rest, and the rule was there", async () => {
    old("r1"); old("r2", { stage: "Won" }); old("r3"); rule("won", WON); await readyForRecords();
    await saves({ r2: { ...said("r2"), name: "Beta" } });
    await saves({ r1: { ...said("r1"), stage: "Won" } }); await wait(500); await saves({ r1: { ...said("r1"), stage: "Lost" } });
    await settle();
    expect(runs()).toEqual([]);
    rule("won", WON, Date.now() + 60_000); await saves({ r3: { ...said("r3"), stage: "Won" } }); await settle();
    expect(runs()).toEqual([]);
  });
  it("is not taken for one while it is not known what it was, and a teammate's change is known", async () => {
    old("r1"); old("r2"); rule("won", WON);
    // Nothing was read yet: this first change only teaches what is there.
    await saves({ r1: { ...said("r1"), stage: "Won" } }); await settle();
    expect(runs()).toEqual([]);
    portal.me = "u_priya"; const tell = portal.tell; portal.tell = (e) => tell?.({ ...e, mine: false });
    await saves({ r2: { ...said("r2"), stage: "Won" } }); portal.me = "u_ben"; portal.tell = tell; await settle();
    await saves({ r2: { ...said("r2"), source: "Friend" } }); await settle();
    expect(runs()).toEqual([]);
  });
  it("also counts for a yes or no, by hand or by moving its task on the Board", async () => {
    old("r1", { paid: undefined });
    rule("paid", { when: { on: "record", ...LEAD, is: "becomes", field: "paid", words: "paid", value: true }, does: [{ do: "shelf" }] }); rule("won", WON);
    portal.tasks.t1 = { id: "t1", title: "Call Acme", column: "todo", assignee: null, updatedAt: 1, commentCount: 0 };
    room("dev.mini.teamboard", "board.work")["w:1"] = { value: { t: "work", v: 1, task: "t1", from: "made", title: "Acme", back: { app: APP, key: "record:leads:r1" }, at: 1 }, seq: ++portal.seq, by: "u_ben", at: 1 };
    await readyForRecords();
    await saves({ r1: { ...said("r1"), paid: true } }); await settle();
    expect(runs().map((r) => r.words)).toEqual(["When “paid” is ticked on a lead in Pipeline, put it on the team shelf"]);
    await api.portal("acc", "PATCH", "tasks/t1", { column: "done" }); await settle();
    expect(said("r1")?.stage).toBe("Won");
    expect(titles()).toEqual(["Send the contract: Acme"]);
  });
  it("is still seen to when Mini was closed right after, or the Portal went away", async () => {
    old("r1"); rule("won", WON); await readyForRecords();
    expect(localStorage.getItem(RECORD_RULES_KEY)).toBe("1");
    await saves({ r1: { ...said("r1"), stage: "Won" } }); await wait(100);
    expect(localStorage.getItem(OWED_KEY)).toContain("r1");
    anew(); await wait(20_000); resumeRules(); await settle();
    expect(titles()).toEqual(["Send the contract: Acme"]);
    expect(localStorage.getItem(OWED_KEY)).toBeNull();
  });
  it("is found after the feed was away, and what was done long ago is left", async () => {
    old("r1"); old("r2"); rule("won", WON); await readyForRecords();
    const tell = portal.tell; portal.tell = null;
    await saves({ r1: { ...said("r1"), stage: "Won" }, r2: { ...said("r2"), stage: "Won" } });
    (room(APP, LEADS).r2 as Entry).at = Date.now() - 3 * 864e5; portal.tell = tell;
    await readyForRecords(true); await settle();
    expect(titles()).toEqual(["Send the contract: Acme"]);
  });
});

describe("a record that is added", () => {
  it("is written on in the app's own comments, for the person the rule names", async () => {
    rule("new", ADDED); await saves({ r1: lead() }); await settle();
    expect(Object.values(room(APP, "k3y9k3y9.comments")).map((e) => e.value)).toEqual([{ t: "leads", r: "r1", text: "@Priya Team rule: Who takes this?", by: "Ben" }]);
    expect(did()).toEqual([["Wrote “Who takes this?” on it and told Priya"]]);
    await wait(700_000); await saves({ r1: { ...said("r1"), name: "Acme Ltd" } }); await settle();
    expect(runs()).toHaveLength(1);
  });
  it("is not an example, one from before, one a teammate added, nor one that was shared today", async () => {
    rule("new", ADDED, Date.now() - 1000);
    await saves({ demo: lead({ demo: true }), before: lead({ createdAt: Date.now() - 3600_000 }), hers: lead({ addedById: "u_priya" }), shared: lead({ createdAt: 5 }) }); await settle();
    expect(runs()).toEqual([]);
  });
  it("many at once are left alone, and it says so once", async () => {
    rule("new", ADDED); const many = (from: number, n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`r${from + i}`, lead({ name: `Lead ${from + i}` })]));
    await saves(many(0, BULK + 1)); await wait(1000); await saves(many(50, 5)); await wait(20_000); await saves(many(70, 5)); await settle();
    expect(runs()).toEqual([]); expect(localStorage.getItem(OWED_KEY)).toBeNull();
    expect(told).toEqual(["That is a lot in Pipeline at once, so your team’s rules leave it alone"]);
    await wait(40_000); await saves({ last: lead() }); await settle();
    expect(runs()).toHaveLength(1);
  });
  it("many that only the notice tells of are too", async () => {
    rule("won", WON); for (let i = 0; i < 30; i++) old(`r${i}`);
    await readyForRecords(); portal.short = true;
    await saves(Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`r${i}`, { ...said(`r${i}`), stage: "Won" }]))); await settle();
    expect(runs()).toEqual([]);
    portal.short = false; await wait(40_000); await saves({ r1: { ...said("r1"), stage: "Lost" } }); await saves({ r1: { ...said("r1"), stage: "Won" } }); await settle();
    expect(runs()).toEqual([]);
  });
});

describe("what a rule does in an app", () => {
  const VISITS_TOO: RuleWords = { when: WON.when, does: [{ do: "record", ...VISIT, title: "Hand over", fields: [{ field: "day", words: "day", value: { days: 3 } }, { field: "host", words: "host", value: { who: "who" } }] }, { do: "set", ...LEAD, field: "call", words: "call", value: { days: 7 } }] };
  const win = async () => { old("r1"); await readyForRecords(); await saves({ r1: { ...said("r1"), stage: "Won" } }); await settle(); };
  const visits = () => Object.entries(room("local.visits", VISITS));

  it("adds a record as the app's own page does, changes the one it is about, and takes both back", async () => {
    rule("won", VISITS_TOO); await win();
    expect(visits().map(([, e]) => e.value)).toEqual([{ name: "Hand over: Acme", day: "2027-03-04", host: "Ben", state: "Planned", createdAt: expect.any(Number), addedBy: "Ben", addedById: "u_ben" }]);
    expect(said("r1")).toMatchObject({ stage: "Won", call: "2027-03-08" });
    expect(did()).toEqual([["Added the visit “Hand over: Acme” in Visits", "Set its call to Monday, Mar 8"]]);
    const [run] = runs(); if (!run) throw new Error("no run");
    expect(await undoRun(here(), run)).toBe("What the rule did is taken back");
    expect(visits()).toEqual([]);
    expect(said("r1")).toMatchObject({ stage: "Won" }); expect(said("r1")).not.toHaveProperty("call");
    await settle(); expect(runs()).toHaveLength(1);
  });
  it("tells of a change no more than everybody may see, and then has nothing to take back", async () => {
    room(APP, LEADS.replace(/\.t-.*$/, ".sharing")).roles = { value: { all: "edit", owner: { id: "u_ben", name: "Ben" } }, seq: ++portal.seq, by: "u_ben", at: 5 };
    room(APP, LEADS.replace(/\.t-.*$/, ".sharing"))["role-u_vic"] = { value: { can: "none", name: "Vic" }, seq: ++portal.seq, by: "u_ben", at: 5 };
    rule("won", { when: WON.when, does: [{ do: "set", ...LEAD, field: "call", words: "call", value: { days: 7 } }] }); await win();
    expect(said("r1")).toMatchObject({ call: "2027-03-08" });
    expect(did()).toEqual([["Changed its call"]]);
    expect(JSON.stringify(runs())).not.toMatch(/2027-03-08|Mar 8|Acme|"back"/);
  });
  it("links a new record to the one it is about, where that belongs to one, and says what is missing where it cannot", async () => {
    rule("won", { when: WON.when, does: [{ do: "record", app: LEAD.app, table: "notes", one: "note", title: "Call them", fields: [] }] }); await win();
    expect(Object.values(room("local.pipeline", "k3y9k3y9.t-notes")).map((e) => e.value)).toEqual([expect.objectContaining({ name: "Call them: Acme", lead: "r1" })]);
    expect(await addRecord(here(), "local.pipeline", "notes", { name: "Loose" })).toMatchObject({ ok: false });
  });
  it("starts a new record as the app's own form does, and says what the app would not keep", async () => {
    APPS.says = { host: { start: "The desk" }, state: { start: "Done" }, day: { checks: [{ op: ">=", to: { now: true } }] } }; for (const tap of eventTaps) tap({ type: "apps.changed" } as never);
    const step = { do: "record" as const, ...VISIT, title: "Hand over", fields: [{ field: "day", words: "day", value: { days: 3 } }] };
    rule("won", { when: WON.when, does: [step] }); await win();
    expect(visits().map(([, e]) => e.value)).toEqual([expect.objectContaining({ name: "Hand over: Acme", day: "2027-03-04", host: "The desk", state: "Done" })]);
    expect(await addRecord(here(), "local.visits", "visits", { name: "Late", day: "2027-02-01" })).toEqual({ ok: false, why: "The day cannot be before today." });
  });
  it("goes on when the app calls a field or an option something else since", async () => {
    rule("won", { ...VISITS_TOO, when: { ...WON.when, field: "phase", words: "phase", value: "Signed" } as never });
    APPS.moved = { stage: ["phase"], call: ["ring"] }; APPS.leads = { stage: { was: { Signed: "Won" } } }; for (const tap of eventTaps) tap({ type: "apps.changed" } as never);
    await win();
    expect(visits()).toHaveLength(1); expect(said("r1")).toMatchObject({ call: "2027-03-08" });
  });
  it("leaves what somebody has changed since, or written about", async () => {
    rule("won", VISITS_TOO); await win();
    const [id, e] = visits()[0] ?? []; if (!id || !e) throw new Error("no visit");
    room("local.visits", "v1s1ts00.comments")["c-1"] = { value: { t: "visits", r: id, text: "I am in" }, seq: ++portal.seq, by: "u_priya", at: 1 };
    await saves({ r1: { ...said("r1"), call: "2027-04-01" } });
    const [run] = runs();
    expect(await undoRun(here(), run as never)).toBe("Nothing was taken back: somebody has changed it since");
    expect(visits()).toHaveLength(1); expect(said("r1")?.call).toBe("2027-04-01");
  });
  it("starts no other rule, in this window or on another computer, however they wait for each other", async () => {
    const to = (value: string): RuleWords["does"][number] => ({ do: "set", ...LEAD, field: "source", words: "source", value }), when = (field: string, value: string): RuleWords["when"] => ({ on: "record", ...LEAD, is: "becomes", field, words: field, value });
    rule("a", { when: when("stage", "Won"), does: [to("Friend"), { do: "record", ...LEAD, title: "Again", fields: [] }] });
    rule("b", { when: when("source", "Friend"), does: [{ do: "set", ...LEAD, field: "stage", words: "stage", value: "Talking" }] }); rule("c", ADDED);
    const heardIt: object[] = [], tell = portal.tell; portal.tell = (e) => { heardIt.push(e); tell?.(e); };
    await win();
    expect(runs().map((r) => r.rule)).toEqual(["a"]);
    expect(said("r1")).toMatchObject({ stage: "Won", source: "Friend" });
    anew(); for (const e of heardIt) if (mayBeRecord(e as MiniEvent) && (e as { data: { session: string } }).data.session !== "page_1") await recordsWritten(e as MiniEvent);
    await wait(700_000); expect(runs()).toHaveLength(1);
    // The feed came back without a word of who did it: this window knows its own.
    await readyForRecords(true); await settle(); expect(runs()).toHaveLength(1);
  });
  it("a rule that moves a task brings its record along, and that starts nothing; one that changes a record cannot finish its task", async () => {
    portal.tasks.t1 = { id: "t1", title: "Call Acme", column: "todo", assignee: null, updatedAt: 1, commentCount: 0 }; old("r1", { stage: "New" });
    room("dev.mini.teamboard", "board.work")["w:1"] = { value: { t: "work", v: 1, task: "t1", from: "made", title: "Acme", back: { app: APP, key: "record:leads:r1" }, at: 1 }, seq: ++portal.seq, by: "u_ben", at: 1 };
    room(APP, "k3y9k3y9.links")["task:leads:r1"] = { value: { v: 1, task: "t1", title: "Call Acme", column: "To do", done: false }, seq: ++portal.seq, by: "u_ben", at: 1 };
    rule("talk", { when: { on: "record", ...LEAD, is: "becomes", field: "stage", words: "stage", value: "Talking" }, does: [{ do: "shelf" }] });
    await readyForRecords();
    await api.portal("acc", "PATCH", "tasks/t1", { column: "doing", via: "Team rule" }); await settle();
    expect(said("r1")?.stage).toBe("Talking"); expect(runs()).toEqual([]);
    await setRecord(here(), APP, "record:leads:r1", { stage: "Won" }, undefined, { rule: true }); await settle();
    expect(portal.tasks.t1?.column).toBe("doing");
    expect(told.at(-1)).toMatch(/^Its task on the Board stays in Doing: Only a person/);
  });
  it("changes the record a task was made from when somebody does the task, and leaves a task that was made from none", async () => {
    old("r1"); for (const id of ["t1", "t2"]) portal.tasks[id] = { id, title: `Task ${id}`, column: "todo", assignee: null, updatedAt: 1, commentCount: 0 };
    room("dev.mini.teamboard", "board.work")["w:1"] = { value: { t: "work", v: 1, task: "t1", from: "made", title: "Acme", back: { app: APP, key: "record:leads:r1" }, at: 1 }, seq: ++portal.seq, by: "u_ben", at: 1 };
    rule("paid", { when: { on: "done" }, does: [{ do: "set", ...LEAD, field: "paid", words: "paid", value: true }] });
    await api.portal("acc", "PATCH", "tasks/t2", { column: "done" }); await settle();
    expect(runs()).toEqual([]);
    await api.portal("acc", "PATCH", "tasks/t1", { column: "done" }); await settle();
    expect(said("r1")).toMatchObject({ paid: true, stage: "Won" });
    expect(did()).toEqual([["Ticked “paid”"]]);
  });
  it("says why when it cannot: the app is not here, a value is no choice any more, or the record needs more", async () => {
    rule("won", { when: WON.when, does: [{ do: "record", app: { id: "local.gone", name: "Tours" }, table: "tours", one: "tour", fields: [] }, { do: "record", ...VISIT, fields: [] }, { do: "set", ...LEAD, field: "source", words: "source", value: "Radio" }] });
    await win();
    expect(did()).toEqual([["No tour was added in Tours: it is not in your Mini, or does not share its records", "No visit was added in Visits: Visits needs “day” for a new visit", "Its source was not changed: Pipeline has no such field in its leads"]]);
  });
  it("does nothing for somebody who may only look", async () => {
    old("r1"); rule("won", VISITS_TOO); contexts.value = tree("viewer"); await readyForRecords();
    await saves({ r1: { ...said("r1"), stage: "Won" } }); await settle();
    expect(runs()).toEqual([]); expect(visits()).toEqual([]);
  });
});

it("such a rule is taken over from another workspace, and not into a project, whose people may be others", async () => {
  const tables = await sharedTables(), at = { columns: [], people: [PRIYA], done: null, made: tables };
  expect(fitHere(WON, { ...at, whole: true }, [], "workspace").words).toEqual(WON);
  expect(fitHere(WON, at, [], "project").why).toMatch(/which the whole workspace has/);
  expect(fitHere(WON, { ...at, whole: true, made: [] }, [], "workspace").why).toBe("Pipeline is not in your Mini, or does not share its records.");
});

describe("adding a record from outside its app", () => {
  it("is refused for whoever may only look, for what the app does not have, and where nothing is shared", async () => {
    const add = (fields: object, app = "local.visits", table = "visits") => addRecord(here(), app, table, fields as never);
    const day = "2027-03-02";
    expect(await add({ name: "A", day, state: "Maybe" })).toEqual({ ok: false, why: "Visits has no such field in its visits." });
    expect(await add({ name: "A", day, secret: "x" })).toMatchObject({ ok: false });
    expect(await add({ name: "", day })).toEqual({ ok: false, why: "Visits needs “name” for a new visit." });
    expect(await add({ name: "A" }, "local.mine", "things")).toEqual({ ok: false, why: "This app does not share its records with the workspace." });
    portal.viewer = true; expect(await add({ name: "A", day })).toEqual({ ok: false, why: "You can look at this and not change it." }); portal.viewer = false;
    contexts.value = tree("viewer"); expect(await add({ name: "A", day })).toEqual({ ok: false, why: "You can look at this and not change it." }); contexts.value = tree();
    expect(Object.keys(room("local.visits", VISITS))).toEqual([]);
    expect(await add({ name: "A", day })).toMatchObject({ ok: true, name: "A", key: expect.stringMatching(/^record:visits:[a-z0-9]+$/) });
    portal.down = true; expect(await add({ name: "B", day })).toMatchObject({ ok: false, away: true });
  });
  it("asked for twice by the same name is there once", async () => {
    const one = await addRecord(here(), "local.visits", "visits", { name: "A", day: "2027-03-02" }, { id: "x1" }), two = await addRecord(here(), "local.visits", "visits", { name: "A", day: "2027-03-02" }, { id: "x1" });
    expect([one, two]).toMatchObject([{ ok: true, key: "record:visits:x1" }, { ok: true, there: true }]);
    expect(Object.keys(room("local.visits", VISITS))).toEqual(["x1"]);
  });
});
