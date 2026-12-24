// Headless actions of Schedule. Runs in the host's QuickJS runtime. Today: the "Up next" widget (the next two islands while
// the River lab is on), read from the same
// `storage.kv` keys the app writes through its collab rooms (see widgets.ts). It never reads or writes a team's server.
import { defineWorker } from "@mini/sdk/worker";
import type { WorkerCtx } from "@mini/sdk/worker";
import { tellRoutines } from "@mini/sdk/routineEvents";
import { ONLY_ME_ROOM, READ_CAP, busyRoom, islandsWidget, nextWidget, repliesRoom, scheduleRooms, storedEvents, whichRoom, type ScheduleWidget } from "./widgets";
import { daysUntilWidget } from "./daysUntil";
import { riverLab } from "./river";
import { chatReadsPrivate, listEvents } from "./agentEvents";
import { withText } from "./eventsText";
import { type EventAsk, type OneEvent, oneEvent } from "./oneEvent";
import { listBlocks, mayReadBlocks, type BlockList } from "./blocksList";
import type { Person, Stored } from "./model";
import { readReplies, type Said } from "./replies";
import { carried, readAnswers as readTimeAnswers } from "./whichTime";
import { BUSY_DEVICE_KEY, readBusy, readDevice, type BusyEntry, type SharedBusy } from "./busy";
import { ME_KEY, PRIVATE_TITLE, REMINDER_ACTIVITY_ID, clean, dueReminders, joinActionId, pruneSent, readMeIds, reminderCard, reminderText, remindersOn, type Due } from "./reminders";
import { nowEnd, nowUpdate, readOnNow, runningNow, type OnNow } from "./meetingNow";
import { liveAhead, type LiveAhead } from "./liveAhead";
import { nextScreen } from "./launcherScreen";
import { openTimesFor, personKey, readPerson, type OpenTimes } from "./openTime";
import { mayAskAbout, plannedFor, type PlannedEvents } from "./about";
import { collabScopeKey, type LauncherAnswer, type WidgetData } from "@mini/types";

export type ScheduleActions = {
  "schedule.widget.next.v1": { input: Record<string, never> | undefined; output: ScheduleWidget };
  "schedule.widget.days.v1": { input: Record<string, never> | undefined; output: WidgetData };
  "schedule.reminder.sync.v1": { input: Record<string, never> | undefined; output: { on: boolean; problem?: string } };
  "schedule.reminder.tick.v1": { input: Record<string, never> | undefined; output: { told: number } };
  "schedule.events.list.v1": { input: { from?: string; to?: string; limit?: number; person?: string } | undefined; output: ReturnType<typeof withText> };
  "schedule.event.get.v1": { input: EventAsk; output: OneEvent };
  "schedule.blocks.list.v1": { input: { from?: string; to?: string } | undefined; output: BlockList };
  "schedule.live.upcoming.v1": { input: Record<string, never> | undefined; output: LiveAhead };
  "schedule.launcher.next.v1": { input: Record<string, never> | undefined; output: LauncherAnswer };
  "schedule.time.open.v1": { input: { minutes: number; from?: string; until?: string; days?: number; limit?: number }; output: OpenTimes };
  "schedule.about.list.v1": { input: { app: string; tasks: string[] }; output: PlannedEvents };
};

// Meeting reminders: one host schedule entry wakes the worker every minute while the setting is on (the host has no
// one-shot). Two kv keys, so the sync and the tick never overwrite each other: who the person is, and what was told.
const ALARM_ID = "meeting-reminders";
const SENT_KEY = "schedule.reminders.sent.v1";
const NOT_ON = "Mini could not turn reminders on. Allow Schedule to use notifications and schedules, then try again.";
/** `via` is how the shown reminder was told: a card, or the one text line (also what a version before cards wrote: no `via`). */
type Via = "activity" | "island";
/** `on`: the event has begun and the card counts down to its end (meetingNow.ts). */
type Told = { sent: Record<string, number>; shown?: number; via?: Via; on?: OnNow };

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
  return readMeIds(v);
}
async function readTold(ctx: WorkerCtx): Promise<Told> {
  const v = await readKv(ctx, SENT_KEY);
  const r = typeof v === "object" && v !== null ? v as { sent?: unknown; shown?: unknown; via?: unknown; on?: unknown } : {};
  const on = readOnNow(r.on);
  const sent: Record<string, number> = {};
  if (typeof r.sent === "object" && r.sent !== null) for (const [k, n] of Object.entries(r.sent)) if (typeof n === "number") sent[k] = n;
  return { sent, ...(typeof r.shown === "number" ? { shown: r.shown } : {}), ...(r.via === "activity" || r.via === "island" ? { via: r.via } : {}), ...(on ? { on } : {}) };
}
const takeDownLine = (ctx: WorkerCtx) => ctx.cap("notify", "island", { state: "rest", text: "" });
/** Takes the card or the text line down from the island (once), when it was showing one. */
async function clearNote(ctx: WorkerCtx, told: Told): Promise<void> {
  if (told.shown === undefined) return;
  if (told.via === "activity") await ctx.cap("notify", "activity", { op: "end", id: REMINDER_ACTIVITY_ID, dismissAfterMs: 0 });
  else await takeDownLine(ctx);
  await writeKv(ctx, SENT_KEY, { sent: told.sent });
}

/**
 * The event of the card has begun: the same card goes on with the time left, and leaves when that is up. It is changed with
 * `update`, never started again, so a card the person closed stays closed.
 */
async function follow(ctx: WorkerCtx, told: Told, events: Stored[], now: number, me: readonly string[]): Promise<void> {
  const o = told.via === "activity" ? runningNow(events, now, me, told.sent) : undefined;
  if (o) {
    const next = nowUpdate(o, told.on, now);
    if (!next) return;
    await ctx.cap("notify", "activity", { op: "update", id: REMINDER_ACTIVITY_ID, ...next.patch });
    await writeKv(ctx, SENT_KEY, { ...told, on: next.on });
    return;
  }
  if (!told.on) return clearNote(ctx, told);
  await ctx.cap("notify", "activity", { op: "end", id: REMINDER_ACTIVITY_ID, ...nowEnd(told.on, now) });
  await writeKv(ctx, SENT_KEY, { sent: told.sent });
}

/** Shows the reminder as a card with a countdown (and Join when the event has a call); the text line if the card is refused. */
async function tell(ctx: WorkerCtx, told: Told, due: Due[], now: number, me: readonly string[]): Promise<Via> {
  const card = reminderCard(due, now, me);
  const join = card.joinEventId ? joinActionId(card.joinEventId) : null;
  try {
    await ctx.cap("notify", "activity", {
      op: "start", id: REMINDER_ACTIVITY_ID, kind: "generic", title: card.title, subtitle: card.subtitle, icon: "cal", priority: "high",
      startedAt: now, endsAt: card.endsAt, staleAt: card.staleAt, ...(join ? { actions: [{ id: join, label: "Join" }] } : {}),
    });
  } catch {
    await ctx.cap("notify", "island", { state: "working", text: reminderText(due, now, me) });
    // A card shown earlier would sit beside the text line (and its Join button would outlive the line).
    if (told.shown !== undefined && told.via === "activity") await ctx.cap("notify", "activity", { op: "end", id: REMINDER_ACTIVITY_ID, dismissAfterMs: 0 }).catch(() => {});
    return "island";
  }
  // A text line an older version left up would sit beside the card.
  if (told.shown !== undefined && told.via !== "activity") await takeDownLine(ctx).catch(() => {});
  return "activity";
}

/**
 * Most events read of a room, which is all a room holds. After an import there can be more than a thousand, in no order of
 * time, so a smaller number could miss the one that starts next, and its reminder.
 */
export const ALL_CAP = 2000;
/** Most keys the host answers in one read. */
const MANY = 500;

/** The values of these keys. A few are read one by one; more go to the host in one call each 500, where it knows that call. */
async function readMany(ctx: WorkerCtx, keys: string[]): Promise<Map<string, unknown>> {
  const out = new Map<string, unknown>();
  if (keys.length > 20) {
    try {
      for (let i = 0; i < keys.length; i += MANY) {
        const part = keys.slice(i, i + MANY);
        const values = (await ctx.cap<{ values?: Record<string, unknown> }>("storage.kv", "getMany", { keys: part }))?.values ?? {};
        for (const k of part) if (Object.hasOwn(values, k)) out.set(k, values[k]);
      }
      return out;
    } catch (e) {
      // Only a host from before that call ("has no operation") is asked the slow way; a locked Mini answers the same either way.
      if ((e as { code?: unknown } | null)?.code !== "invalid_input") throw e;
    }
  }
  await Promise.all(keys.map(async (k) => { out.set(k, await readKv(ctx, k)); }));
  return out;
}

/** The events in the rooms this person reads (or only their own), and whether a room held more entries than were read (`capped`). */
async function readEvents(ctx: WorkerCtx, { cap = ALL_CAP, own = false } = {}): Promise<{ events: Stored[]; capped: boolean; keys: string[]; /** The ones kept as Only me, apart from a personal workspace's own schedule. */ onlyMe: ReadonlySet<Stored> }> {
  const listed = await ctx.cap<{ keys?: string[] }>("storage.kv", "list", { prefix: "collab/v1/" });
  const keys = listed?.keys ?? [];
  const rooms = scheduleRooms(keys, ctx.context).slice(0, 3).filter((r) => !own || r.private);
  let capped = false;
  const perRoom = await Promise.all(rooms.map(async (room) => {
    const all = keys.filter((k) => k.startsWith(`${room.prefix}/e/`));
    if (all.length > cap) capped = true;
    const kept = await readMany(ctx, all.slice(0, cap));
    const read = all.slice(0, cap).map((k) => ({ id: k.slice(room.prefix.length + 3), record: kept.get(k) ?? null }));
    return storedEvents(read, room.private);
  }));
  return { events: perRoom.flat(), capped, keys, onlyMe: new Set(perRoom.filter((_, i) => rooms[i]?.prefix === ONLY_ME_ROOM).flat()) };
}

/** What people answered to these events, from this device's copies; nothing when there is no copy, or more than one refresh reads. */
async function readAnswers(ctx: WorkerCtx, keys: string[], events: Stored[], eventIds: string[]): Promise<Map<string, Said[]> | undefined> {
  const rooms = scheduleRooms(keys, ctx.context);
  const prefix = repliesRoom(keys, rooms), times = whichRoom(keys, rooms);
  if ((!prefix && !times) || eventIds.length === 0) return undefined;
  const entriesOf = async (room: string | null, starts: (id: string) => string) => {
    const wanted = room ? keys.filter((k) => eventIds.some((id) => k.startsWith(`${room}/e/${starts(id)}`))) : [];
    if (!room || wanted.length > READ_CAP) return room ? null : [];
    const read = await Promise.all(wanted.map(async (k) => ({ id: k.slice(room.length + 3), record: await readKv(ctx, k) as { value?: unknown; by?: unknown; seq?: unknown; tomb?: unknown } | null | undefined })));
    return read.flatMap(({ id, record: r }) =>
      r && r.tomb !== true && typeof r.by === "string" && typeof r.seq === "number" ? [{ id, value: r.value, by: r.by, seq: r.seq }] : []);
  };
  const [replies, before] = await Promise.all([entriesOf(prefix, (id) => `${id}~`), entriesOf(times, (id) => `a~${id}~`)]);
  if (!replies || !before) return undefined;
  // What someone said of the time before it was an event counts until they answer the event itself.
  const out = carried(readTimeAnswers(before), (id) => events.find((s) => !s.private && s.id === id)?.value);
  for (const [id, said] of readReplies(replies)) out.set(id, [...(out.get(id) ?? []), ...said]);
  return prefix || out.size > 0 ? out : undefined;
}

/** Who the person is on the shared schedule of this workspace or project; null when Schedule has not been open there yet. */
async function personHere(ctx: WorkerCtx): Promise<Person | null> {
  const { account, org, workspace, project } = ctx.context;
  return readPerson(await readKv(ctx, personKey(collabScopeKey(project ? "project" : "workspace", {
    ...(account ? { account } : {}), ...(org ? { orgId: org } : {}), workspaceId: workspace, ...(project ? { projectId: project } : {}),
  }))));
}

/** When other people here share that they are busy, from this device's copy. This person's own computers are left out: their Only me events are already in the list. */
async function readOthersBusy(ctx: WorkerCtx, keys: string[], events: Stored[], now: number): Promise<SharedBusy[]> {
  const prefix = busyRoom(keys, scheduleRooms(keys, ctx.context));
  const wanted = prefix ? keys.filter((k) => k.startsWith(`${prefix}/e/`)).slice(0, READ_CAP) : [];
  if (!prefix || wanted.length === 0) return [];
  const [device, told, ...read] = await Promise.all([readKv(ctx, BUSY_DEVICE_KEY), readMe(ctx), ...wanted.map((k) => readKv(ctx, k))]);
  const entries = wanted.flatMap((k, i): BusyEntry[] => {
    const r = read[i] as { value?: unknown; by?: unknown; at?: unknown; tomb?: unknown } | null | undefined;
    return r && r.tomb !== true && typeof r.by === "string" ? [{ id: k.slice(prefix.length + 3), value: r.value, by: r.by, ...(typeof r.at === "number" ? { at: r.at } : {}) }] : [];
  });
  // Who this person is: whoever this computer shares as, and the ids kept for reminders.
  const own = readDevice(device);
  const mine = new Set([...told, ...entries.filter((e) => own && e.id === `${own}~${e.by}`).map((e) => e.by)]);
  const names = new Map(events.filter((s) => !s.private).flatMap((s) => [s.value.host, ...s.value.attendees]).map((p) => [p.id, p.name]));
  return readBusy(entries.filter((e) => !mine.has(e.by)), { own: null, me: null, names, now });
}

export default defineWorker<ScheduleActions>({
  async "schedule.widget.next.v1"(_input, ctx) {
    // With the River lab on, the widget is the river's compact form: the next two islands and the water between them.
    const { events } = await readEvents(ctx);
    return riverLab(ctx.settings) ? islandsWidget(events) : nextWidget(events);
  },

  async "schedule.widget.days.v1"(_input, ctx) { return daysUntilWidget((await readEvents(ctx)).events); },

  // Live sessions ahead (interface `live.events`): the live sessions in Mini on now or in the next fortnight, read only, for
  // Creative to show before they start. Only titles, kinds, times, the host and who is asked (ids) leave: no notes, no links.
  async "schedule.live.upcoming.v1"(_input, ctx) {
    return liveAhead((await readEvents(ctx)).events, Date.now());
  },

  // Chat reads the schedule (agentEvents.ts). Events only the person can see are busy blocks unless they chose otherwise.
  // Only the person themselves (Mini's launcher) sees their Only me events in full, marked `private`; anyone else as the setting says.
  async "schedule.events.list.v1"(input, ctx) {
    const person = ctx.actor?.kind === "user" && !ctx.task;
    try {
      const [{ events, capped, keys }, me] = await Promise.all([readEvents(ctx), readMe(ctx).catch(() => [])]);
      const [now, opts] = [Date.now(), { includePrivate: person || chatReadsPrivate(ctx.settings), incomplete: capped, me }];
      const list = listEvents(events, input, now, opts);
      // Only the answers to what is listed are read. An unreadable room beside the schedule never takes the events with it.
      const shared = new Set(events.filter((s) => !s.private).map((s) => s.id));
      const ids = [...new Set(list.events.flatMap((e) => (e.id && shared.has(e.id) ? [e.id] : [])))];
      const [replies, busy] = await Promise.all([
        readAnswers(ctx, keys, events, ids).catch(() => undefined),
        readOthersBusy(ctx, keys, events, now).catch(() => []),
      ]);
      return withText(replies || busy.length > 0 ? listEvents(events, input, now, { ...opts, replies, busy }) : list);
    } catch (e) {
      // A locked Mini refuses the read (`sealed_locked`): say so, so the person unlocks instead of retrying. Nothing is shown from before the lock.
      const locked = (e as { detail?: { reason?: unknown } } | null)?.detail?.reason === "sealed_locked";
      return withText({ ...listEvents([], undefined, Date.now(), { includePrivate: false, incomplete: false }), problem: locked ? "Mini is locked. Unlock it, then ask again." : "Could not read your schedule. Try again." });
    }
  },

  // One event in full, for a recipe run on it (oneEvent.ts). Whose word opens an Only me event is the same as in the list.
  async "schedule.event.get.v1"(input, ctx) {
    const person = ctx.actor?.kind === "user" && !ctx.task;
    const [{ events, onlyMe }, me] = await Promise.all([readEvents(ctx, { cap: ALL_CAP }), readMe(ctx).catch(() => [])]);
    return oneEvent(events, input, Date.now(), { includePrivate: person || chatReadsPrivate(ctx.settings), me, onlyMe });
  },

  // The next open times of a length (openTime.ts), for Board's "Plan time". Times only: no title, no person, no reason.
  async "schedule.time.open.v1"(input, ctx) {
    const [{ events, capped }, me] = await Promise.all([readEvents(ctx), personHere(ctx)]);
    return openTimesFor(events, input, Date.now(), me, capped);
  },

  // The coming events set aside for an app's own tasks (about.ts). The one read that says an Only me event is there for
  // another app, so it is answered to that app alone (as the host names it) and to the person.
  async "schedule.about.list.v1"(input, ctx) {
    if (!mayAskAbout(ctx.actor, input?.app, ctx.task)) throw Object.assign(new Error("Only the app a task belongs to can ask when it is planned."), { code: "forbidden" });
    const { events, capped } = await readEvents(ctx, { own: true });
    return plannedFor(events, input, Date.now(), capped);
  },

  // The person's own time blocks, for Focus, the Board and Check-ins (blocksList.ts). Who asks is settled before anything is read.
  async "schedule.blocks.list.v1"(input, ctx) {
    mayReadBlocks(ctx.actor, ctx.task);
    const now = Date.now();
    listBlocks([], input, now); // a day that is not one is refused before anything is read
    const { events, capped } = await readEvents(ctx, { cap: ALL_CAP, own: true });
    return listBlocks(events, input, now, capped);
  },

  // "Show what's next" in Mini's launcher. Only the person sees their Only me events in full; anyone else as in the list above.
  async "schedule.launcher.next.v1"(_input, ctx) {
    const person = ctx.actor.kind === "user" && !ctx.task;
    return nextScreen((await readEvents(ctx)).events, person || chatReadsPrivate(ctx.settings));
  },

  // The app calls this, with nothing to fill in, when the setting or the person changes (it has already saved who the person is, see ME_KEY): on arms the one-minute check, off takes it away.
  async "schedule.reminder.sync.v1"(_input, ctx) {
    if (!remindersOn(ctx.settings)) {
      await disarm(ctx);
      try { await clearNote(ctx, await readTold(ctx)); } catch { /* the note goes away by itself */ }
      return { on: false };
    }
    try {
      await arm(ctx);
      return { on: true };
    } catch {
      return { on: false, problem: NOT_ON };
    }
  },

  // Runs every minute while reminders are on: shows one card for the person's events about to start, then the time left while one is on.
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
    const { events } = await readEvents(ctx);
    const due = dueReminders(events, now, me, told.sent);
    try {
      const first = due[0];
      if (first) {
        const via = await tell(ctx, told, due, now, me);
        const sent = { ...told.sent };
        for (const d of due) sent[d.key] = d.start;
        await writeKv(ctx, SENT_KEY, { sent: pruneSent(sent, now), shown: first.start, via });
        // a routine can wait for this (docs/design/cross-app-flow.md); a private event is named only if the person lets others read those
        const named = chatReadsPrivate(ctx.settings);
        for (const d of due) await tellRoutines(ctx, "dev.mini.schedule", "schedule.event.starting", { ...(d.o.private ? {} : { eventId: d.o.eventId }), title: d.o.private && !named ? PRIVATE_TITLE : clean(d.o.value.title, 120) || "An event", startsAt: d.start });
        return { told: due.length };
      }
      if (told.shown !== undefined && told.shown <= now) await follow(ctx, told, events, now, me);
    } catch {
      // Refused or busy: nothing was recorded, so the next minute tries again. Event text is never logged.
    }
    return { told: 0 };
  },
});
