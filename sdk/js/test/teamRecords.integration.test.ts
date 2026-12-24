// Records an app made in Builder shares, with a real Portal and a real Mini for each person: what a teammate changed since
// someone was last here, and who has the app open. Skipped without MINI_E2E_BINARY (tools/e2e/two-people.ts says how to run it).
import { expect, it } from "vitest";
import { openTeamRecords, type RecordStore, type TeamRecords } from "../src/teamRecords";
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
