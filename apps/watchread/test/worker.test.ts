import { checkLauncherScreen, checkWidgetData } from "@mini/sdk";
import { createTestHost } from "@mini/sdk/testing";
import type { WidgetData } from "@mini/types";
import { checkActionPreview } from "@mini/types/actionPreview";
import { launcherActionAllowed, launcherCommandsOf, type LauncherAction, type LauncherItem } from "@mini/types/launcher";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import worker, { type Actions, type Undo } from "../src/worker";
import { listCsv, readList } from "../src/listFile";
import { listText } from "../src/rows";
import { misfit, type Schema } from "./schema";

const NOW = new Date(2026, 11, 24, 20, 0), TODAY = "2026-12-24";
let host: ReturnType<typeof createTestHost>, restore: () => void;
beforeEach(() => { host = createTestHost({ manifest, now: NOW }); restore = host.clock.install(); });
afterEach(() => { restore(); });

/** Runs an action as the host does and holds its answer to the manifest. */
async function run<K extends keyof Actions>(action: K, input: Actions[K]["input"]): Promise<Actions[K]["output"]> {
  host.clock.advance(5);
  const out = await host.run<Actions[K]["output"]>(worker, action, input);
  if (!action.includes("widget") && !action.includes("launcher")) expect(misfit(out, (manifest.actions.find((a) => a.id === action)?.output ?? {}) as Schema), action).toBeNull();
  return out;
}
const undo = (u: Undo | null | undefined) => host.run(worker, u?.action ?? "", u?.input);
const add = async (text: string) => { const [t] = (await run("watchread.add.v1", { text })).titles; if (!t) throw new Error("nothing added"); return t; };
const all = async () => (await run("watchread.list.v1", { limit: 5000 })).titles;
const names = async (w: Actions["watchread.list.v1"]["input"] = {}) => (await run("watchread.list.v1", w)).titles.map((t) => t.name);
/** All that is kept but the bin, with every record's fields in one order. */
const store = () => JSON.stringify([...host.kv].filter(([k]) => !k.startsWith("bin:")).map(([k, v]) => [k, Object.entries(v as object).sort()]).sort());

describe("the manifest", () => {
  it("describes exactly the actions the worker has, with previews that hold", () => {
    expect(manifest.actions.map((a) => a.id).sort()).toEqual(Object.keys(worker).sort());
    for (const a of manifest.actions) if (a.sideEffect !== "none") expect(checkActionPreview((a as { preview?: unknown }).preview, a.input), a.id).toMatchObject({ ok: true });
    const commands = launcherCommandsOf(manifest).map((c) => c.title);
    expect(commands).toEqual(["Add to watch and read", "Find a film, series or book"]);
    // A bare action with a command's title would run without what the command asks for.
    expect(manifest.actions.filter((a) => commands.includes(a.title))).toEqual([]);
  });
});

describe("adding", () => {
  it("understands a line, or takes the fields, and is taken back", async () => {
    const r = await run("watchread.add.v1", { text: "Dune book from Ravi" });
    expect(r.titles).toMatchObject([{ name: "Dune", kind: "book", from: "Ravi", state: "waiting", added: TODAY, line: "Book · from Ravi" }]);
    expect((await run("watchread.add.v1", { name: "Heat", kind: "film", year: 1995 })).titles[0]).toMatchObject({ line: "Film · 1995" });
    expect((await run("watchread.add.v1", { text: "Silo", kind: "series" })).titles[0]?.kind).toBe("series");
    await undo(r.undo);
    expect(await names()).toEqual(["Silo", "Heat"]);
  });
  it("adds a pasted list in its own order, and says what was there", async () => {
    await add("Heat film");
    const r = await run("watchread.add.v1", { text: "Films:\n- Tampopo\n- heat\n- Paris, Texas\n- Tampopo" });
    expect(r).toMatchObject({ already: ["Heat", "Tampopo"] });
    expect(await names()).toEqual(["Tampopo", "Paris, Texas", "Heat"]);
    // Also when the clock goes on while they are written.
    const now = Date.now; let ms = now(); Date.now = () => ++ms;
    try { await run("watchread.add.v1", { text: Array.from({ length: 30 }, (_, i) => `Part ${i}`).join("\n") }); } finally { Date.now = now; }
    expect(await names({ query: "part" })).toEqual(Array.from({ length: 30 }, (_, i) => `Part ${i}`));
    for (const name of await names({ query: "part" })) await run("watchread.delete.v1", { name });
    await undo(r.undo); expect(await names()).toEqual(["Heat"]);
  });
  it("knows the people and places of the other titles", async () => {
    await add("Dune book from McKay, on Cousin's shelf");
    await run("watchread.update.v1", { id: (await all())[0]?.id ?? "", where: "The red shelf" });
    expect(await add("Emma from mckay on the red shelf")).toMatchObject({ from: "McKay", where: "The red shelf" });
  });
  it("refuses with a sentence", async () => {
    for (const input of [undefined, {}, { text: " \n " }]) await expect(host.run(worker, "watchread.add.v1", input)).rejects.toThrow("Say what to add");
    await add("Dune book"); await expect(run("watchread.add.v1", { text: "dune book" })).rejects.toThrow("“Dune” is already here: in “To watch or read”.");
    await expect(run("watchread.add.v1", { text: "x\n".repeat(401) })).rejects.toThrow("up to 400 titles at a time");
    await expect(run("watchread.add.v1", { name: "Emma", kind: "opera" as "book" })).rejects.toThrow("The kind is one of");
    expect(host.kv.size).toBe(1);
  });
});

describe("from one list to the next", () => {
  it("starts, moves on, finishes and takes each back exactly", async () => {
    await add("The Bear series on Disney+");
    const steps: [keyof Actions, object][] = [["watchread.move.v1", { name: "bear", to: "underway" }], ["watchread.next.v1", { name: "the bear" }], ["watchread.next.v1", { name: "bear", season: true }], ["watchread.move.v1", { name: "bear", to: "finished", verdict: "loved", notes: "chef" }], ["watchread.move.v1", { name: "bear", to: "underway" }], ["watchread.move.v1", { name: "bear", to: "finished", stopped: true }], ["watchread.move.v1", { name: "bear", to: "waiting" }]];
    const lines: string[] = [];
    for (const [action, input] of steps) {
      const before = store(), { undo: back } = await run(action as "watchread.move.v1", input as Actions["watchread.move.v1"]["input"]);
      const after = store();
      await undo(back); expect(store(), action).toBe(before);
      await run(action as "watchread.move.v1", input as Actions["watchread.move.v1"]["input"]); expect(store()).toBe(after);
      lines.push((await all())[0]?.line ?? "");
    }
    expect(lines).toEqual(["Season 1, episode 1 · Disney+", "Season 1, episode 2 · Disney+", "Season 2, episode 1 · Disney+", "Series · today · Loved it", "Season 3, episode 1 · Disney+", "Series · stopped today", "Series · Disney+"]);
    expect([...host.kv.keys()]).toHaveLength(1);
  });
  it("does nothing when a button is pressed twice, or from an old picture", async () => {
    const { id } = await add("The Bear series"); await run("watchread.move.v1", { id, to: "underway" });
    expect((await run("watchread.next.v1", { id, at: "1.1.0.0" })).title.at).toBe("Season 1, episode 2");
    expect(await run("watchread.next.v1", { id, at: "1.1.0.0" })).toMatchObject({ title: { at: "Season 1, episode 2" }, undo: null });
    await run("watchread.move.v1", { id, to: "finished" }); expect((await run("watchread.move.v1", { id, to: "finished" })).undo).toBeNull();
  });
  it("refuses with a sentence", async () => {
    await expect(run("watchread.move.v1", { name: "x", to: "finished" })).rejects.toThrow("Your list is empty"); const { id } = await add("Heat film");
    await expect(run("watchread.move.v1", { id, to: "done" as "finished" })).rejects.toThrow("The list is one of"); await expect(run("watchread.move.v1", { id: "nope", to: "finished" })).rejects.toThrow("not in your list any more");
    await expect(run("watchread.move.v1", { id, to: "finished", on: "2027-01-01" })).rejects.toThrow("has not come yet"); await expect(host.run(worker, "watchread.move.v1", undefined)).rejects.toThrow("Say which title");
  });
  it("never writes over a change made in the same moment", async () => {
    const { id } = await add("Dune book from Ravi"), key = `w:${id}`, { ctx } = host;
    let once = true;
    const cap: typeof ctx.cap = (c, op, args) => {
      if (op === "compareExchangeMany" && once) { once = false; host.kv.set(key, { ...(host.kv.get(key) as object), where: "Kindle" }); }
      return ctx.cap(c, op, args);
    };
    await worker["watchread.update.v1"]({ id, year: 1965 }, { ...ctx, cap });
    expect(once).toBe(false);
    expect((await all())[0]).toMatchObject({ where: "Kindle", year: 1965, from: "Ravi" });
  });
});

describe("choosing and counting", () => {
  beforeEach(async () => { await run("watchread.add.v1", { text: "Heat, film, evening, Netflix, from Ana\nTampopo, film, evening, MUBI\nDune book from Ravi\nThe Bear series\nInside, film, short" }); });
  it("picks from what waits, narrowed, and another", async () => {
    await run("watchread.move.v1", { name: "tampopo", to: "underway" });
    const first = await run("watchread.pick.v1", { kind: "film" }); expect(first.of).toBe(2);
    const other = await run("watchread.pick.v1", { kind: "film", not: [first.title?.id ?? ""] }); expect([first.title?.name, other.title?.name].sort()).toEqual(["Heat", "Inside"]);
    expect(await run("watchread.pick.v1", { from: "ravi", query: "du" })).toMatchObject({ title: { name: "Dune" }, of: 1 });
    expect(await run("watchread.pick.v1", { kind: "game" })).toEqual({ title: null, of: 0 }); expect((await run("watchread.pick.v1", {})).of).toBe(4);
  });
  it("lists by what is asked, with the years", async () => {
    await run("watchread.move.v1", { name: "heat", to: "finished", on: "2025-12-31" }); await run("watchread.move.v1", { name: "dune", to: "finished" });
    expect(await run("watchread.list.v1", { state: "finished" })).toMatchObject({ summary: "3 to watch or read", count: 2, total: 5, deleted: 0, years: [{ year: 2026, count: 1, text: "1 book" }, { year: 2025, count: 1, text: "1 film" }] });
    expect(await names({ year: 2025 })).toEqual(["Heat"]); expect(await names({ where: "mubi" })).toEqual(["Tampopo"]); expect(await run("watchread.list.v1", { limit: 1 })).toMatchObject({ count: 5, titles: [{ name: "Tampopo" }] });
  });
});

describe("deleting", () => {
  it("keeps a title for 30 days and brings it back as it was", async () => {
    const { id } = await add("Dune book from Ravi"); await run("watchread.move.v1", { id, to: "underway" });
    const before = store(), r = await run("watchread.delete.v1", { name: "dune" });
    expect(r.names).toEqual(["Dune"]); expect(await run("watchread.deleted.v1", {})).toEqual({ deleted: [{ id, name: "Dune", when: "Deleted today" }] });
    await undo(r.undo); expect(store()).toBe(before);
    await expect(undo(r.undo)).rejects.toThrow("already back");
    await run("watchread.delete.v1", { id }); host.clock.advance(32 * 86_400_000);
    expect((await run("watchread.deleted.v1", {})).deleted).toEqual([]);
    const { id: other } = await add("Heat film"); await run("watchread.delete.v1", { id: other }); expect([...host.kv.keys()]).toEqual([`bin:${other}`]);
    await expect(run("watchread.delete.v1", { id: "nope" })).rejects.toThrow("not in your list any more");
  });
});

describe("bringing in a list", () => {
  const film = (i: number) => ({ name: `Film ${i}`, kind: "film" as const, state: "finished" as const, ended: "2026-01-01", added: "2025-01-01" });
  it("adds in parts, nothing twice, and takes all of it back but what was changed", async () => {
    await add("Film 3 film");
    const one = await run("watchread.import.v1", { name: "watched.csv", titles: Array.from({ length: 400 }, (_, i) => film(i)) });
    expect(one.added).toHaveLength(399); expect(one.already).toEqual(["Film 3"]);
    await run("watchread.import.v1", { import: one.import, name: "watched.csv", titles: [film(400), film(5)] });
    expect(await run("watchread.import.last.v1", {})).toEqual({ last: { id: one.import, name: "watched.csv", on: TODAY, count: 400 } });
    await run("watchread.update.v1", { id: one.added[0] ?? "", verdict: "loved" });
    expect(await undo(one.undo)).toEqual({ removed: 399, message: "399 titles taken back. 1 title you changed or deleted since was left as it is." });
    expect((await all()).map((t) => t.name).sort()).toEqual(["Film 0", "Film 3"]); expect(await run("watchread.import.last.v1", {})).toEqual({ last: null });
    expect(await undo(one.undo)).toEqual({ removed: 0, message: "Nothing was taken back." });
  });
  it("holds up to 5000, reads more than one step can, and refuses the rest", async () => {
    for (let i = 0; i < 2600; i++) host.kv.set(`f:t${i}`, { v: 1, id: `t${i}`, name: `Film ${i}`, kind: "film", added: "2025-01-01", ended: "2026-01-01" });
    expect(await run("watchread.list.v1", {})).toMatchObject({ total: 2600, years: [{ count: 2600 }] });
    for (let i = 2600; i < 5000; i++) host.kv.set(`w:t${i}`, { v: 1, id: `t${i}`, name: `Film ${i}`, kind: "film", added: "2025-01-01" });
    await expect(run("watchread.add.v1", { text: "One more film" })).rejects.toThrow("up to 5000 titles");
  });
  it("brings back what was deleted last also when thousands were deleted before it", async () => {
    for (let i = 0; i < 2100; i++) host.kv.set(`bin:a${String(i).padStart(5, "0")}`, { v: 1, on: i < 2050 ? TODAY : "2026-10-01", title: { v: 1, id: `a${String(i).padStart(5, "0")}`, name: `Film ${i}`, kind: "film", state: "waiting", added: "2025-01-01" } });
    await add("Heat film");
    const gone = await run("watchread.delete.v1", { name: "heat" });
    // What has waited for its 30 days goes, wherever it stands.
    expect([...host.kv.keys()].filter((k) => k.startsWith("bin:"))).toHaveLength(2051);
    expect((await run("watchread.deleted.v1", {})).deleted).toHaveLength(2051);
    await undo(gone.undo); expect(await names()).toEqual(["Heat"]);
  });
  it("refuses what is no list", async () => {
    for (const titles of [undefined, [], "x", Array.from({ length: 401 }, (_, i) => film(i))]) await expect(host.run(worker, "watchread.import.v1", { titles })).rejects.toThrow("1 to 400 titles");
    await expect(host.run(worker, "watchread.import.v1", { titles: [{ kind: "film" }] })).rejects.toThrow("Give the title"); expect(host.kv.size).toBe(0);
  });
});

describe("the widget", () => {
  const widget = async (): Promise<WidgetData> => { const w = await run("watchread.widget.underway.v1", {}); expect(checkWidgetData(w)).toBeNull(); return w; };
  it("has a preview that holds, and says so when there is nothing", async () => {
    expect(checkWidgetData(manifest.widgets[0]?.preview)).toBeNull();
    expect(await widget()).toMatchObject({ kind: "empty", empty: { text: "No titles yet. Add the first film, series or book somebody tells you about." } });
  });
  it("shows what is under way with its next step, and nothing about the rest is read", async () => {
    await run("watchread.add.v1", { text: "The Bear series on Disney+\nDune book\nHeat film\nEmma book" });
    for (const name of ["bear", "dune", "heat"]) await run("watchread.move.v1", { name, to: "underway" });
    await run("watchread.update.v1", { id: (await all()).find((t) => t.name === "Dune")?.id ?? "", page: 143, pages: 412 });
    host.calls.length = 0;
    const w = await widget();
    expect(w).toMatchObject({ value: 3, subtitle: "under way", add: { field: "text" } }); expect(host.calls.map((c) => [c.op, (c.args as { prefix?: string }).prefix])).toEqual([["getPrefix", "u:"]]);
    const items = w.kind === "list" ? w.items ?? [] : [], bear = items.find((i) => i.title === "The Bear"), dune = items.find((i) => i.title === "Dune");
    expect(bear).toMatchObject({ subtitle: "Season 1, episode 1 · Disney+", action: { label: "Next episode" }, more: [{ label: "Finished" }] }); expect(dune).toMatchObject({ subtitle: "Page 143 of 412" }); expect(dune).not.toHaveProperty("action");
    expect(items.find((i) => i.title === "Heat")).toMatchObject({ action: { label: "Finished" } });
    const pressed = await host.run<{ title: { at: string }; undo: Undo }>(worker, bear?.action?.id ?? "", bear?.action?.input); expect(pressed.title.at).toBe("Season 1, episode 2"); await undo(pressed.undo);
    expect((await all()).find((t) => t.name === "The Bear")?.at).toBe("Season 1, episode 1");
  });
  it("offers one idea, the same all day, when nothing is under way", async () => {
    await run("watchread.add.v1", { text: "Heat film\nEmma book\nDune book" });
    const w = await widget(); expect(w).toMatchObject({ value: "", subtitle: "An idea", items: [{ action: { label: "Start" } }] }); expect(await widget()).toEqual(w);
    for (const t of await all()) await run("watchread.move.v1", { id: t.id, to: "finished" });
    expect(await widget()).toMatchObject({ kind: "empty", empty: { text: expect.stringContaining("nothing on your list") } });
  });
});

describe("the launcher", () => {
  const find = async (input: { query?: string; filter?: string } = {}) => { const s = await run("watchread.launcher.find.v1", input); expect(checkLauncherScreen(s)).toBeNull(); return s as { items: LauncherItem[]; filter?: unknown }; };
  it("finds by title, person or place, with what is under way first", async () => {
    expect(await find()).toMatchObject({ items: [], empty: { title: "No titles yet" } });
    await run("watchread.add.v1", { text: "Heat film from Ana\nEmma book from Ana\nThe Bear series" }); await run("watchread.move.v1", { name: "heat", to: "finished", verdict: "loved" }); await run("watchread.move.v1", { name: "bear", to: "underway" });
    const s = await find();
    expect(s.items.map((i) => [i.title, i.tags?.[0]?.text])).toEqual([["The Bear", "Under way"], ["Emma", undefined], ["Heat", "Finished"]]); expect(s.filter).toMatchObject({ value: "all" });
    expect((await find({ query: "ana", filter: "book" })).items.map((i) => i.title)).toEqual(["Emma"]); expect(await find({ query: "zzz" })).toMatchObject({ empty: { title: "Nothing fits" } });
    const actions = s.items.flatMap((i) => (i.actions ?? []) as LauncherAction[]);
    expect(actions.map((a) => a.title)).toEqual(["Open in Watch and read", "Next episode", "Finished", "Copy title", "Open in Watch and read", "Start", "Finished", "Copy title", "Open in Watch and read", "Copy title"]);
    for (const a of actions) expect(launcherActionAllowed(manifest, a), a.title).toBe(true);
    for (const a of actions) if (a.do === "run") await host.run(worker, a.action, a.input);
  });
});

describe("a title that cannot be read", () => {
  it("is left where it is by adding, importing, changing, removing and undoing others", async () => {
    const mine = await add("Dune book from Ravi"), key = [...host.kv.keys()].find((k) => k.endsWith(mine.id)) ?? "";
    const odd: [string, unknown][] = [[key.replace(mine.id, "newer1"), { v: 2, name: { en: "Heat" }, state: "waiting" }], [key.replace(mine.id, "cut1"), '{"name":"Silo","ki']];
    for (const [k, v] of odd) host.kv.set(k, v);
    expect(await names()).toEqual(["Dune"]);
    await run("watchread.import.v1", { name: "list.csv", titles: [{ name: "Heat", kind: "film" }] });
    await run("watchread.move.v1", { id: mine.id, to: "underway" });
    await undo((await run("watchread.delete.v1", { id: mine.id })).undo);
    expect((await names()).sort()).toEqual(["Dune", "Heat"]);
    for (const [k, v] of odd) expect(host.kv.get(k)).toEqual(v);
  });
});

describe("the year and its goals", () => {
  it("sets a goal, counts for it, looks back on the year, and takes the goal back only while it is as it was left", async () => {
    await add("Dune book from Ravi"); await run("watchread.move.v1", { name: "dune", to: "finished", on: "2026-03-20", verdict: "loved" });
    const set = await run("watchread.goal.set.v1", { book: 4 }); expect(set).toMatchObject({ year: 2026, goals: [{ kind: "book", target: 4, done: 1 }], undo: { title: "Take the goal for “Books” away again" } });
    expect((await run("watchread.list.v1", {})).goals).toEqual({ 2026: { book: 4 } });
    expect(await run("watchread.year.v1", {})).toMatchObject({ year: 2026, count: 1, text: "1 book", beside: null, months: [{ month: "March", count: 1, titles: ["Dune"] }], loved: ["Dune"], goals: [{ done: 1 }], years: [2026] });
    expect((await run("watchread.goal.set.v1", { book: 4 })).undo).toBeNull();
    const more = await run("watchread.goal.set.v1", { book: 6, film: 10 }); await expect(undo(set.undo)).rejects.toThrow("changed again since"); await undo(more.undo); await undo(set.undo);
    expect((await run("watchread.list.v1", {})).goals).toEqual({});
    expect(await run("watchread.goal.set.v1", { year: 2027, book: 9 })).toMatchObject({ year: 2027, goals: [{ target: 9, done: 0, line: "Starts on the first day of the year" }] }); expect(await run("watchread.year.v1", { year: 2027 })).toMatchObject({ count: 0, goals: [{ target: 9 }], years: [2027, 2026] }); await run("watchread.goal.set.v1", { year: 2027, book: 0 });
    await expect(run("watchread.goal.set.v1", {})).rejects.toThrow("Say how many"); await expect(run("watchread.goal.set.v1", { year: 2030, book: 1 })).rejects.toThrow("up to 2026"); await expect(run("watchread.year.v1", { year: 3000 })).rejects.toThrow("up to 2026");
  });
  it("shows the goals in a widget: none, one as a bar, several as a list", async () => {
    const widget = async () => { const w = await run("watchread.widget.goal.v1", {}); expect(checkWidgetData(w)).toBeNull(); return w; };
    expect(await widget()).toMatchObject({ kind: "empty" }); await run("watchread.goal.set.v1", { book: 4 });
    expect(await widget()).toMatchObject({ kind: "progress", subtitle: "0 of 4 books", progress: { value: 0, max: 4 } }); await run("watchread.goal.set.v1", { all: 30 });
    expect(await widget()).toMatchObject({ kind: "list", items: [{ title: "0 of 30 titles" }, { title: "0 of 4 books" }] });
  });
  it("keeps how many episodes there are, and offers to finish at the last one", async () => {
    const { id } = await add("The Bear series"); await run("watchread.move.v1", { id, to: "underway" });
    expect((await run("watchread.update.v1", { id, episodes: 2 })).title).toMatchObject({ line: "Season 1, episode 1 of 2", left: "2 episodes left" });
    const next = await run("watchread.next.v1", { id }); expect(next.title.left).toBe("Last episode"); await expect(run("watchread.next.v1", { id })).rejects.toThrow("Go on to the next season");
    expect((await run("watchread.widget.underway.v1", {})).items?.[0]).toMatchObject({ action: { label: "Finished" } });
    const season = await run("watchread.next.v1", { id, season: true }); expect(season.title.line).toBe("Season 2, episode 1"); await undo(season.undo); expect((await all())[0]?.line).toBe("Season 1, episode 2 of 2");
  });
});

describe("the day it comes out", () => {
  it("is kept with its year, given back by a file and by text, listed by itself, and no idea for tonight", async () => {
    const t = await add("Hamnet film, out 9 Jan 2027"); expect(t).toMatchObject({ out: "2027-01-09", year: 2027, soon: true, line: "Film · out 9 Jan 2027" });
    expect((await run("watchread.pick.v1", {})).title).toBeNull(); expect(await run("watchread.widget.underway.v1", {})).toMatchObject({ kind: "empty" }); expect((await run("watchread.list.v1", {})).summary).toBe("1 not out yet");
    await add("Heat film"); expect(await names({ soon: true })).toEqual(["Hamnet"]); expect(await run("watchread.widget.underway.v1", {})).toMatchObject({ items: [{ title: "Heat" }] });
    const r = await run("watchread.update.v1", { id: t.id, out: "" }); expect(r.title.soon).toBeUndefined(); await undo(r.undo); expect(await names({ soon: true })).toEqual(["Hamnet"]);
    await expect(run("watchread.update.v1", { id: t.id, out: "soon" })).rejects.toThrow("as a date");
    const rows = await all(), back = readList(listCsv(rows), "Watch and read.csv", {}, TODAY); expect("items" in back && back.items.find((x) => x.name === "Hamnet")).toMatchObject({ out: "2027-01-09", state: "waiting" });
    expect(listText(rows, TODAY)).toContain("Hamnet, film, out 9 Jan 2027");
  });
});

describe("lists of their own", () => {
  const lists = async () => (await run("watchread.list.v1", {})).lists;
  it("are written as they are there already, filtered by, renamed, taken away and brought back", async () => {
    await run("watchread.add.v1", { name: "Dune", kind: "book", lists: ["Book club", "Sci-fi"] }); await run("watchread.add.v1", { name: "Emma", kind: "book", lists: ["book CLUB", "Book club"] }); await add("Heat film");
    await run("watchread.move.v1", { name: "emma", to: "finished" }); expect(await lists()).toEqual([{ name: "Book club", count: 2, finished: 1 }, { name: "Sci-fi", count: 1, finished: 0 }]);
    expect(await names({ list: "book club" })).toEqual(["Dune", "Emma"]); expect((await run("watchread.pick.v1", { list: "Book club" })).title?.name).toBe("Dune");
    const before = store(), renamed = await run("watchread.lists.change.v1", { list: "book club", to: "Tuesday" }); expect(renamed).toMatchObject({ list: "Tuesday", count: 2 }); await undo(renamed.undo); expect(store()).toBe(before);
    const gone = await run("watchread.lists.change.v1", { list: "Book club", to: "" }); expect(gone).toMatchObject({ list: null, count: 2 }); expect((await lists()).map((l) => l.name)).toEqual(["Sci-fi"]); await undo(gone.undo); expect((await lists()).map((l) => l.count)).toEqual([2, 1]);
    await expect(run("watchread.lists.change.v1", { list: "Sci-fi", to: "book club" })).rejects.toThrow("already"); await expect(run("watchread.lists.change.v1", { list: "Nope", to: "x" })).rejects.toThrow("There is “Book club”, “Sci-fi”"); await expect(run("watchread.lists.change.v1", { list: "Sci-fi" })).rejects.toThrow("new name");
    await expect(run("watchread.add.v1", { name: "X", lists: ["x".repeat(41)] })).rejects.toThrow("at most 40");
  });
  it("change hundreds at once", async () => {
    for (let i = 0; i < 700; i++) host.kv.set(`w:t${i}`, { v: 1, id: `t${i}`, name: `Film ${i}`, kind: "film", added: "2025-01-01", lists: ["Old"] });
    const r = await run("watchread.lists.change.v1", { list: "Old", to: "" }); expect(r.count).toBe(700); await undo(r.undo); expect(await lists()).toEqual([{ name: "Old", count: 700, finished: 0 }]);
  });
  it("come out of a file and go in again, and from the shelves of Goodreads", async () => {
    await run("watchread.add.v1", { name: "Dune", kind: "book", lists: ["Book club", "Sci-fi"] }); const back = readList(listCsv(await all()), "x.csv", {}, TODAY); expect("items" in back && back.items[0]?.lists).toEqual(["Book club", "Sci-fi"]);
    const g = readList("Title,Author,Exclusive Shelf,Bookshelves\nCirce,Madeline Miller,to-read,\"to-read, book-club, greek_myths\"", "goodreads.csv", {}, TODAY); expect("items" in g && g.items[0]?.lists).toEqual(["Book club", "Greek myths"]);
  });
});

describe("thoughts and lines", () => {
  it("are kept beside the title, found by words, changed and taken back only while they are as they were left", async () => {
    const { id } = await add("Dune book"); await add("Emma book"); const one = await run("watchread.thoughts.add.v1", { name: "dune", text: "“Fear is the mind-killer.”", at: "Page 12" });
    expect(one.thought).toMatchObject({ text: "Fear is the mind-killer.", quote: true, at: "Page 12", on: TODAY, name: "Dune" }); await run("watchread.thoughts.add.v1", { name: "emma", text: "Handsome, clever, and rich" });
    expect((await run("watchread.thoughts.list.v1", {})).count).toBe(2); expect((await run("watchread.thoughts.list.v1", { query: "MIND page" })).thoughts.map((t) => t.name)).toEqual(["Dune"]); expect((await run("watchread.thoughts.list.v1", { name: "emma" })).count).toBe(1);
    const changed = await run("watchread.thoughts.change.v1", { id, thought: one.thought.id, text: "Fear" }); await run("watchread.thoughts.change.v1", { id, thought: one.thought.id, text: "Fear!" }); await expect(undo(changed.undo)).rejects.toThrow("changed again since");
    const gone = await run("watchread.thoughts.delete.v1", { id, thought: one.thought.id }); expect((await run("watchread.thoughts.list.v1", { id })).count).toBe(0); await undo(gone.undo); expect((await run("watchread.thoughts.list.v1", { id })).thoughts[0]).toMatchObject({ id: one.thought.id, text: "Fear!", quote: true });
    await undo(one.undo); expect(host.kv.has(`said:${id}`)).toBe(false); await expect(run("watchread.thoughts.add.v1", { id, text: "  " })).rejects.toThrow("Write down"); await expect(run("watchread.thoughts.add.v1", { id, text: "x".repeat(2001) })).rejects.toThrow("at most 2000");
  });
  it("come back with a deleted title, and go for good with it", async () => {
    const { id } = await add("Dune book"); await run("watchread.thoughts.add.v1", { id, text: "Sand" }); const gone = await run("watchread.delete.v1", { id }); expect((await run("watchread.thoughts.list.v1", {})).count).toBe(0); await undo(gone.undo); expect((await run("watchread.thoughts.list.v1", { id })).count).toBe(1);
    await run("watchread.delete.v1", { id }); host.clock.advance(40 * 86_400_000); const other = await add("Heat film"); await run("watchread.delete.v1", { id: other.id }); expect(host.kv.has(`said:${id}`)).toBe(false);
  });
  it("give an undo that Mini can offer, also for the longest", async () => {
    const { id } = await add("Dune book"), t = await run("watchread.thoughts.add.v1", { id, text: "अ".repeat(2000) }), gone = await run("watchread.thoughts.delete.v1", { id, thought: t.thought.id }); expect(new TextEncoder().encode(JSON.stringify(gone.undo.input)).length).toBeLessThan(8192);
  });
});

describe("watchread.linked.items.v1", () => {
  const PERSON = { kind: "app", appId: "dev.mini.platform" }, AGENT = { kind: "agent", appId: "dev.mini.agent" };
  const ask = (input: Actions["watchread.linked.items.v1"]["input"], actor: object = PERSON, task?: string) => host.run<Actions["watchread.linked.items.v1"]["output"]>(worker, "watchread.linked.items.v1", input, { actor: actor as never, ...(task ? { task } : {}) });
  it("names a title and how far the person is, and nothing they wrote or who told them of it", async () => {
    const t = await add("Dune book from Ravi");
    await run("watchread.update.v1", { id: t.id, notes: "The ending with the worm" });
    const said = await ask({ query: "dune" });
    expect(said.items).toEqual([expect.objectContaining({ key: `mine:${t.id}`, title: "Dune", kind: "Book", state: { label: "To watch or read", tone: "neutral" } })]);
    expect(JSON.stringify(said)).not.toMatch(/Ravi|worm/);
    expect(await ask({ keys: [`mine:${t.id}`] }, AGENT, "run_1")).toEqual(said);
    expect((await ask({ keys: ["mine:zzz"] })).items).toEqual([]);
    await expect(ask({ query: "dune" }, { kind: "app", appId: "dev.acme.spy" })).rejects.toBeTruthy();
  });
});

describe("the last day somebody has it", () => {
  it("comes back out of a file, is said in the widget, and can be taken away and put back", async () => {
    const t = await add("Dune book, library, due 3 Jan 2027"); expect(t).toMatchObject({ until: "2027-01-03", where: "Library", hurry: true });
    await run("watchread.move.v1", { id: t.id, to: "underway" }); expect(await run("watchread.widget.underway.v1", {})).toMatchObject({ items: [{ subtitle: expect.stringContaining("due back 3 Jan") }] });
    const back = readList(listCsv(await all()), "Watch and read.csv", {}, TODAY); expect("items" in back && back.items[0]).toMatchObject({ name: "Dune", until: "2027-01-03" });
    const r = await run("watchread.update.v1", { id: t.id, until: "" }); expect(r.title).not.toHaveProperty("until"); await undo(r.undo); expect((await all())[0]?.until).toBe("2027-01-03");
  });
});

describe("up next", () => {
  const order = async () => (await all()).filter((t) => t.next).sort((a, b) => (a.next ?? 0) - (b.next ?? 0)).map((t) => t.name), put = (name: string, to: "first" | "last" | "off") => run("watchread.upnext.v1", { name, to });
  it("keeps the person's own order, is the idea of the widget, and is left when a title is started", async () => {
    for (const t of ["Dune book", "Heat film", "Alien film"]) await add(t);
    await put("Heat", "last"); await put("Dune", "last"); expect(await order()).toEqual(["Heat", "Dune"]); await put("Alien", "first"); expect(await order()).toEqual(["Alien", "Heat", "Dune"]);
    const r = await put("Dune", "first"); expect(await order()).toEqual(["Dune", "Alien", "Heat"]); await undo(r.undo); expect(await order()).toEqual(["Alien", "Heat", "Dune"]);
    expect(await run("watchread.widget.underway.v1", {})).toMatchObject({ subtitle: "Up next", items: [{ title: "Alien" }] });
    const started = await run("watchread.move.v1", { name: "Alien", to: "underway" }); expect(await order()).toEqual(["Heat", "Dune"]); await expect(put("Alien", "last")).rejects.toThrow("cannot be up next"); await undo(started.undo); expect(await order()).toEqual(["Alien", "Heat", "Dune"]);
    const off = await put("Heat", "off"); expect(await order()).toEqual(["Alien", "Dune"]); expect((await put("Heat", "off")).undo).toBeNull(); await undo(off.undo); expect(await order()).toEqual(["Alien", "Heat", "Dune"]); await expect(run("watchread.upnext.v1", { name: "Heat", to: "top" as never })).rejects.toThrow("first, last or off");
  });
});

it("a kind, a length or a state there is not is refused by name, not answered with an empty list", async () => {
  await run("watchread.add.v1", { text: "Heat" });
  const ask = (action: "watchread.list.v1" | "watchread.pick.v1", input: Record<string, unknown>) => run(action, input as never);
  for (const action of ["watchread.list.v1", "watchread.pick.v1"] as const) {
    await expect(ask(action, { kind: "movie" }), action).rejects.toMatchObject({ code: "invalid_input", message: "“kind” is film, series, book, podcast or game." });
    await expect(ask(action, { length: "2 hours" }), action).rejects.toMatchObject({ code: "invalid_input", message: "“length” is short, evening or long." });
  }
  await expect(ask("watchread.list.v1", { state: "watched" })).rejects.toMatchObject({ code: "invalid_input", message: "“state” is waiting, underway or finished." });
  // Left out, empty or null, it is no choice at all.
  expect(await names({ kind: "" as never, length: null as never, state: undefined })).toEqual(["Heat"]);
  expect((await ask("watchread.pick.v1", { kind: null, length: "" }) as Actions["watchread.pick.v1"]["output"]).of).toBe(1);
});
