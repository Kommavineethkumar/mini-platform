// A team updates one by one: the records an app made in Builder shares, with a real Portal and a real Mini for each person,
// some of today and some from before (tools/e2e/two-people.ts, `mini: "older"`). Whatever the mix, nobody loses what they wrote.
// Skips itself unless MINI_E2E_BINARY and MINI_E2E_OLDER are both there: docs/dev/TESTING.md, "Old and new Minis together".
import { timesHere } from "@mini/types/recordTimes";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Window } from "happy-dom";
import { afterAll, describe, expect, it } from "vitest";
import type { RecordRow, RecordStore, RecordValue, TeamRecords, TeamRecordsOptions } from "../../../sdk/js/src/teamRecords";
import type { CollabHost } from "../../../sdk/js/src/collab";
import type * as Package from "../src/core/package";
import type * as Blueprints from "../src/core/blueprints";
import type * as History from "../src/core/app/history";
import type * as Ready from "../src/core/ready/index";
import type * as Runtime from "../src/core/app/runtime";
import type * as Surfaces from "../src/core/app/surfaces";
import type * as Zip from "../src/core/zip";
import type * as Teams from "../src/core/teamApps";
import { fakeTeam } from "./fakeTeam";
import type { OwnFiles } from "../../../sdk/js/src/teamFiles";
import { BROUGHT_IN, importBook } from "../src/core/app/broughtIn";
import { JOINED_FROM } from "../src/core/app/joined";
import { type AppRecord, readTables, recordTools } from "../src/core/app/records";
import type * as Hands from "../src/core/app/hand";
import { hasOlder, moduleOf, team, until, type Version } from "../../../tools/e2e/two-people";

const APP = "local.deals", VERSIONS: Version[] = ["newer", "older"], WAIT = 60_000;
type Team = Awaited<ReturnType<typeof team>>;

const dir = mkdtempSync(join(tmpdir(), "older-and-newer-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
/** The app as Builder of that version makes it. */
const made = new Map<Version, Promise<string>>();
const packageOf = (v: Version) => {
  const now = made.get(v) ?? (async () => {
    const part = <T>(name: string) => moduleOf<T>(v, `apps/builder/src/core/${name}.ts`);
    const { installPackage } = await part<typeof Package>("package"), { draftOf } = await part<typeof Blueprints>("blueprints"), { withApp } = await part<typeof History>("app/history"), { makeReady } = await part<typeof Ready>("ready/index");
    const file = join(dir, `${v}.minipkg`), { html, header } = await makeReady("desk");
    writeFileSync(file, installPackage(withApp({ ...draftOf("focus"), id: APP, name: "Deals" }, { html, header, turns: [], head: -1, snapshots: {} })));
    return file;
  })();
  made.set(v, now);
  return now;
};

const page = (fields: Record<string, string>, more: object = {}) =>
  `<!doctype html><html><head><title>Leads</title></head><body><main></main><script type="application/json" data-mini-tables>${JSON.stringify({ leads: { one: "lead", title: "company", ...more, fields } })}</script><script>mini.table("leads");</script></body></html>`;
const WAS = page({ company: "text!", phone: "text", client: "text", notes: "long" });
const NOW = page({ company: "text!", mobile: "text", customer: "record: customer", notes: "long", photo: "file" }, { moved: { mobile: "phone", customer: "client: text" } });
/** The app as Builder of that version packs it, from this page. */
async function packOf(v: Version, id: string, version: string, html: string, news?: string, teamKey?: string): Promise<string> {
  const part = <T>(name: string) => moduleOf<T>(v, `apps/builder/src/core/${name}.ts`);
  const { installPackage } = await part<typeof Package>("package"), { draftOf } = await part<typeof Blueprints>("blueprints"), { withApp } = await part<typeof History>("app/history");
  const draft = { ...draftOf("focus"), id, name: "Leads", version, ...(teamKey ? { teamKey } : {}), ...(news ? { sent: [{ version, at: 1, news: [{ version, at: 1, text: news }] }] } : {}) } as never;
  const file = join(dir, `${v}-${id}-${version}.minipkg`);
  writeFileSync(file, installPackage(withApp(draft, { html, header: { name: "Leads", description: "Who might buy.", icon: "", permissions: [] }, turns: [], head: -1, snapshots: {} } as never)));
  return file;
}

/** The records before anybody shares them: not what this is about. */
const own = (rows: RecordRow[] = []): RecordStore => ({ load: async () => rows, set: async () => {}, remove: async () => {}, subscribe: () => () => {}, readOnly: false });
/** The files that somebody put on records, as their own device keeps them. */
const filesOf = (all: Record<string, string>): OwnFiles => ({ ids: async () => Object.keys(all), read: async (id) => all[id] ?? null, write: async (id, a) => { all[id] = a; } });
interface Seat { r: TeamRecords; lost: unknown[][]; rows(): Promise<Record<string, RecordValue>> }
/** One person with the app open. `sdk`: the version of Builder the app was made with, whose records script is in its page. */
async function sit(t: Team, who: string, opened: TeamRecords[], sdk?: Version, files?: Record<string, string>, rows?: RecordRow[]): Promise<Seat> {
  const p = t.of(who), m = await p.mini(APP), lost: unknown[][] = [];
  const { openTeamRecords } = await moduleOf<{ openTeamRecords(host: CollabHost, o: TeamRecordsOptions): Promise<TeamRecords> }>(sdk ?? p.version, "sdk/js/src/teamRecords.ts");
  const r = await openTeamRecords({
    kv: m.kv, scope: () => m.collab.scope(), workspace: () => p.context.workspace, appId: () => APP, onScope: () => () => {},
    request: (method: string, path: string, body?: unknown) => m.request(method, path, body), hostEvent: (type: string, cb: never) => m.on(type, cb),
  } as unknown as CollabHost, { key: "k3y9", tables: ["deals"], mine: () => own(rows), ...(files ? { files: { fields: { deals: ["photo"] }, own: filesOf(files) } } : {}) });
  opened.push(r);
  r.onLost?.((...a) => { lost.push(a); });
  await r.checked;
  return { r, lost, rows: async () => Object.fromEntries((await r.store("deals").load()).map((x) => [x.id, x.value])) };
}
const joined = async (s: Seat) => { await until("the shared records", () => s.r.state().shared, WAIT); if (s.r.state().using !== "team") await s.r.join(); };
const same = (what: string, seats: Seat[], want: Record<string, unknown>) => until(what, async () => { for (const s of seats) expect(await s.rows()).toEqual(want); return true; }, WAIT);
async function withTeam(o: { asha?: Version; ben?: Version; portal: Version }, run: (t: Team, opened: TeamRecords[]) => Promise<void>) {
  const t = await team({ people: [{ name: "Asha", mini: o.asha ?? "newer" }, { name: "Ben", mini: o.ben ?? "newer" }], apps: [], portal: o.portal }), opened: TeamRecords[] = [];
  try { for (const p of t.people) await p.install(await packageOf(p.version)); await run(t, opened); }
  finally { for (const r of opened) r.close(); await t.end(); }
}

describe.skipIf(!hasOlder)("a team that updates one by one", () => {
  describe.each(VERSIONS)("with a Portal that is %s", (portal) => {
    it.each<[Version, Version, Version]>([["newer", "older", "older"], ["older", "newer", "newer"], ["newer", "newer", "older"], ["newer", "newer", "newer"]])("Asha's Mini is %s, Ben's is %s with an app that is %s: both keep what they wrote, also with no connection", (asha, ben, app) => withTeam({ asha, ben, portal }, async (t, opened) => {
      const a = await sit(t, "Asha", opened), b = await sit(t, "Ben", opened, app);
      await a.r.share({ copy: false });
      await a.r.store("deals").set("acme", { name: "Acme", stage: "new", note: "" });
      await joined(b);
      await b.r.store("deals").set("beta", { name: "Beta", stage: "new", note: "" });
      const start = { acme: { name: "Acme", stage: "new", note: "" }, beta: { name: "Beta", stage: "new", note: "" } };
      await same("both deals at both", [a, b], start);
      // Ben loses the network. Both change the same deal, each something else, and Ben adds one and removes one.
      await t.of("Ben").offline();
      await until("Ben to be offline", () => b.r.state().offline, WAIT);
      await b.r.store("deals").set("acme", { ...start.acme, note: "From the train" }, start.acme);
      await b.r.store("deals").set("gamma", { name: "Gamma", stage: "new", note: "Also from the train" });
      await b.r.store("deals").remove("beta");
      await a.r.store("deals").set("acme", { ...start.acme, stage: "won" }, start.acme);
      await a.r.comment("deals", "acme", "Won it, @Ben!");
      await t.of("Ben").online();
      await same("everything at both", [a, b], { acme: { name: "Acme", stage: "won", note: "From the train" }, gamma: { name: "Gamma", stage: "new", note: "Also from the train" } });
      await until("the comment at Ben's", () => b.r.comments("deals", "acme").length === 1, WAIT);
      await until("Ben to be back", () => !b.r.state().offline, WAIT);
      await b.r.comment("deals", "acme", "Cake!");
      await until("the answer at Asha's", () => a.r.comments("deals", "acme").length === 2, WAIT);
      expect([a.lost, b.lost, a.r.state().unsent, b.r.state().unsent]).toEqual([[], [], 0, 0]);
    }), 240_000);
  });

  const row = (name: string, note = "") => ({ name, note });
  it.each(VERSIONS)("a change that waits in a Mini that is %s goes out from the other version, once the person opened that", (from) => withTeam({ ben: from, portal: "newer" }, async (t, opened) => {
    const to = from === "older" ? "newer" : "older", a = await sit(t, "Asha", opened), b = await sit(t, "Ben", opened), ben = t.of("Ben");
    await a.r.share({ copy: false });
    await a.r.store("deals").set("acme", row("Acme"));
    await joined(b);
    await same("Acme at Ben's", [b], { acme: row("Acme") });
    await ben.offline();
    await until("Ben to be offline", () => b.r.state().offline, WAIT);
    await b.r.store("deals").set("acme", row("Acme", "From the train"), row("Acme"));
    await b.r.store("deals").set("beta", row("Beta"));
    b.r.close();
    await ben.update(to);
    const again = await sit(t, "Ben", opened);
    await same("what waits, on Ben's screen", [again], { acme: row("Acme", "From the train"), beta: row("Beta") });
    await ben.online();
    await same("it at both", [a, again], { acme: row("Acme", "From the train"), beta: row("Beta") });
    expect([again.lost, again.r.state().unsent]).toEqual([[], 0]);
  }), 240_000);

  it("the Portal is updated under two people at work: what they wrote meanwhile and who can do what are all there, also after somebody tried to put the older one back", () => withTeam({ ben: "older", portal: "older" }, async (t, opened) => {
    const a = await sit(t, "Asha", opened), b = await sit(t, "Ben", opened), want: Record<string, unknown> = {};
    await a.r.share({ copy: false });
    await joined(b);
    expect(a.r.state()).toMatchObject({ canSetRoles: false, can: "manage" });
    const away = async (back: () => Promise<unknown>) => {
      await t.portal.stop();
      for (const [who, s] of [["Asha", a], ["Ben", b]] as const) { const id = `${who}-${Object.keys(want).length}`; await s.r.store("deals").set(id, row(id)); want[id] = row(id); }
      await until("both to be offline", () => a.r.state().offline && b.r.state().offline, WAIT);
      await back();
      await same("everything at both", [a, b], want);
    };
    await away(() => t.portal.start("newer"));
    await until("levels to be there", () => a.r.state().canSetRoles, WAIT);
    await a.r.setRole({ can: "add" });
    await a.r.setRole({ can: "edit", person: { id: t.of("Ben").id, name: "Ben" } });
    const said = a.r.roles();
    expect(said).toMatchObject({ all: "add", people: { [t.of("Ben").id]: { can: "edit" } } });
    // An older Portal does not open what a newer one has written to, and leaves it as it is.
    await away(async () => { await expect(t.portal.start("older")).rejects.toThrow("migrated by a newer portal"); await t.portal.start("newer"); });
    await until("levels to be back", () => a.r.state().canSetRoles, WAIT);
    expect(a.r.roles()).toEqual(said);
  }), 240_000);

  it.each(VERSIONS)("who can do what holds for a Mini that is %s, and what it may not send is said and given back", (ben) => withTeam({ ben, portal: "newer" }, async (t, opened) => {
    const a = await sit(t, "Asha", opened), b = await sit(t, "Ben", opened), deals = b.r.store("deals");
    await a.r.setRole({ can: "add" });
    await a.r.share({ copy: false });
    await a.r.store("deals").set("acme", row("Acme"));
    await joined(b);
    await same("Acme at Ben's", [b], { acme: row("Acme") });
    await deals.set("beta", row("Beta"));
    await deals.set("beta", row("Beta", "Mine"), row("Beta"));
    await expect(deals.set("acme", row("Acme", "Not mine"), row("Acme"))).rejects.toThrow();
    await expect(deals.remove("acme")).rejects.toThrow();
    await same("only what Ben may do", [a, b], { acme: row("Acme"), beta: row("Beta", "Mine") });
    // With no connection he adds one, and Asha says meanwhile that he only looks.
    await t.of("Ben").offline();
    await until("Ben to be offline", () => b.r.state().offline, WAIT);
    await deals.set("gamma", row("Gamma", "From the train"));
    await a.r.setRole({ can: "view" });
    await t.of("Ben").online();
    await until("his words to come back to Ben", () => b.lost.length, WAIT);
    expect(b.lost).toEqual([["deals", "gamma", row("Gamma", "From the train"), expect.any(String)]]);
    await same("no Gamma", [a, b], { acme: row("Acme"), beta: row("Beta", "Mine") });
  }), 240_000);

  // A Mini from before levels takes "not for you" as an answer to what waits: it says so and gives the words back, where a newer one
  // keeps them until the records are the person's again. Neither lets them go without a word.
  it.each(VERSIONS)("what waits while the records are not shared with somebody is sent later or given back, never gone: a Mini that is %s", (ben) => withTeam({ ben, portal: "newer" }, async (t, opened) => {
    const a = await sit(t, "Asha", opened), b = await sit(t, "Ben", opened), beta = row("Beta", "From the train");
    await a.r.share({ copy: false });
    await a.r.store("deals").set("acme", row("Acme"));
    await joined(b);
    await same("Acme at Ben's", [b], { acme: row("Acme") });
    await t.of("Ben").offline();
    await until("Ben to be offline", () => b.r.state().offline, WAIT);
    await b.r.store("deals").set("beta", beta);
    await a.r.setRole({ can: "none" });
    await t.of("Ben").online();
    if (ben === "newer") await until("nothing of it on Ben's screen", async () => !("acme" in (await b.rows())), WAIT);
    else {
      await until("his words to come back to Ben", () => b.lost.length, WAIT);
      expect(b.lost).toEqual([["deals", "beta", beta, expect.any(String)]]);
    }
    await a.r.store("deals").set("acme", row("Acme", "Meanwhile"), row("Acme"));
    expect(await a.rows()).toEqual({ acme: row("Acme", "Meanwhile") });
    await a.r.setRole({ can: "edit" });
    if (ben === "older") {
      await same("Ben's records again", [b], { acme: row("Acme", "Meanwhile") });
      await until("Ben to be back", () => !b.r.state().offline, WAIT);
      await b.r.store("deals").set("beta", beta);
    }
    await same("all of it at both", [a, b], { acme: row("Acme", "Meanwhile"), beta });
  }), 240_000);

  // Changes made with no connection join up with a teammate's (sdk/js/src/teamJoin.ts), and what both changed is asked. A teammate's
  // Mini, their app and the Portal may never have heard of it.
  it.each(VERSIONS)("both changed one deal, with a Portal that is %s and a teammate from before: the rest joins up, and what both changed stays asked until it is answered", (portal) => withTeam({ asha: "older", portal }, async (t, opened) => {
    const a = await sit(t, "Asha", opened), b = await sit(t, "Ben", opened), ben = t.of("Ben"), was = { name: "Acme", stage: "new", note: "" };
    await a.r.share({ copy: false });
    await a.r.store("deals").set("acme", was);
    await a.r.store("deals").set("beta", row("Beta"));
    await joined(b);
    await same("both deals at Ben's", [b], { acme: was, beta: row("Beta") });
    await ben.offline();
    await until("Ben to be offline", () => b.r.state().offline, WAIT);
    await b.r.store("deals").set("acme", { name: "Acme", stage: "won", note: "From the train" }, was);
    await b.r.store("deals").remove("beta");
    await a.r.store("deals").set("acme", { ...was, note: "From the office" }, was);
    await a.r.store("deals").set("beta", row("Beta", "Rang them"), row("Beta"));
    await ben.online();
    const now = { acme: { name: "Acme", stage: "won", note: "From the office" }, beta: row("Beta", "Rang them") };
    await same("what only one of them changed, at both", [a, b], now);
    const asked = () => b.r.clashes().map((c) => [c.kind, c.id, c.field, c.mine, c.theirs]).sort();
    const questions = [["field", "acme", "note", "From the train", "From the office"], ["removed", "beta", undefined, undefined, undefined]];
    await until("both questions", () => asked().length === 2, WAIT);
    expect(asked()).toEqual(questions);
    // He opens an app that an older Builder made over the same records, and then his own again.
    b.r.close();
    const before = await sit(t, "Ben", opened, "older");
    await same("the same records there", [before], now);
    before.r.close();
    const again = await sit(t, "Ben", opened);
    await until("both questions again", () => again.r.clashes().length === 2, WAIT);
    for (const c of again.r.clashes()) await again.r.settleClash(c.key, c.kind === "field" ? "both" : "mine");
    await same("his answers at both", [a, again], { acme: { ...now.acme, note: "From the office\n\nFrom the train" } });
    expect([again.r.clashes(), a.lost, b.lost, again.lost]).toEqual([[], [], [], []]);
  }), 240_000);

  it("what waited in an older Mini and a teammate changed meanwhile is asked or given back by the one it was updated to", () => withTeam({ ben: "older", portal: "older" }, async (t, opened) => {
    const a = await sit(t, "Asha", opened), b = await sit(t, "Ben", opened), ben = t.of("Ben");
    await a.r.share({ copy: false });
    for (const id of ["acme", "beta"]) await a.r.store("deals").set(id, row(id));
    await joined(b);
    await same("both deals at Ben's", [b], { acme: row("acme"), beta: row("beta") });
    await ben.offline();
    await until("Ben to be offline", () => b.r.state().offline, WAIT);
    await b.r.store("deals").set("acme", row("acme", "From the train"), row("acme"));
    await b.r.store("deals").set("beta", row("beta", "Also from the train"), row("beta"));
    await a.r.store("deals").set("acme", row("acme", "From the office"), row("acme"));
    await a.r.store("deals").remove("beta");
    b.r.close();
    await ben.update("newer");
    await ben.online();
    const again = await sit(t, "Ben", opened), left = () => [...again.lost.map((l) => (l[2] as RecordValue)?.note), ...again.r.clashes().map((c) => (c.kind === "gone" ? (c.mine as RecordValue).note : c.mine))].sort();
    await same("what Asha made of them, at both", [a, again], { acme: row("acme", "From the office") });
    await until("his words, asked or given back", () => left().length === 2, WAIT);
    expect(left()).toEqual(["Also from the train", "From the train"]);
  }), 240_000);

  // A teammate gets the app from the team's catalogue, whatever they and the Portal have, and then its update.
  // The team's saved views stand in a room of their own (sdk/js/src/teamKept.ts), which neither an older Mini nor an older Portal knows by name.
  it.each(VERSIONS)("saved views of the team, with a Portal that is %s and a teammate from before: only who may changes them, his records go on, and he has them once he is updated", (portal) => withTeam({ ben: "older", portal }, async (t, opened) => {
    const a = await sit(t, "Asha", opened), b = await sit(t, "Ben", opened), ben = t.of("Ben"), won = { table: "deals", name: "Won", state: { by: { stage: "won" } } };
    await a.r.share({ copy: false });
    await a.r.views.save("v1", won);
    await a.r.store("deals").set("acme", row("Acme"));
    await joined(b);
    expect((b.r as { views?: unknown }).views).toBeUndefined();
    await b.r.store("deals").set("beta", row("Beta"));
    await same("both deals at both", [a, b], { acme: row("Acme"), beta: row("Beta") });
    // Levels need the Portal to be updated too: before that, everybody who writes may change it.
    if (portal === "newer") await a.r.setRole({ can: "add" });
    b.r.close();
    await ben.update();
    const again = await sit(t, "Ben", opened);
    await until("the view at Ben's", async () => again.r.state().using === "team" && !again.r.state().opening && (await again.r.views.list()).length === 1, WAIT);
    expect(await again.r.views.list()).toMatchObject([{ id: "v1", value: won, mine: false }]);
    if (portal === "newer") {
      await until("what Ben may do", () => !again.r.views.may("v1"), WAIT);
      await expect(again.r.views.remove("v1", 1)).rejects.toThrow("not change it");
    } else expect(again.r.views.may("v1")).toBe(true);
    await again.r.views.save("v2", { ...won, name: "Mine" });
    await until("Ben's view at Asha's", async () => (await a.r.views.list()).length === 2, WAIT);
  }), 240_000);

  // What a new record starts from is kept the same way, in a room beside the views (docs/design/builder-app-starts.md).
  it.each(VERSIONS)("templates of the team, with a Portal that is %s and a teammate from before: only who may changes them, his records go on, and he has them once he is updated", (portal) => withTeam({ ben: "older", portal }, async (t, opened) => {
    const a = await sit(t, "Asha", opened), b = await sit(t, "Ben", opened), ben = t.of("Ben"), desk = { table: "deals", name: "Desk", state: { set: { stage: "won", note: "Ask for half first", due: { in: 14 } } } };
    await a.r.share({ copy: false });
    await a.r.starts.save("s1", desk);
    await a.r.store("deals").set("acme", row("Acme", "Ask for half first"));
    await joined(b);
    expect((b.r as { starts?: unknown }).starts).toBeUndefined();
    await b.r.store("deals").set("beta", row("Beta"));
    await b.r.store("deals").set("acme", row("Acme", "Paid"), row("Acme", "Ask for half first"));
    await same("both deals at both", [a, b], { acme: row("Acme", "Paid"), beta: row("Beta") });
    // Nothing he does takes one away, a leave and a return included.
    await b.r.leave();
    await b.r.join();
    expect(await a.r.starts.list()).toMatchObject([{ id: "s1", value: desk, mine: true }]);
    if (portal === "newer") await a.r.setRole({ can: "add" });
    b.r.close();
    await ben.update();
    const again = await sit(t, "Ben", opened);
    await until("the template at Ben's", async () => again.r.state().using === "team" && !again.r.state().opening && (await again.r.starts.list()).length === 1, WAIT);
    expect(await again.r.starts.list()).toMatchObject([{ id: "s1", value: desk, mine: false }]);
    if (portal === "newer") {
      await until("what Ben may do", () => !again.r.starts.may("s1"), WAIT);
      await expect(again.r.starts.remove("s1", 1)).rejects.toThrow("not change it");
    } else expect(again.r.starts.may("s1")).toBe(true);
    await again.r.starts.save("s2", { ...desk, name: "Mine" });
    await until("Ben's template at Asha's", async () => (await a.r.starts.list()).length === 2, WAIT);
    // Asha renames hers while he has it open.
    await a.r.starts.save("s1", { ...desk, name: "Desk, two weeks" }, 1);
    await until("the new name at Ben's", async () => (await again.r.starts.list()).some((x) => (x.value as { name: string }).name === "Desk, two weeks"), WAIT);
    expect([a.lost, b.lost, again.lost]).toEqual([[], [], []]);
  }), 240_000);

  it.each(VERSIONS)("somebody who joins brings the records they had, with a Portal that is %s: what a teammate from before made of the same one stays", (portal) => withTeam({ asha: "older", portal }, async (t, opened) => {
    const soon = Date.now() + 60_000, a = await sit(t, "Asha", opened), b = await sit(t, "Ben", opened, undefined, undefined, [{ id: "acme", value: row("Acme", "Ben's own"), at: soon }, { id: "beta", value: row("Beta"), at: soon }]);
    await a.r.share({ copy: false });
    await a.r.store("deals").set("acme", row("Acme", "Asha's"));
    await until("the shared records", () => b.r.state().shared, WAIT);
    await b.r.share({ copy: true });
    await same("hers as it was and his beside it, at both", [a, b], { acme: row("Acme", "Asha's"), beta: row("Beta") });
    await a.r.store("deals").set("beta", row("Beta", "Rang them"), row("Beta"));
    await same("her change to his", [a, b], { acme: row("Acme", "Asha's"), beta: row("Beta", "Rang them") });
    expect([a.r.state().using, b.r.state().using, a.lost, b.lost]).toEqual(["team", "team", [], []]);
  }), 240_000);

  // Two records of the same customer become one: the one that stays says which it was joined from, beside its fields (sdk/js/src/joinedRecords.ts).
  // And a team goes through its records in a meeting, in a room of its own, and what it decides is a comment (sdk/js/src/teamMeet.ts).
  it.each(VERSIONS)("two records made one, and a meeting about them, with a Portal that is %s and a teammate from before: his change keeps what was joined, he reads the decision, and all of it comes apart again", (portal) => withTeam({ ben: "older", portal }, async (t, opened) => {
    const a = await sit(t, "Asha", opened), b = await sit(t, "Ben", opened), ben = t.of("Ben"), kept = { name: "Acme Ltd", note: "", "~:joined": ["acme"] };
    const said = (s: Seat, id: string) => s.r.comments("deals", id).map((c) => c.text);
    await a.r.share({ copy: false });
    await a.r.store("deals").set("acme", row("Acme"));
    await a.r.store("deals").set("ltd", row("Acme Ltd"));
    await joined(b);
    await same("both deals at Ben's", [b], { acme: row("Acme"), ltd: row("Acme Ltd") });
    await b.r.comment("deals", "acme", "They pay late");
    await until("his words at Asha's", () => said(a, "acme").length === 1, WAIT);
    await a.r.store("deals").set("ltd", kept, row("Acme Ltd"));
    await a.r.store("deals").remove("acme");
    await same("the one that stays, at both", [a, b], { ltd: kept });
    expect([said(a, "ltd"), said(b, "ltd")]).toEqual([["They pay late"], []]);
    // Ben changes it with no connection, as an app that keeps what it does not know does, and Asha goes through it in a meeting.
    await ben.offline();
    await until("Ben to be offline", () => b.r.state().offline, WAIT);
    await b.r.store("deals").set("ltd", { ...kept, note: "Moved to Pune" }, kept);
    const meeting = { v: 1, name: "Monday", table: "deals", ids: ["ltd"], at: 0, began: 1, moved: 1, seen: [0], later: [], lead: { id: t.of("Asha").id, name: "Asha" } };
    await a.r.meets.save("m-1", meeting);
    a.r.meets.be("m-1");
    await a.r.decide("deals", "ltd", "Ask for half first", "m-1");
    await ben.online();
    const now = { ...kept, note: "Moved to Pune" };
    await same("his change at both, and what was joined with it", [a, b], { ltd: now });
    await until("the decision at Ben's", () => said(b, "ltd").length === 1, WAIT);
    await b.r.comment("deals", "ltd", "Agreed");
    await until("his answer at Asha's", () => said(a, "ltd").length === 3, WAIT);
    expect([said(a, "ltd"), said(b, "ltd")]).toEqual([["They pay late", "Ask for half first", "Agreed"], ["Ask for half first", "Agreed"]]);
    // He is updated: everything is there. Then she takes it back, and each deal has its own words again.
    b.r.close();
    await ben.update();
    const again = await sit(t, "Ben", opened);
    await until("all of it at Ben's", async () => said(again, "ltd").length === 3 && (await again.r.meets.list()).length === 1, WAIT);
    expect(again.r.comments("deals", "ltd").map((c) => (c as { meet?: string }).meet)).toEqual([undefined, "m-1", undefined]);
    expect(await again.r.meets.list()).toMatchObject([{ id: "m-1", value: meeting, mine: false }]);
    await a.r.store("deals").set("acme", row("Acme"));
    await a.r.store("deals").set("ltd", { name: now.name, note: now.note }, now);
    await same("two deals again", [a, again], { acme: row("Acme"), ltd: { name: "Acme Ltd", note: "Moved to Pune" } });
    expect([said(again, "acme"), said(again, "ltd")]).toEqual([["They pay late"], ["Ask for half first", "Agreed"]]);
    expect([a.lost, b.lost, again.lost]).toEqual([[], [], []]);
  }), 240_000);

  // An answer says which comment it answers, and what settles a talk stands beside the comments (sdk/js/src/commentTalk.ts).
  it.each(VERSIONS)("answers, a settled talk and changed words, with a Portal that is %s and a teammate from before: he reads every word and nothing that is none, and what he says goes on", (portal) => withTeam({ ben: "older", portal }, async (t, opened) => {
    const a = await sit(t, "Asha", opened), b = await sit(t, "Ben", opened), ben = t.of("Ben");
    const said = (s: Seat) => s.r.comments("deals", "acme").map((c) => `${c.by}: ${c.text}`), keyOf = (s: Seat, text: string) => s.r.comments("deals", "acme").find((c) => c.text === text)?.key ?? "";
    await a.r.share({ copy: false });
    await a.r.store("deals").set("acme", row("Acme"));
    await joined(b);
    await same("the deal at Ben's", [b], { acme: row("Acme") });
    await b.r.comment("deals", "acme", "Who calls them?");
    await until("his question at Asha's", () => said(a).length === 1, WAIT);
    await a.r.comment("deals", "acme", "I do", keyOf(a, "Who calls them?"));
    await a.r.recomment(keyOf(a, "I do"), "I do, on Monday");
    await a.r.settle(keyOf(a, "Who calls them?"), true);
    const both = ["Ben: Who calls them?", "Asha: I do, on Monday"];
    await until("her answer at Ben's", () => said(b).length === 2 && said(b)[1] === both[1], WAIT);
    expect([said(a), said(b)]).toEqual([both, both]);
    expect(a.r.comments("deals", "acme").map((c) => !!c.done)).toEqual([true, true]);
    // He goes on as he always did, and takes back a word of his.
    await b.r.comment("deals", "acme", "Not before ten");
    await b.r.comment("deals", "acme", "Typo");
    await until("both of them at Asha's", () => said(a).length === 4, WAIT);
    await b.r.uncomment(keyOf(b, "Typo"));
    const all = [...both, "Ben: Not before ten"];
    await until("the one he took back to go", () => said(a).length === 3, WAIT);
    expect([said(a), said(b)]).toEqual([all, all]);
    // He is updated: which answers which, and what is settled, is there for him too, and he can open it again.
    b.r.close();
    await ben.update();
    const again = await sit(t, "Ben", opened);
    await until("all of it at Ben's", () => said(again).length === 3, WAIT);
    const how = (s: Seat) => s.r.comments("deals", "acme").map((c) => [c.text, c.re === keyOf(s, "Who calls them?"), !!c.changed, !!c.done]);
    expect(how(again)).toEqual([["Who calls them?", false, false, true], ["I do, on Monday", true, true, true], ["Not before ten", false, false, false]]);
    await again.r.settle(keyOf(again, "Who calls them?"), false);
    await until("it open at Asha's", () => how(a).every((c) => c[3] === false), WAIT);
    expect([said(a), said(again), a.lost, b.lost, again.lost]).toEqual([all, all, [], [], []]);
  }), 240_000);

  // The Portal keeps what a record was before (sdk/js/src/teamPast.ts). A Mini from before that writes as ever, and what it wrote can be put back too.
  it("what a record was before, once the Portal is updated: a change by a teammate from before is there, goes back, and he goes on from it", () => withTeam({ ben: "older", portal: "older" }, async (t, opened) => {
    const a = await sit(t, "Asha", opened), b = await sit(t, "Ben", opened);
    await a.r.share({ copy: false });
    await a.r.store("deals").set("acme", row("Acme", "Call Lee"));
    await joined(b);
    await same("Acme at Ben's", [b], { acme: row("Acme", "Call Lee") });
    // Nothing keeps it yet, so nothing is offered.
    expect(a.r.state().past).toBe(false);
    a.r.close(); b.r.close();
    await t.portal.stop();
    await t.portal.start("newer");
    const [asha, ben] = [await sit(t, "Asha", opened), await sit(t, "Ben", opened)];
    await until("the records at both", async () => (await asha.rows()).acme && (await ben.rows()).acme, WAIT);
    await until("that it is kept", () => asha.r.state().past, WAIT);
    await ben.r.store("deals").set("acme", row("Acme"), row("Acme", "Call Lee"));
    await ben.r.store("deals").set("beta", row("Beta"));
    await same("Ben's changes at Asha's", [asha], { acme: row("Acme"), beta: row("Beta") });
    const { changes } = await asha.r.past.read({ table: "deals", id: "acme" });
    expect(changes).toMatchObject([{ kind: "edit", mine: false, by: { name: "Ben" }, before: row("Acme", "Call Lee"), after: row("Acme") }]);
    expect(await asha.r.past.putBack("deals", [{ id: "acme", value: row("Acme", "Call Lee"), base: row("Acme") }])).toEqual({ done: ["acme"], left: [] });
    await same("what was put back, at both", [asha, ben], { acme: row("Acme", "Call Lee"), beta: row("Beta") });
    await ben.r.store("deals").remove("acme");
    await until("it to be gone", async () => !(await asha.rows()).acme, WAIT);
    const gone = await asha.r.past.read({ table: "deals", gone: true });
    expect(gone.changes).toMatchObject([{ kind: "gone", id: "acme", by: { name: "Ben" } }]);
    await asha.r.past.putBack("deals", [{ id: "acme", value: row("Acme", "Call Lee"), base: null }]);
    await same("the record, back at both", [asha, ben], { acme: row("Acme", "Call Lee"), beta: row("Beta") });
  }), 240_000);
  it.each(VERSIONS)("a time that a teammate in another country put in, with a Portal that is %s and an older Mini between them", (portal) => withTeam({ ben: "older", portal }, async (t, opened) => {
    const was = process.env.TZ, at = (zone: string) => { process.env.TZ = zone; };
    try {
      at("Asia/Kolkata");
      const a = await sit(t, "Asha", opened), b = await sit(t, "Ben", opened), acme = { ...row("Acme"), visit: "2026-12-29T02:30" };
      await a.r.share({ copy: false });
      await a.r.store("deals").set("acme", acme);
      await joined(b);
      const seen = async (s: Awaited<ReturnType<typeof sit>>) => (await s.rows()).acme as Record<string, unknown> | undefined;
      await until("it at Ben's", async () => (await seen(b))?.visit === acme.visit, WAIT);
      // He changes another word of it, with all that his version was given.
      const his = (await seen(b)) as Record<string, unknown>;
      await b.r.store("deals").set("acme", { ...his, note: "Bring the plan" }, his);
      await until("his word at Asha's", async () => (await seen(a))?.note === "Bring the plan", WAIT);
      expect(await seen(a)).toEqual({ ...acme, note: "Bring the plan" });
      a.r.close();
      at("Europe/London");
      const inLondon = await sit(t, "Asha", opened);
      await until("the same moment in London", async () => (await seen(inLondon))?.visit === "2026-12-28T21:00", WAIT);
      // He puts it at another time: that stands as he wrote it.
      const now = (await seen(b)) as Record<string, unknown>;
      await b.r.store("deals").set("acme", { ...now, visit: "2026-12-30T09:00" }, now);
      await until("his time in London", async () => (await seen(inLondon))?.visit === "2026-12-30T09:00", WAIT);
      // And it can be changed again: nobody is asked which of the two it is.
      const hers = (await seen(inLondon)) as Record<string, unknown>;
      await inLondon.r.store("deals").set("acme", { ...hers, visit: "2026-12-31T10:00" }, hers);
      await until("her new time at Ben's", async () => (await seen(b))?.visit === "2026-12-31T10:00", WAIT);
      expect([a.lost, b.lost, inLondon.lost]).toEqual([[], [], []]);
      expect(inLondon.r.clashes()).toEqual([]);
    } finally { if (was === undefined) delete process.env.TZ; else process.env.TZ = was; }
  }), 240_000);

  it.each(VERSIONS)("an app with a live view of its records, with a Portal that is %s and in a Mini from before: both read the same there, and nobody more than the app shows them", (portal) => withTeam({ ben: "older", portal }, async (t, opened) => {
    const html = `<!doctype html><html><head><title>Deals</title></head><body><main></main><script type="application/json" data-mini-tables>${JSON.stringify({ deals: { one: "deal", title: "name", fields: { name: "text!", stage: "choice: New | Doing | Done", note: "text" } } })}</script><script>mini.table("deals");</script></body></html>`;
    const file = await packOf("newer", APP, "0.2.0", html, undefined, "k3y9");
    for (const p of t.people) await p.install(file);
    const card = (who: string, show = "now") => t.of(who).action(`${APP}.live.v1`, { show }), open = async (who: string) => ((await card(who)).items ?? []).map((i: { title: string }) => i.title).sort();
    const a = await sit(t, "Asha", opened), deal = (name: string, stage = "New") => ({ name, stage, note: "" });
    await a.r.share({ copy: false });
    await a.r.store("deals").set("acme", deal("Acme"));
    // Ben has never opened it.
    await until("Acme on Ben's Dashboard", async () => (await open("Ben")).includes("Acme"), WAIT);
    const b = await sit(t, "Ben", opened, "newer");
    await joined(b);
    await b.r.store("deals").set("beta", deal("Beta"));
    await until("both deals on both", async () => { for (const p of t.people) expect(await open(p.name)).toEqual(["Acme", "Beta"]); return true; }, WAIT);
    await b.r.store("deals").set("acme", deal("Acme", "Done"), deal("Acme"));
    await until("what Ben finished to be off both", async () => { for (const p of t.people) expect(await open(p.name)).toEqual(["Beta"]); return true; }, WAIT);
    if (portal === "newer") {
      await a.r.setRole({ can: "none" });
      await until("nothing of the team's on Ben's", async () => !/Acme|Beta/.test(JSON.stringify([await card("Ben"), await card("Ben", "deals:new")])), WAIT);
      expect(await open("Asha")).toEqual(["Beta"]);
      await a.r.setRole({ can: "edit" });
      await until("Beta on Ben's again", async () => (await open("Ben")).includes("Beta"), WAIT);
    }
    b.r.close();
    await t.of("Ben").update();
    await until("the same once he is updated", async () => (await open("Ben")).join() === "Beta", WAIT);
  }), 240_000);

  it.each(VERSIONS)("records put in order by hand and pinned, with a Portal that is %s and a teammate whose app is from before: what they change meanwhile and the place both stay", (portal) => withTeam({ ben: "older", portal }, async (t, opened) => {
    const { handKeeper } = await moduleOf<typeof Hands>("newer", "apps/builder/src/core/app/hand.ts"), a = await sit(t, "Asha", opened), b = await sit(t, "Ben", opened);
    await a.r.share({ copy: false });
    for (const [n, id] of ["acme", "beta", "corn"].entries()) await a.r.store("deals").set(id, { ...row(id), createdAt: 1000 + n });
    await joined(b);
    const was = await until("all three at Ben's", async () => { const r = await b.rows(); return Object.keys(r).length === 3 ? r : null; }, WAIT) as Record<string, Record<string, unknown>>;
    // The page's own code for it, over the records as they are here.
    let here = await a.rows() as Record<string, Record<string, unknown>>;
    const work: Promise<unknown>[] = [], hand = handKeeper({ rows: () => Object.entries(here).map(([id, v]) => ({ ...v, id })) as never, one: (_, id) => (here[id] ? { ...here[id], id } as never : undefined), may: () => true, who: () => "", put: (_, { id, ...next }, { id: __, ...from }) => { here[id] = next; work.push(a.r.store("deals").set(id, next as never, from as never)); } })("deals");
    const order = () => Object.keys(here).sort((x, y) => (hand.key(x) < hand.key(y) ? -1 : 1));
    expect(order()).toEqual(["corn", "beta", "acme"]);
    hand.move("acme", null, "corn");
    hand.pin("beta", true);
    // Ben saves both as he had them before that.
    await Promise.all([...work, b.r.store("deals").set("acme", { ...was.acme, note: "From Ben" }, was.acme), b.r.store("deals").set("beta", { ...was.beta, note: "From Ben" }, was.beta)]);
    await until("both changes of both", async () => {
      for (const s of [a, b]) { here = await s.rows() as typeof here; expect([order(), hand.pinned("beta"), hand.pinned("acme"), here.acme.note, here.beta.note]).toEqual([["acme", "corn", "beta"], true, false, "From Ben", "From Ben"]); }
      return true;
    }, WAIT);
    // And as he has them now: the place he knows nothing of goes along.
    await b.r.store("deals").set("acme", { ...here.acme, name: "Acme Ltd" }, here.acme);
    await until("the new name, at the top", async () => { here = await a.rows() as typeof here; return here.acme.name === "Acme Ltd" && order()[0] === "acme"; }, WAIT);
  }), 240_000);

  it("an app that shows what a record was before, in a Mini that cannot ask for it yet", () => withTeam({ ben: "older", portal: "newer" }, async (t, opened) => {
    const a = await sit(t, "Asha", opened), b = await sit(t, "Ben", opened, "newer");
    await a.r.share({ copy: false });
    await a.r.store("deals").set("acme", row("Acme"));
    await joined(b);
    await b.r.store("deals").set("acme", row("Acme", "From Ben"), row("Acme"));
    await same("Ben's change at both", [a, b], { acme: row("Acme", "From Ben") });
    await until("that it is kept", () => a.r.state().past, WAIT);
    await expect(b.r.past.read({ table: "deals", id: "acme" })).rejects.toThrow("Update Mini to see what these records were before.");
    b.r.close();
    await t.of("Ben").update();
    const again = await sit(t, "Ben", opened);
    await until("the history at Ben's, once he is updated", () => again.r.state().past, WAIT);
    expect((await again.r.past.read({ table: "deals", id: "acme" })).changes).toMatchObject([{ kind: "edit", mine: true, after: row("Acme", "From Ben") }, { kind: "add", by: { name: "Asha" } }]);
  }), 240_000);

  it.each<[Version, Version, Version]>([["newer", "older", "older"], ["newer", "older", "newer"], ["newer", "newer", "older"], ["older", "newer", "newer"]])("an app from a %s Builder, a Portal that is %s and a teammate's Mini that is %s: it arrives, and so does its update", (by, portal, has) => withTeam({ asha: by, ben: has, portal }, async (t) => {
    let packed: Record<string, string> = {};
    const [asha, ben] = [t.of("Asha"), t.of("Ben")], id = "local.leads", send = async (version: string, html: string, news?: string) => {
      const file = await packOf(by, id, version, html, news);
      const sent = await asha.call("POST", "/packages/publish", { path: file, account: asha.account, scope: { kind: "workspace", id: t.workspace } });
      if (sent.listing?.status === "pending") await t.admin("POST", `/listings/${sent.listing.id}/decide`, { decision: "approve" });
      // Builder of the teammate's version can make a copy of it, and his Mini keeps every file as it was packed (below).
      const { indexZip } = await moduleOf<typeof Zip>(has, "apps/builder/src/core/zip.ts"), files: Record<string, string> = {};
      for (const [path, entry] of indexZip(new Uint8Array(readFileSync(file)))) files[path] = await entry.text();
      expect(files["builder-source.json"]).toContain("mini-tables");
      packed = files;
      return until(`${version} in the catalogue`, async () => { const c = await ben.call("GET", `/portal/${ben.account}/catalog?org=${t.org}&workspace=${t.workspace}`); return c.items.find((i: { packageId: string; version: string }) => i.packageId === id && i.version === version); }, WAIT);
    };
    const kept = () => {
      const dir = join(ben.home, "profile", "packages", id), own = readdirSync(dir).map((sha) => join(dir, sha)).find((d) => readFileSync(join(d, "manifest.json"), "utf8") === packed["manifest.json"]);
      return Object.fromEntries(Object.keys(packed).map((path) => [path, own ? readFileSync(join(own, path), "utf8") : ""]));
    };
    const has1 = async () => (await ben.call("GET", "/apps")).find((a: { id: string }) => a.id === id)?.version;
    await send("1.0.1", WAS);
    await ben.add({ kind: "catalog", from: ben.account, packageId: id, version: "1.0.1" });
    expect(await has1()).toBe("1.0.1");
    await send("1.0.2", by === "newer" ? NOW : WAS, "Leads have a photo now.");
    await ben.add({ kind: "catalog", from: ben.account, packageId: id, version: "1.0.2" });
    expect(await has1()).toBe("1.0.2");
    expect(kept()).toEqual(packed);
  }), 240_000);

  const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==", photo = (id: string) => ({ id, name: `${id}.png`, type: "image/png", size: 16 });
  it.each(VERSIONS)("files on records, with a Portal that is %s: a teammate from before them loses none, and theirs come once they are updated", (portal) => withTeam({ ben: "older", portal }, async (t, opened) => {
    const his = { mb0photo02: PNG }, a = await sit(t, "Asha", opened, undefined, { mb0photo01: PNG }), b = await sit(t, "Ben", opened, undefined, his), ben = t.of("Ben");
    await a.r.share({ copy: false });
    const acme = { ...row("Acme"), photo: photo("mb0photo01") }, beta = { ...row("Beta"), photo: photo("mb0photo02") };
    await a.r.store("deals").set("acme", acme);
    await joined(b);
    await same("Acme at Ben's", [b], { acme });
    // He changes a word of a record with a file, and puts one of his own on another.
    await b.r.store("deals").set("acme", { ...acme, note: "Seen" }, acme);
    await b.r.store("deals").set("beta", beta);
    const all = { acme: { ...acme, note: "Seen" }, beta };
    await same("both, each with its file named", [a, b], all);
    b.r.close();
    await ben.update("newer");
    const again = await sit(t, "Ben", opened, undefined, his);
    await same("both after the update", [again], all);
    expect(await again.r.files?.url(acme.photo)).toBe(PNG);
    // What he put there before is his to send: nothing goes by itself.
    await until("his own file to be offered", () => again.r.files?.held() === 1, WAIT);
    await again.r.files?.shareHeld();
    await until("it at Asha's", async () => (await a.r.files?.url(beta.photo).catch(() => "")) === PNG, WAIT);
    expect([a.lost, b.lost, again.lost]).toEqual([[], [], []]);
  }), 240_000);
});

// The records script of a page is the one of the Builder it was made with. Two teammates with two versions of one app, each made by
// another Builder, work over the same records: here over one storage, as the shared ones are read and written.
describe.skipIf(!hasOlder)("two versions of one app, made by an older and a newer Builder, over the same records", () => {
  type Rec = Record<string, unknown> & { id: string };
  interface Table { all(): Rec[]; get(id: string): Rec | null; add(r: object): Rec; update(id: string, patch: object): Rec; remove(id: string): Rec | null; restore(r: object): Rec }
  const storage = () => {
    const kv = new Map<string, unknown>(), copy = (v: unknown) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
    return { kv, host: { watch: () => undefined, cap: async (_c: string, op: string, args: Record<string, unknown> = {}) => {
      const starts = [...kv.keys()].filter((k) => k.startsWith(String(args.prefix ?? ""))).sort();
      if (op === "getPrefix") return { entries: starts.map((key) => ({ key, value: copy(kv.get(key)) })) };
      if (op === "list") return { keys: starts };
      if (op === "get") return { value: copy(kv.get(String(args.key))) };
      if (op === "getMany") return { values: Object.fromEntries((args.keys as string[]).filter((k) => kv.has(k)).map((k) => [k, copy(kv.get(k))])) };
      if (op === "set") kv.set(String(args.key), copy(args.value));
      if (op === "setMany") for (const [k, v] of Object.entries(args.entries as object)) kv.set(k, copy(v));
      if (op === "delete") kv.delete(String(args.key));
      if (op === "deleteMany") for (const k of args.keys as string[]) kv.delete(k);
      return { ok: true };
    } } };
  };
  type Storage = ReturnType<typeof storage>;
  /** Opens the app as that Builder makes it, does something in it and closes it again. */
  async function run<T>(s: Storage, by: Version, act: (leads: Table) => T, html = by === "older" ? WAS : NOW): Promise<T> {
    const { appBootSource } = await moduleOf<typeof Runtime>(by, "apps/builder/src/core/app/runtime.ts"), { surfacesOf } = await moduleOf<typeof Surfaces>(by, "apps/builder/src/core/app/surfaces.ts");
    const win = new Window();
    Object.defineProperty(win, "parent", { value: { postMessage: () => undefined } });
    new Function("window", "document", appBootSource(surfacesOf(html)))(win, win.document);
    const mb = (win as unknown as { __mb: { kv(h: unknown): void; start(fn: (l: unknown, s: unknown, m: { table(n: string): Table }) => void): Promise<void>; flush(): Promise<void> } }).__mb;
    mb.kv(s.host);
    let out: T | undefined;
    await mb.start((_l, _s, m) => { out = act(m.table("leads")); });
    await mb.flush();
    return out as T;
  }
  const one = (l: Table) => l.all()[0] as Rec;

  it("a field with another name: each sees what the other put in, and nothing beside it goes", async () => {
    const s = storage(), { id } = await run(s, "older", (l) => l.add({ company: "Acme", phone: "1", client: "Birch Ltd", notes: "Call" }));
    expect(await run(s, "newer", one)).toMatchObject({ company: "Acme", mobile: "1", notes: "Call" });
    await run(s, "newer", (l) => l.update(id, { mobile: "2", photo: { id: "mb0photo01", name: "a.png", type: "image/png", size: 16 } }));
    expect(await run(s, "older", one)).toMatchObject({ phone: "2" });
    await run(s, "older", (l) => l.update(id, { notes: "Called" }));
    expect(await run(s, "newer", one)).toMatchObject({ mobile: "2", notes: "Called", photo: { id: "mb0photo01" } });
    await run(s, "older", (l) => l.update(id, { phone: "3" }));
    expect(await run(s, "newer", one)).toMatchObject({ mobile: "3", photo: { id: "mb0photo01" } });
    await run(s, "older", (l) => l.restore(l.remove(id) as Rec));
    expect(await run(s, "newer", one)).toMatchObject({ mobile: "3", photo: { id: "mb0photo01" } });
  });

  it("what stands beside a time says which moment it is, until the older version writes another time there", async () => {
    const VISIT = page({ company: "text!", visit: "datetime", notes: "long" }), s = storage(), { id } = await run(s, "newer", (l) => l.add({ company: "Acme", visit: "2026-12-29T02:30" }), VISIT);
    const key = [...s.kv.keys()].find((k) => k.endsWith(id)) as string, kept = () => s.kv.get(key) as Record<string, unknown>;
    // As a teammate's change arrives here.
    s.kv.set(key, { ...kept(), "~at:visit": "2026-12-29T02:30+05:30" });
    expect(await run(s, "older", one, VISIT)).toMatchObject({ visit: "2026-12-29T02:30" });
    await run(s, "older", (l) => l.update(id, { notes: "Bring the plan" }), VISIT);
    expect(kept()).toMatchObject({ visit: "2026-12-29T02:30", "~at:visit": "2026-12-29T02:30+05:30", notes: "Bring the plan" });
    await run(s, "older", (l) => l.update(id, { ...one(l), visit: "2026-12-30T09:00" }), VISIT);
    expect(timesHere(kept())).toMatchObject({ visit: "2026-12-30T09:00", notes: "Bring the plan" });
    expect(await run(s, "newer", one, VISIT)).toMatchObject({ visit: "2026-12-30T09:00", notes: "Bring the plan" });
  });

  it("a picture that became several: who has the app from before takes none away, and the older Builder neither", async () => {
    const pic = (n: number) => ({ id: `mb0photo0${n}`, name: `${n}.png`, type: "image/png", size: 16 }), MANY = page({ company: "text!", notes: "long", photo: "files" }), both = [pic(1), pic(2)];
    const s = storage(), { id } = await run(s, "newer", (l) => l.add({ company: "Acme", photo: pic(1) }));
    expect(await run(s, "newer", one, MANY)).toMatchObject({ photo: [pic(1)] });
    await run(s, "newer", (l) => l.update(id, { photo: both }), MANY);
    expect(await run(s, "newer", one)).toMatchObject({ photo: pic(1) });
    // A form there saves every field it shows.
    await run(s, "newer", (l) => l.update(id, { ...one(l), notes: "Seen" }));
    expect(await run(s, "newer", one, MANY)).toMatchObject({ photo: both, notes: "Seen" });
    await run(s, "older", (l) => l.update(id, { ...one(l), notes: "Seen twice" }));
    expect(await run(s, "newer", one, MANY)).toMatchObject({ photo: both, notes: "Seen twice" });
    // A Builder of this morning knew one picture only: it puts the others beside the field, where they are found again.
    const key = [...s.kv.keys()].find((k) => k.endsWith(id)) as string, { photo: _, ...rest } = s.kv.get(key) as Record<string, unknown>;
    s.kv.set(key, { ...rest, photo: null, "~photo": both, "~~photo": "null" });
    expect(await run(s, "newer", one, MANY)).toMatchObject({ photo: both });
  });

  it("a word that became a record of another app: the older version goes on with its name", async () => {
    const s = storage(), { id } = await run(s, "older", (l) => l.add({ company: "Acme", client: "Birch Ltd" })), birch = { ref: "local.crm/customers/c1", name: "Birch & Co" };
    expect(await run(s, "newer", one)).toMatchObject({ customer: { ref: "", name: "Birch Ltd" } });
    await run(s, "newer", (l) => l.update(id, { customer: birch }));
    const seen = await run(s, "older", one);
    expect(seen.client).toBe("Birch & Co");
    // A form there saves every field it shows.
    await run(s, "older", (l) => l.update(id, { client: seen.client, notes: "Seen" }));
    expect(await run(s, "newer", one)).toMatchObject({ customer: birch, notes: "Seen" });
  });

  it("what does not fit is said where somebody writes it now: what the older version put there stays, and is in nobody's way", async () => {
    const STARS = page({ company: "text!", stars: "number", start: "date", end: "date", notes: "long" }, { checks: { stars: "1 to 5", end: "after start" }, defaults: { stars: 3, start: "today" } });
    const s = storage(), { id } = await run(s, "older", (l) => l.add({ company: "Acme", stars: 9, start: "2026-12-29", end: "2026-12-20" }), STARS), odd = { company: "Acme", stars: 9, start: "2026-12-29", end: "2026-12-20" };
    expect(await run(s, "newer", one, STARS)).toMatchObject(odd);
    // A form there saves every field it shows.
    await run(s, "newer", (l) => l.update(id, { ...one(l), notes: "Rang them" }), STARS);
    expect(await run(s, "older", one, STARS)).toMatchObject({ ...odd, notes: "Rang them" });
    await run(s, "newer", (l) => { expect(() => l.update(id, { stars: 8 })).toThrow("The stars must be from 1 to 5."); return l.update(id, { stars: 4 }); }, STARS);
    // What a new one starts with is written down with it, so everybody reads the same.
    await run(s, "newer", (l) => l.add({ company: "Birch" }), STARS);
    const all = await run(s, "newer", (l) => l.all(), STARS);
    expect(all.find((r) => r.company === "Birch")).toMatchObject({ stars: 3, start: expect.stringMatching(/^\d{4}-/) });
    const byName = (rows: Rec[]) => Object.fromEntries(rows.map((r) => [r.company, [r.stars, r.start, r.end, r.notes]]));
    expect(byName(await run(s, "older", (l) => l.all(), STARS))).toEqual(byName(all));
  });

  it("a record that another was joined into: the older version changes it, and a link to the one that went still finds it", async () => {
    const s = storage(), was = await run(s, "older", (l) => l.add({ company: "Acme" })), kept = await run(s, "older", (l) => l.add({ company: "Acme Ltd", notes: "Call" }));
    const key = [...s.kv.keys()].find((k) => k.endsWith(kept.id)) as string;
    // As Mini's window keeps it when a person joins the two (src/core/app/bulk.ts).
    s.kv.set(key, { ...(s.kv.get(key) as object), [JOINED_FROM]: [was.id] });
    await run(s, "older", (l) => l.remove(was.id));
    expect((await run(s, "older", (l) => l.all())).map((r) => r.id)).toEqual([kept.id]);
    await run(s, "older", (l) => l.update(kept.id, { notes: "Called" }));
    await run(s, "older", (l) => l.restore(l.remove(kept.id) as Rec));
    expect(await run(s, "newer", (l) => l.get(was.id))).toMatchObject({ id: kept.id, company: "Acme Ltd", notes: "Called" });
  });

  it("what a record got by itself at a stage: the older version shows it and goes on with it, and what somebody changed there is not taken back", async () => {
    const STAGES = page({ company: "text!", stage: "choice: New|Won|Lost", next: "text", owner: "text", notes: "long" }, { rules: { "stage: Won": { next: "Send the contract", owner: "Priya" } } });
    const s = storage(), { id } = await run(s, "older", (l) => l.add({ company: "Acme", stage: "New", owner: "Sam" }), STAGES);
    await run(s, "newer", (l) => l.update(id, { stage: "Won" }), STAGES);
    const won = await run(s, "older", one, STAGES);
    expect(won).toMatchObject({ stage: "Won", next: "Send the contract", owner: "Priya" });
    // A form there saves every field it shows.
    await run(s, "older", (l) => l.update(id, { ...one(l), next: "Ring first", notes: "They said yes" }), STAGES);
    type Why = { text: string; undo(): unknown } | null;
    const why = (l: Table) => (l as unknown as { why(id: string): Why }).why(id);
    expect(await run(s, "newer", (l) => why(l)?.text, STAGES)).toBe("Stage became Won, so Owner is Priya.");
    await run(s, "newer", (l) => { why(l)?.undo(); }, STAGES);
    expect(await run(s, "older", one, STAGES)).toMatchObject({ stage: "Won", next: "Ring first", owner: "Sam", notes: "They said yes" });
    // Moved there it does nothing by itself, and nobody is told that it did.
    await run(s, "older", (l) => l.update(id, { stage: "New", next: "" }), STAGES);
    await run(s, "older", (l) => l.update(id, { stage: "Won" }), STAGES);
    expect(await run(s, "newer", (l) => [one(l).next, one(l).owner, why(l)?.text ?? ""], STAGES)).toEqual(["", "Sam", ""]);
  });

  it("an import is taken back whole, and what somebody with the older version changed since stays", async () => {
    const s = storage(), { tables } = readTables(NOW), tools = recordTools({ record: 60_000, text: 5_000, rows: 5_000 } as never), book = importBook(tools, tables, BROUGHT_IN);
    const moves = ["Acme", "Birch"].map((company, i) => ({ table: "leads", from: null, to: { id: `r${i}`, createdAt: i + 1, updatedAt: i + 1, company, mobile: `${i}`, customer: null, notes: "", photo: null } as unknown as AppRecord }));
    for (const m of book.stamp(moves)) s.kv.set(`tb:leads:${m.to?.id}`, m.to);
    await run(s, "older", (l) => l.update("r1", { notes: "Rang them" }));
    const rows = () => [...s.kv].filter(([k]) => k.startsWith("tb:leads:")).map(([, v]) => tools.read(tables[0] as never, v)).filter((r) => r !== null);
    const [brought] = book.list(rows), back = book.back(brought?.id ?? "", rows, () => true);
    expect(back.moves.map((m) => [m.from?.company, m.to])).toEqual([["Acme", null]]);
    expect(back.later.map((x) => x.r.company)).toEqual(["Birch"]);
  });
});

describe.skipIf(!hasOlder)("what a team asks of an app, read and written by an older and a newer Builder", () => {
  it("a problem is an ask to the older one, an answer from either is the last word to both, and nobody's ask goes", async () => {
    const about = { app: "com.acme.sales-0a1b2c", name: "Sales" }, all = fakeTeam();
    const open = async (v: Version, id: string, name: string) => (await (await moduleOf<typeof Teams>(v, "apps/builder/src/core/teamApps.ts")).openTeamApps(all.person(id, name) as never)) as Teams.TeamApps;
    const asha = await open("newer", "ua", "Asha"), chen = await open("newer", "uc", "Chen"), old = (await open("older", "ub", "Ben")) as unknown as Omit<Teams.TeamApps, "asks"> & { asks(): { id: string; text: string; by: string; wants: string[]; doneBy?: string }[]; changed(id: string, project: string): Promise<void> };
    all.put("team-apps", "ask~a1~uc", "uc", { v: 1, text: "The total is wrong", by: "Chen", about, kind: "problem", version: "1.0.2" });
    await old.want("ask~a1~uc", true);
    expect(old.asks()).toMatchObject([{ text: "The total is wrong", by: "Chen", about, wants: ["You"] }]);
    // "Not now" is nothing the older one knows, so it still asks there.
    await asha.tell("ask~a1~uc", "P-1", { no: "After the stock count" });
    expect(chen.asks()[0]).toMatchObject({ problem: true, wants: ["Ben"], answer: { is: "no", by: "Asha", why: "After the stock count" } });
    expect(old.asks()[0].doneBy).toBeUndefined();
    await old.changed("ask~a1~uc", "P-9");
    expect(chen.asks()[0]).toMatchObject({ answer: { is: "in", by: "Ben" } });
    await old.ask("A due date on every deal", about);
    expect(asha.asks().find((a) => a.by === "Ben")).toMatchObject({ text: "A due date on every deal", about });
    const his = old.asks().find((a) => a.text.startsWith("A due date"))?.id ?? "";
    await asha.tell(his, "P-1", { in: true, version: "1.0.3" });
    expect(old.asks().find((a) => a.id === his)?.doneBy).toBe("Asha");
  });
});

describe.skipIf(!hasOlder)("an app that people build together, and a teammate with an older Builder", () => {
  it("is the app that its maker shows to him, what he says about it arrives, and his Builder takes nothing of it away", async () => {
    const all = fakeTeam(), was = { header: { name: "Habits", description: "", icon: "check", permissions: [] }, html: "<!doctype html><html><head><title>Habits</title></head><body><h1>Habits</h1></body></html>" };
    const open = async (v: Version, id: string, name: string) => (await (await moduleOf<typeof Teams>(v, "apps/builder/src/core/teamApps.ts")).openTeamApps(all.person(id, name) as never)) as Teams.TeamApps;
    const asha = await open("newer", "ua", "Asha"), chen = await open("newer", "uc", "Chen"), ben = await open("older", "ub", "Ben"), key = asha.keyOf("p1");
    await asha.show({ projectId: "p1", name: "Habits", about: "", number: 1, page: was });
    const ours = await asha.startBuild(key, { page: was, note: "A habit tracker" }), theirs = await chen.openBuild(key), next = { ...was, html: was.html.replace("<h1>Habits</h1>", "<h1>Habits</h1><p>By week</p>") };
    expect(ben.list()).toMatchObject([{ key, name: "Habits", by: "Asha", number: 1 }]);
    expect((await ben.page(ben.list()[0])).html).toContain("<h1>Habits</h1>");
    await ben.say(ben.list()[0], "Can it count by week?");
    await theirs.share({ n: 1, note: "By week", page: next });
    expect(await theirs.add({ after: 1, note: "By week", page: next })).toMatchObject({ n: 2 });
    expect(ours.versions().map((v) => v.note)).toEqual(["By week", "A habit tracker"]);
    expect((await ours.page(ours.versions()[0])).html).toContain("By week");
    expect(asha.comments(key).map((c) => c.text)).toEqual(["Can it count by week?"]);
    // The maker went back to an older Builder and stops showing the app: nobody builds it any more, and shown again it starts anew.
    const before = await open("older", "ua", "Asha");
    await before.takeBack(before.list()[0].key);
    expect(chen.built(key)).toBeUndefined();
    await asha.show({ projectId: "p1", name: "Habits", about: "", number: 3, page: next });
    expect(chen.built(key)).toBeUndefined();
    const anew = await asha.startBuild(key, { page: next, note: "Again" });
    expect(anew.versions().map((v) => v.note)).toEqual(["Again"]);
    expect(chen.built(key)).toBeDefined();
  });
});
