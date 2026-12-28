// A team updates one by one: the records an app made in Builder shares, with a real Portal and a real Mini for each person,
// some of today and some from before (tools/e2e/two-people.ts, `mini: "older"`). Whatever the mix, nobody loses what they wrote.
// Skips itself unless MINI_E2E_BINARY and MINI_E2E_OLDER are both there: docs/dev/TESTING.md, "Old and new Minis together".
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { RecordStore, RecordValue, TeamRecords, TeamRecordsOptions } from "../../../sdk/js/src/teamRecords";
import type { CollabHost } from "../../../sdk/js/src/collab";
import type * as Package from "../src/core/package";
import type * as Blueprints from "../src/core/blueprints";
import type * as History from "../src/core/app/history";
import type * as Ready from "../src/core/ready/index";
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

/** The records before anybody shares them: not what this is about. */
const nothing: RecordStore = { load: async () => [], set: async () => {}, remove: async () => {}, subscribe: () => () => {}, readOnly: false };
interface Seat { r: TeamRecords; lost: unknown[][]; rows(): Promise<Record<string, RecordValue>> }
/** One person with the app open. `sdk`: the version of Builder the app was made with, whose records script is in its page. */
async function sit(t: Team, who: string, opened: TeamRecords[], sdk?: Version): Promise<Seat> {
  const p = t.of(who), m = await p.mini(APP), lost: unknown[][] = [];
  const { openTeamRecords } = await moduleOf<{ openTeamRecords(host: CollabHost, o: TeamRecordsOptions): Promise<TeamRecords> }>(sdk ?? p.version, "sdk/js/src/teamRecords.ts");
  const r = await openTeamRecords({
    kv: m.kv, scope: () => m.collab.scope(), workspace: () => p.context.workspace, appId: () => APP, onScope: () => () => {},
    request: (method: string, path: string, body?: unknown) => m.request(method, path, body), hostEvent: (type: string, cb: never) => m.on(type, cb),
  } as unknown as CollabHost, { key: "k3y9", tables: ["deals"], mine: () => nothing });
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

  it("the Portal is updated, put back and updated again: what was written meanwhile and who can do what are all there", () => withTeam({ ben: "older", portal: "older" }, async (t, opened) => {
    const a = await sit(t, "Asha", opened), b = await sit(t, "Ben", opened), want: Record<string, unknown> = {};
    await a.r.share({ copy: false });
    await joined(b);
    expect(a.r.state()).toMatchObject({ canSetRoles: false, can: "manage" });
    const away = async (as: Version) => {
      await t.portal.stop();
      await until("both to be offline", () => a.r.state().offline && b.r.state().offline, WAIT);
      for (const [who, s] of [["Asha", a], ["Ben", b]] as const) { const id = `${who}-${Object.keys(want).length}`; await s.r.store("deals").set(id, row(id)); want[id] = row(id); }
      await t.portal.start(as);
      await same(`everything at both, with a Portal that is ${as}`, [a, b], want);
    };
    await away("newer");
    await until("levels to be there", () => a.r.state().canSetRoles, WAIT);
    await a.r.setRole({ can: "add" });
    await a.r.setRole({ can: "edit", person: { id: t.of("Ben").id, name: "Ben" } });
    const said = a.r.roles();
    expect(said).toMatchObject({ all: "add", people: { [t.of("Ben").id]: { can: "edit" } } });
    await away("older");
    await away("newer");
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
});
