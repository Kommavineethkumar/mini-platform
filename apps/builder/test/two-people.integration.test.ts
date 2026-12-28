// Showing an app to the team, with nothing pretended: a real Portal and a real Mini for each person (tools/e2e/two-people.ts).
// Skips itself without MINI_E2E_BINARY. What the screens do with it is in team-apps.ui.test.tsx.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { openTeamRecords, type RecordStore, type TeamRecords } from "../../../sdk/js/src/teamRecords";
import { team, until } from "../../../tools/e2e/two-people";
import type { AppHeader } from "../src/core/app/format";
import { withApp } from "../src/core/app/history";
import { draftOf } from "../src/core/blueprints";
import { installPackage } from "../src/core/package";
import { makeReady } from "../src/core/ready/index";
import { openTeamApps, type TeamApps } from "../src/core/teamApps";

const APP = "dev.mini.builder";
const header: AppHeader = { name: "Habits", description: "Tick what you did", icon: "check", permissions: [] };
const body = (n: number) => `<h1>Version ${n}</h1><p>${"Every day, a tick. ".repeat(4000)}</p>`;
const html = (n: number) => `<!doctype html><html><head><title>Habits</title></head><body>${body(n)}</body></html>`;

it.skipIf(!process.env.MINI_E2E_BINARY)("Asha shows an app, Ben says what he thinks, and Vic can only look", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP] });
  const opened: TeamApps[] = [];
  try {
    const open = async (who: string) => { const o = await openTeamApps((await t.of(who).mini(APP)).collab); if (!o) throw new Error("no team"); opened.push(o); await until(`${who}'s list`, () => o.ready()); return o; };
    const asha = await open("Asha"), ben = await open("Ben"), vic = await open("Vic");
    const show = (n: number, changed = "") => asha.show({ changed, projectId: "p-1", name: "Habits", about: "Tick what you did", number: n, question: "Is it clear?", page: { header, html: html(n) } });
    await show(1);
    const first = await until("the app at Ben's", () => ben.list()[0]);
    expect(first).toMatchObject({ name: "Habits", mine: false, number: 1, question: "Is it clear?" });
    expect((await ben.page(first)).html).toContain(body(1));

    await ben.say(first, "Make the title bigger", { label: "Heading: Version 1", path: "h1" });
    const said = await until("the comment at Asha's", () => asha.comments(first.key)[0]);
    expect(said).toMatchObject({ text: "Make the title bigger", mine: false, number: 1, part: { label: "Heading: Version 1", path: "h1" } });
    await asha.reply(first, said, "Bigger how?");
    expect(await until("Asha's reply at Ben's", () => ben.comments(first.key).find((c) => c.to === said.id))).toMatchObject({ text: "Bigger how?", mine: false });
    await asha.setDone(said.id, true);
    await until("the tick at Ben's", () => ben.comments(first.key).find((c) => c.id === said.id)?.done);

    await ben.answer(first, false);
    await until("Ben's answer at Asha's", () => asha.answers(first.key)[0]?.good === false);
    expect(asha.answers(first.key)[0]).toMatchObject({ mine: false, number: 1, version: first.version });

    // The next version takes the place of the one before, for someone who has it open and for someone who comes later.
    await show(2, "A bigger title");
    const second = await until("version 2 at Vic's", () => vic.list().find((a) => a.number === 2));
    expect(second.changed).toBe("A bigger title");
    expect((await vic.page(second)).html).toContain(body(2));
    await asha.setDone(said.id, true, 2);
    await until("which version answers it, at Vic's", () => vic.comments(first.key).find((c) => c.id === said.id)?.doneIn === 2);
    expect(vic.canWrite()).toBe(false);
    await expect(vic.say(second, "Hello")).rejects.toThrow();
    await expect(vic.answer(second, true)).rejects.toThrow();
    await ben.answer(second, true);
    await until("the new answer at Asha's", () => asha.answers(first.key)[0]?.good);
    expect(asha.answers(first.key)).toMatchObject([{ number: 2, version: second.version }]);
    expect(asha.comments(first.key)).toHaveLength(2);

    // Asha shows two versions beside each other, Ben says which he prefers, and Vic can open both and say nothing.
    await asha.show({ projectId: "p-1", name: "Habits", about: "", number: 2, page: { header, html: html(2) }, other: { number: 1, page: { header, html: html(1) } } });
    const pair = await until("both versions at Vic's", () => vic.list().find((a) => a.other)), beside = pair.other?.version ?? "";
    expect((await vic.page(pair, true)).html).toContain(body(1));
    expect((await vic.page(pair)).html).toContain(body(2));
    await expect(vic.pick(pair, beside)).rejects.toThrow();
    await ben.pick(pair, beside);
    expect(await until("Ben's pick at Asha's", () => asha.picks(pair.key)[0])).toMatchObject({ mine: false, number: 1, version: beside });
    await show(2);

    // Ben suggests a version of it from his own copy. Asha can open it and use it; Vic can open it and not say that it is used.
    await ben.show({ projectId: "b-1", name: "Habits", about: "", number: 2, question: "Bigger title", page: { header, html: html(3) }, of: { app: second.key, number: second.number, version: second.version } });
    const idea = await until("Ben's version at Asha's", () => asha.suggested(second.key)[0]);
    expect(idea).toMatchObject({ by: "Ben", question: "Bigger title", of: { app: second.key, number: 2 } });
    expect((await asha.page(idea)).html).toContain(body(3));
    // Ben suggests other words for a part, and Asha's Builder reads both.
    await ben.sayWords(second, { was: "Add", to: "Add one" }, { label: "Button: Add", path: "body > button" });
    const other = await until("the words at Asha's", () => asha.comments(second.key).find((c) => c.words));
    expect(other).toMatchObject({ by: "Ben", text: "Change “Add” to “Add one”", words: { was: "Add", to: "Add one" } });
    await ben.unsay(other.id);
    // Ben does what a comment on it asks for, and says that this version has it. Vic reads that, and can't say it of another one.
    await asha.say(second, "Bigger title, please");
    const todo = await until("the comment at Ben's", () => ben.comments(second.key).find((c) => c.text === "Bigger title, please"));
    await ben.takeWork(todo);
    await until("who does it, at Vic's", () => vic.comments(second.key).find((c) => c.id === todo.id)?.work?.by === "Ben");
    await ben.leaveWork(todo.id);
    await until("it to be nobody's, at Vic's", () => !vic.comments(second.key).find((c) => c.id === todo.id)?.work);
    await expect(vic.takeWork(todo)).rejects.toThrow();
    await ben.takeWork(todo);
    await ben.madeWork([todo], idea);
    expect((await until("where it is, at Asha's", () => asha.comments(second.key).find((c) => c.id === todo.id)?.work?.made)).key).toBe(idea.key);
    await asha.unsay(todo.id);
    await vic.setUsed(idea, 3);
    await asha.setUsed(idea, 3, true);
    expect((await until("the word at Ben's", () => ben.list().find((a) => a.key === idea.key)?.used))).toMatchObject({ number: 3, both: true });
    await ben.takeBack(idea.key);
    await until("Ben's version to be gone", () => asha.suggested(second.key).length === 0);

    // Asha has a rule for the team's apps. Ben takes it out, as anyone who may write there can; Vic reads it only.
    await asha.addRule("Write dates like 24 Dec 2026");
    const rule = await until("the rule at Ben's", () => ben.rules()[0]);
    expect(rule).toMatchObject({ text: "Write dates like 24 Dec 2026", by: "Asha", mine: false });
    await until("the rule at Vic's", () => vic.rules()[0]);
    await expect(vic.dropRule(rule.id)).rejects.toThrow();
    await expect(vic.addRule("Mine")).rejects.toThrow();
    await ben.dropRule(rule.id);
    await until("the rule to be gone", () => asha.rules().length === 0 && vic.rules().length === 0);

    // Ben asks for an app, Asha makes it, and it leads to what she shows. Vic reads it and can't add to it.
    await ben.ask("Who has which key");
    const wish = await until("Ben's ask at Asha's", () => asha.asks()[0]);
    await asha.want(wish.id, true);
    await asha.making(wish.id, "a-1");
    expect(await until("Asha's word at Vic's", () => vic.asks().find((a) => a.wants.length && a.makers.length))).toMatchObject({ text: "Who has which key", by: "Ben", wants: ["Asha"], makers: [{ by: "Asha" }] });
    await expect(vic.want(wish.id, true)).rejects.toThrow();
    await ben.unask(wish.id);
    await until("the ask to be gone at Asha's", () => asha.asks().length === 0);

    // Asha hands it over, Ben takes it on, and what was open goes along to his. Vic reads it and can't take it.
    await asha.offerHand(first.key, "Chen waits for it");
    await until("the offer at Vic's", () => vic.hand(first.key));
    await expect(vic.takeHand(first.key, "v-1")).rejects.toThrow();
    await until("the offer at Ben's", () => ben.hand(first.key));
    await ben.takeHand(first.key, "b-2");
    expect(await until("Ben's name at Asha's", () => asha.hand(first.key)?.next)).toMatchObject({ by: "Ben", mine: false, key: ben.keyOf("b-2") });
    await ben.show({ projectId: "b-2", name: "Habits", about: "", number: 1, page: { header, html: html(2) } });
    const his = await until("Ben's in its place, at Vic's", () => vic.hand(first.key)?.next?.app);
    expect(vic.handedFrom(his.key)).toMatchObject({ key: first.key, by: "Asha" });
    await ben.takeBack(his.key);
    await ben.leaveHand(first.key);
    await until("it to wait again, at Asha's", () => asha.hand(first.key) && !asha.hand(first.key)?.next);
    await asha.keepHand(first.key);
    await until("the offer to be gone at Ben's", () => !ben.hand(first.key));

    // Asha and Ben try it together: each sees what the other adds and changes, Vic only looks, and it all goes with the app.
    const [at, bt, vt] = [await asha.together(first.key), await ben.together(first.key), await vic.together(first.key)];
    await at.put("tasks", { id: "t1", title: "Water the plants" });
    expect(await until("Asha's record at Ben's", () => bt.now("tasks", "t1").record)).toMatchObject({ title: "Water the plants", addedBy: "Asha", mine: false });
    await bt.put("tasks", { ...bt.now("tasks", "t1").record, id: "t1", title: "Water all plants" });
    expect(await until("Ben's change at Asha's", () => { const r = at.now("tasks", "t1").record; return r?.title === "Water all plants" && r; })).toMatchObject({ addedBy: "Asha", mine: true });
    await until("both at Vic's", () => vt.now("tasks", "t1").record?.title === "Water all plants");
    expect(vt.canWrite()).toBe(false);
    await expect(vt.put("tasks", { id: "t2" })).rejects.toThrow();
    // Which part one of them has selected is there for the others while it lasts, also from Vic, who only looks.
    bt.point({ label: "Heading: Habits", path: "h1" }, second.version);
    expect(await until("what Ben points at, at Asha's", () => at.points(second.version)[0])).toMatchObject({ by: "Ben", label: "Heading: Habits", path: "h1" });
    vt.point({ label: "Button: Add", path: "button" }, second.version);
    await until("both at Asha's", () => at.points(second.version).length === 2);
    bt.point(undefined, second.version); vt.point(undefined, second.version);
    await until("nothing at Asha's", () => at.points(second.version).length === 0);
    await bt.drop("tasks", "t1");
    await until("it to be gone at Asha's", () => at.count() === 0);
    await at.put("tasks", { id: "t3", title: "Left behind" });
    await until("the last one at Vic's", () => vt.count() === 1);

    await asha.takeBack(first.key);
    await until("the trial records to be gone at Vic's", () => vt.count() === 0);
    for (const l of [at, bt, vt]) l.close();
    await until("it to be gone at Ben's", () => ben.list().length === 0);
    await expect(ben.page(second)).rejects.toThrow();
  } finally {
    for (const o of opened) o.close();
    await t.end();
  }
}, 90_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("in an app they share, Ben puts back what Asha changed, and never over something newer; Vic reads it, and only Asha deletes it", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [] }), opened: TeamRecords[] = [], dir = mkdtempSync(join(tmpdir(), "mini-past-"));
  const nothing: RecordStore = { load: async () => [], set: async () => {}, remove: async () => {}, subscribe: () => () => {}, readOnly: false };
  try {
    const id = "local.livecustomers", path = join(dir, `${id}.minipkg`), made = await makeReady("customers");
    writeFileSync(path, installPackage(withApp({ ...draftOf("focus"), id, name: made.header.name }, { html: made.html, header: made.header, turns: [], head: -1, snapshots: {} })));
    const open = async (who: string) => {
      const p = t.of(who), r = await p.call("POST", "/apps/install", { source: { kind: "file", path } });
      if (r.status === "review") await p.call("POST", "/apps/install/confirm", { reviewId: r.review.id, grants: r.review.capabilities.filter((c: { autoGranted?: boolean }) => !c.autoGranted).map((c: { id: string }) => c.id) });
      const m = await p.mini(id), records = await openTeamRecords({
        kv: m.kv, scope: () => m.collab.scope(), workspace: () => p.context.workspace, appId: () => id, onScope: () => () => {},
        request: (method, at, sent) => m.request(method, at, sent), hostEvent: (type, cb) => m.on(type, cb),
      }, { key: "k3y9", tables: ["deals"], mine: () => nothing });
      opened.push(records);
      await records.checked;
      return records;
    };
    const asha = await open("Asha"), ben = await open("Ben"), vic = await open("Vic");
    await asha.share({ copy: false });
    const deal = async (r: TeamRecords) => (await r.store("deals").load()).find((x) => x.id === "a")?.value;
    const was = { name: "Acme", stage: "New", createdAt: 1 }, won = { ...was, stage: "Won" }, called = { ...won, phone: "555" };
    await asha.store("deals").set("a", was);
    for (const r of [ben, vic]) { await until("the shared records", () => r.state().shared); await r.join(); }
    await until("a history for each", () => [asha, ben, vic].every((r) => r.state().past));
    await until("Acme at Ben's", () => deal(ben));
    await ben.store("deals").set("a", won, was);
    await until("Won at Asha's", async () => (await deal(asha))?.stage === "Won");
    // Asha looks at what Ben did while a phone number comes in. The stage goes back, and the number stays.
    const seen = await asha.past.read({ table: "deals", id: "a" });
    expect(seen.changes.map((c) => [c.by.name, c.mine, c.kind])).toEqual([["Ben", false, "edit"], ["Asha", true, "add"]]);
    expect(seen.changes[0]).toMatchObject({ before: { stage: "New" }, after: { stage: "Won" } });
    await ben.store("deals").set("a", called, won);
    expect(await asha.past.putBack("deals", [{ id: "a", value: was, base: won }])).toEqual({ done: ["a"], left: [] });
    await until("both at Ben's", async () => { const v = await deal(ben); return v?.phone === "555" && v.stage === "New"; });
    // The same field, changed by Ben in the meantime: nothing goes back over it.
    const now = { ...was, phone: "555" };
    await ben.store("deals").set("a", { ...now, stage: "Lost" }, now);
    expect(await asha.past.putBack("deals", [{ id: "a", value: won, base: now }])).toEqual({ done: [], left: ["a"] });
    // Removed, and brought back by two people at once: it comes back one time.
    await ben.store("deals").remove("a");
    await until("nothing at Asha's", async () => !(await deal(asha)));
    const gone = (await asha.past.read({ table: "deals", gone: true })).changes[0];
    expect(gone).toMatchObject({ id: "a", kind: "gone", by: { name: "Ben" }, before: { stage: "Lost", phone: "555" } });
    const back = { id: "a", value: gone?.before ?? {}, base: null };
    const both = await Promise.all([asha, ben].map((r) => r.past.putBack("deals", [back])));
    expect(both.map((r) => r.done.length).sort()).toEqual([0, 1]);
    await until("Acme at Vic's", async () => (await deal(vic))?.phone === "555");
    expect((await vic.past.read({ table: "deals", id: "a" })).changes[0]).toMatchObject({ kind: "back" });
    await expect(vic.past.putBack("deals", [{ id: "a", value: was, base: back.value }])).rejects.toThrow(/look at these records/);
    for (const r of [vic, ben]) await expect(r.past.forget("deals", "a")).rejects.toThrow();
    await asha.past.forget("deals", "a");
    expect((await ben.past.read({ table: "deals", id: "a" })).changes).toEqual([]);
    expect(await deal(ben)).toMatchObject({ phone: "555" });
  } finally { for (const r of opened) r.close(); await t.end(); rmSync(dir, { recursive: true, force: true }); }
}, 120_000);
