// "Set up a project" (src/projectPlan.ts, src/personal.ts): the plan a name and a day make, written in the place of samples nobody
// touched, and taken back in one go without losing what was changed since.
import { describe, expect, it } from "vitest";
import { PERSONAL_COLUMNS, personalApi, type ProjectMade } from "../src/personal";
import { PLAN_DAYS, PROJECT_KINDS, dayProblem, offersTemplate, onlySamples, planProject, untouchedSample, type ProjectKind } from "../src/projectPlan";

const TODAY = "2026-12-24";
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };
const kind = (id: string): ProjectKind => must(PROJECT_KINDS.find((k) => k.id === id));

describe("planProject", () => {
  it("makes six tasks over the three columns, in order until the day chosen", () => {
    for (const k of PROJECT_KINDS) {
      const plan = planProject(k, "  Spare room ", "2027-01-13", TODAY);
      expect(plan).toMatchObject({ name: "Spare room", due: "2027-01-13" });
      expect(plan.tasks).toHaveLength(6);
      expect(new Set(plan.tasks.map((t) => t.column))).toEqual(new Set(PERSONAL_COLUMNS.map((c) => c.id)));
      const days = plan.tasks.flatMap((t) => (t.due ? [t.due] : []));
      expect(days).toEqual([...days].sort());
      expect([must(days[0]) >= TODAY, must(days.at(-1)) <= "2027-01-13"]).toEqual([true, true]);
    }
  });
  it("runs for three weeks without a day, and fits into today when that is the day", () => {
    expect(planProject(kind("launch"), "X", "", TODAY).tasks.at(-2)?.due).toBe("2027-01-14");
    expect(PLAN_DAYS).toBe(21);
    expect(new Set(planProject(kind("event"), "X", TODAY, TODAY).tasks.map((t) => t.due))).toEqual(new Set([TODAY, null]));
  });
  it("refuses a day that has passed", () => {
    expect([dayProblem("", TODAY), dayProblem(TODAY, TODAY), dayProblem("2026-12-23", TODAY) !== null, dayProblem("soon", TODAY) !== null]).toEqual([null, null, true, true]);
  });
});

describe("on the personal board", () => {
  const board = () => {
    const map = new Map<string, unknown>();
    let now = 1_000;
    const store = { get: async (k: string) => structuredClone(map.get(k)) as never, set: async (k: string, v: unknown) => { map.set(k, structuredClone(v)); } };
    return personalApi(store, { workspace: "local:ws_1" }, () => (now += 1_000));
  };
  const tasks = async (api: ReturnType<typeof board>) => (await api.board()).tasks;
  const titles = async (api: ReturnType<typeof board>) => (await tasks(api)).map((t) => t.title);
  const plan = planProject(kind("fix"), "Spare room", "2027-01-13", TODAY);
  const setUp = async (api: ReturnType<typeof board>): Promise<ProjectMade> => must(await api.setUpProject?.(plan));

  it("takes the place of the samples, under one milestone, and comes back off whole", async () => {
    const api = board();
    const before = await tasks(api);
    expect(onlySamples(before)).toBe(true);
    const made = await setUp(api);
    const after = await tasks(api);
    expect(after.map((t) => t.title)).toEqual(plan.tasks.map((t) => t.title));
    expect(after.every((t) => t.milestoneId === made.milestoneId)).toBe(true);
    expect(onlySamples(after)).toBe(false);
    expect(await api.milestones()).toMatchObject([{ title: "Spare room", dueDate: "2027-01-13", totalTasks: 6, doneTasks: 1 }]);
    expect(await api.undoProject?.(made)).toEqual({ kept: 0 });
    const back = await tasks(api);
    expect([...back].sort((a, b) => a.id.localeCompare(b.id))).toEqual([...before].sort((a, b) => a.id.localeCompare(b.id)));
    expect(await api.milestones()).toEqual([]);
  });

  it("leaves a sample that was moved, edited, dated or commented on, and the person's own tasks", async () => {
    const api = board();
    const [a, b, c] = await tasks(api);
    await api.moveTask(must(a).id, "doing");
    await api.addComment(must(b).id, "Later");
    const own = await api.createTask({ title: "Buy paint" });
    expect((await tasks(api)).filter(untouchedSample).map((t) => t.id)).toEqual([must(c).id]);
    const made = await setUp(api);
    expect(made.removed.map((d) => d.task.id)).toEqual([must(c).id]);
    expect(await titles(api)).toEqual(expect.arrayContaining([must(a).title, must(b).title, own.title]));
  });

  it("keeps a planned task that was changed before the undo, with its milestone", async () => {
    const api = board();
    const made = await setUp(api);
    await api.updateTask(must(made.added[1]), { title: "Get prices from Asha" });
    expect(await api.undoProject?.(made)).toEqual({ kept: 1 });
    expect((await titles(api)).filter((t) => /prices/.test(t))).toEqual(["Get prices from Asha"]);
    expect(await tasks(api)).toHaveLength(4);
    expect(await api.milestones()).toHaveLength(1);
  });
});

it("offers a template while a team's board is still new, and not above work in its columns", () => {
  const tasks = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `t${i}` }));
  expect(offersTemplate({ onboarded: false }, tasks(0))).toBe(true);
  expect(offersTemplate({ onboarded: false }, tasks(4))).toBe(true);
  expect(offersTemplate({ onboarded: false }, tasks(5))).toBe(false);
  expect(offersTemplate({ onboarded: true }, tasks(0))).toBe(false);
  expect(offersTemplate({}, tasks(0))).toBe(false);
});
