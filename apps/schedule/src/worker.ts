// Headless actions of Schedule. Runs in the host's QuickJS runtime. Today: the "Up next" widget (the next two islands while
// the River lab is on), read from the same
// `storage.kv` keys the app writes through its collab rooms (see widgets.ts). It never reads or writes a team's server.
import { defineWorker } from "@mini/sdk/worker";
import type { WorkerCtx } from "@mini/sdk/worker";
import { READ_CAP, islandsWidget, nextWidget, scheduleRooms, storedEvents, type ScheduleWidget } from "./widgets";
import { riverLab } from "./river";
import type { Stored } from "./model";
import { dueReminders, pruneSent, reminderText, remindersOn } from "./reminders";
import { liveAhead, type LiveAhead } from "./liveAhead";

export type ScheduleActions = {
  "schedule.widget.next.v1": { input: Record<string, never> | undefined; output: ScheduleWidget };
  "schedule.reminder.sync.v1": { input: { me?: string } | undefined; output: { on: boolean; problem?: string } };
  "schedule.reminder.tick.v1": { input: Record<string, never> | undefined; output: { told: number } };
  "schedule.live.upcoming.v1": { input: Record<string, never> | undefined; output: LiveAhead };
};

// Meeting reminders: one host schedule entry wakes the worker every minute while the setting is on (the host has no
// one-shot). Two kv keys, so the sync and the tick never overwrite each other: who the person is, and what was told.
const ALARM_ID = "meeting-reminders";
const ME_KEY = "schedule.reminders.me.v1";
const SENT_KEY = "schedule.reminders.sent.v1";
const ME_MAX = 8;
const ME_ID_MAX = 200;
const NOT_ON = "Mini could not turn reminders on. Allow Schedule to use notifications and schedules, then try again.";
type Told = { sent: Record<string, number>; shown?: number };

async function arm(ctx: WorkerCtx): Promise<void> {
  await ctx.cap("schedule", "set", { id: ALARM_ID, every: 1, catchUp: false, action: "schedule.reminder.tick.v1", input: {}, label: "Meeting reminders", enabled: true });
}
async function disarm(ctx: WorkerCtx): Promise<void> {
  try { await ctx.cap("schedule", "remove", { id: ALARM_ID }); } catch { /* nothing was armed, or no schedule capability */ }
}
async function readKv(ctx: WorkerCtx, key: string): Promise<unknown> {
  return (await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key }))?.value;
}
const writeKv = (ctx: WorkerCtx, key: string, value: unknown) => ctx.cap("storage.kv", "set", { key, value });

async function readMe(ctx: WorkerCtx): Promise<string[]> {
  const v = await readKv(ctx, ME_KEY);
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(-ME_MAX) : [];
}
async function readTold(ctx: WorkerCtx): Promise<Told> {
  const v = await readKv(ctx, SENT_KEY);
  const r = typeof v === "object" && v !== null ? v as { sent?: unknown; shown?: unknown } : {};
  const sent: Record<string, number> = {};
  if (typeof r.sent === "object" && r.sent !== null) for (const [k, n] of Object.entries(r.sent)) if (typeof n === "number") sent[k] = n;
  return { sent, ...(typeof r.shown === "number" ? { shown: r.shown } : {}) };
}
/** Takes the note down from the island (once), when it was showing one. */
async function clearNote(ctx: WorkerCtx, told: Told): Promise<void> {
  if (told.shown === undefined) return;
  await ctx.cap("notify", "island", { state: "rest", text: "" });
  await writeKv(ctx, SENT_KEY, { sent: told.sent });
}

async function readEvents(ctx: WorkerCtx): Promise<Stored[]> {
  const listed = await ctx.cap<{ keys?: string[] }>("storage.kv", "list", { prefix: "collab/v1/" });
  const keys = listed?.keys ?? [];
  const rooms = scheduleRooms(keys, ctx.context).slice(0, 3);
  const perRoom = await Promise.all(rooms.map(async (room) => {
    const entryKeys = keys.filter((k) => k.startsWith(`${room.prefix}/e/`)).slice(0, READ_CAP);
    const read = await Promise.all(entryKeys.map(async (k) => ({ id: k.slice(room.prefix.length + 3), record: (await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key: k }))?.value ?? null })));
    return storedEvents(read, room.private);
  }));
  return perRoom.flat();
}

export default defineWorker<ScheduleActions>({
  async "schedule.widget.next.v1"(_input, ctx) {
    // With the River lab on, the widget is the river's compact form: the next two islands and the water between them.
    const events = await readEvents(ctx);
    return riverLab(ctx.settings) ? islandsWidget(events) : nextWidget(events);
  },

  // Live sessions ahead (interface `live.events`): the live sessions in Mini on now or in the next fortnight, read only, for
  // Creative to show before they start. Only titles, kinds, times, the host and who is asked (ids) leave: no notes, no links.
  async "schedule.live.upcoming.v1"(_input, ctx) {
    return liveAhead(await readEvents(ctx), Date.now());
  },

  // The app calls this when the setting or the person changes: on arms the one-minute check, off takes it away.
  async "schedule.reminder.sync.v1"(input, ctx) {
    if (!remindersOn(ctx.settings)) {
      await disarm(ctx);
      try { await clearNote(ctx, await readTold(ctx)); } catch { /* the note goes away by itself */ }
      return { on: false };
    }
    try {
      const me = await readMe(ctx);
      const id = input?.me;
      if (typeof id === "string" && id.length > 0 && id.length <= ME_ID_MAX && me[me.length - 1] !== id) {
        await writeKv(ctx, ME_KEY, [...me.filter((x) => x !== id), id].slice(-ME_MAX));
      }
      await arm(ctx);
      return { on: true };
    } catch {
      return { on: false, problem: NOT_ON };
    }
  },

  // Runs every minute while reminders are on: tells one line for the person's events about to start, then takes it down.
  async "schedule.reminder.tick.v1"(_input, ctx) {
    const told = await readTold(ctx);
    if (!remindersOn(ctx.settings)) {
      // Turned off while Schedule was closed: nothing else will remove the entry.
      await disarm(ctx);
      await clearNote(ctx, told).catch(() => {});
      return { told: 0 };
    }
    const now = Date.now();
    const me = await readMe(ctx);
    const due = dueReminders(await readEvents(ctx), now, me, told.sent);
    try {
      const first = due[0];
      if (first) {
        await ctx.cap("notify", "island", { state: "working", text: reminderText(due, now, me) });
        const sent = { ...told.sent };
        for (const d of due) sent[d.key] = d.start;
        await writeKv(ctx, SENT_KEY, { sent: pruneSent(sent, now), shown: first.start });
        return { told: due.length };
      }
      if (told.shown !== undefined && told.shown <= now) await clearNote(ctx, told);
    } catch {
      // Refused or busy: nothing was recorded, so the next minute tries again. Event text is never logged.
    }
    return { told: 0 };
  },
});
