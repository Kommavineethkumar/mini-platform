// The record's two worker actions: the look Mini takes in the background, and looking back for the Agent.
import type { WorkerCtx } from "@mini/sdk/worker";
import { bytes, cpu as pct } from "../core/format";
import { gapWords, highest, slotsIn, span, unusualIn, upper, usualOf, usualWords, when } from "./read";
import { DAY, midOf } from "./record";
import { lookAtLimits } from "../alerts/store";
import { keepSchedule, load, look, WRITE_BACKGROUND } from "./store";

export type TimelineActions = {
  "sysmon.record.v1": { input: Record<string, never>; output: { recorded: boolean; nothingToDo?: true } };
  "sysmon.history.v1": { input: { days?: number } | undefined; output: HistoryAnswer };
};
export interface HistoryAnswer {
  recording: boolean; text: string; since: number | null;
  usual: { memoryLow: number; memoryHigh: number; processorLow: number; processorHigh: number } | null;
  highest: { memoryBytes: number; processorPercent: number; at: number; parts: { name: string; memoryBytes: number; processorPercent: number }[] } | null;
  unusual: { what: "memory" | "processor"; from: number; to: number; mostly: string | null }[];
  notRecorded: { from: number; to: number; miniWasClosed: boolean }[];
}

const APP = "dev.mini.sysmon";
const refused = (e: unknown) => (e as { code?: string } | null)?.code === "capability_not_granted";

/** One look from Mini's schedule. A run that only looked changed nothing and says so; the host then keeps the log short. */
export async function recordLook(ctx: WorkerCtx, now = Date.now()): Promise<TimelineActions["sysmon.record.v1"]["output"]> {
  // The person may press it too, in Remote or the command bar: that is one more look, now. Agents and other apps look back instead.
  if (ctx.actor.kind !== "user" && (ctx.actor.kind !== "app" || ctx.actor.appId !== APP)) throw Object.assign(new Error("Only System Monitor itself does this, every five minutes. Use sysmon.history.v1 to look back."), { code: "forbidden" });
  const stop = () => keepSchedule(ctx.cap, false).catch(() => undefined);
  try {
    const { record, wrote } = await look(ctx.cap, { now, every: WRITE_BACKGROUND });
    // The same look judges the person's limits (alerts/). What goes wrong there never costs the record.
    const told = record.off ? 0 : await lookAtLimits(ctx.cap, record, now).catch((e) => { ctx.log("limits were not looked at", String((e as Error)?.message ?? e)); return 0; });
    if (record.off) await stop();
    return wrote || told ? { recorded: wrote } : { recorded: false, nothingToDo: true };
  } catch (e) {
    // The person took Mini's resource use back: stop, rather than be refused every five minutes. The page starts it again.
    if (refused(e)) await stop();
    throw e;
  }
}

export async function lookBack(input: { days?: number } | undefined, ctx: WorkerCtx, now = Date.now()): Promise<HistoryAnswer> {
  const days = input?.days ?? 7;
  if (typeof days !== "number" || !(days > 0 && days <= 7)) throw Object.assign(new Error("days must be a number from 1 to 7."), { code: "invalid_input" });
  const { record } = await load(ctx.cap), recording = !record?.off;
  if (!record?.slots.length) return { recording, text: recording ? "Nothing is recorded yet. Mini starts to record once System Monitor has been opened." : "Recording is off, and nothing is recorded.", since: null, usual: null, highest: null, unusual: [], notRecorded: [] };
  const w = { from: now - days * DAY, to: now }, slots = slotsIn(record.slots, w), mem = usualOf(record.slots, "mem"), cpu = usualOf(record.slots, "cpu");
  const odd = [...unusualIn(record.slots, record.gaps, "mem", mem), ...unusualIn(record.slots, record.gaps, "cpu", cpu)].filter((u) => u.to >= w.from).sort((a, b) => b.from - a.from).slice(0, 10);
  const gaps = record.gaps.filter((g) => g.to >= w.from), top = highest(slots, "mem");
  const text = [
    usualWords(record, "mem", mem, now), ...(cpu ? [usualWords(record, "cpu", cpu, now)] : []),
    ...(top ? [`The most memory was ${bytes(top.mem)}, ${when(midOf(top), now)}, with the processor at ${pct(top.cpu)} of one core.`] : []),
    ...odd.slice(0, 5).map((u) => `${upper(span(u.from, u.to, now))}: much more ${u.metric === "mem" ? "memory" : "processor"} than usual${u.mostly ? `, mostly ${u.mostly}` : ""}.`),
    ...gaps.slice(-5).map((g) => `${upper(span(g.from, g.to, now))}: nothing recorded, because ${gapWords(g)}.`),
    ...(recording ? [] : ["Recording is off now."]),
  ].join(" ");
  return {
    recording, text, since: record.slots[0]?.from ?? null,
    usual: mem && cpu ? { memoryLow: Math.round(mem.low), memoryHigh: Math.round(mem.high), processorLow: cpu.low, processorHigh: cpu.high } : null,
    highest: top ? { memoryBytes: Math.round(top.mem), processorPercent: top.cpu, at: midOf(top), parts: top.parts.map((p) => ({ name: p.name, memoryBytes: Math.round(p.mem), processorPercent: p.cpu })) } : null,
    unusual: odd.map((u) => ({ what: u.metric === "mem" ? "memory" as const : "processor" as const, from: u.from, to: u.to, mostly: u.mostly })),
    notRecorded: gaps.map((g) => ({ from: g.from, to: g.to, miniWasClosed: g.closed })),
  };
}
