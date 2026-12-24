// What a run made, shared with the team (teamResults.ts): what there is to share, what is believed of what comes back, and two people.
import { afterEach, describe, expect, it } from "vitest";
import type { CollabEntry } from "@mini/types";
import { type RunRecord, slimOutput } from "../src/core";
import { type TeamRecipes, openTeamRecipes } from "../src/teamRecipes";
import { RESULTS_MOST, RESULT_TEXT_MOST, madeBy, makingRoom, readResult, resultList, secretIn } from "../src/teamResults";
import { collabOf, relay, teamScope } from "./teamNet";

const run = (over: Partial<RunRecord> = {}): RunRecord => ({ id: "run_1", recipeId: "weekly", at: 1, durationMs: 5, via: "manual", status: "ok", summary: "Done", steps: [], ...over });
const step = (label: string, output: unknown, over = {}) => ({ action: "notes.search.v1", label, status: "ok" as const, output, ms: 1, ...over });
const value = (over = {}) => ({ v: 1, kind: "result", by: "Kim", title: "This week", recipe: "Weekly summary", text: "All good", ...over });
const entry = (id: string, by: string, v: unknown, at = 1) => ({ id, value: v, by, at, seq: at }) as CollabEntry<unknown>;

describe("what there is to share of a run", () => {
  it("is the agent’s answer, with what the steps gave kept apart by name", () => {
    expect(madeBy(run({ text: "  Three things happened. ", prompt: "The prompt", steps: [step("Find notes", { notes: [{ id: "n_123", title: "Plan" }, { id: "n_124", title: "Budget" }] })] }))).toEqual({
      text: "Three things happened.", steps: [{ name: "Find notes", text: "Notes:\n- Plan\n- Budget" }],
    });
  });
  it("is what the last step gave for a recipe of steps only, without ids and hidden values", () => {
    const made = madeBy(run({ steps: [step("Look", { count: 2, sessionToken: "abc" }), step("Write it down", { noteId: "n_9", title: "Week", text: "Line one\nLine two", tokens: 5 })] }));
    expect(made).toEqual({ text: "Line one\nLine two", steps: [{ name: "Look", text: "Count: 2" }] });
  });
  it("is nothing for a run that failed, was handed over or skipped, or gave nothing to read", () => {
    for (const status of ["error", "handoff", "skipped"] as const) expect(madeBy(run({ status, text: "Words" }))).toBeNull();
    expect(madeBy(run())).toBeNull();
    expect(madeBy(run({ status: "waiting", text: "Words" }))).toBeNull();
    // What the person answered on the way is nothing the run made.
    expect(madeBy(run({ steps: [step("Get it", "Found words"), step("Which one?", { answer: "Home" }, { action: "recipes.question.v1" })] }))).toEqual({ text: "Found words", steps: [] });
    expect(madeBy(run({ steps: [step("Failed", "x", { status: "error" }), step("Empty", { id: "only" })] }))).toBeNull();
  });
  it("leaves out the start of something the history cut", () => {
    expect(madeBy(run({ steps: [step("Get it", slimOutput({ id: "secret-id", nested: { a: "x".repeat(3000) } }))] }))).toBeNull();
    expect(madeBy(run({ steps: [step("Get it", slimOutput("word ".repeat(1000)))] }))?.text).toMatch(/^word .*…$/);
  });
});

it("finds what looks like a password or key, and says where without repeating it", () => {
  expect(secretIn("The token bucket held 5 tokens.")).toBeNull();
  expect(secretIn("Fine\nThe key: sk-live-abcdefghijklmnop today\nFine")).toBe("The key: (hidden) today");
  for (const s of ["password=hunter2222", "https://a.example/?token=abcdef123", "Authorization: Bearer abcdefghijklmnop", "-----BEGIN PRIVATE KEY-----\nabc"]) {
    const said = secretIn(s);
    expect(said).toContain("(hidden)");
    expect(said).not.toMatch(/hunter|abcdef/);
  }
});

describe("what is believed of an entry", () => {
  it("goes by who the portal says wrote it", () => {
    const list = resultList([entry("result~r_1~usr_sam", "usr_kim", value()), entry("result~r_2~usr_kim", "usr_kim", value({ by: "Sam" }), 2), entry("result~r_3~usr_sam", "usr_sam", value(), 3), entry("other~r_4~usr_sam", "usr_sam", value())], "usr_kim");
    expect(list.map((r) => [r.key, r.mine])).toEqual([["result~r_3~usr_sam", false], ["result~r_2~usr_kim", true]]);
  });
  it("leaves out what is not a result, and cleans and cuts what is", () => {
    for (const v of [null, "text", [], value({ v: 2 }), value({ kind: "recipe" }), value({ text: 5 }), value({ text: " \u200b " })]) expect(readResult(v)).toBeNull();
    const r = readResult(value({ by: { a: 1 }, title: `Go\u202eod\n${"x".repeat(500)}`, recipe: 7, text: `a\u200bb\u0000${"é".repeat(RESULT_TEXT_MOST * 2)}`, from: "../x", extra: "<img src=x>" }));
    expect(r).toMatchObject({ by: "A teammate", recipe: "" });
    expect(r?.title).toMatch(/^Good x+$/);
    expect(r?.title).toHaveLength(120);
    expect(r?.text.startsWith("abé")).toBe(true);
    expect(r?.text.length).toBeLessThanOrEqual(RESULT_TEXT_MOST);
    expect(Object.keys(r ?? {}).sort()).toEqual(["by", "kind", "recipe", "text", "title", "v"]);
    expect(readResult(value({ title: "\u200b" }))?.title).toBe("Weekly summary");
  });
});

describe("two people", () => {
  const rooms: TeamRecipes[] = [];
  afterEach(() => { for (const r of rooms.splice(0)) r.close(); });
  const open = async (net: ReturnType<typeof relay>, id: string, name: string, role?: "viewer") => { const r = (await openTeamRecipes(collabOf(teamScope(id, name, role), net).collab)) as TeamRecipes; rooms.push(r); return r; };
  const settle = () => new Promise((r) => setTimeout(r, 20));
  const one = (over = {}) => ({ title: "This week", recipe: "Weekly summary", text: "All good", ...over });

  it("one shares, the other reads it, and only the one who shared it takes it back", async () => {
    const net = relay(), sam = await open(net, "usr_sam", "Sam"), kim = await open(net, "usr_kim", "Kim"), lee = await open(net, "usr_lee", "Lee", "viewer");
    await kim.shareResult(one({ from: "weekly~usr_kim" }), []);
    await settle();
    expect(net.log[0]).toMatchObject({ value: { v: 1, kind: "result", by: "Kim", title: "This week", recipe: "Weekly summary", text: "All good", from: "weekly~usr_kim" } });
    const [seen] = lee.results();
    expect(seen).toMatchObject({ by: "Kim", mine: false, text: "All good" });
    expect(sam.list()).toEqual([]);
    await sam.stopResult(seen?.key ?? "");
    expect(net.log).toHaveLength(1);
    await expect(lee.shareResult(one(), [])).rejects.toThrow("not change it");
    await kim.stopResult(seen?.key ?? "");
    await settle();
    expect(sam.results()).toEqual([]);
  });

  it("refuses what looks like a secret, is empty or too long before anything is sent", async () => {
    const net = relay(), kim = await open(net, "usr_kim", "Kim");
    await expect(kim.shareResult(one({ text: "sk-live-abcdefgh\u200bijklmnop" }), [])).rejects.toThrow("password or key");
    await expect(kim.shareResult(one({ title: "password=hunter2222" }), [])).rejects.toThrow("password or key");
    await expect(kim.shareResult(one({ text: " " }), [])).rejects.toThrow("nothing to share");
    await expect(kim.shareResult(one({ text: "é".repeat(40_000) }), [])).rejects.toThrow("too long");
    expect(net.log).toEqual([]);
  });

  it("keeps so many of one person, and the oldest of theirs makes room once the new one is there", async () => {
    const net = relay(), sam = await open(net, "usr_sam", "Sam"), kim = await open(net, "usr_kim", "Kim");
    await sam.shareResult(one({ title: "Sam’s" }), []);
    for (let i = 0; i < RESULTS_MOST; i++) { expect(makingRoom(kim.results())).toEqual([]); await kim.shareResult(one({ title: `No ${i}` }), []); await new Promise((r) => setTimeout(r, 2)); }
    const old = makingRoom(kim.results());
    expect(old.map((r) => r.title)).toEqual(["No 0"]);
    net.refuse = true;
    await expect(kim.shareResult(one({ title: "Next" }), old.map((r) => r.key))).rejects.toThrow("could not be changed");
    await settle();
    expect(sam.results()).toHaveLength(RESULTS_MOST + 1);
    net.refuse = false;
    await kim.shareResult(one({ title: "Next" }), old.map((r) => r.key));
    await settle();
    expect(sam.results()).toHaveLength(RESULTS_MOST + 1);
    expect(sam.results().map((r) => r.title)).not.toContain("No 0");
  });
});
