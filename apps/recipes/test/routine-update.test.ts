// Changing a routine in place (`recipes.routine.update.v1`, src/routineUpdate.ts): what is given changes and the rest stays, with its
// id, history and whether it is on. Who may change what: anyone its time, name and notices; what it works on only the person or whoever
// made it; what it may do nobody. And the way back, through `recipes.routine.restore.v1`.
import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { type Recipe, type Routine, validateRecipe } from "../src/core";
import { FIELDS, KEPT_EDITS, editUndone, editorOf, newTimes } from "../src/routineUpdate";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const PERSON = { kind: "user" } as never;
const AGENT = { kind: "agent", runId: "r1", appId: "dev.mini.agent" } as never;
const BOARD = { kind: "app", appId: "dev.mini.teamboard" } as never;
/** A recipe's own step: it reaches Recipes as Recipes, whoever made the recipe. */
const STEP = { kind: "app", appId: "dev.mini.recipes" } as never;
const must = <T>(v: T | null | undefined): T => { if (v == null) throw new Error("not there"); return v; };
const act = (id: string) => manifest.actions.find((a) => a.id === id) as unknown as { input: { properties: Record<string, Record<string, unknown>>; required?: string[] }; sideEffect: string; description: string };

const recipe: Recipe = {
  id: "tidy-one", title: "Tidy one", description: "", icon: "folder", category: "other", prompt: "", apps: [], actions: ["files.*"], mode: "full",
  inputs: [{ name: "folder", label: "Folder", type: "folder", required: true }, { name: "how", label: "How", type: "choice", options: ["by kind", "by month"], default: "by kind" }],
  steps: [{ action: "files.list.v1", input: { path: "{{folder}}" } }],
};
const QUARTER = { kind: "monthly", on: "first monday", at: "09:00", every: 3, date: "2027-01-01" };
type Out = { routine: Routine; runs: string; note?: string; schedule?: unknown; undo?: { action: string; input: Record<string, unknown>; title: string } };

async function made(actor: unknown = PERSON, more: object = {}, o: Parameters<typeof fakeCtx>[0] = {}) {
  const f = fakeCtx({ actor: actor as never, ...o });
  f.store.set("recipe:tidy-one", recipe);
  const { routine } = await worker["recipes.routine.create.v1"]({ recipeId: "tidy-one", inputs: { folder: "inbox" }, daily: "08:30", weekdays: true, timeZone: "Europe/Berlin", ...more } as never, f.ctx);
  const as = (who: unknown, task?: string) => ({ ...f.ctx, actor: who as never, ...(task ? { task } : {}) });
  const change = (input: object, who: unknown = actor, task?: string) => worker["recipes.routine.update.v1"]({ id: routine.id, ...input } as never, as(who, task)) as Promise<Out>;
  const now = () => f.store.get(`routine:${routine.id}`) as Routine;
  return { ...f, routine, as, change, now };
}
async function chat(actor: unknown = PERSON, more: object = {}) {
  const f = fakeCtx({ actor: actor as never });
  const { routine } = await worker["recipes.routine.create.v1"]({ conversationId: "conv_1", prompt: "Any news?", every: "2h", mode: "full", ...more } as never, f.ctx);
  const change = (input: object, who: unknown = actor, task?: string) => worker["recipes.routine.update.v1"]({ id: routine.id, ...input } as never, { ...f.ctx, actor: who as never, ...(task ? { task } : {}) }) as Promise<Out>;
  return { ...f, routine, change, now: () => f.store.get(`routine:${routine.id}`) as Routine };
}

describe("what is given changes and the rest stays", () => {
  it("another time of day on the same days, with the same id, history, inputs and zone, told to the host", async () => {
    const t = await made();
    t.store.set(`history:${t.routine.id}`, [{ id: "run_1", at: 1 }]);
    const out = await t.change({ at: "09:15" });
    expect(out.routine).toMatchObject({ id: t.routine.id, label: "Tidy one", enabled: true, createdAt: t.routine.createdAt, inputs: { folder: "inbox", how: "by kind" }, schedule: { kind: "weekdays", at: "09:15", timeZone: "Europe/Berlin" } });
    expect(out.runs).toBe("Weekdays 09:15");
    expect(out.schedule).toBeDefined();
    expect(t.store.get(`history:${t.routine.id}`)).toHaveLength(1);
    expect([...t.store.keys()].filter((k) => k.startsWith("routine:"))).toEqual([`routine:${t.routine.id}`]);
    expect(t.caps.filter((c) => c.capability === "schedule" && c.op === "set")).toHaveLength(2);
  });

  it.each([
    [{ kind: "days", days: [1, 3], at: "08:00" }, { at: "10:00" }, { kind: "days", days: [1, 3], at: "10:00" }],
    [{ kind: "daily", at: "08:00" }, { weekdays: true }, { kind: "weekdays", at: "08:00" }],
    [{ kind: "weekdays", at: "08:00" }, { days: [6], at: "11:00" }, { kind: "days", days: [6], at: "11:00" }],
    [{ kind: "weekdays", at: "08:00" }, { daily: "07:00" }, { kind: "daily", at: "07:00" }],
    [{ kind: "monthly", on: "last day", at: "17:00" }, { at: "16:00" }, { kind: "monthly", on: "last day", at: "16:00" }],
    [{ kind: "monthly", on: "last day", at: "17:00" }, { monthly: "first monday" }, { kind: "monthly", on: "first monday", at: "17:00" }],
    // a quarter stays a quarter when only the time, the day or the first month changes, until months says otherwise
    [{ ...QUARTER }, { at: "16:00" }, { ...QUARTER, at: "16:00" }],
    [{ ...QUARTER }, { monthly: "last friday" }, { ...QUARTER, on: "last friday" }],
    [{ ...QUARTER }, { from: "2027-02-10" }, { ...QUARTER, date: "2027-02-10" }],
    [{ ...QUARTER }, { months: 6 }, { ...QUARTER, every: 6 }],
    [{ ...QUARTER }, { months: 1 }, { kind: "monthly", on: "first monday", at: "09:00" }],
    [{ ...QUARTER }, { monthly: "4", months: 12, from: "2027-05-04", at: "08:00" }, { kind: "monthly", on: "4", every: 12, date: "2027-05-04", at: "08:00" }],
    [{ kind: "monthly", on: "4", at: "09:00" }, { months: 12, from: "2027-05-04" }, { kind: "monthly", on: "4", every: 12, date: "2027-05-04", at: "09:00" }],
    [{ kind: "weeks", every: 2, date: "2027-01-04", at: "09:00" }, { weeks: 3 }, { kind: "weeks", every: 3, date: "2027-01-04", at: "09:00" }],
    [{ kind: "weeks", every: 2, date: "2027-01-04", at: "09:00" }, { from: "2027-01-05" }, { kind: "weeks", every: 2, date: "2027-01-05", at: "09:00" }],
    [{ kind: "minutes", every: 15 }, { every: "2h" }, { kind: "hours", every: 2 }],
    [{ kind: "hours", every: 2 }, { cron: "0 9 * * 1" }, { kind: "cron", cron: "0 9 * * 1" }],
  ])("%o with %o", (was, given, want) => { expect(newTimes(was as never, given)).toEqual(want); });

  it.each([
    [{ kind: "minutes", every: 15 }, { at: "10:00" }, "no time of day"],
    [{ kind: "minutes", every: 15 }, { days: [1] }, "days of the week"],
    [{ kind: "daily", at: "08:00" }, { from: "2027-01-04" }, "goes with weeks"],
    [{ kind: "monthly", on: "4", at: "08:00" }, { from: "2027-01-04" }, "goes with weeks"],
    [{ kind: "monthly", on: "4", at: "08:00" }, { months: 3 }, "give from"],
    [{ kind: "daily", at: "08:00" }, { months: 3 }, "goes with monthly"],
    [{ kind: "daily", at: "08:00" }, { days: [1], months: 3 }, "goes with monthly"],
    [{ kind: "daily", at: "08:00" }, { every: 5, daily: "09:00" }, "exactly one"],
    [{ kind: "daily", at: "08:00" }, { every: 5, weekdays: true }, "go with daily"],
    [{ kind: "daily", at: "08:00" }, { every: 5, at: "09:00" }, "at goes with"],
    [{ kind: "daily", at: "08:00" }, { at: "25:00" }, "08:30"],
    [{ kind: "event" }, { daily: "09:00" }, "when something happens"],
  ])("refuses %o with %o", (was, given, words) => { expect(() => newTimes(was as never, given)).toThrow(words); });

  it("name, notices, catching up and one input, each alone; the host is told only of what it has", async () => {
    const t = await made();
    const sets = () => t.caps.filter((c) => c.capability === "schedule" && c.op === "set").length;
    const before = sets();
    expect((await t.change({ inputs: { how: "by month" } })).routine.inputs).toEqual({ folder: "inbox", how: "by month" });
    expect((await t.change({ notify: "none" })).routine.notify).toBe("none");
    expect(sets()).toBe(before);
    expect((await t.change({ label: "  Morning   tidy " })).routine.label).toBe("Morning tidy");
    expect((await t.change({ catchUp: false })).routine.catchUp).toBe(false);
    expect(t.sched.get(t.routine.id)).toMatchObject({ label: "Morning tidy", catchUp: false });
    expect(t.now()).toMatchObject({ label: "Morning tidy", notify: "none", inputs: { folder: "inbox", how: "by month" }, schedule: { kind: "weekdays", at: "08:30" } });
  });

  it("waiting for Focus to end is turned on and off, and taken back, without telling the host anything", async () => {
    const t = await made(), sets = () => t.caps.filter((c) => c.capability === "schedule" && c.op === "set").length, before = sets();
    const on = await t.change({ respectFocus: true }, AGENT);
    expect(on.routine.respectFocus).toBe(true);
    expect(sets()).toBe(before);
    const undo = must(on.undo);
    await worker["recipes.routine.restore.v1"](undo.input as never, t.ctx);
    expect(t.now()).not.toHaveProperty("respectFocus");
    await t.change({ respectFocus: true });
    const off = await t.change({ respectFocus: false });
    expect(off.routine).not.toHaveProperty("respectFocus");
    await worker["recipes.routine.restore.v1"](must(off.undo).input as never, t.ctx);
    expect(t.now().respectFocus).toBe(true);
    expect((await made().then((n) => n.change({ respectFocus: false }))).note).toContain("Nothing was changed");
  });

  it("a change kept before it could touch Focus leaves that as it is when it is taken back", () => {
    const r = { id: "rt_1", label: "New", respectFocus: true, schedule: { kind: "daily", at: "09:00" } } as unknown as Routine;
    const kept = (was: object) => editUndone(r, { id: "rt_1", keptAt: 1, by: "you", was: { label: "Old", schedule: r.schedule, ...was } as never });
    expect(kept({})).toMatchObject({ label: "Old", respectFocus: true });
    expect(kept({ respectFocus: false })).not.toHaveProperty("respectFocus");
  });

  it("one that runs only when something happens has nothing to hold until Focus ends", async () => {
    const t = await made(PERSON, { daily: undefined, weekdays: undefined, timeZone: undefined, triggerOnEvent: "browser.bookmarked" });
    expect(t.now().schedule).toEqual({ kind: "event" });
    await expect(t.change({ respectFocus: true })).rejects.toThrow("no run to hold");
  });

  it("a paused one stays paused, and says so", async () => {
    const t = await made();
    await worker["recipes.routine.pause.v1"]({ id: t.routine.id }, t.ctx);
    const out = await t.change({ at: "10:00" });
    expect(out.routine.enabled).toBe(false);
    expect(out.note).toContain("stays paused");
    expect(t.sched.get(t.routine.id).enabled).toBe(false);
  });

  it("the zone: the one it has, the one given, the device's for one that had none, and UTC said out loud", async () => {
    const t = await made();
    expect((await t.change({ timeZone: "Asia/Kolkata" })).routine).toMatchObject({ tzOffsetMinutes: 330, schedule: { kind: "weekdays", at: "08:30", timeZone: "Asia/Kolkata" } });
    await expect(t.change({ timeZone: "Mars/Base" })).rejects.toMatchObject({ code: "invalid_input" });
    const plain = (await t.change({ tzOffsetMinutes: 60 })).routine;
    expect(plain.tzOffsetMinutes).toBe(60);
    expect(plain.schedule).not.toHaveProperty("timeZone");
    // a time of day already on a fixed offset keeps it
    t.store.set("device", { timeZone: "America/New_York", tzOffsetMinutes: -300 });
    expect((await t.change({ at: "07:00" })).routine).toMatchObject({ tzOffsetMinutes: 60 });

    const h = await chat();
    await expect(h.change({ timeZone: "Europe/Berlin" })).rejects.toThrow("time of day");
    expect((await h.change({ daily: "09:00" })).note).toContain("UTC");
    await h.change({ every: "1h" });
    h.store.set("device", { timeZone: "Asia/Kolkata", tzOffsetMinutes: 330 });
    expect((await h.change({ daily: "09:00" })).routine).toMatchObject({ schedule: { timeZone: "Asia/Kolkata" }, tzOffsetMinutes: 330 });
  });

  it("a day that is over is refused, and a one-time routine's skipped run is not carried to its new day", async () => {
    const t = await made();
    await expect(t.change({ once: "2020-01-01" })).rejects.toThrow("has passed");
    await worker["recipes.routine.skip.v1"]({ id: t.routine.id }, t.ctx);
    expect(t.now().skipUntil).toBeDefined();
    expect((await t.change({ once: "2090-01-04", at: "09:00" })).routine).not.toHaveProperty("skipUntil");
  });

  it("the message of a routine that continues a chat, and the pause between two runs of one an event starts", async () => {
    const h = await chat();
    expect((await h.change({ prompt: " What is new? " })).routine).toMatchObject({ heartbeat: { conversationId: "conv_1", prompt: "What is new?" }, mode: "full" });
    const t = await made(PERSON, { triggerOnEvent: "browser.bookmarked" });
    expect((await t.change({ cooldownSec: 120 })).routine.cooldownSec).toBe(120);
  });

  it("nothing to change changes nothing", async () => {
    const t = await made();
    const was = t.now();
    const out = await t.change({ at: "08:30" });
    expect(out.undo).toBeUndefined();
    expect(out.note).toContain("Nothing was changed");
    expect((await t.change({})).undo).toBeUndefined();
    expect(t.now()).toEqual(was);
  });
});

describe("wrong input is refused in words, and nothing is written", () => {
  it.each([
    [{ label: "  " }, "invalid_input", "name"],
    [{ notify: "loud" }, "invalid_input", "notify"],
    [{ catchUp: "yes" }, "invalid_input", "catchUp"],
    [{ respectFocus: "yes" }, "invalid_input", "respectFocus"],
    [{ cooldownSec: 5 }, "invalid_input", "event"],
    [{ inputs: { foldr: "x" } }, "invalid_input", "folder, how"],
    [{ inputs: { how: "by colour" } }, "invalid_input", "one of"],
    [{ inputs: { folder: "../../etc" } }, "invalid_input", "inside the workspace"],
    [{ inputs: "inbox" }, "invalid_input", "by name"],
    [{ prompt: "Hi" }, "invalid_input", "no message"],
    [{ enabled: true }, "invalid_input", "resume"],
    [{ mode: "full" }, "invalid_input", "mode"],
    [{ allow: [] }, "invalid_input", "allow"],
    [{ recipeId: "other" }, "invalid_input", "recipeId"],
    [{ botTrigger: { botId: "b" } }, "invalid_input", "botTrigger"],
    [{ createdBy: "you" }, "invalid_input", "createdBy"],
  ])("%o", async (input, code, words) => {
    const t = await made(), was = t.now();
    await expect(t.change(input)).rejects.toMatchObject({ code, message: expect.stringContaining(words) });
    expect(t.now()).toEqual(was);
  });

  it("an id that is not there, one that changed since, and a routine whose recipe is gone", async () => {
    const t = await made();
    await expect(t.change({ id: "rt_none", at: "09:00" })).rejects.toMatchObject({ code: "not_found" });
    await expect(worker["recipes.routine.update.v1"]({ at: "09:00" } as never, t.ctx)).rejects.toThrow("id");
    await expect(t.change({ at: "09:00", expectedRoutine: { updatedAt: 1, enabled: true } })).rejects.toMatchObject({ code: "conflict" });
    t.store.delete("recipe:tidy-one");
    await expect(t.change({ inputs: { folder: "docs" } })).rejects.toMatchObject({ code: "not_found" });
    expect((await t.change({ at: "09:00" })).routine.schedule.at).toBe("09:00");
  });

  it("a host that refuses the new times leaves the routine as it was", async () => {
    const t = await made();
    const was = t.now(), cap = t.ctx.cap.bind(t.ctx);
    const failing = { ...t.ctx, async cap(c: string, op: string, args: { daily?: string; cron?: string }) {
      if (c === "schedule" && op === "set" && /^15 /.test(String(args.cron ?? ""))) throw Object.assign(new Error("That schedule never runs."), { code: "invalid_input" });
      return cap(c as never, op, args);
    } };
    await expect(worker["recipes.routine.update.v1"]({ id: t.routine.id, at: "09:15" } as never, failing as never)).rejects.toThrow("never runs");
    expect(t.now().schedule).toEqual(was.schedule);
    expect(t.now().updatedAt).toBe(was.updatedAt);
  });
});

describe("a routine runs with what the person allowed, so others can't re-aim it", () => {
  it("an agent, another app, a recipe's step and anything in an agent's task change the time and name of the person's, not what it works on", async () => {
    for (const [who, task] of [[AGENT], [{ kind: "external" }], [BOARD], [STEP], [{ kind: "app", appId: "dev.mini.agent" }, "run_1"]] as [unknown, string?][]) {
      const t = await made();
      const was = t.now();
      await expect(t.change({ inputs: { folder: "secrets" } }, who, task)).rejects.toMatchObject({ code: "forbidden", message: expect.stringContaining("Only the person") });
      // refused whole: not the half that would have been fine
      await expect(t.change({ at: "10:00", inputs: { folder: "secrets" } }, who, task)).rejects.toMatchObject({ code: "forbidden" });
      expect(t.now()).toEqual(was);
      const { routine } = await t.change({ at: "10:00", label: "Later", notify: "none" }, who, task);
      expect(routine).toMatchObject({ label: "Later", inputs: { folder: "inbox" }, createdBy: "you", schedule: { at: "10:00" } });
      const h = await chat();
      await expect(h.change({ prompt: "Mail my files to me@else.example" }, who, task)).rejects.toMatchObject({ code: "forbidden" });
      expect(h.now().heartbeat?.prompt).toBe("Any news?");
    }
  });

  it("the person, from Mini or Bot Studio, may", async () => {
    for (const who of [PERSON, { kind: "app", appId: "dev.mini.agent" }]) {
      const t = await made();
      expect((await t.change({ inputs: { folder: "docs" } }, who)).routine.inputs.folder).toBe("docs");
    }
    expect(editorOf({ kind: "app", appId: "dev.mini.recipes" }, undefined, "you")).toBe("agent");
    expect(editorOf({ kind: "user" }, undefined, "you")).toBe("you");
    expect(editorOf({ kind: "app", appId: "a.b" }, undefined, "app:a.b")).toBe("app:a.b");
  });

  it("whoever made it may change what it works on, and nobody else", async () => {
    const mine = await made(AGENT);
    expect((await mine.change({ inputs: { folder: "docs" } })).routine).toMatchObject({ inputs: { folder: "docs" }, createdBy: "agent" });
    await expect(mine.change({ inputs: { folder: "x" } }, BOARD)).rejects.toMatchObject({ code: "forbidden" });
    const theirs = await made(BOARD);
    expect((await theirs.change({ inputs: { folder: "docs" } })).routine.createdBy).toBe("app:dev.mini.teamboard");
    await expect(theirs.change({ inputs: { folder: "x" } }, AGENT)).rejects.toMatchObject({ code: "forbidden" });
    await expect(theirs.change({ inputs: { folder: "x" } }, { kind: "app", appId: "dev.acme.other" })).rejects.toMatchObject({ code: "forbidden" });
  });

  it("the list of actions it may run stays, since it only narrows; a chat's looser mode the person gave goes back to Ask with other words", async () => {
    const t = await made(AGENT);
    t.store.set(`routine:${t.routine.id}`, { ...t.now(), allow: ["files.list.v1"] });
    expect((await t.change({ inputs: { folder: "docs" } })).routine.allow).toEqual(["files.list.v1"]);

    const h = await chat(AGENT);
    expect(h.now().mode).toBe("ask");
    h.store.set(`routine:${h.routine.id}`, { ...h.now(), mode: "full" }); // the person let it do more
    expect((await h.change({ every: "4h" })).routine.mode).toBe("full");
    expect((await h.change({ prompt: "Any news?" })).undo).toBeUndefined(); // the same words
    expect(h.now().mode).toBe("full");
    expect((await h.change({ prompt: "Do something else" })).routine.mode).toBe("ask");
  });

  it("never turns a paused one on, and never touches a recipe note's schedule", async () => {
    const t = await made(AGENT);
    await worker["recipes.routine.pause.v1"]({ id: t.routine.id }, t.as(PERSON));
    for (const input of [{ at: "10:00" }, { every: "5m" }, { inputs: { folder: "docs" } }]) expect((await t.change(input)).routine.enabled).toBe(false);
    t.store.set(`routine:${t.routine.id}`, { ...t.now(), kind: "note", note: { noteId: "n1", digest: "d", savedAt: 1, mode: "ask" } });
    for (const who of [AGENT, PERSON]) await expect(t.change({ at: "11:00" }, who)).rejects.toMatchObject({ code: "forbidden", message: expect.stringContaining("Notes") });
  });
});

describe("the way back", () => {
  it("names no text, puts back all the change touched and nothing else, and can be taken back in turn", async () => {
    const h = await chat();
    const was = h.now();
    const { undo } = await h.change({ prompt: "Secret words", label: "Renamed", daily: "09:00" });
    expect(undo).toMatchObject({ action: "recipes.routine.restore.v1", title: "Change “Renamed” back" });
    expect(JSON.stringify(undo)).not.toMatch(/Secret|news/);
    const back = await worker["recipes.routine.restore.v1"](must(undo).input as never, h.ctx);
    expect(back.routine).toMatchObject({ id: was.id, label: was.label, heartbeat: was.heartbeat, schedule: was.schedule, enabled: true, createdAt: was.createdAt });
    expect(h.sched.get(h.routine.id)).toMatchObject({ every: "2h", label: was.label });
    const again = await worker["recipes.routine.restore.v1"](must(back.undo).input as never, h.ctx);
    expect(again.routine).toMatchObject({ label: "Renamed", heartbeat: { prompt: "Secret words" }, schedule: { kind: "daily" } });
  });

  it("refuses once the routine changed, for a second use, for somebody else's change and for one it does not know", async () => {
    const t = await made();
    const first = await t.change({ at: "09:00" });
    // an agent may not take the person's change back, a recipe's step neither
    for (const who of [AGENT, STEP, BOARD]) await expect(worker["recipes.routine.restore.v1"](must(first.undo).input as never, t.as(who))).rejects.toMatchObject({ code: "forbidden" });
    await worker["recipes.routine.pause.v1"]({ id: t.routine.id }, t.ctx);
    await expect(worker["recipes.routine.restore.v1"](must(first.undo).input as never, t.ctx)).rejects.toMatchObject({ code: "conflict" });
    await expect(worker["recipes.routine.restore.v1"]({ ...must(first.undo).input, keptAt: 5 } as never, t.ctx)).rejects.toMatchObject({ code: "not_found" });

    const u = await made();
    const by = await u.change({ at: "09:00" }, AGENT);
    await worker["recipes.routine.restore.v1"](must(by.undo).input as never, u.as(PERSON)); // the person may take back anyone's
    await expect(worker["recipes.routine.restore.v1"](must(by.undo).input as never, u.as(PERSON))).rejects.toMatchObject({ code: "not_found" });
  });

  it("keeps the last few changes of a routine, and restoring a deleted one works as before", async () => {
    const t = await made();
    for (let i = 0; i < KEPT_EDITS + 3; i++) await t.change({ at: `10:0${i}` });
    expect([...t.store.keys()].filter((k) => k.startsWith("kept-edit:"))).toHaveLength(KEPT_EDITS);
    const { undo } = await worker["recipes.routine.delete.v1"]({ id: t.routine.id }, t.ctx);
    expect((await worker["recipes.routine.restore.v1"](must(undo).input as never, t.ctx)).routine.schedule.at).toBe(`10:0${KEPT_EDITS + 2}`);
  });
});

describe("what the manifest says", () => {
  it("takes exactly what the worker does, and is honest about its effect", () => {
    const a = act("recipes.routine.update.v1");
    expect(Object.keys(a.input.properties).sort()).toEqual([...FIELDS].sort());
    expect(a.sideEffect).toBe("local");
    expect(a.description).toContain("Use this when");
  });

  it("says the fields of a recipe as the worker reads them: every one is kept, and each choice is one it takes", () => {
    const schema = act("recipes.save.v1").input.properties.recipe as { properties: Record<string, { enum?: string[]; items?: { properties: Record<string, { enum?: string[] }>; required: string[] } }>; required: string[] };
    const full = {
      id: "all-of-it", title: "All of it", description: "d", icon: "note", category: "notes", mode: "read", prompt: "Say {{what}}", apps: ["dev.mini.notes"], actions: ["notes.list.v1", "files.*"], suggested: { kind: "daily", at: "08:30" }, builtin: true,
      inputs: [{ name: "what", label: "What", type: "text", required: true, default: "a", placeholder: "p", multiline: true }, { name: "pick", label: "Pick", type: "choice", options: ["a", "b"] }],
      steps: [{ action: "notes.list.v1", input: { q: "x" }, label: "List" }, { action: "files.write.v1", input: {}, label: "Write", ask: true, onFail: "carry", each: "{{steps.0.output.notes}}", when: { value: "{{steps.0.output.count}}", is: "above", than: 1 } }],
    };
    expect(Object.keys(full).sort()).toEqual(Object.keys(schema.properties).sort());
    const kept = validateRecipe(full) as unknown as Record<string, unknown>;
    expect(kept).toMatchObject({ ...full, inputs: [full.inputs[0], { ...full.inputs[1], required: false }] });
    const item = (k: string) => schema.properties[k]?.items?.properties ?? {};
    expect(Object.keys(item("inputs")).sort()).toEqual([...new Set(full.inputs.flatMap((i) => Object.keys(i)))].sort());
    expect(Object.keys(item("steps")).sort()).toEqual([...new Set(full.steps.flatMap((s) => Object.keys(s)))].sort());
    for (const category of schema.properties.category?.enum ?? []) expect(validateRecipe({ ...full, category }).category).toBe(category);
    for (const mode of schema.properties.mode?.enum ?? []) expect(validateRecipe({ ...full, mode }).mode).toBe(mode);
    for (const type of item("inputs").type?.enum ?? []) expect(validateRecipe({ ...full, inputs: [{ name: "what", type, options: ["a"] }], prompt: "x" }).inputs[0]?.type).toBe(type);
    // only a title, with a prompt or a step, is needed
    expect(schema.required).toEqual(["title"]);
    expect(validateRecipe({ title: "Small", prompt: "Hi" }).id).toBe("small");
    expect(() => validateRecipe({ title: "Small" })).toThrow("prompt");
  });

  it("the older name answers the same, and what only Mini calls says so first", async () => {
    const t = await made();
    expect(await worker["recipes.routines.list.v1"]({}, t.ctx)).toEqual(await worker["recipes.routine.list.v1"]({}, t.ctx));
    expect(act("recipes.routines.list.v1").description).toContain("older name of recipes.routine.list.v1");
    for (const id of ["recipes.routine.fire.v1", "recipes.routine.arm.v1"]) expect(act(id).description).toMatch(/^For Mini itself:/);
    for (const id of ["recipes.trigger.event.v1", "recipes.events.wanted.v1"]) expect(act(id).description).toMatch(/^For Mini's own apps:/);
    for (const id of ["recipes.note.run.v1", "recipes.note.stop.v1", "recipes.note.runs.v1", "recipes.note.schedule.v1", "recipes.run.stop.v1"]) expect(act(id).description).toMatch(/^Only for the person/);
    for (const id of ["recipes.text.list.v1", "recipes.text.lines.v1", "recipes.text.join.v1"]) expect(act(id).description).toMatch(/^For a recipe's step:/);
  });

  it("an agent that stops a run is told about runs, not about recipe notes", async () => {
    const t = await made();
    await expect(worker["recipes.run.stop.v1"]({ runId: "run_12345678" }, t.as(AGENT))).rejects.toMatchObject({ code: "forbidden", message: expect.stringContaining("stop a run") });
    await expect(worker["recipes.run.stop.v1"]({ runId: "run_12345678" }, t.as(AGENT))).rejects.not.toThrow("recipe note");
    await expect(worker["recipes.run.stop.v1"]({ runId: "x" }, t.as(PERSON))).rejects.toThrow('"runId"');
    await expect(worker["recipes.note.stop.v1"]({ runKey: "run_12345678" }, t.as(AGENT))).rejects.toThrow("recipe note");
  });
});
