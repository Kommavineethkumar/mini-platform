import { checkWidgetData } from "@mini/sdk";
import { OFFER_CALL } from "@mini/sdk/offerData";
import { createTestHost } from "@mini/sdk/testing";
import { checkActionPreview } from "@mini/types/actionPreview";
import { checkLauncherScreen, launcherCommandsOf } from "@mini/types/launcher";
import { widgetOptionProblems } from "@mini/types/widgetOptions";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import worker, { type Actions } from "../src/worker";
import { misfit, type Schema } from "./schema";

const AGENT = { actor: { kind: "agent", runId: "r1", appId: "dev.mini.agent" }, task: "r1" } as never;
let host: ReturnType<typeof createTestHost>, restore: () => void;
beforeEach(() => { host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10) }); restore = host.clock.install(); });
afterEach(() => restore());

async function run<K extends keyof Actions>(action: K, input: Actions[K]["input"]): Promise<Actions[K]["output"]> {
  const out = await host.run<Actions[K]["output"]>(worker, action, input);
  expect(misfit(out, manifest.actions.find((a) => a.id === action)?.output as Schema), action).toBeNull();
  return out;
}
const undo = (u: { action: string; input: Record<string, unknown> } | null) => host.run(worker, u?.action ?? "none", u?.input ?? {});
const names = async () => (await run("countdowns.list.v1", {})).countdowns.map((c) => c.name);

it("has a manifest that describes exactly its actions, with previews that hold", () => {
  expect(manifest.actions.map((a) => a.id).sort()).toEqual(Object.keys(worker).filter((id) => id !== OFFER_CALL).sort());
  for (const a of manifest.actions) if (a.sideEffect !== "none") expect(checkActionPreview((a as { preview?: unknown }).preview, a.input), a.id).toMatchObject({ ok: true });
  expect(launcherCommandsOf(manifest).map((c) => c.id)).toEqual(["add", "find"]);
  for (const c of manifest.launcher.commands) expect(manifest.actions.map((a) => a.title)).not.toContain(c.title);
});

describe("adding and changing", () => {
  it("adds from a line, and takes it back", async () => {
    const r = await run("countdowns.add.v1", { text: "Wedding 6 June 2027 5 pm" });
    expect(r.countdown).toMatchObject({ name: "Wedding", date: "2027-06-06", time: "17:00", group: "coming", count: "164" });
    await undo(r.undo);
    expect(await names()).toEqual([]);
  });
  it("says what is missing", async () => {
    await expect(run("countdowns.add.v1", { text: "Exam" })).rejects.toThrow("Say the day too");
    await expect(run("countdowns.add.v1", {})).rejects.toThrow("Give it a name");
    await expect(run("countdowns.update.v1", { id: "nope", name: "x" })).rejects.toThrow("not here any more");
  });
  it("changes only what is given, and changes it back exactly", async () => {
    const { countdown: c } = await run("countdowns.add.v1", { name: "Exam", date: "2027-03-14", note: "Room 4", tone: "blue", weekdays: true });
    const r = await run("countdowns.update.v1", { id: c.id, date: "2027-03-15", note: "", yearly: true });
    expect(r.countdown).toMatchObject({ name: "Exam", date: "2027-03-15", yearly: true, tone: "blue" });
    expect(r.countdown.note).toBeUndefined();
    await undo(r.undo);
    expect((await run("countdowns.list.v1", {})).countdowns[0]).toEqual(c);
  });
  it("keeps both of two changes made at once", async () => {
    const { countdown: { id } } = await run("countdowns.add.v1", { text: "Wedding 6 June 2027", steps: [{ id: "a", text: "Hall" }, { id: "b", text: "Food" }] });
    await Promise.all([run("countdowns.step.tick.v1", { id, step: "a" }), run("countdowns.step.tick.v1", { id, step: "b" }), run("countdowns.update.v1", { id, note: "Outside" })]);
    expect((await run("countdowns.list.v1", {})).countdowns[0]).toMatchObject({ note: "Outside", steps: [{ id: "a", done: true }, { id: "b", done: true }] });
  });
  it("deletes by name, brings it back as it was, for 30 days", async () => {
    const { countdown: c } = await run("countdowns.add.v1", { text: "Exam 14 March", note: "Room 4" });
    const r = await run("countdowns.delete.v1", { name: "exam" });
    expect(await names()).toEqual([]);
    await undo(r.undo);
    expect((await run("countdowns.list.v1", {})).countdowns[0]).toEqual(c);
    await run("countdowns.delete.v1", { id: c.id });
    expect((await run("countdowns.restore.v1", { name: "Exam" })).countdown.id).toBe(c.id);
    await expect(run("countdowns.restore.v1", { id: c.id })).rejects.toThrow("too long ago");
  });
  it("reads past junk in the store", async () => {
    await host.ctx.cap("storage.kv", "set", { key: "count:bad", value: { id: "bad" } });
    await run("countdowns.add.v1", { text: "Exam 14 March" });
    expect(await names()).toEqual(["Exam"]);
  });
});

describe("the widget and the launcher", () => {
  it("shows the next three, and says so when there is nothing", async () => {
    expect(checkWidgetData(manifest.widgets[0]?.preview)).toBeNull();
    const none = await run("countdowns.widget.next.v1", {});
    expect(none).toMatchObject({ kind: "empty", empty: { text: "Nothing to count yet. Open Countdowns to add a day." } });
    for (const t of ["A 1 Feb", "B 1 Jan", "C 1 March", "D 1 April", "Stopped smoking 1 Jan"]) await run("countdowns.add.v1", { text: t });
    const w = await run("countdowns.widget.next.v1", {});
    expect(checkWidgetData(w)).toBeNull();
    expect(w).toMatchObject({ subtitle: "coming up", items: [{ title: "8 days · B", subtitle: "Friday 1 January 2027", private: true }, { title: "39 days · A" }, { title: "67 days · C" }], value: 4, footer: { text: "All countdowns" }, glance: { text: "Next: 8 days" } });
  });
  it("finds a countdown by its name or note", async () => {
    await run("countdowns.add.v1", { text: "Exam 14 March", note: "Room 4" });
    await run("countdowns.add.v1", { text: "Stopped smoking 1 Jan" });
    const all = await run("countdowns.launcher.find.v1", {}), some = await run("countdowns.launcher.find.v1", { query: "room" }), none = await run("countdowns.launcher.find.v1", { query: "zebra" });
    for (const s of [all, some, none]) expect(checkLauncherScreen(s)).toBeNull();
    expect(all).toMatchObject({ items: [{ title: "Exam" }, { title: "Stopped smoking" }] });
    expect(some).toMatchObject({ items: [{ title: "Exam", subtitle: "80 days · Sunday 14 March 2027" }] });
    expect(none).toMatchObject({ items: [] });
  });
});

it("adds the same once when an assistant asks twice, and twice when a person does", async () => {
  const input = { name: "Goa", date: "2027-04-10" }, ask = (): Promise<unknown> => worker["countdowns.add.v1"](input, host.ctxFor(AGENT)) as Promise<unknown>;
  expect(await ask()).not.toHaveProperty("already");
  expect(await ask()).toMatchObject({ countdown: { name: "Goa" }, already: true, undo: null });
  expect(await names()).toEqual(["Goa"]);
  expect(await run("countdowns.add.v1", input)).not.toHaveProperty("already");
  expect(await names()).toEqual(["Goa", "Goa"]);
});

describe("countdowns.linked.items.v1", () => {
  const PERSON = { kind: "app", appId: "dev.mini.platform" }, AGENT = { kind: "agent", appId: "dev.mini.agent" };
  const ask = (input: Actions["countdowns.linked.items.v1"]["input"], actor: object = PERSON) => host.run<Actions["countdowns.linked.items.v1"]["output"]>(worker, "countdowns.linked.items.v1", input, { actor: actor as never });
  it("names one by its key or by words, with its day, and never its note", async () => {
    const { countdown: c } = await run("countdowns.add.v1", { text: "Exam 14 March", note: "Room 4" });
    await run("countdowns.add.v1", { text: "Wedding 6 June 2027" });
    const row = { key: `mine:${c.id}`, title: "Exam", kind: "Countdown", detail: "Sunday 14 March 2027", state: { label: "80 days", tone: "progress" } };
    expect(await ask({ keys: [`mine:${c.id}`, c.id, "mine:gone"] })).toEqual({ items: [row] });
    expect(await ask({ query: "exam" }, AGENT)).toEqual({ items: [row] });
    await run("countdowns.delete.v1", { id: c.id });
    expect(await ask({ keys: [`mine:${c.id}`] })).toEqual({ items: [] });
  });
  it("refuses another app", async () => { await expect(ask({ query: "exam" }, { kind: "app", appId: "dev.acme.spy" })).rejects.toMatchObject({ code: "forbidden" }); });
});

it("starts a count again, keeps the time before, and takes it back only while nothing changed", async () => {
  const { countdown } = await run("countdowns.add.v1", { text: "Haircut 1 October 2026" }), again = await run("countdowns.restart.v1", { name: "haircut", on: "2026-12-01", note: "Too long" });
  expect(again.countdown).toMatchObject({ date: "2026-12-01", days: -23, runs: [{ from: "2026-10-01", to: "2026-12-01", note: "Too long" }] });
  await undo(again.undo); expect((await run("countdowns.list.v1", {})).countdowns[0]).toEqual(countdown);
  const second = await run("countdowns.restart.v1", { id: countdown.id }); await run("countdowns.restart.v1", { id: countdown.id }).catch((e: Error) => expect(e.message).toContain("already"));
  await run("countdowns.update.v1", { id: countdown.id, date: "2026-12-20" }); await expect(undo(second.undo)).rejects.toThrow("changed again since");
  await run("countdowns.add.v1", { text: "Exam 14 March" }); await expect(run("countdowns.restart.v1", { name: "exam" })).rejects.toThrow("does not count up");
});
it("gives an undo that Mini can offer also with as many times as are kept", async () => {
  const { countdown } = await run("countdowns.add.v1", { text: "Haircut 1 October 2026" });
  const runs = Array.from({ length: 30 }, (_, i) => ({ from: `${1980 + i}-01-01`, to: `${1980 + i}-02-01`, note: "अ".repeat(60) }));
  await run("countdowns.update.v1", { id: countdown.id, runs }); const r = await run("countdowns.restart.v1", { id: countdown.id });
  expect(new TextEncoder().encode(JSON.stringify(r.undo.input)).length).toBeLessThan(8192);
});

describe("one countdown, always in view", () => {
  const widget = async (countdown?: string) => { const w = await run("countdowns.widget.one.v1", countdown ? { countdown } : {}); expect(checkWidgetData(w)).toBeNull(); return w; };
  it("shows the next one until one is chosen, with the steps still to do, and says when the chosen one is gone", async () => {
    expect(checkWidgetData(manifest.widgets[1]?.preview)).toBeNull(); expect(await widget()).toMatchObject({ kind: "empty" });
    const exam = (await run("countdowns.add.v1", { text: "Exam 14 March", start: "2026-10-05" })).countdown, trip = (await run("countdowns.add.v1", { text: "Trip 3 May", steps: [{ text: "Book the hotel", date: "2026-12-20" }, { text: "Pack" }] })).countdown;
    expect(await widget()).toMatchObject({ kind: "metric", value: 80, unit: "days to go", caption: "Exam · Sunday 14 March 2027 · 50% of the way" });
    expect(await widget(trip.id)).toMatchObject({ kind: "list", value: 130, chosen: { text: "Trip" }, subtitle: "Monday 3 May 2027", items: [{ title: "Book the hotel", tint: "warn", action: { label: "Mark done" } }, { title: "Pack" }] });
    await run("countdowns.delete.v1", { id: trip.id }); expect(await widget(trip.id)).toMatchObject({ value: 80, chosen: { gone: "countdown" } }); expect((await widget(exam.id)).glance?.text).not.toContain("Exam");
  });
  it("counts up with how that stands beside the longest", async () => {
    const { countdown } = await run("countdowns.add.v1", { text: "Haircut 1 October 2026" }); await run("countdowns.restart.v1", { id: countdown.id, on: "2026-12-01" });
    expect(await widget(countdown.id)).toMatchObject({ kind: "metric", value: 23, unit: "days", caption: "38 days until your longest, 61 days" });
  });
  it("ticks a step from the card or by its words, and takes that back", async () => {
    const { countdown } = await run("countdowns.add.v1", { text: "Trip 3 May", steps: [{ text: "Book the hotel" }, { text: "Book the train" }] }), step = (await widget(countdown.id)).items?.[0]?.action;
    await host.run(worker, step?.id ?? "", step?.input); expect((await widget(countdown.id)).items?.map((i) => i.title)).toEqual(["Book the train"]);
    // The hotel is done, so "book" is the train now.
    const r = await run("countdowns.step.tick.v1", { name: "trip", step: "book" }); expect(await widget(countdown.id)).toMatchObject({ kind: "metric" }); await undo(r.undo); await host.run(worker, step?.undo?.id ?? "", step?.undo?.input);
    expect((await widget(countdown.id)).items).toHaveLength(2); await expect(run("countdowns.step.tick.v1", { name: "trip", step: "book" })).rejects.toThrow("Several steps fit"); await expect(run("countdowns.step.tick.v1", { name: "trip", step: "fly" })).rejects.toThrow("has no step like “fly”");
    const found = await run("countdowns.launcher.find.v1", { query: "trip" }); expect(checkLauncherScreen(found)).toBeNull(); expect(JSON.stringify(found)).toContain("Done: Book the hotel");
  });
  it("offers what it can be set to, found by words", async () => {
    expect(widgetOptionProblems(manifest.widgets[1]?.options, manifest.actions)).toEqual([]);
    await run("countdowns.add.v1", { text: "Exam 14 March" }); await run("countdowns.add.v1", { text: "Trip 3 May" });
    expect((await run("countdowns.widget.choices.v1", {})).choices.map((c) => [c.label, c.hint])).toEqual([["Exam", "80 days"], ["Trip", "130 days"]]); expect((await run("countdowns.widget.choices.v1", { find: "tri" })).choices).toHaveLength(1);
  });
});

it("offers the days to come to other apps with the fields it declares, and no note", async () => {
  await run("countdowns.add.v1", { text: "Exam 14 March", note: "Room 4" });
  const { rows } = await host.run<{ rows: Record<string, unknown>[] }>(worker, OFFER_CALL, { set: "coming" });
  expect(rows).toEqual([{ name: "Exam", date: "2027-03-14", days: 80, left: expect.stringContaining("80") }]);
  expect(Object.keys(rows[0]!)).toEqual(manifest.sharedData[0]!.fields.map((f) => f.id));
});

describe("several at once", () => {
  const many = (countdowns: Actions["countdowns.add.many.v1"]["input"]["countdowns"]) => run("countdowns.add.many.v1", { countdowns });
  it("go in together, those that are there stay, and one undo takes them back", async () => {
    await run("countdowns.add.v1", { name: "Mum", date: "1960-02-03", yearly: true, note: "Flowers" });
    // The same birthday as another calendar writes it: without its year, and in other letters.
    const r = await many([{ name: "mum", date: "2027-02-03", yearly: true }, { name: "Exam", date: "2027-03-14", time: "09:30" }, { name: "Exam", date: "2027-03-14", time: "09:30" }, { name: "Exam", date: "2027-03-15" }, { name: "Wedding", date: "2015-06-06" }]);
    expect(r.already).toEqual(["mum", "Exam"]); expect(r.added.map((c) => [c.name, c.group])).toEqual([["Exam", "coming"], ["Exam", "coming"], ["Wedding", "since"]]); expect(r.versions).toHaveLength(3);
    expect((await many([{ name: "Wedding", date: "2015-06-06" }]))).toEqual({ added: [], already: ["Wedding"], undo: null, versions: [] });
    await undo(r.undo); const { countdowns } = await run("countdowns.list.v1", {}); expect(countdowns).toMatchObject([{ name: "Mum", date: "1960-02-03", note: "Flowers" }]); expect(countdowns).toHaveLength(1);
  });
  it("are all refused when one is wrong or there is no room, in words that name it", async () => {
    const wrong: [unknown, string][] = [[undefined, "as a list"], [[], "as a list"], [Array(101).fill({ name: "A", date: "2027-01-01" }), "Up to 100"], [[{ name: "A", date: "2027-01-01" }, { name: "B", date: "2027-02-31" }], "“B”: That day does not exist"], [[{ date: "2027-01-01" }], "Number 1: Give it a name"], [[null], "Number 1"]];
    for (const [countdowns, says] of wrong) await expect(run("countdowns.add.many.v1", { countdowns } as never), says).rejects.toMatchObject({ code: "invalid_input", message: expect.stringContaining(says) });
    for (let n = 0; n < 498; n++) host.kv.set(`count:c${n}`, { v: 1, id: `c${n}`, name: `C${n}`, date: "2027-01-01" });
    await expect(many([1, 2, 3].map((n) => ({ name: `New ${n}`, date: "2027-01-02" })))).rejects.toMatchObject({ message: expect.stringContaining("There is room for 2 more") });
    expect((await run("countdowns.list.v1", {})).countdowns).toHaveLength(498);
  });
});
