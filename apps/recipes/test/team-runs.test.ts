// Who runs a shared recipe (../src/teamRuns.ts): the words, what counts as a line, and two people in one room.
import { afterEach, describe, expect, it } from "vitest";
import type { Kv } from "@mini/sdk";
import type { CollabEntry } from "@mini/types";
import type { Recipe, Routine, ScheduleForm } from "../src/core";
import { spent, suggestionList } from "../src/suggestions";
import { type TeamRecipes, keepTold, openTeamRecipes, readTold, teamKey, teamList } from "../src/teamRecipes";
import { resultList } from "../src/teamResults";
import { myWhen, newestOf, readRuns, runnerList, whenOf } from "../src/teamRuns";
import { collabOf, fakeKv, relay, teamScope } from "./teamNet";

const recipe = (over: Partial<Recipe> = {}): Recipe => ({ id: "weekly", title: "Weekly summary", description: "", icon: "note", category: "notes", inputs: [], prompt: "", steps: [{ action: "notes.search.v1", input: { query: "week" } }], apps: ["dev.mini.notes"], actions: ["notes.search.v1"], mode: "ask", createdAt: 5, updatedAt: 5, ...over });
const routine = (schedule: ScheduleForm, over: Partial<Routine> = {}): Routine => ({ id: "rt_private", recipeId: "weekly", label: "My secret label", inputs: { q: "private" }, schedule, catchUp: false, tzOffsetMinutes: 330, notify: "toast", allow: [], enabled: true, createdAt: 1, updatedAt: 1, ...over });
const monday = (at = "09:00", timeZone: string | undefined = "Asia/Kolkata") => routine({ kind: "days", days: [1], at, ...(timeZone ? { timeZone } : {}) });
const SAMS = teamKey("weekly", "usr_sam");
const MONDAY = "Every Monday at 9:00 AM (India Standard Time)";

describe("when it runs, in words", () => {
  it("says the time as people write it, with its time zone", () => {
    expect(whenOf([monday()])).toBe(MONDAY);
    expect(whenOf([monday("17:30", "")])).toBe("Every Monday at 5:30 PM (UTC+5:30)");
    expect(whenOf([routine({ kind: "daily", at: "00:05", timeZone: "UTC" })])).toBe("Every day at 12:05 AM (UTC)");
    expect(whenOf([routine({ kind: "minutes", every: 5 })])).toBe("Every 5 minutes");
    expect(whenOf([routine({ kind: "cron", cron: "0 9 * * 1" })])).toBe("On a custom schedule");
    expect(whenOf([routine({ kind: "event" }, { triggerOnEvent: "browser.bookmark.added" })])).toMatch(/^When /);
  });
  it("puts several routines together, each time once, whatever order they come in", () => {
    const friday = routine({ kind: "days", days: [5], at: "17:00", timeZone: "Asia/Kolkata" });
    const both = "Every Friday at 5:00 PM and every Monday at 9:00 AM (India Standard Time)";
    expect(whenOf([monday(), friday, monday()])).toBe(both);
    expect(whenOf([friday, monday()])).toBe(both);
    expect(whenOf([monday(), monday("09:00", "America/New_York")])).toBe("Every Monday at 9:00 AM (Eastern Time) and every Monday at 9:00 AM (India Standard Time)");
    expect(whenOf(["01:00", "02:00", "03:00", "04:00"].map((at) => monday(at)))).toMatch(/3:00 AM and at other times \(India Standard Time\)$/);
  });
  it("names no other recipe of the person’s, and reads right for a teammate", () => {
    const after = { recipeId: "own", title: "Private salary sheet" };
    const next = routine({ kind: "event" }, { triggerOnEvent: "recipes.recipe.finished", after });
    expect(whenOf([next])).toBe("When another recipe has finished");
    expect(whenOf([{ ...next, after: { ...after, gone: true } }])).toBe("");
    expect(whenOf([routine({ kind: "event" }, { triggerOnEvent: "platform.item.handed" })])).toBe("When a teammate hands something over");
  });
  it("is nothing for routines that are paused or wait for nothing", () => {
    expect(whenOf([])).toBe("");
    expect(whenOf([{ ...monday(), enabled: false }, routine({ kind: "event" })])).toBe("");
  });
  it("goes by the routines of the person’s own recipe or of a copy they added", () => {
    const link = { key: SAMS, scope: "s", digest: "d", copy: "c" };
    expect(myWhen({ key: SAMS, mine: true }, [recipe()], {}, [monday()])).toBe(MONDAY);
    expect(myWhen({ key: SAMS, mine: false }, [recipe()], {}, [monday()])).toBe("");
    expect(myWhen({ key: SAMS, mine: false }, [recipe({ id: "copy" })], { copy: link }, [{ ...monday(), recipeId: "copy" }])).toBe(MONDAY);
    expect(myWhen({ key: SAMS, mine: false }, [], {}, [{ ...monday(), recipeId: "copy" }])).toBe("");
  });
});

describe("the lines a room holds", () => {
  const entry = (id: string, by: string, value: unknown, at = 1) => ({ id, by, at, seq: at, value }) as unknown as CollabEntry<unknown>;
  const line = (over = {}) => ({ v: 1, kind: "runs", by: "Kim", when: MONDAY, ...over });
  it("goes by who the portal says wrote it", () => {
    const kims = entry(`runs~${SAMS}~usr_kim`, "usr_kim", line(), 3);
    expect(runnerList([kims, entry(`runs~${SAMS}~usr_sam`, "usr_lee", line({ by: "Sam" })), entry(`runs~nonsense~usr_lee`, "usr_lee", line()), entry(`suggest~${SAMS}~usr_kim`, "usr_kim", line())], "usr_kim"))
      .toEqual([{ item: SAMS, person: "usr_kim", by: "Kim", when: MONDAY, mine: true, at: 3 }]);
  });
  it("leaves out what is not a line, and cleans and cuts what is", () => {
    for (const bad of [null, "runs", [], line({ v: 2 }), line({ kind: "result" }), line({ when: "" }), line({ when: 5 }), line({ when: "\u200b\u202e " }), { ...line(), when: { toString: () => "x" } }]) expect(readRuns(bad)).toBeNull();
    expect(readRuns(line({ by: 7, when: "Every\n\u202eMonday\u0000", more: "x" }))).toEqual({ v: 1, kind: "runs", by: "A teammate", when: "Every Monday" });
    expect(readRuns(line({ when: "é".repeat(9000) }))?.when).toHaveLength(400);
  });
  it("finds the newest result that person shared from that recipe", () => {
    const [runner] = runnerList([entry(`runs~${SAMS}~usr_kim`, "usr_kim", line())], "usr_sam");
    const result = (id: string, by: string, title: string, from: string | undefined, at: number) => entry(`result~r_${id}~${by}`, by, { v: 1, kind: "result", by, title, recipe: "Weekly summary", text: "Words", ...(from ? { from } : {}) }, at);
    const results = resultList([result("a", "usr_kim", "Old", SAMS, 1), result("b", "usr_kim", "New", SAMS, 2), result("c", "usr_kim", "Elsewhere", undefined, 3), result("d", "usr_sam", "Sam’s", SAMS, 4)], "usr_sam");
    expect(runner && newestOf(runner, results)?.title).toBe("New");
  });
  it("means nothing to what an older Recipes reads from the room", () => {
    const entries = [entry(`runs~${SAMS}~usr_kim`, "usr_kim", line())];
    expect([teamList(entries, "usr_kim"), suggestionList(entries, "usr_kim"), resultList(entries, "usr_kim")]).toEqual([[], [], []]);
  });
  it("is cleared by its writer once the recipe is not shared, and by nobody else", () => {
    const entries = [entry(`runs~${SAMS}~usr_kim`, "usr_kim", line()), entry(`runs~${SAMS}~usr_lee`, "usr_lee", line())];
    expect(spent(entries, "usr_kim", new Set([SAMS]))).toEqual([]);
    expect(spent(entries, "usr_kim", new Set())).toEqual([`runs~${SAMS}~usr_kim`]);
  });
});

describe("two people in one room", () => {
  const rooms: TeamRecipes[] = [];
  afterEach(() => { for (const r of rooms.splice(0)) r.close(); });
  const enter = async (net: ReturnType<typeof relay>, id: string, name: string, role?: "viewer") => { const r = (await openTeamRecipes(collabOf(teamScope(id, name, role), net).collab)) as TeamRecipes; rooms.push(r); return r; };
  const settle = () => new Promise((r) => setTimeout(r, 5));

  it("one says so, the other reads it, and only the one who said it changes or ends it", async () => {
    const net = relay();
    const sam = await enter(net, "usr_sam", "Sam"), kim = await enter(net, "usr_kim", "Kim"), lee = await enter(net, "usr_lee", "Lee", "viewer");
    await sam.share(recipe(), { defaults: false });
    await settle();
    await kim.tellRuns(SAMS, MONDAY);
    await settle();
    expect(net.entries.get(`runs~${SAMS}~usr_kim`)?.value).toEqual({ v: 1, kind: "runs", by: "Kim", when: MONDAY });
    for (const r of [sam, lee]) expect(r.runners()).toMatchObject([{ item: SAMS, by: "Kim", when: MONDAY, mine: false }]);
    await sam.tellRuns(SAMS, "Every day at 8:00 AM (UTC)");
    await sam.stopRuns(SAMS);
    await kim.tellRuns(SAMS, "Every Tuesday at 9:00 AM (India Standard Time)");
    await settle();
    expect(sam.runners().map((r) => [r.by, r.when])).toEqual([["Kim", "Every Tuesday at 9:00 AM (India Standard Time)"]]);
    await expect(lee.tellRuns(SAMS, MONDAY)).rejects.toThrow("not change it");
    await expect(kim.tellRuns(SAMS, "")).rejects.toThrow("nothing to tell");
    await kim.stopRuns(SAMS);
    await sam.stop(SAMS);
    await settle();
    await expect(kim.tellRuns(SAMS, MONDAY)).rejects.toThrow("not shared any more");
    expect(sam.runners()).toEqual([]);
  });
});

it("remembers on this device what was told, for each team by itself", async () => {
  const kv = fakeKv() as unknown as Kv;
  await keepTold(kv, "team one", SAMS, true);
  await keepTold(kv, "team two", SAMS, true);
  await keepTold(kv, "team two", SAMS, false);
  expect([...await readTold(kv, "team one")]).toEqual([SAMS]);
  expect((await readTold(kv, "team two")).size).toBe(0);
});
