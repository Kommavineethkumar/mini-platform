// The limits for the Agent: see them, and set them the way the page does.
import type { WorkerCtx } from "@mini/sdk/worker";
import type { MetricsSnapshot } from "../core/types";
import { keepSchedule, load } from "../timeline/store";
import { type AlertState, suggest, turnedOff, type What, WHATS, withLimits } from "./model";
import { changeAlerts, loadAlerts } from "./store";
import { helpFor, stateWords } from "./words";

export interface LimitsInput { on?: boolean; memoryGb?: number | null; processorPercent?: number | null; diskGb?: number | null; quietMinutes?: number }
export interface LimitsAnswer {
  text: string; on: boolean; memoryGb: number | null; processorPercent: number | null; diskGb: number | null; quietUntil: number | null;
  alerts: { what: "memory" | "processor" | "disk"; from: number; to: number | null; highest: number; limit: number; mostly: string | null; help: string }[];
}
export type LimitActions = {
  "sysmon.limits.v1": { input: Record<string, never>; output: LimitsAnswer };
  "sysmon.limits.set.v1": { input: LimitsInput | undefined; output: LimitsAnswer };
};

const GB = 1024 ** 3, WORD = { mem: "memory", cpu: "processor", disk: "disk" } as const;
const invalid = (message: string) => Object.assign(new Error(message), { code: "invalid_input" });
const gb = (v: number | undefined) => (v === undefined ? null : Math.round((v / GB) * 100) / 100);

function answer(s: AlertState, now: number, recording: boolean): LimitsAnswer {
  const at = (w: What) => (s.on ? s.limits[w]?.at : undefined);
  return {
    text: `${stateWords(s, now)}${s.on && !recording ? " Recording is off, so Mini cannot check them until the person turns it on in System Monitor." : ""}`,
    on: s.on, memoryGb: gb(at("mem")), processorPercent: at("cpu") ?? null, diskGb: gb(at("disk")), quietUntil: s.quietUntil > now ? s.quietUntil : null,
    alerts: [...s.episodes].reverse().map((e) => ({ what: WORD[e.what], from: e.from, to: e.to, highest: Math.round(e.top), limit: e.limit, mostly: e.part, help: helpFor(e).help })),
  };
}

export async function seeLimits(ctx: WorkerCtx, now = Date.now()): Promise<LimitsAnswer> {
  const [{ state }, { record }] = await Promise.all([loadAlerts(ctx.cap), load(ctx.cap)]);
  return answer(state, now, !record?.off);
}

export async function setLimits(input: LimitsInput | undefined, ctx: WorkerCtx, now = Date.now()): Promise<LimitsAnswer> {
  const i = input ?? {}, given: Partial<Record<What, number | null>> = {};
  const take = (what: What, key: "memoryGb" | "processorPercent" | "diskGb", unit: number, least: number, most: number) => {
    const v = i[key];
    if (v === undefined) return;
    if (v !== null && (typeof v !== "number" || !Number.isFinite(v) || v < least || v > most)) throw invalid(`${key} must be a number from ${least} to ${most}, or null for no limit.`);
    given[what] = v === null ? null : v * unit;
  };
  take("mem", "memoryGb", GB, 0.25, 4096); take("cpu", "processorPercent", 1, 20, 25_600); take("disk", "diskGb", GB, 1, 100_000);
  if (i.on !== undefined && typeof i.on !== "boolean") throw invalid("on must be true or false.");
  if (i.quietMinutes !== undefined && (typeof i.quietMinutes !== "number" || !(i.quietMinutes >= 0 && i.quietMinutes <= 10_080))) throw invalid("quietMinutes must be a number from 0 to 10080.");
  const some = Object.keys(given).length > 0;
  if (!some && i.on === undefined && i.quietMinutes === undefined) throw invalid("Say what to change: on, memoryGb, processorPercent, diskGb or quietMinutes.");
  if (i.on === false && some) throw invalid("Turn limits off, or set one, not both.");
  const { record } = await load(ctx.cap);
  // Limits go by the record, and whether that is kept is the person's own choice.
  if (record?.off && (some || i.on)) throw Object.assign(new Error("Recording is off in System Monitor, and limits go by the record. Ask the person to turn it on under Over time first."), { code: "conflict" });
  const before = (await loadAlerts(ctx.cap)).state, starts = i.on === true || some;
  if (!before.on && !starts && i.quietMinutes !== undefined) throw Object.assign(new Error("Limits are off, so there is nothing to keep quiet."), { code: "conflict" });
  let first: Record<What, number> | null = null;
  if (i.on === true && !some && WHATS.every((w) => !before.limits[w])) {
    const s = await ctx.cap<MetricsSnapshot>("host.metrics", "snapshot", {});
    first = suggest(record, { memory: s.host.totalMemoryBytes, cores: s.host.cores }, { mem: s.totals.rssBytes, cpu: s.totals.cpu, disk: s.disk.scannedAt === null ? null : s.disk.totalBytes }).at;
  }
  const next = await changeAlerts(ctx.cap, now, (s) => {
    let n = s;
    if (i.on === false) return turnedOff(s, now);
    if (starts) {
      const at = {} as Record<What, number | null>;
      // The first time, setting one limit sets that one; turning them on without a word more sets all three.
      for (const w of WHATS) at[w] = given[w] !== undefined ? given[w] ?? null : s.limits[w]?.at ?? (some ? null : first?.[w] ?? null);
      if (WHATS.every((w) => at[w] === null)) throw invalid("That leaves no limit. Use on: false to turn limits off.");
      n = withLimits(s, at, now);
    }
    return i.quietMinutes === undefined ? n : { ...n, quietUntil: i.quietMinutes === 0 ? 0 : now + i.quietMinutes * 60_000 };
  });
  if (next.on) await keepSchedule(ctx.cap, true).catch(() => undefined);
  return answer(next, now, true);
}
