// "A focus block ends", as Focus tells Recipes about it.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import worker from "../src/worker";

const YOU = { kind: "user" }, FOCUS = { kind: "app", appId: "dev.mini.focus" }, RECIPES = { kind: "app", appId: "dev.mini.recipes" }, AGENT = { kind: "agent", appId: "dev.mini.agent", runId: "r" };
function host(o: { recipes?: boolean; refuse?: boolean } = {}) {
  const store = new Map<string, unknown>();
  const sent: unknown[] = [];
  const as = (actor: object) => ({
    actor, context: { workspace: "local:one" }, settings: {}, log() {},
    invoke: async (action: string, input: unknown) => { sent.push([action, input]); if (o.refuse) throw new Error("no"); return {}; },
    async cap(cap: string, op: string, args: { key: string; value?: unknown; replacement?: { value?: unknown } }) {
      if (cap === "actions.invoke") return { actions: o.recipes === false ? [] : [{ id: "recipes.trigger.event.v1" }] };
      if (cap !== "storage.kv") return {};
      if (op === "get") return { value: structuredClone(store.get(args.key)) ?? null };
      if (op === "compareExchange") { store.set(args.key, structuredClone(args.replacement?.value)); return { swapped: true }; }
      store.set(args.key, structuredClone(args.value));
      return {};
    },
  }) as unknown as WorkerCtx;
  return { as, sent };
}
const start = (h: ReturnType<typeof host>, by: object, minutes = 25) => worker["focus.session.start.v1"]({ minutes, title: "Write the spec" }, h.as(by));
const ended = (minutes: number) => ["recipes.trigger.event.v1", { event: "focus.session.ended", payload: { title: "Write the spec", minutes } }];

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

it("tells once with the block's name and the minutes really spent, when the person ends it", async () => {
  const h = host();
  await start(h, YOU);
  vi.advanceTimersByTime(10 * 60_000);
  await worker["focus.session.complete.v1"]({}, h.as(FOCUS));
  expect(h.sent).toEqual([ended(10)]);
});

it("tells once when the time runs out, whoever looks first", async () => {
  const h = host();
  await start(h, FOCUS);
  vi.advanceTimersByTime(25 * 60_000);
  await worker["focus.session.status.v1"]({}, h.as(RECIPES)); // a recipe's read finds it over: the clock ended it, not the recipe
  await worker["focus.session.alarm.v1"]({}, h.as(FOCUS));
  expect(h.sent).toEqual([ended(25)]);
});

it("tells nothing for a block a recipe or an agent started or ended, or a cancelled one, so no routine goes round", async () => {
  for (const by of [RECIPES, AGENT]) {
    const h = host();
    await start(h, by);
    vi.advanceTimersByTime(25 * 60_000);
    await worker["focus.session.alarm.v1"]({}, h.as(FOCUS));
    await start(h, YOU);
    await worker["focus.session.complete.v1"]({}, h.as(by));
    await start(h, YOU);
    await worker["focus.session.cancel.v1"]({}, h.as(YOU));
    expect(h.sent).toEqual([]);
  }
});

it("ends the block whatever Recipes answers, and says nothing when it is not here", async () => {
  const refuse = host({ refuse: true });
  await start(refuse, YOU);
  expect(await worker["focus.session.complete.v1"]({}, refuse.as(YOU))).toMatchObject({ session: { status: "completed" } });
  const none = host({ recipes: false });
  await start(none, YOU);
  await worker["focus.session.complete.v1"]({}, none.as(YOU));
  expect(none.sent).toEqual([]);
});
