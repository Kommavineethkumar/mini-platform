// Headless actions of Schedule. Runs in the host's QuickJS runtime. Today: the "Up next" widget (the next two islands while
// the River lab is on), read from the same
// `storage.kv` keys the app writes through its collab rooms (see widgets.ts). It never reads or writes a team's server.
import { whoAsksLinked, type LinkedItem } from "@mini/sdk/linked";
import { linkedEvents } from "./linkedEvents";
import { defineWorker } from "@mini/sdk/worker";
import type { WorkerCtx } from "@mini/sdk/worker";
import { isPageLinksActor, type PageLinks } from "@mini/sdk/page-links";
import { tellRoutines } from "@mini/sdk/routineEvents";
import { ONLY_ME_ROOM, READ_CAP, awayRoom, busyRoom, calendarChoices, chosenEvents, isPersonalContext, islandsWidget, keptRoom, neverOpened, nextWidget, repliesRoom, scheduleRooms, storedEvents, talkRoom, whichRoom, type NextChosen, type ScheduleWidget } from "./widgets";
import { daysChoices, daysUntilWidget } from "./daysUntil";
import { isOnlyMeKey } from "./projectEvents";
import { eventWhen, type EventWhen } from "./eventWhen";
import { ORIGINS_KEY, readOrigins } from "./origin";
import { originEvents, type OriginEvents } from "./originEvents";
import { riverLab } from "./river";
import { type AwayNamed, byRecipes, chatReadsPrivate, listEvents, localStamp, mayReadPrivate, recipesReadPrivate } from "./agentEvents";
import { dayWords, withText } from "./eventsText";
import { type EventAsk, type OneEvent, findEvent, oneEvent } from "./oneEvent";
import { labelAsked, labelNames, mayTellLabels, type LabelAnswer, type LabelAsk } from "./labelAction";
import { LABELS_KEY } from "./labels";
import { daysOfEvent } from "./weekdays";
import { gatherBrief, meetingAsked, notesTextOf, peopleOn, type BriefAsk, type BriefClient, type MeetingBrief } from "./meetingBrief";
import { offerSteps, type StepsAnswer } from "./meetingSteps";
import { readLeft } from "./cameOfIt";
import { homesOf, readTalk, type TalkEntry } from "./talk";
import { listBlocks, mayReadBlocks, mayReadFit, mayReadTodos, type BlockList } from "./blocksList";
import { LENGTHS_KEY, parseLengths } from "./fitTasks";
import { MINUTE, type Occurrence, type Stored } from "./model";
import { readReplies, type Said } from "./replies";
import { carried, readAnswers as readTimeAnswers } from "./whichTime";
import { isTurnsId, readTurns, turnsId, type Turns } from "./turns";
import { KEPT_ID, readKept, type KeptTime } from "./kept";
import { awayWithin, readAway, type AwayEntry } from "./away";
import { BUSY_DEVICE_KEY, readBusy, readDevice, type BusyEntry, type SharedBusy } from "./busy";
import { ME_KEY, PRIVATE_TITLE, REMINDER_ACTIVITY_ID, clean, dueReminders, joinActionId, pruneSent, readMeIds, reminderCard, reminderText, remindersOn, type Due } from "./reminders";
import { AGAIN_KEY, LAST_KEY, MINDS_KEY, NO_MINDS, againButtons, choseAny, dueOwn, ownCard, ownLine, pruneTold, putOff, readAgains, readMinds, stillOff, type AgainAsk, type Minds, type OwnDue } from "./ownRemind";
import { nowEnd, nowUpdate, readOnNow, runningNow, type OnNow } from "./meetingNow";
import { liveAhead, type LiveAhead } from "./liveAhead";
import { labsOf } from "./labs";
import { datesDay, datesFrom, mayAskDates, type DatesDay } from "./datesDay";
import { sendMorning } from "./datesMorning";
import { nextScreen } from "./launcherScreen";
import { liveKey, readLive } from "./liveKey";
import { openTimesFor, personKey, readPerson, type OpenTimes } from "./openTime";
import { isAssistant, mayAskAbout, mayAskToday, plannedFor, plannedToday, type PlannedEvents, type PlannedToday } from "./about";
import { appAsking, eventsFromApp, type FromApp } from "./fromApp";
import { eventPageLinks } from "./pageLinks";
import { dayFor, mayReadDay, movableFor, showsTitles, type DayList } from "./day";
import { planDay, type DayPlanAnswer } from "./dayPlan";
import { readPlanSources } from "./daySources";
import { eventsWith, mayAskWith, type WithPerson } from "./withPerson";
import { AFTER_SHOWN_MS, afterCard, asksAfter, justEnded, meetingOf, notesActionId, offersNotes, readAsked, soonStarts, withAsked, withNotes, type Asked } from "./aroundMeeting";
import { countReady, opensReady, readyActionId, readyKey, readyLabel, scheduleKey } from "./readyCard";
import { FOCUS_ACTION, START_LABEL, focusActionId } from "./focusCard";
import { TRAVEL_KEY, readWays } from "./travel";
import { findNotes, type MeetingId, type NotesFound } from "./meetingNotes";
import { APPS_NOT, TEMPLATES_ACTION, listTemplates, mayAskTemplates, type TemplatesAnswer } from "./templateAsk";
import { TEMPLATES_KEY } from "./templates";
import { asksForOwnTimes, hoursFor, hoursOf, mayReadHours, type HoursList } from "./workHours";
import { mayAskNext, nextMeetings, sharedAhead, type NextMeeting } from "./nextMeetings";
import { outcomeDays, outcomesOf, sharedIn, type MeetingOutcome } from "./outcomes";
import { askedIds, everyonesRoom, lastChange, mayAskTaskEvents, taskEvents, type TaskEvents } from "./taskEvents";
import { collabScopeKey, type LauncherAnswer, type WidgetChoice, type WidgetData } from "@mini/types";

export type ScheduleActions = {
  [TEMPLATES_ACTION]: { input: { unattended?: boolean } | undefined; output: TemplatesAnswer };
  "schedule.widget.next.v1": { input: NextChosen | undefined; output: ScheduleWidget };
  "schedule.widget.days.v1": { input: { event?: string } | undefined; output: WidgetData };
  "schedule.widget.days.events.v1": { input: { event?: string } | undefined; output: { choices: WidgetChoice[] } };
  "schedule.widget.calendars.v1": { input: NextChosen | undefined; output: { choices: WidgetChoice[] } };
  "schedule.reminder.sync.v1": { input: Record<string, never> | undefined; output: { on: boolean; problem?: string } };
  "schedule.reminder.tick.v1": { input: Record<string, never> | undefined; output: { told: number } };
  "schedule.reminder.again.v1": { input: AgainAsk | undefined; output: { again: boolean; at?: string } };
  "schedule.events.list.v1": { input: { from?: string; to?: string; limit?: number; person?: string; ids?: boolean; unattended?: boolean } | undefined; output: ReturnType<typeof withText> & Pick<ReturnType<typeof listEvents>, "onlyMe"> };
  "schedule.event.get.v1": { input: EventAsk; output: OneEvent };
  "schedule.event.label.v1": { input: LabelAsk; output: LabelAnswer };
  "schedule.blocks.list.v1": { input: { from?: string; to?: string } | undefined; output: BlockList };
  "schedule.with.person.v1": { input: { who: string[]; from: string; to: string }; output: WithPerson };
  "schedule.day.v1": { input: { from?: string; to?: string; limit?: number } | undefined; output: DayList };
  "schedule.live.upcoming.v1": { input: Record<string, never> | undefined; output: LiveAhead };
  "schedule.launcher.next.v1": { input: Record<string, never> | undefined; output: LauncherAnswer };
  "schedule.time.open.v1": { input: { minutes: number; from?: string; until?: string; days?: number; limit?: number; after?: string; before?: string; weekends?: boolean }; output: OpenTimes };
  "schedule.hours.read.v1": { input: { from?: string; to?: string } | undefined; output: HoursList };
  "schedule.about.list.v1": { input: { app: string; tasks: string[]; todos?: { id: string; noteId: string; text: string }[] }; output: PlannedEvents };
  "schedule.from.list.v1": { input: Record<string, never> | undefined; output: FromApp };
  "schedule.dates.day.v1": { input: { from: string; to: string }; output: DatesDay };
  "schedule.dates.from.v1": { input: { app: string; show?: boolean }; output: { on: boolean } };
  "schedule.dates.morning.v1": { input: Record<string, never> | undefined; output: { sent: boolean } };
  "schedule.event.when.v1": { input: { id: string; day?: string }; output: EventWhen };
  "schedule.origin.events.v1": { input: { app: string; params: Record<string, string>; ids?: string[] }; output: OriginEvents };
  "schedule.task.events.v1": { input: { ids: string[] }; output: TaskEvents };
  "schedule.about.today.v1": { input: Record<string, never> | undefined; output: PlannedToday };
  "schedule.page.links.v1": { input: Record<string, never> | undefined; output: PageLinks };
  "schedule.linked.items.v1": { input: { keys?: string[]; query?: string; limit?: number; unattended?: boolean }; output: { items: LinkedItem[] } };
  "schedule.meetings.next.v1": { input: Record<string, never> | undefined; output: { meetings: NextMeeting[] } };
  "schedule.day.plan.v1": { input: Record<string, unknown> | undefined; output: DayPlanAnswer };
  "schedule.meetings.outcomes.v1": { input: { from: string; to: string }; output: { meetings: MeetingOutcome[]; incomplete?: true; problem?: string } };
  "schedule.meeting.brief.v1": { input: BriefAsk | undefined; output: MeetingBrief };
  "schedule.meeting.steps.v1": { input: BriefAsk & { steps: unknown[] }; output: StepsAnswer };
};

// Meeting reminders: one host schedule entry wakes the worker every minute while the setting is on (the host has no
// one-shot). Two kv keys, so the sync and the tick never overwrite each other: who the person is, and what was told.
const ALARM_ID = "meeting-reminders";
const SENT_KEY = "schedule.reminders.sent.v1";
const NOT_ON = "Mini could not turn reminders on. Allow Schedule to use notifications and schedules, then try again.";
/** `via` is how the shown reminder was told: a card, or the one text line (also what a version before cards wrote: no `via`). */
type Via = "activity" | "island";
/**
 * `notes`: Notes was here for the card, so its button stays while the event is on. `on`: the event has begun and the card counts down to its end (meetingNow.ts).
 * `far`: the card is of an event that is not near yet (ownRemind.ts), so another one may take its place.
 * `shown`: when what is up comes down. `after`: it is the card about a meeting that has ended. `asked`: the ended events Notes was asked about.
 */
type Told = { sent: Record<string, number>; asked: Asked; shown?: number; via?: Via; notes?: true; on?: OnNow; after?: true; far?: true };
const kept = ({ sent, asked }: Told) => ({ sent, ...(Object.keys(asked).length ? { asked } : {}) });

async function arm(ctx: WorkerCtx): Promise<void> {
  await ctx.cap("schedule", "set", { id: ALARM_ID, every: 1, catchUp: false, action: "schedule.reminder.tick.v1", input: {}, label: "Meeting reminders", enabled: true });
}
async function disarm(ctx: WorkerCtx): Promise<void> {
  try { await ctx.cap("schedule", "remove", { id: ALARM_ID }); } catch { /* nothing was armed, or no schedule capability */ }
  // What comes up while they are off is not told all at once when they are on again.
  try { await ctx.cap("storage.kv", "delete", { key: LAST_KEY }); } catch { /* it is told late then */ }
}
async function readKv(ctx: WorkerCtx, key: string): Promise<unknown> {
  return (await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key }))?.value;
}
const writeKv = (ctx: WorkerCtx, key: string, value: unknown) => ctx.cap("storage.kv", "set", { key, value });

/** How long the way to the person's events takes (travel.ts). Only ever used to leave a time out; it is in no answer to a team. */
const readTravel = async (ctx: WorkerCtx) => readWays(await readKv(ctx, TRAVEL_KEY).catch(() => null));

async function readMe(ctx: WorkerCtx): Promise<string[]> {
  const v = await readKv(ctx, ME_KEY);
  return readMeIds(v);
}
async function readTold(ctx: WorkerCtx): Promise<Told> {
  const v = await readKv(ctx, SENT_KEY);
  const r = typeof v === "object" && v !== null ? v as { sent?: unknown; asked?: unknown; shown?: unknown; via?: unknown; notes?: unknown; on?: unknown; after?: unknown; far?: unknown } : {};
  const on = readOnNow(r.on);
  const sent: Record<string, number> = {};
  if (typeof r.sent === "object" && r.sent !== null) for (const [k, n] of Object.entries(r.sent)) if (typeof n === "number") sent[k] = n;
  return {
    sent, asked: readAsked(r.asked), ...(typeof r.shown === "number" ? { shown: r.shown } : {}),
    ...(r.via === "activity" || r.via === "island" ? { via: r.via } : {}), ...(r.after === true ? { after: true as const } : {}), ...(r.far === true ? { far: true as const } : {}), ...(r.notes === true ? { notes: true as const } : {}), ...(on ? { on } : {}),
  };
}
const takeDownLine = (ctx: WorkerCtx) => ctx.cap("notify", "island", { state: "rest", text: "" });
/** Takes the card or the text line down from the island (once), when it was showing one. */
async function clearNote(ctx: WorkerCtx, told: Told): Promise<void> {
  if (told.shown === undefined) return;
  if (told.via === "activity") await ctx.cap("notify", "activity", { op: "end", id: REMINDER_ACTIVITY_ID, dismissAfterMs: 0 });
  else await takeDownLine(ctx);
  await writeKv(ctx, SENT_KEY, kept(told));
}

/**
 * The event of the card has begun: the same card goes on with the time left, and leaves when that is up. It is changed with
 * `update`, never started again, so a card the person closed stays closed. False when no card was up.
 */
async function follow(ctx: WorkerCtx, told: Told, events: Stored[], now: number, me: readonly string[], onlyMe: (o: Occurrence) => boolean): Promise<boolean> {
  const o = told.via === "activity" ? runningNow(events, now, me, told.sent) : undefined;
  if (o) {
    const next = nowUpdate(o, told.on, now);
    if (!next) return true;
    const id = told.notes && offersNotes(o) ? notesActionId(o, onlyMe(o)) : null, join = next.patch.actions;
    const [ready, focus] = await Promise.all([readyAction(ctx, o, onlyMe(o)), focusAction(ctx, o, onlyMe(o))]);
    const actions = [...(focus ? [focus] : []), ...(Array.isArray(join) ? join : []), ...(id ? [{ id, label: "Notes" }] : []), ...(ready ? [ready] : [])];
    await ctx.cap("notify", "activity", { op: "update", id: REMINDER_ACTIVITY_ID, ...next.patch, actions: actions.length ? actions : null });
    await writeKv(ctx, SENT_KEY, { ...kept(told), ...(told.shown === undefined ? {} : { shown: told.shown }), via: "activity", ...(told.notes ? { notes: true } : {}), on: next.on });
    return true;
  }
  if (!told.on) { await clearNote(ctx, told); return false; }
  await ctx.cap("notify", "activity", { op: "end", id: REMINDER_ACTIVITY_ID, ...nowEnd(told.on, now) });
  await writeKv(ctx, SENT_KEY, kept(told));
  return true;
}

/** The button for what the person wanted ready for an event (readyCard.ts, Labs); null without any. It never keeps the card from showing. */
async function readyAction(ctx: WorkerCtx, o: Occurrence, onlyMe: boolean): Promise<{ id: string; label: string } | null> {
  const id = opensReady(ctx.settings) ? readyActionId(o, onlyMe) : null;
  if (!id) return null;
  const count = countReady(await readKv(ctx, readyKey(scheduleKey(ctx.context), o, onlyMe)).catch(() => null), o);
  return count > 0 ? { id, label: readyLabel(count) } : null;
}

/** "Start focus" for a block of a day plan (focusCard.ts), when Focus is here. It never keeps the card from showing. */
async function focusAction(ctx: WorkerCtx, o: Occurrence, onlyMe: boolean): Promise<{ id: string; label: string } | null> {
  const id = focusActionId(o, onlyMe);
  if (!id) return null;
  const listing = await ctx.cap<unknown>("actions.invoke", "list", { ids: [FOCUS_ACTION] }).catch(() => null), list = Array.isArray(listing) ? listing : (listing as { actions?: unknown } | null)?.actions;
  return Array.isArray(list) && list.some((a) => (a as { id?: unknown } | null)?.id === FOCUS_ACTION) ? { id, label: START_LABEL } : null;
}

/** Most buttons the host takes on one card. */
const CARD_BUTTONS = 3;
/** A reminder never waits longer than this for Notes. */
const NOTES_WAIT_MS = 2500;
/** What Notes says about a meeting; null when it is not here, or does not answer in time. Never rejects. */
async function askNotes(ctx: WorkerCtx, m: MeetingId): Promise<NotesFound | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), NOTES_WAIT_MS); });
  try {
    return await Promise.race([findNotes({ invoke: (action, input) => ctx.invoke(action, input), actions: () => ctx.cap("actions.invoke", "list", {}) }, m), late]);
  } finally { clearTimeout(timer); }
}

/** One calm card for a meeting that has ended, when its note has something to come back to. Each event is asked about once. */
async function tellAfter(ctx: WorkerCtx, told: Told, ended: Occurrence[], onlyMe: (o: Occurrence) => boolean, now: number): Promise<void> {
  const ids: string[] = [];
  for (const o of ended) {
    ids.push(o.id);
    const card = afterCard(o, await askNotes(ctx, meetingOf(o, onlyMe(o))));
    if (!card) continue;
    // Written first: a card that cannot be shown is not tried again every minute for two hours.
    const until = now + AFTER_SHOWN_MS;
    await writeKv(ctx, SENT_KEY, { ...kept({ ...told, asked: withAsked(told.asked, ids, now) }), shown: until, via: "activity", after: true });
    await ctx.cap("notify", "activity", {
      op: "start", id: REMINDER_ACTIVITY_ID, kind: "generic", title: card.title, subtitle: card.subtitle, icon: "note", priority: "normal",
      staleAt: until, actions: [{ id: card.action, label: "Review" }],
    });
    return;
  }
  await writeKv(ctx, SENT_KEY, kept({ ...told, asked: withAsked(told.asked, ids, now) }));
}

/**
 * Shows the reminder as a card with a countdown, with Join when the event has a call and Notes when Notes is here; the text line
 * if the card is refused.
 */
async function tell(ctx: WorkerCtx, told: Told, due: Due[], now: number, me: readonly string[], onlyMe: (o: Occurrence) => boolean, own?: { due: OwnDue[]; hour12: boolean }): Promise<{ via: Via; notes?: true }> {
  const first = due[0]?.o, plain = own ? ownCard(own.due, now, me, own.hour12) : reminderCard(due, now, me);
  const far = own?.due[0]?.far === true;
  const card = first && !far && offersNotes(first) ? withNotes(plain, first, onlyMe(first), await askNotes(ctx, meetingOf(first, onlyMe(first))), due.length - 1) : plain;
  const join = card.joinEventId ? joinActionId(card.joinEventId) : null;
  const [ready, focus] = first ? await Promise.all([readyAction(ctx, first, onlyMe(first)), focusAction(ctx, first, onlyMe(first))]) : [null, null];
  const actions: { id: string; label: string }[] = [...(focus ? [focus] : []), ...(join ? [{ id: join, label: "Join" }] : []), ...("notes" in card && typeof card.notes === "string" ? [{ id: card.notes, label: "Notes" }] : []), ...(ready ? [ready] : [])];
  if (own) actions.push(...againButtons(own.due, now, CARD_BUTTONS - actions.length));
  const detail = "detail" in card && card.detail ? { expanded: { body: card.detail } } : {};
  try {
    await ctx.cap("notify", "activity", {
      op: "start", id: REMINDER_ACTIVITY_ID, kind: "generic", title: card.title, subtitle: card.subtitle, icon: "cal", priority: far ? "normal" : "high",
      ...(card.endsAt === undefined ? {} : { startedAt: now, endsAt: card.endsAt }), staleAt: card.staleAt, ...(actions.length ? { actions } : {}), ...detail,
    });
  } catch {
    await ctx.cap("notify", "island", { state: "working", text: own && (far || due[0]!.start <= now) ? ownLine(own.due, now, me, own.hour12) : reminderText(due, now, me) });
    // A card shown earlier would sit beside the text line (and its Join button would outlive the line).
    if (told.shown !== undefined && told.via === "activity") await ctx.cap("notify", "activity", { op: "end", id: REMINDER_ACTIVITY_ID, dismissAfterMs: 0 }).catch(() => {});
    return { via: "island" };
  }
  // A text line an older version left up would sit beside the card.
  if (told.shown !== undefined && told.via !== "activity") await takeDownLine(ctx).catch(() => {});
  return { via: "activity", ...("notes" in card && card.notes ? { notes: true as const } : {}) };
}

/**
 * A routine can wait for an event of the person's to be about to start (docs/design/cross-app-flow.md); a private event is named only if
 * the person lets recipes and routines read those.
 */
async function tellStarting(ctx: WorkerCtx, due: readonly Due[]): Promise<void> {
  const named = recipesReadPrivate(ctx.settings);
  for (const d of due) await tellRoutines(ctx, "dev.mini.schedule", "schedule.event.starting", { ...(d.o.private ? {} : { eventId: d.o.eventId }), title: d.o.private && !named ? PRIVATE_TITLE : clean(d.o.value.title, 120) || "An event", startsAt: d.start });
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

/** Whether an occurrence is of an Only me event: those of a personal workspace are private as well, but are not. */
function isOnlyMe(kept: ReadonlySet<Stored>): (o: Occurrence) => boolean {
  const ids = new Set([...kept].map((s) => s.id));
  return (o) => o.private && ids.has(o.eventId);
}

/** Batch KV reads via `storage.kv/getMany` (chunked at 500 keys), falling back to `get` on older hosts/test doubles. */
async function readKvMany(ctx: WorkerCtx, keys: readonly string[]): Promise<Map<string, unknown>> {
  const out = new Map<string, unknown>();
  if (keys.length === 0) return out;
  const unique = keys.length === 1 ? keys : [...new Set(keys)];
  for (let i = 0; i < unique.length; i += 500) {
    const slice = unique.slice(i, i + 500);
    if (slice.length === 1) {
      out.set(slice[0], await readKv(ctx, slice[0]));
      continue;
    }
    let values: Record<string, unknown> | undefined;
    try {
      const r = await ctx.cap<{ values?: Record<string, unknown> }>("storage.kv", "getMany", { keys: slice });
      if (r && typeof r === "object" && r.values && typeof r.values === "object") values = r.values;
    } catch {
      values = undefined;
    }
    if (values) {
      for (const k of slice) out.set(k, Object.hasOwn(values, k) ? values[k] : null);
    } else {
      const fallback = await Promise.all(slice.map((k) => readKv(ctx, k)));
      for (let j = 0; j < slice.length; j++) out.set(slice[j], fallback[j] ?? null);
    }
  }
  return out;
}

/** The events in the rooms this person reads (or only their own), and whether a room held more entries than were read (`capped`). */
async function readEvents(ctx: WorkerCtx, { cap = ALL_CAP, own = false } = {}): Promise<{ events: Stored[]; capped: boolean; keys: string[]; /** The ones kept as Only me, apart from a personal workspace's own schedule. */ onlyMe: ReadonlySet<Stored> }> {
  const listed = await ctx.cap<{ keys?: string[] }>("storage.kv", "list", { prefix: "collab/v1/" });
  const keys = listed?.keys ?? [];
  const rooms = scheduleRooms(keys, ctx.context).slice(0, 3).filter((r) => !own || r.private);
  let capped = false;
  const perRoomKeys = rooms.map((room) => {
    const all = keys.filter((k) => k.startsWith(`${room.prefix}/e/`));
    if (all.length > cap) capped = true;
    return { room, wanted: all.slice(0, cap) };
  });
  const allWanted = perRoomKeys.flatMap((r) => r.wanted);
  const values = await readKvMany(ctx, allWanted);
  const perRoom = perRoomKeys.map(({ room, wanted }) =>
    storedEvents(wanted.map((k) => ({ id: k.slice(room.prefix.length + 3), record: values.get(k) ?? null })), room.private));
  return { events: perRoom.flat(), capped, keys, onlyMe: new Set(perRoom.filter((_, i) => rooms[i]?.prefix === ONLY_ME_ROOM).flat()) };
}

/** What people answered to these events, from this device's copies; nothing when there is no copy, or more than one refresh reads. */
async function readAnswers(ctx: WorkerCtx, keys: string[], events: Stored[], eventIds: string[]): Promise<Map<string, Said[]> | undefined> {
  const rooms = scheduleRooms(keys, ctx.context);
  const prefix = repliesRoom(keys, rooms), times = whichRoom(keys, rooms);
  if ((!prefix && !times) || eventIds.length === 0) return undefined;
  const wantedIdSet = new Set(eventIds);
  const entriesOf = async (room: string | null, mode: "reply" | "time") => {
    if (!room) return [];
    const base = `${room}/e/`;
    const wanted: string[] = [];
    for (const k of keys) {
      if (!k.startsWith(base)) continue;
      const tail = k.slice(base.length);
      if (mode === "reply") {
        const tilde = tail.indexOf("~");
        if (tilde > 0 && wantedIdSet.has(tail.slice(0, tilde))) wanted.push(k);
      } else if (tail.startsWith("a~")) {
        const tilde = tail.indexOf("~", 2);
        if (tilde > 2 && wantedIdSet.has(tail.slice(2, tilde))) wanted.push(k);
      }
    }
    if (wanted.length > READ_CAP) return null;
    const values = await readKvMany(ctx, wanted);
    const out: { id: string; value: unknown; by: string; seq: number }[] = [];
    for (const k of wanted) {
      const r = values.get(k) as { value?: unknown; by?: unknown; seq?: unknown; tomb?: unknown } | null | undefined;
      if (r && r.tomb !== true && typeof r.by === "string" && typeof r.seq === "number") {
        out.push({ id: k.slice(base.length), value: r.value, by: r.by, seq: r.seq });
      }
    }
    return out;
  };
  const [replies, before] = await Promise.all([entriesOf(prefix, "reply"), entriesOf(times, "time")]);
  if (!replies || !before) return undefined;
  const sharedById = new Map<string, Stored["value"]>();
  for (const s of events) if (!s.private && !sharedById.has(s.id)) sharedById.set(s.id, s.value);
  // What someone said of the time before it was an event counts until they answer the event itself.
  const out = carried(readTimeAnswers(before), (id) => sharedById.get(id));
  for (const [id, said] of readReplies(replies)) out.set(id, [...(out.get(id) ?? []), ...said]);
  return prefix || out.size > 0 ? out : undefined;
}

/**
 * Who takes turns leading, from this device's copy; nothing when no listed event does, or when there is more than one refresh reads:
 * the numbers go by every date that was changed or deleted, so a part of them would name the wrong person.
 */
async function readLeads(ctx: WorkerCtx, keys: string[], events: Stored[], now: number): Promise<Turns | undefined> {
  const room = talkRoom(keys, scheduleRooms(keys, ctx.context)), shared = new Map(events.filter((s) => !s.private).map((s) => [s.id, s.value]));
  const at = `${room}/e/`, ids = room ? keys.filter((k) => k.startsWith(at)).map((k) => k.slice(at.length)).filter((id) => isTurnsId(id) || id.startsWith("l~")) : [];
  if (![...shared.keys()].some((id) => ids.includes(turnsId(id))) || ids.length > READ_CAP) return undefined;
  const read = await Promise.all(ids.map(async (id) => ({ id, record: await readKv(ctx, `${at}${id}`) as { value?: unknown; by?: unknown; seq?: unknown; tomb?: unknown } | null | undefined })));
  return readTurns(read.flatMap(({ id, record: r }) =>
    r && r.tomb !== true && typeof r.by === "string" && typeof r.seq === "number" ? [{ id, value: r.value, by: r.by, seq: r.seq }] : []), shared, { now });
}

/** What the shared schedule's meetings are to talk about and what came of them, from this device's copy; nothing when there is none, or more than one refresh reads. */
async function readMeetingTalk(ctx: WorkerCtx, keys: string[], events: Stored[], now: number) {
  const room = talkRoom(keys, scheduleRooms(keys, ctx.context)), at = `${room}/e/`, ids = room ? keys.filter((k) => k.startsWith(at)) : [];
  if (!room || ids.length > ALL_CAP) return undefined;
  const kept = await readMany(ctx, ids);
  const entries = ids.flatMap((k): TalkEntry[] => {
    const r = kept.get(k) as { value?: unknown; by?: unknown; seq?: unknown; at?: unknown; tomb?: unknown } | null | undefined;
    return r && r.tomb !== true && typeof r.by === "string" && typeof r.seq === "number" ? [{ id: k.slice(at.length), value: r.value, by: r.by, seq: r.seq, ...(typeof r.at === "number" ? { at: r.at } : {}) }] : [];
  });
  const shared = events.filter((s) => !s.private), byId = new Map(shared.map((s) => [s.id, s.value]));
  const names = new Map(shared.flatMap((s) => [s.value.host, ...s.value.attendees]).map((p) => [p.id, p.name]));
  return { talk: readTalk(entries, byId, names), left: readLeft(entries, homesOf(entries, byId), names, now) };
}

/** Notes and the Board, for a meeting's brief: asked as Schedule, with whoever is behind it, so they refuse what they would refuse them. */
const briefClient = (ctx: WorkerCtx): BriefClient => ({
  invoke: (action, input) => ctx.invoke(action, input),
  here: async () => new Set(((await ctx.cap<{ actions?: { id?: string }[] }>("actions.invoke", "list", {}))?.actions ?? []).flatMap((a) => (typeof a.id === "string" ? [a.id] : []))),
});
/** The meeting that is asked about, as far as the one who asks may see it. */
async function meetingFound(ctx: WorkerCtx, input: BriefAsk | undefined) {
  const [read, told, here] = await Promise.all([readEvents(ctx, { cap: ALL_CAP }), readMe(ctx).catch((): string[] => []), personHere(ctx).catch(() => null)]);
  const me = here && !told.includes(here.id) ? [...told, here.id] : told, now = Date.now();
  return { ...read, me, now, found: meetingAsked(read.events, input, now, { includePrivate: mayReadPrivate(ctx, input), me, onlyMe: read.onlyMe }) };
}

/** Who the person is on the shared schedule of this workspace or project; null when Schedule has not been open there yet. */
async function personHere(ctx: WorkerCtx): Promise<ReturnType<typeof readPerson>> {
  return readPerson(await readKv(ctx, personKey(sharedKey(ctx))));
}
/** The shared schedule's own key, of the workspace or project this runs in. */
function sharedKey(ctx: WorkerCtx): string {
  const { account, org, workspace, project } = ctx.context;
  return collabScopeKey(project ? "project" : "workspace", {
    ...(account ? { account } : {}), ...(org ? { orgId: org } : {}), workspaceId: workspace, ...(project ? { projectId: project } : {}),
  });
}

/** When other people here share that they are busy, from this device's copy. This person's own computers are left out: their Only me events are already in the list. */
async function readOthersBusy(ctx: WorkerCtx, keys: string[], events: Stored[], now: number): Promise<SharedBusy[]> {
  const prefix = busyRoom(keys, scheduleRooms(keys, ctx.context));
  const wanted = prefix ? keys.filter((k) => k.startsWith(`${prefix}/e/`)).slice(0, READ_CAP) : [];
  if (!prefix || wanted.length === 0) return [];
  const [values, told] = await Promise.all([readKvMany(ctx, [BUSY_DEVICE_KEY, ...wanted]), readMe(ctx)]);
  const device = values.get(BUSY_DEVICE_KEY) ?? null;
  const entries = wanted.flatMap((k): BusyEntry[] => {
    const r = values.get(k) as { value?: unknown; by?: unknown; at?: unknown; tomb?: unknown } | null | undefined;
    return r && r.tomb !== true && typeof r.by === "string" ? [{ id: k.slice(prefix.length + 3), value: r.value, by: r.by, ...(typeof r.at === "number" ? { at: r.at } : {}) }] : [];
  });
  // Who this person is: whoever this computer shares as, and the ids kept for reminders.
  const own = readDevice(device);
  const mine = new Set([...told, ...entries.filter((e) => own && e.id === `${own}~${e.by}`).map((e) => e.by)]);
  const names = new Map(events.filter((s) => !s.private).flatMap((s) => [s.value.host, ...s.value.attendees]).map((p) => [p.id, p.name]));
  return readBusy(entries.filter((e) => !mine.has(e.by)), { own: null, me: null, names, now });
}
/**
 * Who says that they are away, from this device's copy of the room beside the shared schedule, under the same rules as who is
 * busy: people are called what the events call them, and whoever no event names has no name. Before the first shared event nobody
 * could have one, so until then it is the name they gave with their days. The words people added stay in the app.
 */
async function readWhoIsAway(ctx: WorkerCtx, keys: string[], events: Stored[], me: readonly string[]): Promise<AwayNamed[]> {
  const prefix = awayRoom(keys, ctx.context);
  const wanted = prefix ? keys.filter((k) => k.startsWith(`${prefix}/e/`)).slice(0, READ_CAP) : [];
  if (!prefix || wanted.length === 0) return [];
  const read = await readMany(ctx, wanted);
  const entries = wanted.flatMap((k): AwayEntry[] => {
    const r = read.get(k) as { value?: unknown; by?: unknown; seq?: unknown; tomb?: unknown } | null | undefined;
    return r && r.tomb !== true && typeof r.by === "string" ? [{ id: k.slice(prefix.length + 3), value: r.value, by: r.by, ...(typeof r.seq === "number" ? { seq: r.seq } : {}) }] : [];
  });
  const names = new Map(events.filter((s) => !s.private).flatMap((s) => [s.value.host, ...s.value.attendees]).map((p) => [p.id, p.name]));
  const all = readAway(entries, { me: null, names }), nonePlanned = !events.some((s) => !s.private);
  return all.map((a) => {
    // Somebody who is away then too covers for nobody.
    const cover = a.cover && !awayWithin(all, a.cover, a) ? a.cover.id : "";
    return {
      person: names.get(a.person.id) ?? (nonePlanned ? a.value.name : ""), id: a.person.id, from: a.from, to: a.to, yours: me.includes(a.person.id),
      cover: names.get(cover) ?? "", coverId: cover,
    };
  });
}
/** The times the team keeps free of meetings, from this device's copy of the room beside the shared schedule. */
async function readKeptTimes(ctx: WorkerCtx, keys: string[]): Promise<KeptTime[]> {
  const prefix = keptRoom(keys, ctx.context), key = `${prefix}/e/${KEPT_ID}`;
  if (!prefix || !keys.includes(key)) return [];
  const r = (await readMany(ctx, [key])).get(key) as { value?: unknown; tomb?: unknown } | null | undefined;
  return r && r.tomb !== true ? readKept(r.value) : [];
}
/** Why a read of the schedule failed. A locked Mini refuses it (`sealed_locked`): say so, so the person unlocks instead of retrying. */
const readProblem = (e: unknown): string =>
  (e as { detail?: { reason?: unknown } } | null)?.detail?.reason === "sealed_locked" ? "Mini is locked. Unlock it, then ask again." : "Could not read your schedule. Try again.";

export default defineWorker<ScheduleActions>({
  async "schedule.widget.next.v1"(input, ctx) {
    // With the River lab on, the widget is the river's compact form: the next two islands and the water between them.
    const { events, chosen } = chosenEvents((await readEvents(ctx)).events, input, ctx.context);
    return { ...(riverLab(ctx.settings) ? islandsWidget(events) : nextWidget(events)), ...(chosen ? { chosen } : {}) };
  },
  /** What "Choose what it shows…" offers for it: whose events, in a team's workspace, where there are two schedules. */
  "schedule.widget.calendars.v1"(_input, ctx) { return { choices: calendarChoices(ctx.context) }; },

  async "schedule.widget.days.v1"(input, ctx) { return daysUntilWidget((await readEvents(ctx)).events, Date.now(), typeof input?.event === "string" && input.event ? input.event : undefined); },
  /** And for that one: the whole days ahead, to count down to one of them. */
  async "schedule.widget.days.events.v1"(_input, ctx) { return { choices: daysChoices((await readEvents(ctx)).events) }; },

  // Live sessions ahead (interface `live.events`): the live sessions in Mini on now or in the next fortnight, read only, for
  // Creative to show before they start. Only titles, kinds, times, the host and who is asked (ids) leave: no notes, no links.
  async "schedule.live.upcoming.v1"(_input, ctx) {
    return liveAhead((await readEvents(ctx)).events, Date.now());
  },

  // The person's event templates (templateAsk.ts): theirs alone, so no other app is told of them.
  async [TEMPLATES_ACTION](input, ctx) {
    if (!mayAskTemplates(ctx.actor, ctx.task)) throw Object.assign(new Error(APPS_NOT), { code: "forbidden" });
    return listTemplates(await readKv(ctx, TEMPLATES_KEY), mayReadPrivate(ctx, input));
  },

  // Chat reads the schedule (agentEvents.ts). Events only the person can see are busy blocks unless they chose otherwise.
  // Only the person themselves (Mini's launcher) sees their Only me events in full, marked `private`; Chat and other apps, and recipes and routines, each as their own setting says.
  async "schedule.events.list.v1"(input, ctx) {
    const includePrivate = mayReadPrivate(ctx, input);
    const onlyMe = byRecipes(ctx) ? { onlyMe: includePrivate ? "shown" as const : "hidden" as const } : {};
    try {
      const lastLive = isPersonalContext(ctx.context) ? "" : liveKey(sharedKey(ctx)), tellsLabels = mayTellLabels(ctx, input);
      const [{ events, capped, keys }, told, self, beside] = await Promise.all([readEvents(ctx), readMe(ctx).catch((): string[] => []), ctx.actor?.kind === "user" && !ctx.task && !byRecipes(ctx, input) ? personHere(ctx).catch(() => null) : null, readKvMany(ctx, [...(lastLive ? [lastLive] : []), ...(tellsLabels ? [LABELS_KEY] : [])]).catch(() => new Map<string, unknown>())]);
      // Reminders remember who the person is only while they are on. The person themselves is told which events are theirs without them; the Agent hears what it did.
      const me = self && !told.includes(self.id) ? [...told, self.id] : told;
      const [now, opts] = [Date.now(), { includePrivate, incomplete: capped, unopened: neverOpened(keys, ctx.context), live: readLive(beside.get(lastLive) ?? null, Date.now()), me, labels: tellsLabels ? labelNames(beside.get(LABELS_KEY)) : undefined }];
      const list = listEvents(events, input, now, opts);
      // Only the answers to what is listed are read. An unreadable room beside the schedule never takes the events with it.
      const shared = new Set(events.filter((s) => !s.private).map((s) => s.id));
      const ids = [...new Set(list.events.flatMap((e) => (e.id && shared.has(e.id) ? [e.id] : [])))];
      const [replies, busy, turns, away, kept] = await Promise.all([
        readAnswers(ctx, keys, events, ids).catch(() => undefined),
        readOthersBusy(ctx, keys, events, now).catch(() => []),
        capped ? undefined : readLeads(ctx, keys, events, now).catch(() => undefined),
        readWhoIsAway(ctx, keys, events, me).catch(() => []),
        readKeptTimes(ctx, keys).catch(() => []),
      ]);
      return { ...withText(replies || turns || busy.length > 0 || away.length > 0 || kept.length > 0 ? listEvents(events, input, now, { ...opts, replies, busy, turns, away, kept }) : list), ...onlyMe };
    } catch (e) {
      // Nothing is shown from before the lock.
      return withText({ ...listEvents([], undefined, Date.now(), { includePrivate: false, incomplete: false }), problem: readProblem(e) });
    }
  },

  // Putting one of the person's own labels on an event, or taking it off (labelAction.ts). Nothing is written into the event.
  async "schedule.event.label.v1"(input, ctx) {
    if (!mayTellLabels(ctx, input)) throw Object.assign(new Error("Labels are only the person's own, so another app cannot read or change them."), { code: "forbidden" });
    const { events, onlyMe } = await readEvents(ctx, { cap: ALL_CAP });
    const { s } = findEvent(events, input?.id, Date.now(), { includePrivate: mayReadPrivate(ctx, input), me: [], onlyMe });
    return labelAsked(input ?? {}, { id: s.id, title: clean(s.value.title, 120) || "An event", events: daysOfEvent(events, s).map((d) => d.id) },
      { get: (key) => readKv(ctx, key), set: (key, value) => writeKv(ctx, key, value) }, `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`); // a worker has no crypto
  },

  // The day with its titles, for Mini's own screens on this device and nobody else (day.ts). Who asks is settled before anything is read.
  async "schedule.day.v1"(input, ctx) {
    if (!mayReadDay(ctx.actor, ctx.task)) throw Object.assign(new Error("Only Focus, Capital, Check-ins and the Dashboard can read this. Use schedule.events.list.v1."), { code: "forbidden" });
    try {
      const [{ events, capped, keys }, me] = await Promise.all([readEvents(ctx), readMe(ctx).catch(() => [])]);
      const kept = await readKeptTimes(ctx, keys).catch(() => []);
      return dayFor(events, input, Date.now(), { titles: showsTitles(ctx.settings), incomplete: capped, me, kept, movable: movableFor(events, ctx.actor, ctx.settings) });
    } catch (e) {
      return { ...dayFor([], undefined, Date.now(), { titles: false, incomplete: false }), problem: readProblem(e) };
    }
  },

  // The person's private events that name someone, for that person's page in People and nobody else (withPerson.ts). Settled before anything is read.
  async "schedule.with.person.v1"(input, ctx) {
    if (!mayAskWith(ctx.actor, ctx.task)) throw Object.assign(new Error("Only People can ask this, for the page of the person it is about. Use schedule.events.list.v1."), { code: "forbidden" });
    try {
      const { events, capped } = await readEvents(ctx, { cap: ALL_CAP, own: true });
      return eventsWith(events, input, Date.now(), { titles: showsTitles(ctx.settings), incomplete: capped });
    } catch (e) { return { events: [], problem: readProblem(e) }; }
  },

  // One event in full, for a recipe run on it (oneEvent.ts). Whose word opens an Only me event is the same as in the list.
  async "schedule.event.get.v1"(input, ctx) {
    // Reminders remember who the person is only while they are on, so the one who opened Schedule here counts too.
    const [{ events, onlyMe }, told, self] = await Promise.all([readEvents(ctx, { cap: ALL_CAP }), readMe(ctx).catch((): string[] => []), personHere(ctx).catch(() => null)]);
    const me = self ? [...told, self.id] : told;
    return oneEvent(events, input, Date.now(), { includePrivate: mayReadPrivate(ctx, input), me, onlyMe, labels: mayTellLabels(ctx, input) ? labelNames(await readKv(ctx, LABELS_KEY).catch(() => null)) : undefined });
  },

  // Where the person's tasks would go on a day (dayPlan.ts), for the Agent. It writes nothing: schedule.day.save.v1 does, once they agree.
  async "schedule.day.plan.v1"(input, ctx) {
    const [{ events, capped }, me, kept, sources, ways] = await Promise.all([
      readEvents(ctx, { cap: ALL_CAP }), personHere(ctx).catch(() => null), readKv(ctx, LENGTHS_KEY).catch(() => null), readPlanSources(ctx, input), readTravel(ctx),
    ]);
    return planDay({ ...sources, input, events, now: Date.now(), me, hours: hoursOf(ctx.settings), lengths: parseLengths(kept), ways, includePrivate: mayReadPrivate(ctx, input), incomplete: capped });
  },

  // Everything about one meeting for a short brief (meetingBrief.ts), and what the Agent makes of its notes as a list to look over
  // (meetingSteps.ts). Both only read; whose word opens an Only me event is the same as in the list.
  async "schedule.meeting.brief.v1"(input, ctx) {
    const { events, keys, me, now, found } = await meetingFound(ctx, input);
    const [replies, talk] = found.s.private ? [undefined, undefined] : await Promise.all([
      readAnswers(ctx, keys, events, [found.s.id]).catch(() => undefined), readMeetingTalk(ctx, keys, events, now).catch(() => undefined),
    ]);
    return gatherBrief(briefClient(ctx), found, { stored: events, now, team: !isPersonalContext(ctx.context), me, said: replies ? replies.get(found.s.id) ?? [] : undefined, talk });
  },
  async "schedule.meeting.steps.v1"(input, ctx) {
    const { onlyMe, me, found } = await meetingFound(ctx, input && { ...input, when: input.when ?? "last" });
    const { value } = found.at, { workspace, project } = ctx.context;
    return offerSteps(input, {
      event: found.key, title: clean(value.title, 120) || "An event", when: dayWords(localStamp(value.start)), onlyMe: onlyMe.has(found.s), isPrivate: found.s.private, people: peopleOn(value, found.s.private, me),
      notes: await notesTextOf(briefClient(ctx), found), workspace, project: project ?? undefined,
    });
  },

  // The next open times of a length (openTime.ts), for Board's "Plan time". Times only: no title, no person, no reason.
  async "schedule.time.open.v1"(input, ctx) {
    const [{ events, capped }, me, ways] = await Promise.all([readEvents(ctx), personHere(ctx), readTravel(ctx)]);
    const hours = asksForOwnTimes(ctx.actor, ctx.task) ? hoursOf(ctx.settings) : null;
    return openTimesFor(events, input, Date.now(), me, capped, hours ?? undefined, ways);
  },

  // The person's own working hours, for the apps that offer them their own time (workHours.ts). When someone works is theirs to
  // tell, so who asks is settled before the setting is looked at.
  async "schedule.hours.read.v1"(input, ctx) {
    if (!mayReadHours(ctx.actor, ctx.task)) throw Object.assign(new Error("Only Focus, Capital, Board, the Dashboard and you can read your working hours."), { code: "forbidden" });
    return hoursFor(hoursOf(ctx.settings), input, Date.now());
  },

  // The coming events set aside for an app's own tasks (about.ts). The one read that says an Only me event is there for
  // another app, so it is answered to that app alone (as the host names it) and to the person.
  async "schedule.about.list.v1"(input, ctx) {
    if (!mayAskAbout(ctx.actor, input?.app, ctx.task)) throw Object.assign(new Error("Only the app a task belongs to can ask when it is planned."), { code: "forbidden" });
    const { events, capped } = await readEvents(ctx, { own: true });
    return { ...plannedFor(events, input, Date.now(), capped), ...(labsOf(ctx.settings).dateTime ? { dates: true as const } : {}) };
  },

  // The team's coming events that were made from an app's things (fromApp.ts), for that app alone, as the host names it.
  async "schedule.from.list.v1"(_input, ctx) {
    const app = appAsking(ctx.actor, ctx.task);
    if (!app) throw Object.assign(new Error("Only the app that events were made from can ask when they are."), { code: "forbidden" });
    const { events, capped } = await readEvents(ctx);
    return eventsFromApp(events, app, ctx.context, Date.now(), capped);
  },
  // What the apps picked under "Dates from your apps" have on these days, for the launcher (datesDay.ts): the person alone.
  async "schedule.dates.day.v1"(input, ctx) {
    if (!mayAskDates(ctx.actor, ctx.task)) throw Object.assign(new Error("These dates are only for the person."), { code: "forbidden" });
    return datesDay(input, ctx);
  },

  // Whether an app is among those, and picking it from outside Schedule (frame/nextSteps.ts of the shell): the person alone.
  async "schedule.dates.from.v1"(input, ctx) {
    if (!mayAskDates(ctx.actor, ctx.task)) throw Object.assign(new Error("Only you can choose whose dates show here."), { code: "forbidden" });
    return datesFrom(input, ctx);
  },

  // One note a day with what those apps have on it, when the person asked for one (datesMorning.ts).
  async "schedule.dates.morning.v1"(_input, ctx) {
    return sendMorning(ctx);
  },

  // When one event is, by the id the Dashboard was handed with it, for a tile that keeps showing it, or Mini for one the person put in
  // a project (eventWhen.ts). It tells that an
  // Only me event is there, so it is answered to the Dashboard alone (as the host names it) and to the person; its words stay here.
  async "schedule.event.when.v1"(input, ctx) {
    if (!mayAskToday(ctx.actor, ctx.task)) throw Object.assign(new Error("Only the Dashboard can ask when an event pinned there is. Use schedule.events.list.v1."), { code: "forbidden" });
    const { events, capped, keys, onlyMe } = await readEvents(ctx, { cap: ALL_CAP });
    // A schedule this device has no copy of may well have it.
    const asked = String((input as { id?: unknown } | undefined)?.id ?? ""), unread = !scheduleRooms(keys, ctx.context).some((r) => (r.prefix === ONLY_ME_ROOM) === isOnlyMeKey(asked));
    return eventWhen(events, input, Date.now(), { includePrivate: ctx.actor?.kind === "user", incomplete: capped || unread, onlyMe });
  },

  // The events an app's own things led to (originEvents.ts), for Creative to say when a session's follow-up is. It tells that an Only
  // me event is there, so it is answered as about.list is: to that app alone (as the host names it) and to the person. An assistant at
  // work for the person hears when such an event is as well, so that it can move the event along with the thing (askedChange.ts):
  // schedule.events.list.v1 tells it as much of any event. It never hears a title that is not its to read, nor more of the way back than it gave.
  async "schedule.origin.events.v1"(input, ctx) {
    const assistant = isAssistant(ctx.actor, ctx.task);
    if (!assistant && !mayAskAbout(ctx.actor, input?.app, ctx.task)) throw Object.assign(new Error("Only the app that sent something to Schedule can ask which events were made from it."), { code: "forbidden" });
    const [{ events, capped, keys, onlyMe }, kept] = await Promise.all([readEvents(ctx, { cap: ALL_CAP }), readKv(ctx, ORIGINS_KEY)]);
    const shared = scheduleRooms(keys, ctx.context).find((r) => !r.private), heard = new Set(keys);
    return originEvents(events, input, Date.now(), { origins: readOrigins(kept), onlyMe, incomplete: capped, known: (id) => !!shared && heard.has(`${shared.prefix}/e/${id}`), brief: assistant });
  },

  // When the events on Board tasks are (taskEvents.ts). Only the schedule everyone here sees is read: an Only me event is answered
  // like one that never was. The team's copy says how far it goes, because Schedule may not have been open here for a while.
  async "schedule.task.events.v1"(input, ctx) {
    if (!mayAskTaskEvents(ctx.actor, ctx.task)) throw Object.assign(new Error("Only Board can ask when the events on its tasks are."), { code: "forbidden" });
    const now = Date.now(), ids = askedIds(input), own = isPersonalContext(ctx.context);
    const listed = ids.length ? await ctx.cap<{ keys?: string[] }>("storage.kv", "list", { prefix: "collab/v1/" }) : undefined;
    const room = everyonesRoom(listed?.keys ?? [], ctx.context);
    if (!room) return { events: taskEvents(ids, () => null, now), asOf: own ? now : 0 };
    const key = (id: string) => `${room}/e/${id}`;
    const [asked, all] = await Promise.all([
      ctx.cap<{ values?: Record<string, unknown> }>("storage.kv", "getMany", { keys: ids.map(key) }),
      own ? undefined : ctx.cap<{ entries?: { value: unknown }[] }>("storage.kv", "getPrefix", { prefix: `${room}/e/`, limit: ALL_CAP }),
    ]);
    return { events: taskEvents(ids, (id) => asked?.values?.[key(id)], now), asOf: own ? now : lastChange((all?.entries ?? []).map((e) => e.value)) };
  },

  // The person's own time blocks, for Focus, the Board, Check-ins and the Dashboard (blocksList.ts). Who asks is settled before anything is read.
  async "schedule.blocks.list.v1"(input, ctx) {
    mayReadBlocks(ctx.actor, ctx.task);
    const now = Date.now();
    listBlocks([], input, now); // a day that is not one is refused before anything is read
    const { events, capped } = await readEvents(ctx, { cap: ALL_CAP, own: true });
    const list = listBlocks(events, input, now, { incomplete: capped, todos: mayReadTodos(ctx.actor) });
    if (!mayReadFit(ctx.actor) || !labsOf(ctx.settings).fitTasks) return list;
    // Whether Fit my tasks can be opened, and how long the person said tasks take. Unreadable, no length is known.
    const lengths = parseLengths(await readKv(ctx, LENGTHS_KEY).catch(() => null));
    return { ...list, fit: { lengths: Object.entries(lengths).map(([task, minutes]) => ({ task, minutes })) } };
  },

  // Board tasks whose time today is over and not planned again, for the Dashboard's wrap-up of the day: ids and times only.
  async "schedule.about.today.v1"(_input, ctx) {
    if (!mayAskToday(ctx.actor, ctx.task)) throw Object.assign(new Error("Only the Dashboard can ask which tasks were planned today."), { code: "forbidden" });
    const { events, capped } = await readEvents(ctx, { cap: ALL_CAP, own: true });
    return plannedToday(events, Date.now(), capped);
  },

  // The person's next meetings, for a list they opened in Board or Check-ins (nextMeetings.ts). Titles of Only me events are
  // in it, so it is answered to those two apps alone (as the host names them) and to the person.
  async "schedule.meetings.next.v1"(_input, ctx) {
    if (!mayAskNext(ctx.actor, ctx.task)) throw Object.assign(new Error("Only Board, Check-ins and you can ask for your next meetings."), { code: "forbidden" });
    const [{ events, keys, onlyMe }, me] = await Promise.all([readEvents(ctx, { cap: ALL_CAP }), personHere(ctx)]);
    const now = Date.now();
    const replies = me ? await readAnswers(ctx, keys, events, sharedAhead(events, now)).catch(() => undefined) : undefined;
    return { meetings: nextMeetings(events, now, { me, onlyMe, replies }) };
  },

  // What came of the person's meetings on some days (outcomes.ts), for the Dashboard's "Your week in review". Who asks is settled first.
  async "schedule.meetings.outcomes.v1"(input, ctx) {
    if (!mayAskToday(ctx.actor, ctx.task)) throw Object.assign(new Error("Only the Dashboard and you can ask what came of your meetings."), { code: "forbidden" });
    const days = outcomeDays(input);
    if (!days) throw Object.assign(new Error("Give the first and the last day as YYYY-MM-DD, at most 31 days."), { code: "invalid_input" });
    try {
      const [{ events, capped, keys }, me] = await Promise.all([readEvents(ctx, { cap: ALL_CAP }), personHere(ctx)]);
      // Nothing is written down in common where nobody else is, or before Schedule was open here.
      if (!me) return { meetings: [] };
      const now = Date.now(), [talk, replies] = await Promise.all([readMeetingTalk(ctx, keys, events, now), readAnswers(ctx, keys, events, sharedIn(events, days)).catch(() => undefined)]);
      return { meetings: talk ? outcomesOf({ events, left: talk.left, replies, me, days, now }) : [], ...(capped ? { incomplete: true as const } : {}) };
    } catch (e) { return { meetings: [], problem: readProblem(e) }; }
  },

  // The events that name a web page (interface `page.links`, pageLinks.ts), for the Browser acting for the person and nobody
  // else. An Only me event stays out unless the person lets other readers have those; their own personal schedule is in it.
  async "schedule.page.links.v1"(_input, ctx) {
    if (!isPageLinksActor(ctx.actor, ctx.task)) return { items: [] };
    const { events, capped, onlyMe } = await readEvents(ctx, { cap: ALL_CAP });
    return eventPageLinks(chatReadsPrivate(ctx.settings) ? events : events.filter((s) => !onlyMe.has(s)), Date.now(), capped);
  },

  // What an event is called, for links to it from other apps (linkedEvents.ts). An assistant hears of an Only me event as Chat does.
  async "schedule.linked.items.v1"(input, ctx) {
    const person = whoAsksLinked(ctx.actor, ctx.task) === "person" && input?.unattended !== true;
    return linkedEvents((await readEvents(ctx, { cap: ALL_CAP })).events, input, Date.now(), person || mayReadPrivate(ctx, input));
  },

  // "Show what's next" in Mini's launcher. Only the person sees their Only me events in full; anyone else as in the list above.
  async "schedule.launcher.next.v1"(input, ctx) {
    return nextScreen((await readEvents(ctx)).events, mayReadPrivate(ctx, input));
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

  // A button of the reminder's card: it goes, and comes again later (ownRemind.ts). The once-a-minute check brings it.
  async "schedule.reminder.again.v1"(input, ctx) {
    const now = Date.now(), list = putOff(readAgains(await readKv(ctx, AGAIN_KEY)), input, now);
    if (!list) throw Object.assign(new Error("Say when it comes again (5m, 1h or start) and for which events."), { code: "invalid_input" });
    await writeKv(ctx, AGAIN_KEY, list);
    const told = await readTold(ctx);
    await clearNote(ctx, told).catch(() => { /* the card is gone already */ });
    return { again: true, at: localStamp(list.at(-1)?.at ?? now) };
  },

  // Runs every minute while reminders are on: shows one card for the person's events about to start, then the time left while one is
  // on. When neither is up, a meeting that has ended and left to-dos or decisions in its note gets one (aroundMeeting.ts).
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
    const { events, onlyMe: mine } = await readEvents(ctx), onlyMe = isOnlyMe(mine);
    // What the person chose, for one event or as the usual (ownRemind.ts). With nothing chosen it all goes as it did before there was a choice.
    const chosen = await readMany(ctx, [MINDS_KEY, AGAIN_KEY, LAST_KEY]).catch(() => new Map<string, unknown>());
    const minds: Minds = chosen.size ? readMinds(chosen.get(MINDS_KEY)) : NO_MINDS, put = readAgains(chosen.get(AGAIN_KEY));
    if (choseAny(minds) || put.length) {
      const was = chosen.get(LAST_KEY), last = typeof was === "number" && was < now ? was : now - 2 * MINUTE;
      const own = dueOwn(events, now, me, told.sent, minds, last, put), first = own[0];
      // Something days away never takes the place of a card that counts down: it waits, and `last` with it.
      if (first?.far && told.shown !== undefined && told.shown > now && !told.far && !told.after) return { told: 0 };
      try {
        if (first) {
          const via = await tell(ctx, told, own, now, me, onlyMe, { due: own, hour12: minds.hour12 });
          const near = own.filter((d) => !d.far && !(d.key in told.sent)), sent = { ...told.sent };
          for (const d of own) for (const k of d.told) sent[k] = d.start;
          await writeKv(ctx, SENT_KEY, { ...kept({ ...told, sent: pruneTold(sent, now) }), shown: ownCard(own, now, me, minds.hour12).shownUntil, ...via, ...(first.far ? { far: true } : {}) });
          if (put.length) await writeKv(ctx, AGAIN_KEY, stillOff(put, now));
          await writeKv(ctx, LAST_KEY, now);
          await tellStarting(ctx, near);
          return { told: own.length };
        }
        await writeKv(ctx, LAST_KEY, now);
        if (put.some((a) => a.at <= now)) await writeKv(ctx, AGAIN_KEY, stillOff(put, now));
      } catch { return { told: 0 }; /* refused or busy: the next minute tries again */ }
    }
    const due = choseAny(minds) || put.length ? [] : dueReminders(events, now, me, told.sent);
    try {
      const first = due[0];
      if (first) {
        const via = await tell(ctx, told, due, now, me, onlyMe);
        const sent = { ...told.sent };
        for (const d of due) sent[d.key] = d.start;
        await writeKv(ctx, SENT_KEY, { ...kept({ ...told, sent: pruneSent(sent, now) }), shown: first.start, ...via });
        await tellStarting(ctx, due);
        return { told: due.length };
      }
      const after = asksAfter(ctx.settings), up = told.shown !== undefined && told.shown > now && (after || !told.after);
      if (told.shown !== undefined && !up) {
        if (told.after) await clearNote(ctx, told);
        else if (await follow(ctx, told, events, now, me, onlyMe)) return { told: 0 };
      }
      if (!after || up || soonStarts(events, now, me)) return { told: 0 };
      const ended = justEnded(events, now, me, told.asked);
      if (ended.length) await tellAfter(ctx, told, ended, onlyMe, now);
    } catch {
      // Refused or busy: nothing was recorded, so the next minute tries again. Event text is never logged.
    }
    return { told: 0 };
  },
});
