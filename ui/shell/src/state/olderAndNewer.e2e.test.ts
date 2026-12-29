// A team updates one by one, so a room that Mini's own window reads was also written by a window of before, or of later: docs/dev/TESTING.md,
// "Old and new Minis together". Skips itself unless MINI_E2E_OLDER is there.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { signal } from "@preact/signals";
import { expect, it, vi } from "vitest";
import type { ContextsTree } from "@mini/types";
import type * as Questions from "@mini/types/itemQuestion";
import type * as Rules from "@mini/types/teamRules";
import type { CollabHost } from "../../../../sdk/js/src/collab";
import type * as Records from "../../../../sdk/js/src/teamRecords";
import type { CoreEntry } from "./coreRooms";
import { usePages } from "../../../../tools/e2e/page-of";
import { hasOlder, moduleOf, team, until, type Version } from "../../../../tools/e2e/two-people";

type Call = (method: string, path: string, body?: unknown) => Promise<unknown>;
const as = vi.hoisted(() => ({ call: null as Call | null, actions: [] as object[], said: [] as string[], settings: {} as Record<string, unknown> }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const req = async (method: string, path: string, body?: unknown) => {
    try { return await as.call?.(method, path.replace(/^\/api\/v1/, ""), body); }
    catch (e) { throw new m.HostError(Number(/\b(4\d\d|5\d\d)\b/.exec(String(e))?.[1] ?? 500), { code: "failed", message: String(e) } as never); }
  };
  const portal = (account: string, method: string, path: string, body?: unknown) => req(method, `/portal/${account}/${path}`, body);
  const invoke = async ({ input }: { input: { text: string } }) => { as.said.push(input.text); return { status: "ok", output: {} }; };
  return { ...m, req, api: { ...m.api, portal, invoke, actions: async () => as.actions, coreSettings: async () => as.settings, saveCoreSettings: async (o: object) => { as.settings = { ...as.settings, ...o }; } } };
});
import type { SharedTable } from "./madeRecords";
usePages();

const rules = (v: Version) => moduleOf<typeof Rules>(v, "sdk/types/teamRules.ts"), day = 864e5, at = Date.now(), asha = { id: "ua", name: "Asha" };
const entry = (id: string, value: unknown, seq = 1): CoreEntry => ({ id, value, by: asha.id, at: at - seq, seq }) as CoreEntry;

it.skipIf(!hasOlder)("a rule about a row: a window from before shows it as a newer one, runs nothing for it, keeps all of it and does not take what it did for old", async () => {
  const now = await rules("newer"), was = await rules("older");
  const row = { when: { on: "row", table: { id: "deals", name: "Deals" }, where: { id: "stage", name: "Stage", is: "Won" } }, does: [{ do: "task", title: "Send the contract", to: "who" }] } as Rules.RuleWords;
  const all = [entry(now.ruleId("r1"), now.ruleValue({ ...row, on: true, by: asha, pos: 1 })), entry(now.ruleId("r2"), now.ruleValue({ when: { on: "done" }, does: [{ do: "shelf" }], on: true, by: asha, pos: 2 }))];
  expect(now.rulesOf(all).map((r) => [r.when.on, r.newer])).toEqual([["row", undefined], ["done", undefined]]);
  const [seen, plain] = was.rulesOf(all);
  expect(seen).toMatchObject({ id: "r1", newer: true, does: [], value: all[0].value });
  expect(plain).toMatchObject({ when: { on: "done" }, does: [{ do: "shelf" }] });
  // What it did stands in the list of both, and neither clears it away the day after.
  const run = entry(now.runId("r1", "deals/r-1"), now.runValue({ rule: "r1", words: now.ruleWords(row), item: { app: "dev.mini.tables", key: "deals", title: "Acme" }, steps: [{ words: "Added a task", ok: true }], state: "done", day: "row", who: asha, at }), 3);
  for (const m of [now, was]) { expect(m.runsOf([run]).map((r) => [r.rule, r.state, r.steps.length])).toEqual([["r1", "done", 1]]); expect(m.oldRuns([run], at + day)).toEqual([]); }
});
it.skipIf(!hasOlder)("what a rule of before did, and every rule of before, is read by the window of today as it was", async () => {
  const now = await rules("newer"), was = await rules("older"), column = { id: "c1", name: "Doing" };
  const whens: Rules.When[] = [{ on: "done" }, { on: "added", label: "Client" }, { on: "moved", column }, { on: "given", to: asha }, { on: "late" }, { on: "still", column, days: 3 }, { on: "all", label: "Launch" }, { on: "reached" }, { on: "joined" }, { on: "kept", app: { id: "dev.mini.notes", name: "Notes" } }];
  const all = whens.map((when, pos) => entry(was.ruleId(`r${pos}`), was.ruleValue({ when, does: [when.on === "reached" ? { do: "look" } : { do: "say", text: "Please look", to: asha }], on: true, by: asha, pos }), pos + 1));
  expect(now.rulesOf(all)).toEqual(was.rulesOf(all));
  const runs = whens.map((_, i) => entry(was.runId(`r${i}`, "t1"), was.runValue({ rule: `r${i}`, words: "When a task is done, say so", item: { app: "dev.mini.teamboard", key: "t1", title: "Launch" }, steps: [{ words: "Said it", ok: true, back: { kind: "shelf" } }], state: i % 2 ? "done" : "doing", who: asha, at }), i + 1));
  expect(now.runsOf(runs)).toEqual(was.runsOf(runs));
  expect(now.runsOf(runs)).toHaveLength(whens.length);
});

it.skipIf(!hasOlder)("a rule by which one app the team made changes another: a window from before shows it as a newer one, runs nothing for it and keeps all of it", async () => {
  const now = await rules("newer"), was = await rules("older");
  const orders = { app: { id: "local.orders", name: "Orders" }, table: "sales", one: "sale" }, stock = { app: { id: "local.stock", name: "Stockroom" }, table: "products", one: "product" }, amount = { field: "stock", words: "stock" };
  const other: Rules.RuleWords = { when: { on: "record", is: "added", ...orders }, does: [{ do: "other", ...stock, match: { field: "name", words: "name", from: "product", fromWords: "product" }, ...amount, how: "down", by: { from: "amount", words: "amount" } }] };
  const line: Rules.RuleWords = { when: { on: "record", is: "under", ...stock, ...amount, value: 5 }, does: [{ do: "task", title: "Order more", to: "who" }] };
  const all = [other, line].map((r, i) => entry(now.ruleId(`r${i}`), now.ruleValue({ ...r, on: true, by: asha, pos: i }), i + 1));
  expect(now.rulesOf(all).map((r) => r.newer)).toEqual([undefined, undefined]);
  expect(was.rulesOf(all).map((r) => [r.newer, r.does, r.value])).toEqual(all.map((e) => [true, [], e.value]));
});

it.skipIf(!hasOlder)("several people are asked to approve a record and one yes is enough: somebody with a window from before reads that and answers it, and is waited for no more once it is settled", async () => {
  const now = await moduleOf<typeof Questions>("newer", "sdk/types/itemQuestion.ts"), was = await moduleOf<typeof Questions>("older", "sdk/types/itemQuestion.ts"), { approvalNow } = await import("./recordApproval");
  const names: Record<string, string> = { "user:ua": "Asha", "user:ub": "Ben", "user:uc": "Cleo" }, asked = (from: string, body: string) => ({ id: "m1", conversation: "c1", seq: 4, at, from, body, subject: was.QUESTION_SUBJECT, mentions: ["user:ub", "user:uc"] }) as never;
  const m = asked("user:ua", now.questionBody(now.lookQuestion(["ub", "uc"], "Is the price right?", true))), open = entry(now.askId("m1"), now.askValue(m), 1), q = was.parseQuestion(m);
  if (!q) throw new Error("no question");
  expect(was.isLook(m, q)).toBe(true);
  expect(was.withoutPeople(q.text)).toBe("Does this look good? One yes is enough. Is the price right?");
  const seen = (by: typeof now, who: string, of: CoreEntry[]) => by.waiting([m], of.map(by.parsePickSlot), who, at + 1000).length;
  expect([seen(was, "ub", [open]), seen(was, "uc", [open])]).toEqual([1, 1]);
  // Ben answers in the window from before. That settles it in one of today, whose Mini closes it, so that Cleo's of before asks no more.
  const yes = { ...entry(was.pickId("m1", "ub"), was.pickValue(m, [0]), 2), by: "ub", at: at + 10 } as CoreEntry, stands = (of: CoreEntry[]) => approvalNow(m, q, of.map(now.parsePickSlot), [], (a) => names[a] ?? "", at + 1000);
  expect(stands([open, yes])).toMatchObject({ state: "approved", by: "Ben", people: [{ id: "ub", said: "good" }, { id: "uc" }] });
  const shut = [{ ...open, value: now.askValue(m, { people: 1 }), seq: 3 } as CoreEntry, yes];
  expect([seen(now, "uc", [open, yes]), seen(was, "uc", [open, yes]), seen(was, "uc", shut)]).toEqual([0, 1, 0]);
  expect(was.tallyOf(m, q, shut.map(was.parsePickSlot), at + 1000)).toMatchObject({ open: false, people: 1, lost: false, picked: [["ub"], []] });
  // Asked from a window of before, everybody has to say so, as it was meant there.
  const theirs = asked("user:ua", was.questionBody(was.lookQuestion(["ub", "uc"], "One yes is not much."))), said = now.parseQuestion(theirs);
  expect(said && approvalNow(theirs, said, [open, yes].map(now.parsePickSlot), [], (a) => names[a] ?? "", at + 1000)).toMatchObject({ state: "asked", to: ["Cleo"], note: "One yes is not much." });
}, 60_000);

// ---- a request form of an app made in Builder, filled in with a Mini of today, and what is asked for handled in the app by one of before

const APP = "local.desk", KEY = "k7d2", PACK = "apps/builder/src/core";
const HTML = `<!doctype html><html><head><title>Desk</title></head><body><main></main><script type="application/json" data-mini-tables>{"requests":{"one":"request","title":"what","fields":{"what":"text!","details":"long","due":"date","owner":"text","status":"choice: New, Doing, Done"}}}</script><script>mini.table("requests");</script></body></html>`;
const TABLE: SharedTable = {
  appId: APP, app: "Desk", team: KEY, table: "requests", one: "request", many: "requests", title: "what", required: ["what"], list: "desk.requests.v1",
  fields: [{ name: "what", words: "what", type: "text" }, { name: "details", words: "details", type: "long" }, { name: "due", words: "due", type: "date" }, { name: "status", words: "status", type: "choice", options: ["New", "Doing", "Done"] }],
};
async function pack(file: string): Promise<string> {
  const part = <T>(name: string) => moduleOf<T>("older", `${PACK}/${name}.ts`);
  const { installPackage } = await part<{ installPackage(d: unknown): string }>("package"), { draftOf } = await part<{ draftOf(kind: string): object }>("blueprints"), { withApp } = await part<{ withApp(d: unknown, app: unknown): unknown }>("app/history");
  writeFileSync(file, installPackage(withApp({ ...draftOf("focus"), id: APP, name: "Desk" }, { html: HTML, header: { name: "Desk", description: "What people ask for.", icon: "", permissions: [] }, turns: [], head: -1, snapshots: {} })));
  return file;
}

/** The table as the list action of the app tells Mini of it. */
const LIST = {
  id: "local.desk.requests.list.v1", appId: APP, appName: "Desk", sideEffect: "none", input: { type: "object", properties: { status: { type: "string", enum: ["New", "Doing", "Done"] } } },
  output: { type: "object", "x-record": { one: "request", many: "requests", title: "what", team: KEY, fields: { what: "text", details: "long", due: "date", owner: "text", status: "choice" } }, properties: { items: { type: "array", items: { type: "object", properties: { createdAt: { type: "integer" }, updatedAt: { type: "integer" } } } } } },
};
/** Ben has the app, made and run by a Mini of before, and shares its records. `be`: Mini's window of today is that person's. */
async function desk(portal: Version) {
  const dir = mkdtempSync(join(tmpdir(), "older-and-newer-")), t = await team({ people: [{ name: "Asha", role: "admin" }, { name: "Ben", mini: "older" }, "Cleo"], apps: [], portal });
  let records: Records.TeamRecords | undefined;
  const end = async () => { records?.close(); await t.end(); rmSync(dir, { recursive: true, force: true }); };
  try {
    const [{ activeTeamScope }, { apps, contexts }] = await Promise.all([import("./itemDiscussions"), import("./store")]), ben = t.of("Ben");
    await ben.install(await pack(join(dir, "desk.minipkg")));
    const m = await ben.mini(APP), { openTeamRecords } = await ben.module<typeof Records>("sdk/js/src/teamRecords.ts");
    records = await openTeamRecords({ kv: m.kv, scope: () => m.collab.scope(), workspace: () => ben.context.workspace, appId: () => APP, onScope: () => () => {}, request: (method: string, path: string, body?: unknown) => m.request(method, path, body), hostEvent: (type: string, cb: never) => m.on(type, cb) } as unknown as CollabHost,
      { key: KEY, tables: ["requests"], mine: () => ({ load: async () => [], set: async () => {}, remove: async () => {}, subscribe: () => () => {}, readOnly: false }) });
    await records.checked;
    await records.share({ copy: false });
    const be = async (name: string) => {
      const p = t.of(name);
      as.call = p.call as Call; localStorage.clear(); apps.value = [];
      contexts.value = (await p.call("GET", "/contexts")) as ContextsTree;
      const scope = activeTeamScope.value;
      if (!scope) throw new Error("no team");
      return scope;
    };
    return { t, be, records, end };
  } catch (e) { await end(); throw e; }
}

it.skipIf(!hasOlder).each<Version>(["newer", "older"])("a request form, with a Portal that is %s: what is asked for is a record that a teammate from before works on, and who asked sees how it stands", async (portal) => {
  const { be, records, end } = await desk(portal);
  try {
    const [{ formsIn, requestSeen, saveForm, sayOnRequest, sendAnswers }, { blankMadeForm, formsRoom }, { readTeamRoom }] = await Promise.all([import("./madeForms"), import("./madeFormsModel"), import("./coreRooms")]);
    // Asha has the app and makes a form; Cleo has no such app, and fills it in.
    let scope = await be("Asha");
    const draft = { ...blankMadeForm(TABLE, [TABLE]), name: "Ask the desk" };
    expect(await saveForm(scope, { app: APP, name: "Desk", key: KEY, here: true, forms: [], tables: [TABLE] }, draft)).toMatchObject({ ok: true });
    scope = await be("Cleo");
    const form = (await formsIn(scope)).apps[0]?.forms[0];
    if (!form) throw new Error("no form");
    const sent = await sendAnswers(scope, form, { what: "A second screen", details: "For the new desk" }, "r-1");
    expect(sent).toMatchObject({ ok: true });
    expect(sent).not.toHaveProperty("loose");
    // Ben's Mini has never heard of a form: to him it is a request like any other. He takes it on.
    const rows = records.store("requests"), got = await until("the request at Ben's", async () => (await rows.load()).find((r) => r.id === "r-1")?.value as Record<string, unknown> | undefined, 30_000);
    expect(got).toMatchObject({ what: "A second screen", details: "For the new desk", status: "New" });
    await rows.set("r-1", { ...got, status: "Doing" } as never, got as never);
    const mine = await until("how it stands", async () => (await formsIn(scope)).mine.find((r) => r.now?.words === "Doing"), 30_000);
    expect(mine.request).toMatchObject({ record: "r-1", title: "A second screen", form: { id: form.id } });
    expect(await sayOnRequest(scope, mine, "Any news?")).toBeNull();
    expect((await requestSeen(scope, mine, form)).said.map((c) => [c.text, c.mine])).toEqual([["Any news?", true]]);
    // He takes it out: who asked reads that, and the form is still there for the next one.
    await rows.remove("r-1");
    await until("that it is gone", async () => (await formsIn(scope)).mine.find((r) => r.now?.gone), 30_000);
    expect((await readTeamRoom(scope, APP, formsRoom(KEY))).map((e) => e.id)).toContain(form.id);
  } finally { await end(); }
}, 180_000);

it.skipIf(!hasOlder).each<Version>(["newer", "older"])("a due date that a teammate from before wrote, with a Portal that is %s: Mini tells whom it is for once, on one of their computers, and again only for another day", async (portal) => {
  const { be, records, end } = await desk(portal);
  as.actions = [LIST]; as.said = [];
  try {
    const { forgetDue, tellDue } = await import("./recordDue"), { eventTaps } = await import("./store"), { readAnew } = await import("./sameRead");
    for (const f of eventTaps) f({ type: "apps.changed" } as never);
    const day = (n: number) => { const d = new Date(Date.now() - n * 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
    const rows = records.store("requests"), first = { what: "New chairs", owner: "Cleo", due: day(1), status: "New" };
    await rows.set("r-1", first as never);
    /** Every computer of that person starts with nothing read. */
    const looks = async (name: string) => { await be(name); forgetDue(); readAnew(); await tellDue(); };
    await until("the first word", async () => { await looks("Cleo"); return as.said.length > 0; }, 30_000);
    await looks("Asha"); await looks("Cleo"); await looks("Cleo");
    expect(as.said).toEqual(["New chairs, was due yesterday (Desk)"]);
    const now = (await rows.load()).find((r) => r.id === "r-1")?.value;
    await rows.set("r-1", { ...(now as object), due: day(2) } as never, now as never);
    await until("the other day", async () => { await looks("Cleo"); return as.said.length > 1; }, 30_000);
    // Done by the teammate from before: nobody hears of it any more.
    const then = (await rows.load()).find((r) => r.id === "r-1")?.value;
    await rows.set("r-1", { ...(then as object), due: day(0), status: "Done" } as never, then as never);
    await records.checked; await looks("Cleo"); await looks("Asha");
    expect(as.said).toHaveLength(2);
  } finally { as.actions = []; await end(); }
}, 180_000);

it.skipIf(!hasOlder).each<Version>(["newer", "older"])("a request added from anywhere in Mini, with a Portal that is %s: a teammate from before has it in the app and works on it, and Undo leaves what he changed", async (portal) => {
  const { be, records, end } = await desk(portal);
  as.actions = [LIST];
  try {
    const { eventTaps } = await import("./store"), { addTo } = await import("./addPlaces"), { addForm, begun } = await import("./addPlacesModel"), place = { home: "team" as const, table: TABLE, all: [TABLE] };
    const scope = await be("Cleo"), { form } = addForm(place, true), rows = records.store("requests"), add = (id: string, what: string) => addTo(place, scope, form, { ...begun(place, what, new Date()), details: "By Friday" }, id);
    for (const f of eventTaps) f({ type: "apps.changed" } as never);
    const chairs = await add("r-1", "New chairs"), lamp = await add("r-2", "A lamp");
    // Sent again after an answer that was lost: it is there once.
    expect(await add("r-1", "New chairs")).toMatchObject({ ok: true, name: "New chairs", key: "record:requests:r-1" });
    if (!chairs.ok || !lamp.ok) throw new Error("not added");
    const seen = await until("both", async () => { const r = await rows.load(); return r.length === 2 ? r : null; }), first = seen.find((r) => r.id === "r-1")?.value as object;
    expect(first).toMatchObject({ what: "New chairs", details: "By Friday", status: "New", addedBy: "Cleo" });
    await rows.set("r-1", { ...first, status: "Doing" } as never, first as never);
    await records.checked;
    expect([await chairs.back?.(), await lamp.back?.()]).toEqual([false, true]);
    await until("one of them is taken back", async () => { const r = await rows.load(); return r.length === 1 && r[0].id === "r-1" && (r[0].value as { status?: string }).status === "Doing"; });
  } finally { as.actions = []; await end(); }
}, 180_000);

/** The team whose inbox is shown. */
const front = signal<{ account: string; org: string; orgName: string } | null>(null);
it.skipIf(!hasOlder).each<Version>(["newer", "older"])("somebody follows a record, with a Portal that is %s: what a teammate from before changes in it comes to their inbox, and that he removed it", async (portal) => {
  const { be, records, end } = await desk(portal);
  as.actions = [LIST]; as.settings = {};
  try {
    const { madeOf } = await import("./inboxLogic"), { follow, follows, recordRows, wireFollows } = await import("./recordFollows"), { NO_FOLLOWS } = await import("./recordFollowLogic"), { wireMade } = await import("./inboxAppsAll"), { eventTaps } = await import("./store"), { readAnew } = await import("./sameRead");
    const rows = records.store("requests"), first = { what: "New chairs", status: "New" };
    await rows.set("r-1", first as never);
    const scope = await be("Cleo"), news = () => { readAnew(); for (const f of eventTaps) f({ type: "apps.changed" } as never); }, item = { scope, appId: APP, key: "record:requests:r-1", title: "New chairs" };
    news();
    follows.value = NO_FOLLOWS;
    wireMade(() => front.value); wireFollows(() => front.value);
    front.value = { account: scope.account ?? "", org: scope.orgId ?? "", orgName: "Acme" };
    await until("the choice", () => follow(item, true), 30_000);
    expect(recordRows.value).toEqual([]);
    const now = (await rows.load()).find((r) => r.id === "r-1")?.value as object;
    await rows.set("r-1", { ...now, status: "Doing" } as never, now as never);
    const said = await until("his change", () => { news(); return recordRows.value[0]; }, 30_000);
    // A Portal from before keeps no changes: then it says who changed the record, and not what.
    expect(said.note).toMatchObject({ sender: "Ben", body: portal === "newer" ? "Status: Doing" : "", made: { what: "changed", name: "New chairs in Desk" } });
    await rows.remove("r-1");
    const gone = await until("that he removed it", () => { news(); return recordRows.value.find((r) => madeOf(r.note)?.what === "removed"); }, 30_000);
    expect(gone.note).toMatchObject({ sender: "Ben", made: { name: "New chairs in Desk" } });
  } finally { front.value = null; as.actions = []; as.settings = {}; await end(); }
}, 180_000);

it.skipIf(!hasOlder).each<Version>(["newer", "older"])("a record and its task, with a Portal that is %s: what a teammate from before does to one of them stays, and the next change of status here brings the two together", async (portal) => {
  const { t, be, records, end } = await desk(portal);
  as.actions = [LIST];
  try {
    // One after the other: these know each other, and all at once each waits for the next.
    const { eventTaps } = await import("./store"), { putTask } = await import("./firstDayStore"), { readTeamRoom, writeTeamRoom } = await import("./coreRooms"), { setRecord, WORK_ROOM } = await import("./madeRecords"), { STARTER_APPS } = await import("./starterApps"), { placePath } = await import("./starters");
    const { linksSettle, missed, opsHeard, recordShown } = await import("./recordLinks"), { linksRoom, recordKeyOf, recordsRoom } = await import("@mini/types/recordLinks");
    for (const f of eventTaps) f({ type: "apps.changed" } as never);
    linksSettle.ms = 10;
    const rows = records.store("requests"), key = recordKeyOf({ table: "requests", id: "r-1" }), room = recordsRoom(KEY, "requests"), BOARD = STARTER_APPS.task.id;
    await rows.set("r-1", { what: "New chairs", status: "New" } as never);
    const scope = await be("Asha"), ben = t.of("Ben");
    const heard = (target: string, ops: object[]) => opsHeard({ type: "portal.collab.ops", mine: true, account: scope.account, orgId: scope.orgId, scope: { kind: "workspace", workspaceId: scope.workspaceId }, target: { id: target }, data: { ops } } as never);
    const record = async () => (await readTeamRoom(scope, APP, room)).find((e) => e.id === "r-1"), said = async () => (await record())?.value as Record<string, unknown> | undefined;
    const link = async () => { missed({ type: "portal.resync" } as never); return (await readTeamRoom(scope, APP, linksRoom(KEY)))[0]?.value as Record<string, unknown> | undefined; };
    await until("the record", record, 30_000);
    const put = await putTask(scope, "New chairs"), work = { t: "work", v: 1, task: put.id, from: "made", title: "New chairs", back: { app: APP, key }, at: Date.now() };
    const wrote = await writeTeamRoom(scope, BOARD, WORK_ROOM, "test", [{ op: "set", id: "w-1", value: work }]);
    heard(`${BOARD}/${WORK_ROOM}`, [{ op: "set", id: "w-1", value: work, seq: wrote?.applied[0]?.seq, by: scope.self?.id, at: Date.now() }]);
    await until("the task on the record", async () => { const l = await link(); return l?.task === put.id && l.says === "New"; }, 30_000);
    // Ben moves the task on his Board, which leaves the record as it was. Opened here, the record says where its task is and keeps its own word.
    const task = async (method: string, body?: unknown) => ((await ben.call(method, `/portal/${ben.account}/tasks/${put.id}`, body)) as { task: { column: string } }).task;
    const { board } = (await ben.call("GET", `/portal/${ben.account}/${placePath(scope)}/board`)) as { board: { columns: { id: string; name: string }[] } };
    const column = (name: string) => board.columns.find((c) => c.name.toLowerCase().includes(name))?.id ?? "";
    await task("PATCH", { column: column("done"), base: { column: (await task("GET")).column } });
    await recordShown({ scope, appId: APP, key });
    expect(await link()).toMatchObject({ task: put.id, done: true, says: "New" });
    expect(await said()).toEqual({ what: "New chairs", status: "New" });
    // Something else of the record is changed here: the task stays where Ben put it.
    const change = async (fields: object) => {
      expect(await setRecord(scope, APP, key, fields as never)).toMatchObject({ ok: true });
      const e = await record();
      heard(`${APP}/${room}`, [{ op: "set", ...e }]);
      await new Promise((r) => setTimeout(r, 500));
    };
    await change({ owner: "Cleo" });
    expect((await task("GET")).column).toBe(column("done"));
    // He sets the status in his app, where no Mini moves the task along: the next change here does.
    const had = await until("the words at Ben's", async () => { const r = (await rows.load()).find((x) => x.id === "r-1")?.value as Record<string, unknown> | undefined; return r?.owner ? r : undefined; }, 30_000);
    await rows.set("r-1", { ...had, status: "Doing" } as never, had as never);
    await until("his status", async () => (await said())?.status === "Doing", 30_000);
    await change({ owner: "Asha" });
    expect((await task("GET")).column).toBe(column("doing") || column("progress"));
    expect(await said()).toEqual({ what: "New chairs", status: "Doing", owner: "Asha" });
    expect(await link()).toMatchObject({ task: put.id, says: "Doing" });
    // He takes the record out. The task is the team's work and stays.
    await rows.remove("r-1");
    await until("that it is gone", async () => !(await record()), 30_000);
    await recordShown({ scope, appId: APP, key });
    expect(await link()).toBeUndefined();
    expect((await task("GET")).column).toBe(column("doing") || column("progress"));
  } finally { as.actions = []; await end(); }
}, 180_000);
