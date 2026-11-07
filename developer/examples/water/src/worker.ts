import { defineWorker } from "@mini/sdk/worker";
import type { WorkerCtx } from "@mini/sdk/worker";
import { dayKey, goalOf, lastDays, requireMl, todayWidget, weekWidget } from "./core";

export type Actions = {
  "water.log.v1": { input: { ml: number }; output: { todayMl: number; goalMl: number } };
  "water.today.v1": { input: Record<string, never>; output: { todayMl: number; goalMl: number } };
  "water.widget.today.v1": { input: Record<string, never>; output: ReturnType<typeof todayWidget> };
  "water.widget.week.v1": { input: { days?: number }; output: ReturnType<typeof weekWidget> };
};

async function read(ctx: WorkerCtx, key: string): Promise<number> {
  const r = await ctx.cap<{ value?: number | null }>("storage.kv", "get", { key });
  return r.value ?? 0;
}

export default defineWorker<Actions>({
  async "water.log.v1"(input, ctx) {
    const ml = requireMl(input?.ml);
    const key = dayKey(Date.now());
    const todayMl = (await read(ctx, key)) + ml;
    await ctx.cap("storage.kv", "set", { key, value: todayMl });
    ctx.log("logged", ml);
    return { todayMl, goalMl: goalOf(ctx.settings) };
  },

  async "water.today.v1"(_input, ctx) {
    return { todayMl: await read(ctx, dayKey(Date.now())), goalMl: goalOf(ctx.settings) };
  },

  // A widget action has sideEffect "none" and returns WidgetData; the Dashboard draws it.
  async "water.widget.today.v1"(_input, ctx) {
    const now = Date.now();
    const [today, yesterday] = await Promise.all([read(ctx, dayKey(now)), read(ctx, dayKey(now - 86_400_000))]);
    return todayWidget(today, yesterday, goalOf(ctx.settings));
  },

  async "water.widget.week.v1"(input, ctx) {
    const n = Math.min(14, Math.max(3, Math.floor(input?.days ?? 7)));
    const days = await Promise.all(lastDays(n, Date.now()).map(async (d) => ({ label: d.label, ml: await read(ctx, d.key) })));
    return weekWidget(days, goalOf(ctx.settings));
  },
});
