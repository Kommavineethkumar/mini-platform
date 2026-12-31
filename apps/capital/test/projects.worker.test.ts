// The actions behind projects, over a store in memory.
import type { WorkerCtx } from "@mini/sdk/worker";
import { expect, it } from "vitest";
import worker from "../src/worker";

type Answer = { project?: Record<string, unknown> | null; hour?: Record<string, unknown>; item?: Record<string, unknown>; moved?: number; already?: boolean; undo?: { action: string; input: Record<string, unknown> } | null; projects?: Record<string, unknown>[]; hours?: Record<string, unknown>[]; results?: unknown[]; imported?: Record<string, number>; restored?: boolean; back?: number };
function host(kind: "user" | "agent" = "user") {
  const store = new Map<string, unknown>();
  const ctx = {
    actor: { kind }, context: { workspace: "local:one" }, settings: {}, log() {}, invoke: async () => ({}),
    async cap(_c: string, op: string, a: { key: string; prefix: string; value?: unknown }) {
      switch (op.replace(/Guarded$/, "")) {
        case "get": return { value: structuredClone(store.get(a.key) ?? null) };
        case "set": store.set(a.key, structuredClone(a.value)); return {};
        case "delete": store.delete(a.key); return {};
        default: return { entries: [...store].filter(([k]) => k.startsWith(a.prefix)).map(([key, value]) => ({ key, value })) };
      }
    },
  } as unknown as WorkerCtx;
  const actions = worker as unknown as Record<string, (input: object, ctx: WorkerCtx) => Promise<Answer>>;
  const run = async (name: string, input: object = {}): Promise<Answer> => { const action = actions[name.startsWith("capital.") ? name : `capital.${name}.v1`]; if (!action) throw new Error(`Missing ${name}`); return action(input, ctx); };
  const back = (a: Answer) => { if (!a.undo) throw new Error("No way back"); return run(a.undo.action, a.undo.input); };
  return { store, run, back };
}

const PLAN = { intention: "Write", category: "Learning", workMode: "human", date: "2026-12-14", startTime: "09:00" };
const list = async (h: ReturnType<typeof host>) => (await h.run("project.list")).projects;

it("makes a project, changes it, finishes it, and takes each step back in turn", async () => {
  const h = host("agent"), made = await h.run("project.add", { name: "  New   site ", goal: "Live", expectedHours: 20, due: "2027-01-10" });
  expect(made.project).toMatchObject({ name: "New site", color: "blue", goal: "Live", expectedHours: 20, due: "2027-01-10", finished: false });
  expect(await h.run("project.add", { name: "new site" })).toMatchObject({ already: true, undo: null });
  const named = await h.run("project.update", { project: "New site", name: "Launch", expectedHours: 0 }), done = await h.run("project.update", { project: "Launch", finished: true });
  expect(await list(h)).toMatchObject([{ name: "Launch", finished: true, hoursClosed: 0 }]);
  expect((await h.run("project.update", { project: "Launch", finished: true })).undo).toBeNull();
  await h.back(done); await h.back(named);
  expect(await list(h)).toMatchObject([{ name: "New site", expectedHours: 20, finished: false }]);
  await expect(h.back(named)).rejects.toMatchObject({ code: "conflict" });
  await h.back(made);
  expect(h.store.size).toBe(0);
});
it("plans hours and items in a project by its name, and answers what it came to", async () => {
  const h = host("agent");
  await h.run("project.add", { name: "Site" });
  const { hour } = await h.run("hour.plan", { ...PLAN, project: "site" }), { item } = await h.run("backlog.add", { title: "Ask", category: "Learning", energy: "Low", minutes: 30, project: "Site" });
  expect(hour?.projectId).toBe(item?.projectId);
  await h.run("hour.close", { id: hour?.id, actualActivity: "Wrote", output: "Outline", score: 4, focus: 4, energy: "Low", interruptions: 0 });
  expect(await list(h)).toMatchObject([{ hoursClosed: 1, hoursPlanned: 0, openItems: 1 }]);
  expect(await h.run("project.read", { project: "Site" })).toMatchObject({ results: [{ output: "Outline" }], items: [{ title: "Ask" }], weeks: expect.arrayContaining([expect.objectContaining({ closed: 1 })]) });
  await h.run("backlog.update", { id: item?.id, project: "" });
  expect(await list(h)).toMatchObject([{ openItems: 0 }]);
  await expect(h.run("hour.plan", { ...PLAN, project: "Nothing" })).rejects.toMatchObject({ code: "not_found" });
});
it("puts several in at once and out again, and an earlier Undo still fits after it", async () => {
  const h = host("agent"), planned = await h.run("hour.plan", PLAN), two = await h.run("hour.plan", { ...PLAN, startTime: "11:00" });
  await h.run("project.add", { name: "Site" }); await h.run("project.add", { name: "Book" });
  const ids = [planned.hour?.id, two.hour?.id], put = await h.run("project.put", { project: "Site", hours: ids });
  expect(put.moved).toBe(2);
  expect((await h.run("project.put", { project: "Site", hours: ids })).undo ?? null).toBeNull();
  await h.run("project.put", { project: "Book", hours: [ids[1]] });
  // The second went on to another project, so it stays there.
  expect(await h.back(put)).toMatchObject({ restored: true, back: 1 });
  expect(await list(h)).toMatchObject([{ name: "Book", hoursPlanned: 1 }, { name: "Site", hoursPlanned: 0 }]);
  await expect(h.back(put)).rejects.toMatchObject({ code: "conflict" });
  await h.back(planned);
  expect((await h.run("hour.list")).hours).toHaveLength(1);
  await expect(h.run("project.put", { project: "Site", hours: [ids[1], "gone"] })).rejects.toMatchObject({ code: "not_found" });
  expect(await list(h)).toMatchObject([{ name: "Book", hoursPlanned: 1 }, {}]);
});
it("keeps what came after when a move is taken back", async () => {
  const h = host(), { hour } = await h.run("hour.plan", PLAN);
  await h.run("project.add", { name: "Site" });
  const put = await h.run("project.put", { project: "Site", hours: [hour?.id] });
  await h.run("hour.update", { id: hour?.id, intention: "Write more" });
  await h.back(put);
  expect((await h.run("hour.list")).hours).toMatchObject([{ intention: "Write more", projectId: "" }]);
});
it("deletes a project without its hours, and gives it back with them", async () => {
  const h = host();
  await h.run("project.add", { name: "Site", goal: "Live" }); await h.run("hour.plan", { ...PLAN, project: "Site" });
  const gone = await h.run("project.delete", { project: "Site" });
  expect(await list(h)).toEqual([]);
  expect((await h.run("hour.list")).hours).toHaveLength(1);
  await h.back(gone);
  expect(await list(h)).toMatchObject([{ name: "Site", goal: "Live", hoursPlanned: 1 }]);
});
it("refuses what is not a project", async () => {
  const h = host();
  await h.run("project.add", { name: "Site" });
  await expect(h.run("project.add", { name: "SITE" })).rejects.toThrow("You have a project called “Site” already.");
  for (const bad of [{ name: " " }, { name: "x".repeat(81) }, { name: "a", color: "beige" }, { name: "a", mark: "nope" }, { name: "a", expectedHours: 1.5 }, { name: "a", due: "2026-02-30" }]) await expect(h.run("project.add", bad)).rejects.toMatchObject({ code: "invalid_input" });
  await expect(h.run("project.add", { name: "a", expectedWorkspace: "other" })).rejects.toMatchObject({ code: "conflict" });
});
it("goes with a backup and comes back from one, and an older backup still works", async () => {
  const one = host(), two = host();
  await one.run("project.add", { name: "Site" }); await one.run("hour.plan", { ...PLAN, project: "Site" });
  const added = await two.run("backup.import", { backup: await one.run("backup.export"), batch: "b", name: "x.json" });
  expect(added.imported).toMatchObject({ hours: 1, projects: 1 });
  expect(await list(two)).toMatchObject([{ name: "Site", hoursPlanned: 1 }]);
  await two.back(added);
  expect(await list(two)).toEqual([]);
  expect((await two.run("backup.import", { backup: { version: 1, hours: [], backlog: [], tasks: [] } })).imported).toEqual({ hours: 0, backlog: 0, tasks: 0, reviews: 0 });
});
it("puts all of them in a project or none: where one cannot be kept, the ones before it come out again", async () => {
  const h = host();
  await h.run("project.add", { name: "Site" });
  const ids: string[] = [];
  for (const startTime of ["09:00", "10:00", "11:00"]) ids.push(String((await h.run("hour.plan", { ...PLAN, startTime })).hour?.id));
  const set = h.store.set.bind(h.store);
  h.store.set = (k, v) => { if (k.endsWith(ids[2] ?? "")) throw new Error("The disk is full."); return set(k, v); };
  await expect(h.run("project.put", { project: "Site", hours: ids })).rejects.toThrow("The disk is full.");
  h.store.set = set;
  expect(await list(h)).toMatchObject([{ name: "Site", hoursPlanned: 0 }]);
  expect(await h.run("project.put", { project: "Site", hours: ids })).toMatchObject({ moved: 3 });
});
