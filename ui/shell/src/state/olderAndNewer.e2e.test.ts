// A team updates one by one, so a room that Mini's own window reads was also written by a window of before, or of later: docs/dev/TESTING.md,
// "Old and new Minis together". Skips itself unless MINI_E2E_OLDER is there.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import type { ContextsTree } from "@mini/types";
import type * as Rules from "@mini/types/teamRules";
import type { CollabHost } from "../../../../sdk/js/src/collab";
import type * as Records from "../../../../sdk/js/src/teamRecords";
import type { CoreEntry } from "./coreRooms";
import { usePages } from "../../../../tools/e2e/page-of";
import { hasOlder, moduleOf, team, until, type Version } from "../../../../tools/e2e/two-people";

type Call = (method: string, path: string, body?: unknown) => Promise<unknown>;
const as = vi.hoisted(() => ({ call: null as Call | null }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const req = async (method: string, path: string, body?: unknown) => {
    try { return await as.call?.(method, path.replace(/^\/api\/v1/, ""), body); }
    catch (e) { throw new m.HostError(Number(/\b(4\d\d|5\d\d)\b/.exec(String(e))?.[1] ?? 500), { code: "failed", message: String(e) } as never); }
  };
  return { ...m, req, api: { ...m.api, actions: async () => [] } };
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

// ---- a request form of an app made in Builder, filled in with a Mini of today, and what is asked for handled in the app by one of before

const APP = "local.desk", KEY = "k7d2", PACK = "apps/builder/src/core";
const HTML = `<!doctype html><html><head><title>Desk</title></head><body><main></main><script type="application/json" data-mini-tables>{"requests":{"one":"request","title":"what","fields":{"what":"text!","details":"long","due":"date","status":"choice: New, Doing, Done"}}}</script><script>mini.table("requests");</script></body></html>`;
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

it.skipIf(!hasOlder).each<Version>(["newer", "older"])("a request form, with a Portal that is %s: what is asked for is a record that a teammate from before works on, and who asked sees how it stands", async (portal) => {
  const dir = mkdtempSync(join(tmpdir(), "request-form-")), t = await team({ people: [{ name: "Asha", role: "admin" }, { name: "Ben", mini: "older" }, "Cleo"], apps: [], portal });
  let records: Records.TeamRecords | undefined;
  const [{ activeTeamScope }, { formsIn, requestSeen, saveForm, sayOnRequest, sendAnswers }, { blankMadeForm, formsRoom }, { apps, contexts }, { readTeamRoom }] = await Promise.all([import("./itemDiscussions"), import("./madeForms"), import("./madeFormsModel"), import("./store"), import("./coreRooms")]);
  try {
    const ben = t.of("Ben");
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
  } finally { records?.close(); await t.end(); rmSync(dir, { recursive: true, force: true }); }
}, 180_000);
