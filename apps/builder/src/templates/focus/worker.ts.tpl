// Headless actions: they run in the host, so your view, the agent and the Dashboard widget all call the same code.
// Only ctx.cap(...) reaches outside, and only for capabilities declared in manifest.json.
import { defineWorker } from "@mini/sdk/worker";

const dayKey = () => "day:" + new Date().toISOString().slice(0, 10);
const empty = () => ({ sessions: 0, minutes: 0, notes: [] });

async function load(ctx) {
  const r = await ctx.cap("storage.kv", "get", { key: dayKey() });
  return r?.value ?? empty();
}
const save = (ctx, day) => ctx.cap("storage.kv", "set", { key: dayKey(), value: day });

export default defineWorker({
  async "focus.today.v1"(_input, ctx) {
    return await load(ctx);
  },
  async "focus.session.log.v1"(input, ctx) {
    const minutes = Math.max(1, Math.min(240, Number(input?.minutes) || 25));
    const day = await load(ctx);
    day.sessions += 1;
    day.minutes += minutes;
    await save(ctx, day);
    return { sessions: day.sessions, minutes: day.minutes };
  },
  async "focus.notes.save.v1"(input, ctx) {
    const text = String(input?.text ?? "").trim().slice(0, 500);
    if (!text) throw new Error('"text" is required');
    const day = await load(ctx);
    day.notes.push({ text, at: Date.now() });
    day.notes = day.notes.slice(-50);
    await save(ctx, day);
    return { count: day.notes.length };
  },
  // Widget data: a small object the Dashboard draws. No side effects.
  async "focus.widget.today.v1"(_input, ctx) {
    const day = await load(ctx);
    return { kind: "metric", title: "Focus today", value: day.minutes, unit: "min", caption: day.sessions + " sessions" };
  },
});
