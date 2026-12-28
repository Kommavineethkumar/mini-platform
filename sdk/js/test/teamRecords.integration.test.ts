// Records an app made in Builder shares, with a real Portal and a real Mini for each person: what a teammate changed since
// someone was last here, and who has the app open. Skipped without MINI_E2E_BINARY (tools/e2e/two-people.ts says how to run it).
import { expect, it } from "vitest";
import { openTeamRecords, type RecordStore, type TeamRecords } from "../src/teamRecords";
import { pageStore, type PageStore } from "../src/teamRecordsPage";
import { team, until } from "../../../tools/e2e/two-people";

const APP = "dev.mini.builder";
/** The private side is not what this test is about. */
const nothing: RecordStore = { load: async () => [], set: async () => {}, remove: async () => {}, subscribe: () => () => {}, readOnly: false };

it.skipIf(!process.env.MINI_E2E_BINARY)("Ben sees what Asha added and changed, both see who is there, and Vic only looks", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP] });
  const opened: TeamRecords[] = [];
  try {
    const open = async (who: string) => {
      const p = t.of(who), m = await p.mini(APP);
      const r = await openTeamRecords({
        kv: m.kv, scope: () => m.collab.scope(), workspace: () => p.context.workspace, appId: () => APP, onScope: () => () => {},
        request: (method, path, body) => m.request(method, path, body), hostEvent: (type, cb) => m.on(type, cb),
      }, { key: "k3y9", tables: ["deals", "notes"], mine: () => nothing });
      opened.push(r);
      await r.checked;
      return r;
    };
    const asha = await open("Asha"), ben = await open("Ben"), vic = await open("Vic");
    await asha.share({ copy: false });
    await asha.store("deals").set("a", { name: "Acme", createdAt: Date.now() });
    for (const r of [ben, vic]) { await until("the shared records", () => r.state().shared); await r.join(); }
    await until("Acme at Ben's", async () => (await ben.store("deals").load()).length);
    await until("everyone's names", () => [asha, ben].every((r) => r.state().here.length === 2), 30_000);
    expect(asha.state().here).toEqual(["Ben", "Vic"]);
    // Ben has them on screen for a moment: from here on, a change is news to him.
    await new Promise((r) => setTimeout(r, 3500));
    expect(ben.news()).toEqual([]);
    await asha.store("notes").set("n", { text: "Call them", createdAt: Date.now() });
    await asha.store("deals").set("a", { name: "Acme Ltd", createdAt: 1 }, { name: "Acme", createdAt: 1 });
    await until("both changes at Ben's", () => ben.state().news === 2);
    expect(ben.news()).toMatchObject([{ table: "deals", id: "a", by: "Asha", added: false }, { table: "notes", id: "n", by: "Asha", added: true }]);
    await until("both changes at Vic's", () => vic.state().news === 2);
    expect(asha.state().news).toBe(0);
    await ben.readNews();
    expect(ben.state().news).toBe(0);
    // Asha removes one; Ben brings it back, with the real Portal's own word on who removed it.
    await asha.store("deals").remove("a");
    await until("what Asha removed, at Ben's", () => ben.state().news === 1);
    expect(ben.news()).toMatchObject([{ id: "a", by: "Asha", gone: true, value: { name: "Acme Ltd" } }]);
    await ben.putBack("deals", "a");
    await until("Acme back at Asha's", async () => (await asha.store("deals").load()).some((r) => r.id === "a" && r.value.name === "Acme Ltd"));
    expect(ben.state().news).toBe(0);
    // What they say about it: the real Portal keeps it beside the tables, tells the others, and lets a viewer only read.
    await asha.comment("deals", "a", "Who calls them, @Ben?");
    for (const r of [ben, vic]) await until("the comment", () => r.comments("deals", "a").length === 1);
    expect(ben.news()).toMatchObject([{ id: "a", by: "Asha", said: { text: "Who calls them, @Ben?" } }]);
    await ben.comment("deals", "a", "I do.");
    await until("the answer at Asha's", () => asha.comments("deals", "a").length === 2);
    expect(asha.comments().map((c) => [c.by, c.mine, c.text])).toEqual([["Asha", true, "Who calls them, @Ben?"], ["Ben", false, "I do."]]);
    await expect(vic.comment("deals", "a", "Me too")).rejects.toThrow(/look at these records/);
    await ben.uncomment(ben.comments("deals", "a").at(-1)?.key ?? "");
    await until("Ben's answer to be gone", () => asha.comments("deals", "a").length === 1);
    ben.close();
    await until("Ben to be gone at Asha's", () => !asha.state().here.includes("Ben"), 60_000);
  } finally { for (const r of opened) r.close(); await t.end(); }
}, 180_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("what Ben wrote with no connection and Asha changed meanwhile is asked of him, and what only he changed is kept", async () => {
  const t = await team({ people: ["Asha", "Ben"], apps: [APP] }), opened: TeamRecords[] = [];
  try {
    const open = async (who: string) => {
      const p = t.of(who), m = await p.mini(APP);
      const r = await openTeamRecords({
        kv: m.kv, scope: () => m.collab.scope(), workspace: () => p.context.workspace, appId: () => APP, onScope: () => () => {},
        request: (method, path, body) => m.request(method, path, body), hostEvent: (type, cb) => m.on(type, cb),
      }, { key: "k4z9", tables: ["deals"], mine: () => nothing });
      opened.push(r);
      await r.checked;
      return r;
    };
    const asha = await open("Asha"), ben = await open("Ben"), lost: unknown[][] = [];
    await asha.share({ copy: false });
    await asha.store("deals").set("a", { name: "Acme", note: "", stage: "new" });
    await asha.store("deals").set("b", { name: "Beta", note: "", stage: "new" });
    await until("the shared records", () => ben.state().shared);
    await ben.join();
    await until("both at Ben's", async () => (await ben.store("deals").load()).length === 2);
    const page = pageStore({ load: async () => [], put: () => {}, drop: () => {}, flush: async () => {}, watch: () => {}, lost: (...a) => { lost.push(a); } } as PageStore, ben, ["deals"]);
    page.watch(() => {});
    await page.load("deals");
    await t.of("Ben").offline();
    await until("Ben to be offline", () => ben.state().offline, 60_000);
    page.put("deals", { id: "a", name: "Acme", note: "From the train", stage: "new", createdAt: 1, updatedAt: 1 });
    page.put("deals", { id: "b", name: "Beta", note: "Also from the train", stage: "new", createdAt: 1, updatedAt: 1 });
    await asha.store("deals").set("a", { name: "Acme", note: "Asha was first", stage: "new" }, { name: "Acme", note: "", stage: "new" });
    await asha.store("deals").set("b", { name: "Beta", note: "", stage: "won" }, { name: "Beta", note: "", stage: "new" });
    await t.of("Ben").online();
    await until("both changes of Beta at Asha's", async () => (await asha.store("deals").load()).some((r) => r.id === "b" && r.value.note === "Also from the train" && r.value.stage === "won"), 60_000);
    await until("Ben to be asked", () => ben.clashes().length, 20_000);
    expect([ben.clashes(), lost]).toEqual([[expect.objectContaining({ table: "deals", id: "a", kind: "field", field: "note", mine: "From the train", theirs: "Asha was first" })], []]);
    expect((await asha.store("deals").load()).find((r) => r.id === "a")?.value.note).toBe("Asha was first");
  } finally { for (const r of opened) r.close(); await t.end(); }
}, 180_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("many records at once while Asha changes one of them: hers stays, the rest is done, and nobody's words go without a word", async () => {
  const t = await team({ people: ["Asha", "Ben"], apps: [APP] }), opened: TeamRecords[] = [];
  try {
    const open = async (who: string) => {
      const p = t.of(who), m = await p.mini(APP);
      const r = await openTeamRecords({
        kv: m.kv, scope: () => m.collab.scope(), workspace: () => p.context.workspace, appId: () => APP, onScope: () => () => {},
        request: (method, path, body) => m.request(method, path, body), hostEvent: (type, cb) => m.on(type, cb),
      }, { key: "k5z9", tables: ["deals"], mine: () => nothing });
      opened.push(r);
      await r.checked;
      return r;
    };
    const asha = await open("Asha"), ben = await open("Ben");
    await asha.share({ copy: false });
    await until("the shared records", () => ben.state().shared);
    await ben.join();
    const deals = async (r: TeamRecords) => Object.fromEntries((await r.store("deals").load()).map((d) => [d.id, d.value])), ids = [..."abcdef"];
    let stayed = 0;
    for (let round = 0; round < 24; round++) {
      const from = (id: string) => ({ name: `Deal ${id}`, note: "", stage: `r${round}` }), hers = ids[round % 6] as string, removes = round % 2 === 1;
      await asha.many("deals", ids.map((id) => ({ id, value: from(id) })), () => {}).catch(() => {});
      // Whatever the last round left, each record is as this round starts it for both.
      for (const id of ids) if (JSON.stringify((await deals(asha))[id]) !== JSON.stringify(from(id))) { const now = (await deals(asha))[id]; await asha.store("deals").set(id, from(id), now); }
      const start = JSON.stringify(ids.map(from));
      await until("the start at both", async () => { const a = await deals(asha), b = await deals(ben); return JSON.stringify(ids.map((id) => a[id])) === start && JSON.stringify(ids.map((id) => b[id])) === start; });
      // In the same moment: Asha writes a note, Ben removes them all, or moves them all to another stage.
      const [, beaten] = await Promise.all([
        asha.store("deals").set(hers, { ...from(hers), note: "Asha's" }, from(hers)).then(() => "kept", (e: Error) => e.message),
        new Promise((r) => setTimeout(r, round % 4 * 4)).then(() => ben.many("deals", ids.map((id) => ({ id, value: removes ? null : { ...from(id), stage: "Ben's" }, base: from(id) })), () => {})),
      ]).then(async ([said, places]) => {
        await until("both pages to agree", async () => JSON.stringify(Object.entries(await deals(asha)).sort()) === JSON.stringify(Object.entries(await deals(ben)).sort()));
        const now = (await deals(asha))[hers];
        // Asha's words are there, or she was told.
        expect([round, said === "kept" ? now?.note : "told"]).toEqual([round, said === "kept" ? "Asha's" : "told"]);
        return [said, places] as const;
      });
      const now = await deals(asha);
      for (const [i, id] of ids.entries()) expect([round, id, removes ? id in now : now[id]?.stage === "Ben's"]).toEqual([round, id, removes ? beaten.includes(i) : !beaten.includes(i)]);
      stayed += beaten.length;
    }
    // Both came first at some time, or this said nothing about the other order.
    expect(stayed).toBeGreaterThan(0);
  } finally { for (const r of opened) r.close(); await t.end(); }
}, 180_000);
