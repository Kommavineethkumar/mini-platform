// What is stored but cannot be read goes along untouched: made-up damage in storage, and the real actions on top of it.
import { createTestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, expect, it } from "vitest";
import manifest from "../manifest.json";
import { tally } from "../src/core";
import worker, { type Actions } from "../src/worker";

let host: ReturnType<typeof createTestHost>, restore: () => void;
beforeEach(() => { host = createTestHost({ manifest, now: new Date(2026, 11, 24, 9) }); restore = host.clock.install(); });
afterEach(() => restore());
const run = <K extends keyof Actions & string>(action: K, input: Actions[K]["input"]) => host.run<Actions[K]["output"]>(worker, action, input);
const read = async () => (await run("habits.add.v1", { name: "Read", from: "2026-12-01" })).habit.id;
const damaged = (key: string, over: object) => { const v = { ...(host.kv.get(key) as object), ...over }; host.kv.set(key, v); return v; };

it("days that cannot be read stay in their year when another one is ticked, skipped or brought in", async () => {
  const id = await read(), key = `ticks:${id}:2026`, day = { n: 2, at: "08:00" };
  await run("habits.tick.v1", { id });
  damaged(key, { days: { "1224": 1, "1201": day, "12-02": 1 }, skipped: ["1203", { day: "1204", why: "Ill" }], notes: { "1201": "Two chapters" } });
  await run("habits.tick.v1", { id, date: "2026-12-10" });
  await run("habits.skip.v1", { id, date: "2026-12-11" } as never);
  await run("habits.import.v1", { text: "Date,Read\n2026-12-15,1\n2026-12-16,1\n", name: "habits.csv" } as never);
  expect(host.kv.get(key)).toMatchObject({ days: { "1224": 1, "1201": day, "12-02": 1, "1210": 1 }, notes: { "1201": "Two chapters" } });
  expect((host.kv.get(key) as { skipped: unknown[] }).skipped).toEqual(expect.arrayContaining(["1203", "1211", { day: "1204", why: "Ill" }]));
});

it("a habit keeps the plans, breaks and fields that cannot be read", async () => {
  const id = await read(), key = `habit:${id}`, plan = "2026-12-10 twice a week", pause = { start: "2026-12-20" }, { plans } = host.kv.get(key) as { plans: object[] };
  damaged(key, { plans: [...plans, plan], pauses: [pause], ticksWith: { app: "a newer one" }, color: "green" });
  await run("habits.update.v1", { id, name: "Read a book", amount: 20, unit: "pages" });
  const now = host.kv.get(key) as { plans: unknown[] };
  expect(now).toMatchObject({ name: "Read a book", pauses: [pause], ticksWith: { app: "a newer one" }, color: "green" });
  expect(now.plans).toContainEqual(plan);
});

it("a deleted habit that cannot be read is not thrown away early, and nor are its ticks", async () => {
  const id = await read();
  await run("habits.tick.v1", { id });
  await run("habits.delete.v1", { id });
  host.kv.set(`gone:${id}`, "{\"v\":1,");
  await run("habits.delete.v1", { id: await read() });
  expect(host.kv.get(`gone:${id}`)).toBe("{\"v\":1,"); expect(host.kv.has(`ticks:${id}:2026`)).toBe(true);
});

it("a file that stopped halfway can be brought in again without doubles, and what came in is known", async () => {
  const text = "Date,Read,Walk\n2026-12-15,1,1\n2026-12-16,1,0\n", { ctx } = host;
  let writes = 0;
  // The note of the import, then the first habit; the second one fails.
  const failing = { ...ctx, cap: ((id: string, op: string, args: unknown) => (op === "compareExchangeMany" && ++writes > 2 ? Promise.reject(new Error("Mini is not answering.")) : ctx.cap(id, op, args))) as typeof ctx.cap };
  await expect(worker["habits.import.v1"]({ text, name: "habits.csv" }, failing)).rejects.toThrow("Mini is not answering.");
  const names = async () => (await run("habits.list.v1", {})).habits.map((h) => h.name);
  expect(await names()).toEqual(["Read"]);
  expect((await run("habits.import.last.v1", {})).last?.name).toBe("habits.csv");
  expect(await run("habits.import.v1", { text, name: "habits.csv" })).toMatchObject({ added: 1 });
  expect(await names()).toEqual(["Read", "Walk"]);
  expect(await run("habits.import.v1", { text })).toMatchObject({ added: 0 });
});

it("a year of ticks that cannot be read is said on opening, and its days are never shown as not done", async () => {
  const id = await read(), walk = (await run("habits.add.v1", { name: "Walk", from: "2026-12-01" })).habit.id;
  await run("habits.tick.v1", { id: walk });
  host.kv.set(`ticks:${id}:2026`, "{\"v\":1,");
  const { habits } = await run("habits.list.v1", {}), h = habits.find((x) => x.id === id);
  expect(h).toMatchObject({ note: "The ticks of 2026 could not be read", today: { state: "unread" }, run: { count: 0 } });
  expect(h?.recent.map((d) => d.state)).toEqual(Array(7).fill("unread"));
  // It is not counted as one still to do.
  expect(tally(habits)).toMatchObject({ done: 1, total: 1, text: "1 of 1 done" });
  expect(tally(habits.filter((x) => x.id === id)).text).toBe("Ticks could not be read");
  expect((await run("habits.history.v1", { id, weeks: 2 } as never)).text).not.toContain("not done");
  await expect(run("habits.tick.v1", { id })).rejects.toThrow("could not be read");
  expect(host.kv.get(`ticks:${id}:2026`)).toBe("{\"v\":1,");
});
