import { checkWidgetData } from "@mini/sdk";
import { createTestHost } from "@mini/sdk/testing";
import { checkActionPreview } from "@mini/types/actionPreview";
import { checkLauncherScreen, launcherActionAllowed, launcherCommandsOf, type LauncherAction, type LauncherItem } from "@mini/types/launcher";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { addDays } from "../src/days";
import { readCardsNear } from "../src/store";
import worker, { type Actions } from "../src/worker";
import { misfit, type Schema } from "./schema";

const NOW = new Date(2026, 11, 24, 10, 0), TODAY = "2026-12-24";
let host: ReturnType<typeof createTestHost>, restore: () => void;
beforeEach(() => { host = createTestHost({ manifest, now: NOW }); restore = host.clock.install(); });
afterEach(() => restore());

/** Runs an action as the host does and holds its answer to the manifest. */
async function run<K extends keyof Actions>(action: K, input: Actions[K]["input"]): Promise<Actions[K]["output"]> {
  const out = await host.run<Actions[K]["output"]>(worker, action, input);
  const schema = manifest.actions.find((a) => a.id === action)?.output;
  if (!action.includes("widget") && !action.includes("launcher")) expect(misfit(out, (schema ?? {}) as Schema), action).toBeNull();
  return out;
}
const as = (actor: { kind: "agent"; runId: string; appId: string } | { kind: "app"; appId: string }) => host.ctxFor({ actor });
const undo = (u: { action: string; input: Record<string, unknown> } | null | undefined) => host.run(worker, u?.action ?? "", u?.input);
const add = async (name: string, x: Partial<Actions["keepintouch.person.add.v1"]["input"]> = {}) => (await run("keepintouch.person.add.v1", { name, ...x })).person;
const get = async (id: string) => (await run("keepintouch.person.get.v1", { id, contact: true, talks: 1000 })).person;
const names = async () => (await run("keepintouch.home.v1", {})).people.map((p) => p.name);

describe("the manifest", () => {
  it("describes exactly the actions the worker has, with previews that hold", () => {
    expect(manifest.actions.filter((a) => a.handler === "worker").map((a) => a.id).sort()).toEqual(Object.keys(worker).sort());
    for (const a of manifest.actions) if (a.sideEffect !== "none") expect(checkActionPreview((a as { preview?: unknown }).preview, a.input), a.id).toMatchObject({ ok: true });
    expect(launcherCommandsOf(manifest).map((c) => c.id)).toEqual(["find", "talked"]);
    expect(manifest.capabilities.map((c) => c.id)).toEqual(["storage.kv", "schedule", "notify", "actions.invoke"]);
  });
});

it("says that nobody is there when a change comes without anyone's id", async () => {
  await add("Ravi");
  const id = null as unknown as string;
  for (const change of [run("keepintouch.note.update.v1", { id, note: "n", text: "Tea" }), run("keepintouch.gift.update.v1", { id, gift: "g" }), run("keepintouch.promise.update.v1", { id, promise: "p" }), run("keepintouch.talk.update.v1", { id, talk: "t" }), run("keepintouch.entry.remove.v1", { id, entry: "e" })])
    await expect(change).rejects.toMatchObject({ code: "not_found" });
});

it("takes along one person, one note or one field it cannot read, also through deleting and bringing back", async () => {
  const { id } = await add("Ravi", { note: "Children: Meera" }), part = `cards:${id.slice(-1)}`, page = `page:${id}`;
  const person = { id: `odd${id.slice(-1)}`, fullName: "Priya" }, note = { id: "n_odd", rich: ["Allergic to nuts"] }, birthday = { month: 3, day: 9 }, gifts = { ideas: ["Tea"] };
  const shard = host.kv.get(part) as { people: object[] }, kept = host.kv.get(page) as { notes: object[] };
  host.kv.set(part, { v: 1, people: [person, ...shard.people.map((c) => ({ ...c, birthday }))] });
  host.kv.set(page, { ...kept, notes: [note, ...kept.notes], gifts, instagram: "@ravi" });
  await run("keepintouch.note.add.v1", { id, text: "Likes tea" });
  await expect(run("keepintouch.gift.add.v1", { id, idea: "Scarf" })).rejects.toThrow("What you wrote about Ravi could not be read. Nothing was changed");
  for (let i = 0; i < 2; i++) {
    expect((host.kv.get(part) as { people: unknown[] }).people).toContainEqual(person);
    expect((host.kv.get(part) as { people: unknown[] }).people).toContainEqual(expect.objectContaining({ name: "Ravi", birthday }));
    expect(host.kv.get(page)).toMatchObject({ gifts, instagram: "@ravi" });
    expect((host.kv.get(page) as { notes: unknown[] }).notes).toContainEqual(note);
    expect((await get(id)).notes.map((n) => n.text)).toEqual(["Children: Meera", "Likes tea"]);
    if (i) break;
    await run("keepintouch.person.delete.v1", { ids: [id] });
    expect((host.kv.get(part) as { people: unknown[] }).people).toEqual([person]);
    await run("keepintouch.person.restore.v1", { ids: [id] });
  }
});

it("leaves people and pages it cannot read as they are, and says so", async () => {
  const { id } = await add("Ravi", { note: "Children: Meera" }), page = [...host.kv.keys()].find((k) => k.endsWith(id)) ?? "", kept = { v: 2, lines: ["Children: Meera"] };
  host.kv.set(page, structuredClone(kept));
  await expect(run("keepintouch.talked.v1", { id })).rejects.toThrow("could not be read. Nothing was changed");
  expect(host.kv.get(page)).toEqual(kept);
  const all = { v: 2, byId: { a: { name: "Priya" } } };
  for (const c of "0123456789abcdef") host.kv.set(`cards:${c}`, structuredClone(all));
  await expect(add("Tomas")).rejects.toThrow("Some of your people could not be read. Nothing was changed, and what was kept is still there. An update of Keep in touch, or a backup, may bring them back.");
  for (const c of "0123456789abcdef") expect(host.kv.get(`cards:${c}`)).toEqual(all);
});

describe("people", () => {
  it("are added with what is known, and removed again", async () => {
    const r = await run("keepintouch.person.add.v1", { name: "Ravi", birthday: "1987-01-02", circles: ["friends"], every: "month", note: "Children: Meera", lastTalked: "2026-11-17", dates: [{ title: "Anniversary", date: "2014-01-11" }] });
    expect(r.person).toMatchObject({ circles: ["Friends"], lastText: "last talked 5 weeks ago", hello: "2026-12-17" });
    expect(await run("keepintouch.home.v1", {})).toMatchObject({ today: TODAY, summary: "2 dates in the next 30 days", circles: [{ name: "Friends", count: 1 }], deleted: 0 });
    await undo(r.undo);
    expect(await names()).toEqual([]);
  });
  it("say it in a sentence when something is wrong", async () => {
    await add("Priya");
    await expect(add("PRIYA")).rejects.toThrow("is here already");
    await add("Priya", { sameName: true });
    await expect(run("keepintouch.talked.v1", { name: "Priya" })).rejects.toThrow("Several people fit “Priya”");
    await expect(host.run(worker, "keepintouch.person.add.v1", undefined)).rejects.toThrow("Give the person's name.");
    await expect(host.run(worker, "keepintouch.talked.v1", {})).rejects.toThrow("Say who, by their name.");
    await expect(run("keepintouch.talked.v1", { id: "nope0" })).rejects.toThrow("not here any more");
    await expect(run("keepintouch.coming.v1", { days: 0 })).rejects.toThrow("from 1 to 366");
    await expect(run("keepintouch.notnow.v1", { name: "x" })).rejects.toThrow("week or month");
  });
  it("all that was changed can be taken back, the last first, also once they were deleted", async () => {
    const { id } = await add("Mia"), states = [await get(id)], undos = [];
    for (const step of [() => run("keepintouch.person.update.v1", { id, phone: "1" }), () => run("keepintouch.note.add.v1", { id, text: "Likes tea" }), () => run("keepintouch.gift.add.v1", { id, idea: "Book" }),
      () => run("keepintouch.promise.add.v1", { id, text: "Send the photo" }), () => run("keepintouch.talked.v1", { id }), () => run("keepintouch.person.update.v1", { id, phone: "2" }), () => run("keepintouch.note.add.v1", { id, text: "Moved" })]) {
      undos.push((await step()).undo);
      states.push(await get(id));
    }
    undos.push((await run("keepintouch.person.delete.v1", { id })).undo);
    for (const back of undos.reverse()) { await undo(back); expect(await get(id)).toEqual(states.pop()); }
    expect(states).toEqual([]);
  });
  it("change field by field, and one change can be taken back after another", async () => {
    const { id } = await add("Ravi", { phone: "111", circles: ["Work"] });
    const phone = await run("keepintouch.person.update.v1", { id, phone: "222" });
    await run("keepintouch.person.update.v1", { id, how: "Climbing", circles: [] });
    await undo(phone.undo);
    expect(await get(id)).toMatchObject({ how: "Climbing", contact: { phone: "111" } });
    expect((await get(id)).circles).toBeUndefined();
    await expect(undo(phone.undo)).rejects.toThrow("taken back already");
    await expect(run("keepintouch.undo.v1", { id, change: "x" })).rejects.toThrow("too long ago to take back");
    const a = await run("keepintouch.person.update.v1", { id, name: "Ravi M" });
    await run("keepintouch.person.update.v1", { id, name: "Ravi Menon" });
    await expect(undo(a.undo)).rejects.toThrow("changed again since");
    expect((await run("keepintouch.person.update.v1", { id, name: "Ravi Menon" })).undo).toBeUndefined();
  });
  it("can have many changes taken back one after another, and made again the same way", async () => {
    type Back = { undo: Parameters<typeof undo>[0] };
    const { id } = await add("Ravi", { phone: "111" }), stands = [await get(id)], undos: Back["undo"][] = [];
    const keep = async (r: { undo?: unknown }) => { undos.unshift(r.undo as Back["undo"]); stands.push(await get(id)); };
    await keep(await run("keepintouch.gift.add.v1", { id, idea: "A kettle" }));
    await keep(await run("keepintouch.talked.v1", { id, note: "Moved house" }));
    for (const phone of ["222", "333", "444"]) await keep(await run("keepintouch.person.update.v1", { id, phone }));
    await keep(await run("keepintouch.promise.add.v1", { id, text: "Send the photos" }));
    const again: Back["undo"][] = [];
    for (const [i, u] of undos.entries()) { again.unshift((await undo(u) as Back).undo); expect(await get(id)).toEqual(stands[stands.length - 2 - i]); }
    for (const [i, u] of again.entries()) { await undo(u); expect(await get(id)).toEqual(stands[i + 1]); }
    // The first way back still holds after that.
    for (const u of undos) await undo(u);
    expect(await get(id)).toEqual(stands[0]);
  });
  it("can be brought back for 30 days with everything", async () => {
    const { id } = await add("Ravi", { phone: "1", note: "Peanuts", lastTalked: "yesterday" }), before = await get(id);
    const r = await run("keepintouch.person.delete.v1", { name: "ravi" });
    expect(await names()).toEqual([]);
    expect([...host.kv.keys()].filter((k) => k.startsWith("page:"))).toEqual([]);
    expect((await run("keepintouch.deleted.v1", {})).people).toEqual([{ id, name: "Ravi", when: "deleted today" }]);
    await undo(r.undo);
    expect(await get(id)).toEqual(before);
    expect((await run("keepintouch.deleted.v1", {})).people).toEqual([]);
    await run("keepintouch.person.delete.v1", { id });
    host.clock.advance(31 * 86_400_000);
    expect((await run("keepintouch.home.v1", {})).deleted).toBe(0);
    await expect(run("keepintouch.person.restore.v1", { id })).rejects.toThrow("no longer be brought back");
    await run("keepintouch.person.delete.v1", { id: (await add("Bo")).id });
    expect([...host.kv.keys()].filter((k) => k.startsWith("gone:"))).toHaveLength(1);
  });
});

describe("talking", () => {
  it("is noted once a day, ends “not now”, and is taken back", async () => {
    const { id } = await add("Leena", { every: "week", lastTalked: "2026-12-01" });
    const later = await run("keepintouch.notnow.v1", { id, for: "month" });
    expect(later.person).toMatchObject({ later: "2027-01-24" });
    expect((await run("keepintouch.coming.v1", {})).hello).toEqual([]);
    const r = await run("keepintouch.talked.v1", { name: "leena" });
    expect(r).toMatchObject({ date: TODAY, already: false, person: { talkedToday: true } });
    expect(r.person.later).toBeUndefined();
    expect(await run("keepintouch.talked.v1", { id })).toMatchObject({ already: true });
    await undo(r.undo);
    expect((await get(id)).later).toBe("2027-01-24");
    await undo(later.undo);
    expect((await run("keepintouch.coming.v1", {})).hello.map((p) => p.name)).toEqual(["Leena"]);
  });
  it("is noted for a day before, with what was said, and corrected", async () => {
    const { id } = await add("Leena");
    await run("keepintouch.talked.v1", { id, date: "2026-12-20", note: "New flat" });
    await expect(run("keepintouch.talked.v1", { id, date: "2026-12-25" })).rejects.toThrow("has not come yet");
    const [talk] = (await get(id)).talks;
    const moved = await run("keepintouch.talk.update.v1", { id, talk: talk?.id ?? "", date: "2026-12-21" });
    expect((await get(id)).talks).toEqual([{ id: talk?.id, date: "2026-12-21", note: "New flat" }]);
    await undo(moved.undo);
    const removed = await run("keepintouch.entry.remove.v1", { id, entry: talk?.id ?? "" });
    expect((await get(id)).last).toBeUndefined();
    await undo(removed.undo);
    expect((await get(id)).last).toBe("2026-12-20");
    await expect(run("keepintouch.entry.remove.v1", { id, entry: "x" })).rejects.toThrow("not there any more");
  });
});

describe("promises", () => {
  it("are kept with their day, said with what is coming, done, opened again and removed", async () => {
    const { id } = await add("Ravi", { birthday: "1987-01-02" });
    const photos = await run("keepintouch.promise.add.v1", { name: "ravi", text: " Send the photos ", by: "tomorrow" });
    const tent = await run("keepintouch.promise.add.v1", { id, text: "Lend the tent" });
    await run("keepintouch.promise.add.v1", { id, text: "Fix the bike", by: "2026-12-20" });
    await run("keepintouch.promise.add.v1", { id, text: "Go skiing", by: "2027-06-01" });
    const owed = async () => (await run("keepintouch.coming.v1", {})).promises.map((p) => [p.text, p.when]);
    expect(await owed()).toEqual([["Fix the bike", "was for 20 Dec"], ["Send the photos", "for tomorrow"], ["Lend the tent", undefined]]);
    expect((await run("keepintouch.home.v1", {})).promises).toHaveLength(4);
    const done = await run("keepintouch.promise.update.v1", { id, promise: photos.promise, done: "today" });
    expect((await get(id)).promises[0]).toEqual({ id: photos.promise, text: "Send the photos", by: "2026-12-25", done: TODAY });
    expect((await owed()).map(([t]) => t)).toEqual(["Fix the bike", "Lend the tent"]);
    await undo(done.undo);
    expect((await owed()).map(([t]) => t)).toContain("Send the photos");
    await run("keepintouch.promise.update.v1", { id, promise: photos.promise, by: "", text: "Send all the photos" });
    expect((await get(id)).promises[0]).toEqual({ id: photos.promise, text: "Send all the photos" });
    const gone = await run("keepintouch.entry.remove.v1", { id, entry: tent.promise });
    await undo(gone.undo);
    expect((await get(id)).promises.map((p) => p.text)).toEqual(["Send all the photos", "Lend the tent", "Fix the bike", "Go skiing"]);
    expect((await run("keepintouch.people.search.v1", { query: "tent" })).people).toMatchObject([{ name: "Ravi", found: "Lend the tent" }]);
    await run("keepintouch.talked.v1", { id, date: "2026-11-02", note: "The allotment is his now" });
    await run("keepintouch.talked.v1", { id, date: "2026-12-02", note: "Allotment has a shed" });
    expect((await run("keepintouch.people.search.v1", { query: "allotment" })).people).toMatchObject([{ name: "Ravi", found: "Allotment has a shed" }]);
    await undo((await run("keepintouch.person.delete.v1", { id })).undo);
    expect(await owed()).toHaveLength(3);
  });
  it("say in a sentence what is wrong", async () => {
    const { id } = await add("Ravi");
    await expect(run("keepintouch.promise.add.v1", { id, text: "" })).rejects.toThrow("Write what you promised");
    await expect(run("keepintouch.promise.add.v1", { id, text: "x", by: "Friday" })).rejects.toThrow("Give the day as a date");
    await expect(run("keepintouch.promise.update.v1", { id, promise: "x", done: "today" })).rejects.toThrow("That promise is not there any more");
    await add("Ravi", { sameName: true });
    await expect(run("keepintouch.promise.add.v1", { name: "Ravi", text: "x" })).rejects.toThrow("Several people fit “Ravi”");
  });
  it("never reach Schedule, the widget or the launcher", async () => {
    await add("Ravi", { birthday: "1987-01-02" });
    await run("keepintouch.promise.add.v1", { name: "Ravi", text: "Lend the tent", by: "tomorrow" });
    const self = { actor: { kind: "app" as const, appId: "dev.mini.keepintouch" } };
    for (const [action, input] of [["keepintouch.widget.coming.v1", {}], ["keepintouch.launcher.find.v1", { query: "Ravi" }]] as const) expect(JSON.stringify(await host.run(worker, action, input, self))).not.toContain("tent");
  });
});

describe("what is worth knowing before a day", () => {
  it("gives the gift ideas that are still open with a birthday, and nothing that was given", async () => {
    const { id } = await add("Ravi", { birthday: "1987-01-02" });
    await add("Mina", { birthday: "01-03" });
    await run("keepintouch.gift.add.v1", { id, idea: "A kite" }); await run("keepintouch.gift.add.v1", { id, idea: "Socks", given: "2026-01-02" });
    expect((await run("keepintouch.coming.v1", {})).coming.map((c) => [c.name, c.gifts])).toEqual([["Ravi", ["A kite"]], ["Mina", undefined]]);
  });
  it("names the others when someone of exactly that name was taken", async () => {
    await add("Priya"); await add("Priya Nair"); await add("Priyanka");
    expect(await run("keepintouch.person.get.v1", { name: "priya" })).toMatchObject({ person: { name: "Priya" }, also: ["Priya Nair"] });
    expect(await run("keepintouch.person.get.v1", { name: "Priya Nair" })).not.toHaveProperty("also");
  });
});

describe("notes and gift ideas", () => {
  it("are added, changed, given, removed and put back in their place", async () => {
    const { id } = await add("Hannah");
    await run("keepintouch.note.add.v1", { name: "Hannah", text: "Likes beetles" });
    await run("keepintouch.note.add.v1", { id, text: "Green" });
    const [first] = (await get(id)).notes, gone = await run("keepintouch.entry.remove.v1", { id, entry: first?.id ?? "" });
    await run("keepintouch.gift.add.v1", { id, idea: "Magnifying glass" });
    await undo(gone.undo);
    expect((await get(id)).notes.map((n) => n.text)).toEqual(["Likes beetles", "Green"]);
    await run("keepintouch.note.update.v1", { id, note: first?.id ?? "", text: "Likes moths" });
    const [gift] = (await get(id)).gifts;
    await run("keepintouch.gift.update.v1", { id, gift: gift?.id ?? "", given: "today" });
    await run("keepintouch.gift.update.v1", { id, gift: gift?.id ?? "", idea: "Hand lens" });
    expect(await get(id)).toMatchObject({ notes: [{ text: "Likes moths" }, { text: "Green" }], gifts: [{ idea: "Hand lens", given: TODAY }] });
    await run("keepintouch.gift.update.v1", { id, gift: gift?.id ?? "", given: "" });
    expect((await get(id)).gifts).toEqual([{ id: gift?.id, idea: "Hand lens" }]);
    await expect(run("keepintouch.note.add.v1", { id, text: "  " })).rejects.toThrow("Write what is worth remembering");
    await expect(run("keepintouch.gift.add.v1", { id, idea: "" })).rejects.toThrow("Write the gift idea");
  });
  it("say whose address is one that was asked for, and no other address", async () => {
    const { id } = await add("Sam Lee", { email: "Sam@Acme.test" });
    await add("Sam Ortiz", { email: "ortiz@home.test" });
    const { people } = await run("keepintouch.people.search.v1", { query: "sam", emails: ["sam@acme.test", "nobody@acme.test"] });
    expect(people.map((p) => [p.name, p.is])).toEqual([["Sam Lee", "sam@acme.test"], ["Sam Ortiz", undefined]]);
    expect(people[0]?.id).toBe(id);
    expect(JSON.stringify(people)).not.toContain("ortiz@");
  });
  it("are found by a word in them", async () => {
    const { id } = await add("Priya", { note: "Moving in March" });
    await add("March Adams");
    expect(await run("keepintouch.people.search.v1", { query: "march" })).toMatchObject({ total: 2, people: [{ name: "March Adams" }, { id, found: "Moving in March" }] });
    expect((await run("keepintouch.people.search.v1", { limit: 1 })).people).toHaveLength(1);
    await add("Sam", { circles: ["Family"] });
    expect((await run("keepintouch.people.search.v1", { circle: "family" })).people.map((p) => p.name)).toEqual(["Sam"]);
  });
});

describe("other people's contact details", () => {
  const SECRET = { phone: "+91 98450 11223", email: "ravi@example.org", address: "14 Lake View Road" };
  const leaks = (v: unknown) => Object.values(SECRET).some((s) => JSON.stringify(v).includes(s));
  it("are in no answer to an agent or another app, unless it asks for one person with contact: true", async () => {
    const { id } = await add("Ravi", { ...SECRET, birthday: "01-02", every: "week", lastTalked: "2026-01-01", note: "Peanuts" });
    for (const ctx of [as({ kind: "agent", runId: "r", appId: "dev.mini.agent" }), as({ kind: "app", appId: "dev.other.app" })]) {
      const ask = <K extends keyof Actions>(action: K, input: Actions[K]["input"]) => (worker[action] as (i: unknown, c: unknown) => Promise<unknown>)(input, ctx);
      const changed = await ask("keepintouch.person.update.v1", { id, phone: "000", email: "", address: "" }) as { undo: Parameters<typeof undo>[0] };
      expect(leaks(changed)).toBe(false);
      await undo(changed.undo);
      expect((await get(id)).contact).toEqual(SECRET);
      for (const [action, input] of [["keepintouch.home.v1", {}], ["keepintouch.coming.v1", {}], ["keepintouch.people.search.v1", {}], ["keepintouch.people.search.v1", { query: "98450" }], ["keepintouch.person.get.v1", { name: "Ravi" }], ["keepintouch.launcher.find.v1", {}], ["keepintouch.widget.coming.v1", {}], ["keepintouch.talked.v1", { id }], ["keepintouch.note.add.v1", { id, text: "x" }]] as const) expect(leaks(await ask(action, input)), action).toBe(false);
      expect(await ask("keepintouch.person.get.v1", { name: "Ravi" })).toMatchObject({ person: { has: ["phone", "email", "address"] } });
      expect(await ask("keepintouch.person.get.v1", { name: "Ravi", contact: true })).toMatchObject({ person: { contact: SECRET } });
      await expect(ask("keepintouch.people.export.v1", {})).rejects.toThrow("only for the person");
    }
    expect((await run("keepintouch.people.export.v1", {})).people).toMatchObject([{ name: "Ravi", ...SECRET }]);
    expect(await (worker["keepintouch.people.export.v1"])({}, as({ kind: "app", appId: manifest.id }))).toMatchObject({ people: [SECRET] });
  });
  it("say so to whoever reads the action", () => {
    for (const id of ["coming", "people.search", "person.get", "home"]) expect(manifest.actions.find((a) => a.id === `keepintouch.${id}.v1`)?.description).toContain("contact: true");
  });
});

describe("many people", () => {
  const some = (n: number, from = 0) => Array.from({ length: n }, (_, i) => ({ name: `Person ${from + i}`, birthday: "01-02", phone: `${from + i}` }));
  it("come in 200 at a time, and all go again", async () => {
    const a = await run("keepintouch.people.import.v1", { people: some(200) }), b = await run("keepintouch.people.import.v1", { people: some(200, 200) });
    expect(await names()).toHaveLength(400);
    const all: string[] = [];
    for (let after: number | undefined = 0; after !== undefined;) { const r: Actions["keepintouch.people.export.v1"]["output"] = await run("keepintouch.people.export.v1", { after }); all.push(...r.people.map((p) => p.phone ?? "")); after = r.next; }
    expect(new Set(all).size).toBe(400);
    const gone = await run("keepintouch.person.delete.v1", { ids: [...a.added, ...b.added].map((p) => p.id) });
    expect(await names()).toEqual([]);
    await undo(gone.undo);
    expect(await names()).toHaveLength(400);
    await expect(run("keepintouch.people.import.v1", { people: some(201) })).rejects.toThrow("from 1 to 200");
    await expect(run("keepintouch.people.import.v1", { people: [{ name: "Ok" }, { name: "" }] })).rejects.toThrow("Give the person's name");
    expect(await names()).toHaveLength(400);
  });
  it("stop at 3,000, and home and the widget still read a few keys", async () => {
    for (let i = 0; i < 15; i++) await run("keepintouch.people.import.v1", { people: some(200, i * 200) });
    await expect(add("One more")).rejects.toThrow("at most 3000");
    const before = host.calls.length;
    expect(checkWidgetData(await run("keepintouch.widget.coming.v1", {}))).toBeNull();
    expect(host.calls.length - before).toBe(1);
    expect((host.kv.size - 3000)).toBeLessThanOrEqual(16);
  });
  it("changed at the same moment all keep their change", async () => {
    const made = await Promise.all(["A", "B", "C", "D", "E"].map((n) => add(n)));
    await Promise.all(made.flatMap((p) => [run("keepintouch.talked.v1", { id: p.id }), run("keepintouch.note.add.v1", { id: p.id, text: "x" })]));
    for (const p of made) expect(await get(p.id)).toMatchObject({ talkedToday: true, notes: [{ text: "x" }] });
  });
  it("are read whatever else is stored", async () => {
    host.kv.set("cards:x", "junk"); host.kv.set("cards:9", { v: 1, people: [null, { id: 4 }] }); host.kv.set("gone:never", 3); host.kv.set("gone:2026-12-24:zz", null);
    await add("Ravi");
    expect(await names()).toContain("Ravi");
    expect((await run("keepintouch.deleted.v1", {})).people).toEqual([]);
  });
});

describe("the widget", () => {
  const data = () => run("keepintouch.widget.coming.v1", {});
  it("says so when there is nothing, and its preview can be drawn", async () => {
    expect(await data()).toMatchObject({ kind: "empty", empty: { text: "Nobody here yet. Open Keep in touch to add someone." }, glance: { text: "Nothing coming up" } });
    await add("Ravi");
    expect(await data()).toMatchObject({ kind: "empty", empty: { text: "No birthdays or dates in the next 30 days." } });
    expect(checkWidgetData(manifest.widgets[0]?.preview)).toBeNull();
  });
  it("lists dates and two people to say hello to, private, with a glance that names nobody", async () => {
    await add("Ravi", { birthday: "1987-12-25" });
    for (const n of ["Ann", "Ben", "Cas"]) await add(n, { every: "week", lastTalked: "2026-11-01" });
    const w = await data();
    expect(checkWidgetData(w)).toBeNull();
    expect(w.items?.map((i) => [i.title, i.subtitle, i.private])).toEqual([["Ravi's birthday", "Tomorrow · turns 39", true], ["Say hello to Ann", "Last talked 7 weeks ago · every week", true], ["Say hello to Ben", "Last talked 7 weeks ago · every week", true]]);
    expect(w).toMatchObject({ glance: { text: "Birthday tomorrow" }, value: 4, footer: { text: "All people" } });
    expect(JSON.stringify([w.title, w.subtitle, w.glance, w.footer])).not.toMatch(/Ravi|Ann/);
    await undo(w.items?.[1]?.action && { action: w.items[1].action.id, input: w.items[1].action.input as Record<string, unknown> });
    expect((await data()).items?.[1]?.title).toBe("Say hello to Ben");
    const back = w.items?.[1]?.action?.undo;
    await undo(back && { action: back.id, input: back.input as Record<string, unknown> });
    expect(await data()).toEqual(w);
  });
  it("puts a hello off for a week or a month, and takes that back; a date cannot be put off", async () => {
    await add("Ravi", { birthday: "1987-12-25" });
    await add("Ann", { every: "week", lastTalked: "2026-11-01" });
    const w = await data();
    expect(w.items?.[0]?.more).toBeUndefined();
    expect(w.items?.[1]?.more?.map((a) => a.label)).toEqual(["Not now, for a week", "Not now, for a month"]);
    for (const a of w.items?.[1]?.more ?? []) {
      const out = await host.run(worker, a.id, a.input) as { undo?: Parameters<typeof undo>[0] };
      expect((await data()).items).toHaveLength(1);
      await undo(out.undo);
      expect(await data()).toEqual(w);
      expect(a.done).not.toContain("Ann");
    }
  });
  it("does not take back a talk with a line written to it, and nothing noted is nothing to do", async () => {
    const p = await add("Ann", { every: "week" });
    expect(await run("keepintouch.talked.v1", { id: p.id, talked: false })).toMatchObject({ already: false, person: { talkedToday: false } });
    await run("keepintouch.talked.v1", { id: p.id, note: "New job" });
    await expect(run("keepintouch.talked.v1", { id: p.id, talked: false })).rejects.toThrow("You wrote what was said that day");
    expect(await get(p.id)).toMatchObject({ talkedToday: true });
  });
});

it("has no way back for a talk that was noted before the press", async () => {
  const p = await add("Ann", { every: "week" });
  const first = await run("keepintouch.talked.v1", { id: p.id });
  expect([first.undo?.action, (await run("keepintouch.talked.v1", { id: p.id })).undo]).toEqual(["keepintouch.undo.v1", null]);
  expect(await get(p.id)).toMatchObject({ talkedToday: true });
});

describe("what the widget opens", () => {
  it("is everyone the home screen shows a date for, on every day of a leap year", async () => {
    await run("keepintouch.people.import.v1", { people: Array.from({ length: 122 }, (_, i) => ({ name: `P${i}`, birthday: addDays("2028-01-01", i * 3).slice(5) })) });
    for (let d = 0; d < 366; d += 5) {
      host.clock.set(new Date(2028, 0, 31 + d, 12));
      const { cards } = await readCardsNear(host.ctx, addDays("2028-01-31", d)), { coming } = await run("keepintouch.home.v1", {});
      expect(coming.filter((c) => !cards.some((x) => x.id === c.id)), `day ${d}`).toEqual([]);
    }
  });
});

describe("the launcher", () => {
  const screen = async (i: { query?: string; cursor?: string } = {}) => {
    const s = await run("keepintouch.launcher.find.v1", i) as { items: LauncherItem[]; next?: string };
    expect(checkLauncherScreen(s)).toBeNull();
    for (const a of s.items.flatMap((x) => x.actions ?? []) as LauncherAction[]) expect(launcherActionAllowed(manifest, a)).toBe(true);
    return s;
  };
  it("copies a phone number and an email, and notes a talk", async () => {
    await add("Ravi", { phone: "+91 1", email: "ravi@example.org", note: "Peanuts", how: "Climbing", birthday: "01-02", every: "month", circles: ["A", "B", "C", "D"] });
    await add("Bo");
    const { items } = await screen({ query: "rav" });
    expect(items).toHaveLength(1);
    expect(items[0]?.detail?.text).toBe("Peanuts");
    expect(items[0]?.actions?.map((a) => a.title)).toEqual(["Open in Keep in touch", "Copy phone number", "Copy email", "Talked today"]);
    const talked = items[0]?.actions?.[3];
    await undo(talked?.do === "run" ? { action: talked.action, input: talked.input ?? {} } : undefined);
    expect((await screen({ query: "rav" })).items[0]?.actions?.map((a) => a.title)).not.toContain("Talked today");
    expect((await screen({ query: "zzz" })).items).toEqual([]);
  });
  it("gives the next ones when asked, and holds the longest of everything", async () => {
    await run("keepintouch.people.import.v1", { people: Array.from({ length: 60 }, (_, i) => ({ name: `${i} ${"n".repeat(76)}`, how: "h".repeat(120), phone: "1".repeat(60), email: "e".repeat(120), address: "a".repeat(300), circles: ["c".repeat(30)], notes: Array(100).fill("x".repeat(1000)) })) });
    const first = await screen();
    expect(first.items).toHaveLength(50);
    expect((await screen({ cursor: first.next })).items).toHaveLength(10);
    const gone = await run("keepintouch.person.delete.v1", { ids: (await run("keepintouch.home.v1", {})).people.map((p) => p.id) });
    expect(gone.deleted).toHaveLength(60);
    await undo(gone.undo);
    expect(await names()).toHaveLength(60);
  });
  it("“I talked to…” takes a name and what was said", async () => {
    const { id } = await add("Priya Raman");
    await run("keepintouch.talked.v1", { name: "priya", note: "Got the flat" });
    expect((await get(id)).talks).toMatchObject([{ date: TODAY, note: "Got the flat" }]);
    host.clock.set(new Date(2026, 11, 25, 0, 0, 1));
    expect((await get(id)).lastText).toBe("last talked yesterday");
  });
});

describe("keepintouch.linked.items.v1", () => {
  const PERSON = { kind: "app", appId: "dev.mini.platform" };
  const ask = (input: Actions["keepintouch.linked.items.v1"]["input"], actor: object = PERSON) => worker["keepintouch.linked.items.v1"](input, { ...host.ctx, actor, task: undefined } as never);
  it("names people by their key or by name, with when they last talked and nothing else about them", async () => {
    const { id } = await add("Priya Raman", { phone: "555 0100", email: "priya@example.com", address: "1 Hill Road", note: "Allergic to nuts", how: "From work", circles: ["Work"] });
    await add("Tomas");
    expect(await ask({ keys: [`mine:${id}`] })).toEqual({ items: [{ key: `mine:${id}`, title: "Priya Raman", kind: "Person" }] });
    await run("keepintouch.talked.v1", { id, note: "Got the flat" });
    const row = { key: `mine:${id}`, title: "Priya Raman", kind: "Person", detail: "Last talked today" };
    expect(await ask({ keys: [`mine:${id}`, id, "mine:gone"] })).toEqual({ items: [row] });
    expect(await ask({ query: "priya" }, { kind: "agent" })).toEqual({ items: [row] });
    for (const query of ["555", "example.com", "hill", "nuts", "flat", "work"]) expect(await ask({ query }), query).toEqual({ items: [] });
    await run("keepintouch.person.delete.v1", { id });
    expect(await ask({ keys: [`mine:${id}`] })).toEqual({ items: [] });
  });
  it("refuses another app", async () => { await expect(ask({ query: "priya" }, { kind: "app", appId: "dev.acme.spy" })).rejects.toMatchObject({ code: "forbidden" }); });
});
