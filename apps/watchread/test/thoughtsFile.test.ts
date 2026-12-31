// The file of the whole list holds what was kept from each title, and brings it back.
import { createTestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { listCsv, readList } from "../src/listFile";
import { readThoughtsCell, thoughtsCell, THOUGHT_MAX } from "../src/thoughts";
import worker, { type Actions, type ThoughtOf } from "../src/worker";
import { misfit, type Schema } from "./schema";

const TODAY = "2026-12-24";
let host: ReturnType<typeof createTestHost>, restore: () => void;
const start = () => { host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10) }); restore = host.clock.install(); };
beforeEach(start);
afterEach(() => restore());
async function run<K extends keyof Actions>(action: K, input: Actions[K]["input"]): Promise<Actions[K]["output"]> {
  host.clock.advance(5);
  const def = manifest.actions.find((a) => a.id === action), out = await host.run<Actions[K]["output"]>(worker, action, input);
  expect(misfit(input, (def?.input ?? {}) as Schema), `${action} input`).toBeNull();
  expect(misfit(out, (def?.output ?? {}) as Schema), action).toBeNull();
  return out;
}
const HARD = ["Plain", "Two\n\nparagraphs, with “marks” and \"quotes\"", "[2026-01-01] looks like a head\n\\[2026-01-01, x]", "=SUM(A1)\n; \t end", "“Mine, not a quote”", "🙂".repeat(20), "שלום"];

describe("one cell", () => {
  it("holds every thought, and gives back the same", () => {
    const all = HARD.map((text, i) => ({ text, on: `2026-12-${10 + i}`, ...(i % 2 ? { at: `Page ${i}, [top]` } : {}), ...(i % 3 ? {} : { quote: true as const }) }));
    expect(readThoughtsCell(thoughtsCell(all), TODAY)).toEqual({ all, cut: 0 });
    expect(readThoughtsCell(thoughtsCell(all).replace(/\n/g, "\r\n"), TODAY).all).toEqual(all);
  });
  it("takes what was typed into it in a spreadsheet as one of today, and cuts what is too long", () => {
    expect(readThoughtsCell("Read again one day\n[2099-01-01 quote]\nThe sea", TODAY).all).toEqual([{ text: "Read again one day", on: TODAY }, { text: "The sea", on: TODAY, quote: true }]);
    const long = readThoughtsCell(`${"x".repeat(THOUGHT_MAX - 1)}🙂`, TODAY); expect(long.cut).toBe(1); expect(long.all[0]?.text).toBe("x".repeat(THOUGHT_MAX - 1));
    expect(readThoughtsCell("", TODAY).all).toEqual([]);
  });
});

/** The file as the app saves it, from what is kept now. */
async function file(): Promise<string> {
  const { titles } = await run("watchread.list.v1", { limit: 500 }), by = new Map<string, ThoughtOf[]>();
  for (const t of (await run("watchread.thoughts.list.v1", { limit: 1000 })).thoughts) by.set(t.title, [t, ...(by.get(t.title) ?? [])]);
  return listCsv(titles, by);
}
const kept = async () => (await run("watchread.thoughts.list.v1", { limit: 1000 })).thoughts.map(({ id: _i, title: _t, ...t }) => t);

describe("the whole list", () => {
  it("comes back the same on an empty app, thoughts and lines too, and is taken back as one", async () => {
    await run("watchread.add.v1", { name: "Dune", kind: "book", notes: "From Ravi" }); await run("watchread.add.v1", { name: "Heat", kind: "film" });
    for (const [i, text] of HARD.entries()) await run("watchread.thoughts.add.v1", { name: "Dune", text, quote: i % 2 === 0, at: i ? `Page ${i}` : "", again: { on: `2026-12-${20 - Math.floor(i / 2)}` } });
    await run("watchread.thoughts.add.v1", { name: "Heat", text: "The street scene" });
    const csv = await file(), was = await kept(), read = readList(csv, "x.csv", {}, TODAY);
    if ("help" in read) throw new Error(read.help);
    expect(was).toHaveLength(HARD.length + 1);
    restore(); start();
    const { import: id } = await run("watchread.import.v1", { name: "x.csv", titles: read.items });
    expect(await kept()).toEqual(expect.arrayContaining(was)); expect(await kept()).toHaveLength(was.length);
    expect((await kept()).filter((t) => t.name === "Dune")).toEqual(was.filter((t) => t.name === "Dune"));
    expect(await file()).toBe(csv);
    await run("watchread.import.undo.v1", { import: id });
    expect(await kept()).toEqual([]);
  });
  it("reads a file from before, which has no such column, and a file with nothing kept", async () => {
    await run("watchread.add.v1", { name: "Dune", kind: "book" });
    const csv = await file(), before = csv.split("\r\n").map((l, i) => (i === 0 ? l.replace(",Thoughts", "") : l.replace(/,$/, ""))).join("\r\n");
    for (const text of [csv, before]) { const r = readList(text, "x.csv", {}, TODAY); expect("items" in r && r.items[0]).toMatchObject({ name: "Dune" }); expect("items" in r && r.items[0]).not.toHaveProperty("thoughts"); }
  });
  it("keeps the thoughts of both when two titles have come to have one name", async () => {
    for (const name of ["Dune", "Heat"]) { await run("watchread.add.v1", { name, kind: "book" }); await run("watchread.thoughts.add.v1", { name, text: `About ${name}`, again: { on: name === "Dune" ? "2026-12-20" : "2026-12-10" } }); }
    const { titles } = await run("watchread.list.v1", {});
    await run("watchread.update.v1", { id: titles.find((t) => t.name === "Heat")?.id ?? "", name: "Dune" });
    const read = readList(await file(), "x.csv", {}, TODAY);
    expect("items" in read && read.items.map((t) => t.thoughts?.map((x) => x.text))).toEqual([["About Heat", "About Dune"]]);
  });
  it("goes on where an answer ended", async () => {
    await run("watchread.add.v1", { name: "Dune", kind: "book" });
    for (let i = 0; i < 5; i++) await run("watchread.thoughts.add.v1", { name: "Dune", text: `T${i}` });
    const part = async (skip: number) => (await run("watchread.thoughts.list.v1", { limit: 2, skip })).thoughts.map((t) => t.text);
    expect([await part(0), await part(2), await part(4), await part(6)]).toEqual([["T4", "T3"], ["T2", "T1"], ["T0"], []]);
  });
  it("refuses what is no thought, by its name, before anything is written", async () => {
    const bring = (thoughts: unknown) => host.run(worker, "watchread.import.v1", { titles: [{ name: "Emma", kind: "book" }, { name: "Dune", kind: "book", thoughts }] });
    await expect(bring("x")).rejects.toMatchObject({ code: "invalid_input", message: "thoughts is a list of up to 150 for one title." });
    await expect(bring([{ text: "" }])).rejects.toMatchObject({ code: "invalid_input" });
    await expect(bring([{ text: "a", on: "2099-01-01" }])).rejects.toMatchObject({ code: "invalid_input", message: expect.stringContaining("(on)") });
    expect((await run("watchread.list.v1", {})).titles).toEqual([]);
  });
});
