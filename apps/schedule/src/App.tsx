// Schedule: the events of a workspace or project, shared by everyone in it. The events are the entries of one
// collab room, so who sees an event is who is in the scope the room belongs to: a team workspace or project is
// shared through the Portal, a local workspace never leaves this device. "Only me" events live in a second room opened
// with personal scope, which never leaves the device in any workspace. The views draw occurrences (a series expanded
// into the days it falls on), with other apps' dates beside them.
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { CollabConflictError, mini, type CollabRoom, type MiniCollab } from "@mini/sdk";
import { type BroughtFile, onBroughtFiles } from "@mini/sdk/broughtFile";
import { DATES_LIMITS } from "@mini/sdk/dates";
import { addToProject, askTheAgent, Banner, Button, Kbd, CollabStatusPill, Dialog, EmptyPanel, Field, Icon, IconButton, MenuGroup, MenuItem, MenuSep, Pill, Popover, PresenceStack, SETTLE_SM, Segmented, openLinksLab, useCanAddToProject, useCollabRoom, useListMotion, useMenuGroups, useSettle, actionsHere, oneRead } from "@mini/kit";
import { copyText } from "@mini/kit/src/copyText";
import { BY_KEY } from "@mini/kit/src/rowStops";
import { withDaysHere } from "./daysHere";
import { zoneHere } from "./zoneTime";
import { EventDialog, LabelsDialog, WorkHoursDialog, River, KeptDialog, DayTogether, ShareFreeDialog, RepeatWeekDialog, WeekTextDialog, WeekWentDialog, NextStepsDialog, MeetingStepsDialog, CatchUpDialog, UsualDialog, PickDialog, PrintDialog, MonthGrid, YearView, WhoIsComing, AskTimesDialog, WhichTimeDialog, TemplatesDialog, DeletedDialog, TalkAbout, TurnsAbout, ReadyForDialog, SeveralEvents, AppDatesDialog, MoveDateDialog } from "./later";
import type { Doing, EventDialogProps, QueuedEditCheck, SavedTiming } from "./EventDialog";
import { openLinksAsGroup } from "./openLinks";
import { withWayBack } from "./openTogether";
import type { CollabScope } from "@mini/types";
import { shortcutFor, type Shortcut } from "./keys";
import { EventMenu, useEventMenu } from "./EventMenu";
import { DayLine } from "./DayLine";
import { useDayLines } from "./dayLines";
import { QuickLook } from "./QuickLook";
import { LabelField, LabelLine, LabelTag, known as labelKnown } from "./LabelViews";
import { SHOW_ALL, labelSaid, onlySaid, paint, passes, putSaid, relabel, stillThere, type Label, type Only } from "./labels";
import { useLabels } from "./useLabels";
import { COMMON, HOURS_KEY, hoursOf, hoursSaid, hoursShort, reachSaid, sameHours, usualOf, worksOn, type WorkHours } from "./workHours";
import { isWholeDays, wholeSaid } from "./wholeDays";
import { COUNTDOWN_AHEAD, freeLeft, isoWeek, shortLength, startsIn, timeLeft, workDay } from "./lengths";
import { useFrameWidth } from "./RiverView";
import { BusyThen, FindTime } from "./FindTimeView";
import { KeptDay, KeptMonth, KeptRow, KeptThen, useKept } from "./KeptView";
import { hitSaid, keptAfterMove, keptOn, keptSpans } from "./kept";
import { awayAt as goneAt, awayOn, awayThenSaid, mostAway, mostAwaySaid, awaySpans, awayWithin, spanAlone, type Away } from "./away";
import { daySaid as openOn } from "./openHours";
import { AwayDay, AwayDialog as TeamAwayDialog, AwayLine as TeamAwayLine, AwayThen, askLabel, useAway, type AwayAsk } from "./AwayView";
import { BusyChoice, useBusy } from "./BusyView";
import { OpenHoursDay, OpenHoursDialog, OpenHoursLine, OpenHoursRows, hoursKey, useOpenHours, type HoursAt } from "./OpenHoursView";
import { WHAT_OTHERS_SEE, busyOf } from "./busy";
import { HoldFocusLine } from "./HoldFocusLine";
import { dayLoads, weekSaid } from "./dayLoad";
import { endedEarly, type EndEarly } from "./endEarly";
import { TypeEventLine } from "./TypeEventLine";
import { NO_LABS, labsOf } from "./labs";
import { spanIn } from "./secondClock";
import { useSecondClock } from "./SecondClockView";
import { GoToDate } from "./GoToDate";
import { SameTimeLine } from "./SameTimeLine";
import { sameEvent, sameTime } from "./sameTime";
import { FitLine, FitPanel, PANEL_NARROW, TaskBlockMore, fitLineSays } from "./FitPanel";
import { write, type Change, type Written } from "./fitWrites";
import { RestLine, RestPanel, toRow } from "./RestPanel";
import { useRestOfDay } from "./useRestOfDay";
import { usePlansMove } from "./usePlansMove";
import { PlansMoveLine } from "./PlansMoveLine";
import { useBoardTasks } from "./useBoardTasks";
import { NoteTodos, todosSaid } from "./NoteTodos";
import { FIT_DAYS } from "./fitTasks";
import { ghostKey, isGhost, useFitTasks } from "./useFitTasks";
import { LandedLine } from "./LandedLine";
import { SpentLine, SpentMore } from "./SpentLine";
import { canFree } from "./spent";
import { doneOnCard, useSpent } from "./useSpent";
import { useLanded } from "./useLanded";
import { canBeAway, isOwn, saysAway } from "./daysAway";
import { useDaysAway, type AwayView } from "./useDaysAway";
import { AwayDialog, AwayLine, AwayTick, type AwayListProps } from "./DaysAwayView";
import { blockSaid, itemTasks } from "./taskBlocks";
import { peopleOn, slotLabel } from "./findTime";
import type { OnlyMeRead } from "./shareFree";
import type { CopyAnswer, CopyAsk } from "./RepeatWeekDialog";
import { nextSteps, stepsSaid } from "./nextSteps";
import { mayWriteHere } from "@mini/kit/src/mayWrite";
import type { StepsClient } from "./MeetingStepsDialog";
import { readMeetingSteps, type MeetingSteps } from "./meetingSteps";
import { caughtFrom, caughtKey, caughtSaid, caughtUp, readSeen } from "./catchUp";
import { findSaid } from "./saidFound";
import { SaidFound } from "./SaidLines";
import { eventsWord, weekWords, type Goes } from "./repeatWeek";
import { homeDates } from "@mini/types/region";
import { FIRST_USUAL, dateKey, ownFromText, ownOf, ownText, ownFor, timesSaid, usualOf as usualTimes } from "./ownRemind";
import { keepOwn, keepUsual, useMinds } from "./ownRemindStore";
import { PickBar, usePicked, type PickAct } from "./PickEvents";
import { nOf, planCopies, planDelete, planMove, reach, type PickPlan, type Row } from "./pickPlan";
import { REMIND_ASK, useRemindOffer } from "./remindOffer";
import { StartLine, readsEnglish } from "./StartLine";
import { begunId, begunNow, isBegun } from "./begun";
import type { BegunMarks } from "./useSharedNotes";
import { useTeammates, withTeam } from "./teammates";
import { WeekBlocksPanel } from "./WeekBlocksPanel";
import { blockEvents, firstChoice, ghostsOf, namesSaid, type BlocksChoice } from "./weekBlocks";
import { CalendarImport, TAKE_BACK } from "./CalendarImport";
import { ExportDialog } from "./ExportDialog";
import { HOUR_OF, daysHidden, hiddenEvents, hourBy, monthShown, useViewOptions, weekShown, weekStep, workdayIn } from "./viewOptions";
import { AtTheWeekend, ViewOptionsRows } from "./ViewOptionsRows";
import { isPast } from "./calendarPlan";
import { nearestOf, sameDayMonthsOn, startOfYear, yearDays } from "./year";
import { downloadText, eventsSaid } from "./calendarFile";
import { ICS_MIME, toIcs } from "./ics";
import { WeekGrid, type WeekGridProps } from "./WeekGrid";
import { LateLine, RepliesFailed, askedOf, useReplies, type Asked } from "./RepliesView";
import { WhichTimeLine, useWhichTime } from "./WhichTimeView";
import { inTheWay, marksOf, type TimeMark } from "./whichTime";
import { CANT, isOut, askWords, hasOthers, type Turnout } from "./replies";
import { countedKeys, placeSig } from "./gridMotion";
import { copyDraft } from "./copyEvent";
import { TemplateMenu } from "./TemplateLine";
import { beyondEvent, dayFor, draftFrom, kept as keptTemplate, templateOf, type EventTemplate } from "./templates";
import { useTemplates } from "./useTemplates";
import { useStartFrom } from "./useStartFrom";
import type { DeletedItem } from "./DeletedDialog";
import { backTo, isBack, whatGoes, type Row as DeletedRow } from "./deleted";
import { useDeleted } from "./useDeleted";
import { oneOf, splitDate } from "./oneDate";
import { endBefore, fromDate } from "./laterDates";
import { daysSaid, longDay, weekdayOf } from "./onDays";
import { asOne, changeDays, changeLater, daysOfEvent, deleteAll, deleteLater, hasBefore, idsFor, laterAsOne, onOfDays, perWeekday, timesLeft, type DayKept } from "./weekdays";
import { useTalk } from "./TalkView";
import { useSharePoint } from "./useSharePoint";
import { seesSaid } from "./nextMeetings";
import { YOU_LEAD } from "./turns";
import { LOST, useTurns } from "./useTurns";
import { cut, NAME_MAX, type Meeting } from "./talk";
import { sinceSaid } from "./earlier";
import { dayLabel, samePerson, takesTimeOf } from "./freeTime";
import { addThing, bringTo, broughtTo, countSaid, sameKey, type BringTo } from "./bring";
import { lastEnded } from "./bringChanged";
import { followDraft, followNotesFor, hasSomething } from "./followUp";
import { duringOf, onNow } from "./during";
import { DuringCard } from "./DuringCard";
import { BESIDE_VIEW, MeetingBeside, besideOf, isBeside } from "./MeetingBeside";
import { gather, hasReady, readyFor, whoSaid } from "./getReady";
import { EarlierTimes } from "./EarlierTimes";
import { GetReady } from "./GetReadyCard";
import { BringList, bringHost } from "./BringList";
import { useBring } from "./useBring";
import { useTravel } from "./useTravel";
import { ClashesDialog, type ClashRow } from "./ClashesDialog";
import { CLASH_DAYS, LEFT_KEY, MOVE_DAYS, clashPairs, clashesSaid, freeTimeFor, movesOf, readLeft, takenAround, withLeft } from "./clashList";
import { WAY_MOST, isLeaving, isWay, keptClear, leaveSaid, leavingSaid, legsOf, sameWay, wayFor, type Leg, type Way } from "./travel";
import { usedPlaces, whereOf } from "./where";
import { WhereLink } from "./WhereView";
import { thingSent, type ReadyThing } from "./readyFor";
import { NOTHING, isEmpty, summaryText } from "./cameOfIt";
import { SHARED_EVENT_WORDS, dayToOpen, eventGone, useLinkableEvent, useSharedEvent } from "./sharedEvent";
import { mineId } from "@mini/sdk/linked";
import { eventLinkKey } from "./linkedEvents";
import { BOARD_APP } from "./stepTask";
import { ElsewhereLine } from "./ElsewhereLine";
import { FreeAnswer } from "./FreeAnswer";
import { answerOf, daysOfAsk, readAsk } from "./freeAsk";
import { foundElsewhere, searchSaid } from "./elsewhere";
import { UndoStack, backSaid, addedSaid, blocksBackSaid, deletedSaid, laterChangedSaid, leftSaid, movedSaid, oneChangedSaid, savedSaid, takeBackAll, UNDO_KEY_MS, type Undoable } from "./undo";
import { useKeepFocus } from "./keepFocus";
import { usePortfolioWeek, type PortfolioWeekScope } from "./portfolioWeek";
import { draftOf, eventOf, newDraft, type Draft, type Visibility } from "./form";
import { APPS_PATH, joinInMini } from "./live";
import { occurrenceAt, readEventAt, type EventAt } from "./openAt";
import { occurrenceNext, projectKey, readEventNext, type EventNext } from "./projectEvents";
import { ORIGINS_KEY, appName, appsHere, opensWith, readOrigin, readOrigins, keptShared, originHere, sharedOrigin, withOrigin, type AppHere, type Origin, type Origins } from "./origin";
import { FOCUS_APP, SELF, blockFor, blockHint, startedSaid, focusData, followUpOf, followsFrom, isOwnTime, nextOn, notStarted, shortDay, standsSaid } from "./doing";
import { eventBack, eventText, eventToTask, onDay, whenWords } from "./sendOut";
import { PastePlan } from "./PastePlan";
import { pasteIsOurs, readPasted, type Pasted } from "./pasted";
import { findMany, isMany, type Many, type ManyRow } from "./sentMany";
import { pageDraft, pageNotes, pageRows, readFromPage, sentFromPage, withTicks, type FromPage, type KeptTicks } from "./fromPage";
import { DONE_KEY, handoffKey, readDone, readSent, sentDraft, withDone, type Sent } from "./sentIn";
import { liveDraft, readLivePlan, type LivePlan } from "./planLive";
import {
  KIND_LABEL, MINUTE, PRIVATE_ROOM, SCHEDULE_ROOM, addDays, addMonths, clock, dayFromKey, dayKey, dayKeyOn, daysBetween, eventProblem, expandEvents, ignoresDayChange, rangeLabel,
  monthWeeks, occurrenceNamed, repeatSaid, shiftSeries, skipDay, startOfDay, startOnDay, startOfMonth, startOfWeek, statusOf, upNext, validEvent, weekDays, withoutAbout,
  type EventAbout, type Occurrence, type Person, type ScheduleEvent, type Span, type Stored,
} from "./model";
import {
  DEFAULT_SHOWN, OVERLAY_APP, OVERLAY_ICON, OVERLAY_LABEL, OVERLAY_SOURCES, SHOWN_KEY, gatherOverlays, installedApps, itemTime, overlaysOnDay, overlayApp, overlayIcon, parseShown, withoutPutHere,
  type Gathered, type OverlayClient, type OverlayItem, type Shown,
} from "./overlays";
import { movedItem, pickedSaid, rangeAround, undoOf, type PutAt } from "./appDates";
import { useAppDates, type Changed } from "./useAppDates";
import { whenSaid } from "./taskBlocks";
import { awayDraft, duringSaid, eventsDuring } from "./duringDate";
import { DateMenu, DATE_MENU_WIDTH, DuringLine } from "./DateMenu";
import { asideBlock, asideDraft, asideFor, asideTimes, aboutDate, dateAsked, dateGone, daySaid, isAhead, movedDateSaid, movedDates, withDate, type MovedDate } from "./dateTime";
import { AlsoThen, AwayCard, AwayRow, ClashMark } from "./AwayEvents";
import { PlacesLine } from "./PlacesLine";
import { ProjectLine, useProjectOnly } from "./ProjectLine";
import { awayIn, awayMatches, clashCount, clashWords, clashesOf, takenOf, type AwayItem, type Clash } from "./otherPlaces";
import { useOtherPlaces } from "./useOtherPlaces";
import { LOOK_DAYS, goesBy } from "./findTime";
import { useGravitySoon } from "./gravitySoon";
import { LAYOUT_KEY, nowOnDay, parseLayout, planTarget, riverLab, riverTasks, taskBlock, type Reach, type RiverLayout, type RiverTask } from "./river";
import { isTeamWorkspace } from "@mini/types/workspace";
import { LEAD_MIN, REMINDER_KEY, ME_KEY, readMeIds, remindersOn, withMe } from "./reminders";
import { CHANGED, bindJoiner, joinOccurrence, pickJoinable, type JoinAnswer } from "./joinAction";
import { OpenFocus } from "./OpenFocus";
import { OnTasks } from "./OnTasks";
import { ADD_WORDS, addEvent, canAddEvent } from "./addToTask";
import { StripNotes } from "./TakeNotes";
import type { EventMeeting, Fold } from "./EventKnown";
import { comingSaid, leadSaid, talkSaid } from "./foldSaid";
import { othersWith } from "./openWith";
import { notesClient, type MeetingNotesUse } from "./useMeetingNotes";
import { meetingFacts, meetingId, notesOf } from "./meetingNotes";
import { eventSeed } from "./makeAppFrom";
import { bindNoter, type Noter } from "./aroundPress";
import { bindOpener, type Opener } from "./readyPress";
import { bindStarter, startBlock, type Starter } from "./focusCard";
import { openAll } from "./bringOpen";
import { offersNotes } from "./aroundMeeting";
import { undoIs, undoOffered } from "./whoseUndo";
import { bindSaver, saveDay, type SaveAnswer } from "./daySave";
import { bindFreer, type Freer } from "./freeForApp";
import { chatReadsPrivate } from "./agentEvents";
import { bindCreator, bindUndoer, createAsked, NOT_YOURS, undoAsked, type CreateAnswer, type UndoAnswer } from "./askedEvent";
import { beforeStore, bindChanger, changeAsked, planWayBack, putBackAsked, removeAsked, type Changer } from "./askedChange";
import { aboutSaid, aboutThing, TERMINAL_APP, boardTaskOf, dayAsked, iconFor, kindSaid, planAsked, planDraft, taskPlace, todosOf, type PlanAsk } from "./about";
import { personKey, readPerson } from "./openTime";
import { useLastLive } from "./lastLive";
import { localeHour12, localeWeekStart } from "./locale";

type Room = CollabRoom<ScheduleEvent, never>;
type View = "week" | "day" | "month" | "year" | "agenda" | "river";
/** An edit names the stored event (and the room it is in) and the day that was opened, since a series has many. */
type NewEvent = { mode: "new"; id: string; draft: Draft; /** "End a little early" (Labs) shortened the draft by this. */ early?: EndEarly; /** What the form would hold had nothing been typed in the line ("Type an event", Labs). */ blank?: Draft; /** Made from another event, on a day that may not be on screen: the view goes to it once it is there. */ copied?: boolean; /** The task another app asked to plan time for. */ about?: EventAbout; /** The meeting it is a follow-up of (Labs): what was ready for that one is ready for this one too. */ follows?: BringTo; /** The same, when it is a meeting everyone sees: the two become one family (talk.ts). */ after?: Pick<Meeting, "event" | "start">; /** What its notes were filled in with, for each choice of who sees it. */ notesFor?: Record<Visibility, string>; /** The hand-off it was opened for, and what was read from its words. */ sent?: { key: string; said: string; /** The days its words name, when there are several. */ many?: Many; from: Sent } };
/** What another app sent, until the New event form can show it: one form at a time, in the order they came. */
interface Arrival { key: string; sent: Sent; /** The dates of a web page (fromPage.ts). */ page?: FromPage }
/** More than this many at once are not looked at one by one. */
const ARRIVALS_MAX = 10;
type TimingReview = { id: string; scope: string; occurrence?: Span };
/** `line`: "Type an event" (Labs), before there is a form. `ask`: asking which time suits, from the form it goes back to; `which`: such a question.
 *  `ready`: which meeting something sent here is for (Labs), from the form it came in. */
type Open = NewEvent | { mode: "many"; key: string; sent: Sent; many: Many; /** Pasted here, and not sent by an app. */ pasted?: true; /** The dates of a web page. */ page?: true; /** Keeps its ticks when it is closed by mistake. */ keep?: (rows: ManyRow[]) => void } | { mode: "paste" } | { mode: "line" } | { mode: "ask"; from: NewEvent; chosen: Span } | { mode: "which"; id: string } | { mode: "ready"; from: NewEvent; thing: ReadyThing } | { mode: "edit"; reviewed: Stored; day: string; at: Span; seq: number; timing?: TimingReview; /** Every weekday of an event that is on several (weekdays.ts), as they were when it opened. */ days?: DayKept[] };
/** A series was just moved by dragging one of its dates (or not moved at all: it is there every day anyway). Until something else
 *  happens it can still be that one date alone that goes to `to`. `value` is the series as it was, `seq` its version now. */
type OnlyThis = { room: Room; private: boolean; id: string; value: ScheduleEvent; before: number; seq: number; from: number; to: ScheduleEvent; undo?: Undoable<Room>; /** It is one weekday of an event on several, and only that one was moved. */ oneDay?: true };

const eventFingerprint = (event: ScheduleEvent): string =>
  // Whose clock a series keeps is nobody's to choose: it is no change by itself.
  JSON.stringify(event, (key, value) => key === "zone" ? undefined : value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value);

const VIEWS: { value: View; label: string; key?: string }[] = [{ value: "week", label: "Week", key: "W" }, { value: "day", label: "Day", key: "D" }, { value: "month", label: "Month", key: "M" }, { value: "year", label: "Year", key: "Y" }, { value: "agenda", label: "Agenda", key: "A" }];
/** With the River lab on, one more view shows one day as a river. */
const RIVER_VIEWS: typeof VIEWS = [...VIEWS, { value: "river", label: "At a glance" }];
/** A block just planned in the River, kept so it can be taken back: the room it is in and the version that was written. */
type Planned = { id: string; taskId: string | undefined; day: number; private: boolean; seq: number; title: string; when: string };
const DAY_MS = 1440 * MINUTE;
/** The button of the message after a delete or a move; the shell sends it back as `command toast.action`. */
const UNDO = "Undo";
/** How the events were that an ask from outside this screen changed (askedChange.ts). */
const BEFORE = beforeStore(mini.kv);
/** The button of the message about an event that was added on a day out of sight. */
const SHOW = "Show";
/** How long a new event may take to be drawn and still be brought into sight. */
const LANDING_MS = 2000;
/** The message about a move waits this long, so a nudge with the keys says where the event came to rest, once. */
const REST_MS = 500;
/** How far ahead "up next" looks, so a series that is quiet for a while still has a next time. */
const NEXT_DAYS = 30;
/** The header's More menu, in pixels. */
const MORE_WIDTH = 270;
/** Rows the More menu shows in one list. With more than this, those about a person's own time fold under one name (docs/dev/SIMPLE_FIRST.md). */
const MORE_ROWS = 10;
/** How often other apps are asked again. */
const OVERLAY_REFRESH_MS = 5 * 60_000;

/** Asks the other apps for their dates, and the host which of them are here so a missing one is never asked. */
const overlayClient: OverlayClient = {
  invoke: (action, input) => mini.call(action, input) as Promise<never>,
  installed: async () => installedApps(await mini.request<unknown>("GET", APPS_PATH)),
};

/** Opens the links in an event's notes in Browser, once the person has said yes in the event dialog. */
const openMeetingLinks: NonNullable<EventDialogProps["openLinks"]> = (urls, name, current) => openLinksAsGroup({
  invoke: (action, input) => mini.call(action, input) as Promise<never>,
  openView: (o) => mini.ui.openView(o),
}, urls, name, current);

/** A line at the foot of the screen, where a dialog does not cover it. */
const toast = (text: string, failed = false): void => { try { if (failed) mini.ui.toastError(text); else mini.ui.toast(text); } catch { /* not hosted */ } };
/**
 * A series everyone sees keeps the clock of its host, so that it is at the same instant for all of them. One from before this gets it when
 * its host saves it: saved by somebody else it would go by their clock, and move for the host.
 */
const withZone = (value: ScheduleEvent, me: string | undefined): ScheduleEvent => {
  const zone = (value.repeat ?? "none") !== "none" && value.zone === undefined && value.host.id === me ? zoneHere() : undefined;
  return zone ? { ...value, zone } : value;
};
/** What a room may hold of an event: a shared schedule never holds what the person set the time aside for, nor where they made it from,
 *  unless that is a shape on this place's own board, which everyone there can open. */
const keptIn = (target: Room, value: ScheduleEvent): ScheduleEvent => {
  if (target.scope.kind === "personal") return value;
  return keptShared(withZone(withoutAbout(value), target.scope.self?.id), { workspace: target.scope.workspaceId, project: target.scope.projectId });
};

/** Whether what is written there now is only sent later. Then each part of a change is taken or refused by itself, by what others did meanwhile. */
const sendsLater = (target: Room): boolean => target.scope.kind !== "personal" && target.status === "offline";
/** A change that takes dates out of one event and puts them in another is not left to that: they could be there twice, or nowhere. */
const wantsOnline = (target: Room, what: string): void => { if (sendsLater(target)) throw new Error(`You are offline. ${what} when you are back online. Nothing was changed.`); };

const collabApi = (): MiniCollab | undefined => (mini as { collab?: MiniCollab }).collab;
const explain = (e: unknown): string =>
  e instanceof CollabConflictError ? "Someone else changed this event a moment ago. Look at it again, then make your change." : e instanceof Error ? e.message : String(e);

function dayWord(ts: number, now: number): string {
  const days = Math.round((startOfDay(ts) - startOfDay(now)) / DAY_MS);
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  return new Date(ts).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}

/** The days on screen, in words. One day of this year goes without the year: with it the line is too long for the bar beside it. */
function rangeTitle(days: number[], now: number): string {
  const [first, last] = [days[0], days[days.length - 1]];
  if (first === last) return new Date(first).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric",
    ...(new Date(first).getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }) });
  const format = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" });
  return format.formatRange(new Date(first), new Date(last));
}

const EVERY_TIME = "This event was changed every time it repeats.";
/** The Agenda groups one occurrence into each day it occupies; describe just this day's portion. */
function agendaTime({ start, end }: Span, day: number, hour12: boolean): string {
  if (isWholeDays({ start, end })) return "All day";
  const nextDay = addDays(day, 1);
  if (start < day) return end >= nextDay ? "Continues all day" : `Until ${clock(end, hour12)}`;
  if (end > nextDay) return `Starts ${clock(start, hour12)} · continues`;
  if (end === nextDay) return `${clock(start, hour12)} – midnight`;
  return rangeLabel(start, end, hour12);
}

const matches = (e: ScheduleEvent, q: string, label?: Label): boolean =>
  [e.title, label?.name ?? "", e.host.name, e.where ?? "", e.notes ?? "", KIND_LABEL[e.kind], ...e.attendees.map((p) => p.name)].some((s) => s.toLowerCase().includes(q));

/** What is special about an occurrence, in icons and in words: a repeat, "Only me", a live session. */
/** "Thursday, December 24, 10:00 – 11:00": when an event is, said in full. */
const spokenSpan = (v: ScheduleEvent, hour12: boolean) =>
  `${new Date(v.start).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}, ${isWholeDays(v) ? wholeSaid(v) : rangeLabel(v.start, v.end, hour12)}`;

/** How many events a search found, said once the typing rests. */
function SearchSaid({ query, count, elsewhere }: { query: string; count: number; elsewhere: number }) {
  const [said, setSaid] = useState("");
  const line = searchSaid(query, count, elsewhere);
  useEffect(() => {
    if (!line) { setSaid(""); return; }
    const t = setTimeout(() => setSaid(line), 600);
    return () => clearTimeout(t);
  }, [line]);
  return <p class="sr-only" role="status">{said}</p>;
}

/** `talk`: how many points are still to be talked about there (talk.ts); said only while the event is ahead or going on. */
function Marks({ occ, who, talk, leads, now, leave, clash, bell }: { /** It has reminders of its own, in words (ownRemind.ts). */ bell?: string | null; occ: Occurrence; who: Turnout | undefined; talk: number; /** This person leads it (turns.ts). */ leads: boolean; now: number; /** When to set out for it (travel.ts). */ leave?: string | null; /** What it clashes with in another workspace. */ clash?: string | undefined }) {
  const repeat = repeatSaid(occ.value);
  const asks = !!who?.asks && occ.value.end > now;
  const cant = who?.mine?.answer === "no";
  const coming = who && who.coming !== null && hasOthers(who) ? who.coming : null;
  const points = occ.value.end > now ? talk : 0;
  const leading = leads && occ.value.end > now;
  const where = whereOf(occ.value);
  if (!where && !leave && !repeat && !leading && !occ.private && !occ.value.live && !asks && !cant && coming === null && points === 0 && !clash && !bell) return null;
  return (
    <span class="marks-text">
      {where && <span class="mark mark-where"><Icon name="map" size={12} /><span class="sr-only">Place: </span><bdi>{where}</bdi></span>}
      {leave && <span class="mark mark-leave"><Icon name="clock" size={12} />{leave}</span>}
      {leading && <span class="mark">{YOU_LEAD}</span>}
      {repeat && <span class="mark"><Icon name="sync" size={12} />{repeat}</span>}
      {occ.private && <span class="mark"><Icon name="lock" size={12} />Only me</span>}
      {bell && <span class="mark"><Icon name="bell" size={12} /><span><span class="sr-only">Reminds you </span>{bell.replace("Reminds you ", "")}</span></span>}
      {occ.value.live && <span class="mark"><Icon name="play" size={12} />Live in Mini</span>}
      {asks && who && <span class="mark ask"><Icon name="mail" size={12} />{askWords(who)}</span>}
      {cant && <span class="mark">{CANT}</span>}
      {coming !== null && <span class="mark"><Icon name="users" size={12} />{coming} coming</span>}
      {points > 0 && <span class="mark"><Icon name="list" size={12} />{points} to talk about</span>}
      {clash && <span class="mark clash-said"><ClashMark />{clash}</span>}
    </span>
  );
}

/** Where the app shows a way in: "Join in Mini" for a live event, the https link for one held elsewhere. With both, the link
 *  ("Join link", `.join-alt`) rests out of sight and shows on hover or focus, so a row offers one join at a glance. */
function JoinActions({ occ, joining, onJoin, onJoinLink }: {
  occ: Occurrence; joining: Occurrence["id"] | undefined; onJoin(o: Occurrence): void; onJoinLink(o: Occurrence, event: MouseEvent): void;
}) {
  const v = occ.value;
  return (
    <>
      {v.live && <Button size="sm" kind="ghost" icon="play" class="join" disabled={joining !== undefined} onClick={() => onJoin(occ)}>{joining === occ.id ? "Opening in Mini…" : "Join in Mini"}</Button>}
      {v.link && (
        <a class={`btn sm ghost join${v.live ? " join-alt" : ""}`} href={v.link} target="_blank" rel="noopener noreferrer"
          onClick={(event) => onJoinLink(occ, event)} onAuxClick={(event) => { if (event.button === 1) onJoinLink(occ, event); }}>
          <Icon name="play" size={12} /> {v.live ? "Join link" : "Join"}
        </a>
      )}
    </>
  );
}

/** A time that is only asked about, in the Agenda: dashed like what is no event, with the words that say so. */
function PossibleRow({ mark: m, flipKey, hour12, onOpen }: { mark: TimeMark; flipKey: string; hour12: boolean; onOpen: (question: string) => void }) {
  return (
    <li data-flip-key={flipKey} class="row ov possible">
      <button type="button" class="row-open" data-event={m.question} onClick={() => onOpen(m.question)}>
        <span class="row-time">{rangeLabel(m.start, m.end, hour12)}</span>
        <span class="row-title"><Icon name="cal" size={14} /><span class="t">{m.title}?</span></span>
        <span class="row-who" aria-hidden="true">{m.said}</span><span class="sr-only">, {m.spoken}</span>
      </button>
    </li>
  );
}

const scheduleContext = () => {
  const context = mini.context;
  return JSON.stringify([context?.account, context?.org, context?.workspace, context?.project]);
};

const projectTimingScope = (s: CollabScope) =>
  s.kind === "project" && s.account && s.orgId && s.projectId && s.self?.id
    ? JSON.stringify([s.key, s.account, s.orgId, s.workspaceId, s.projectId, s.self.id, s.role]) : undefined;
const oneOff = (e: ScheduleEvent) => (e.repeat ?? "none") === "none";
const numbered = (entry: { seq: number; pending?: true }) => !entry.pending && Number.isSafeInteger(entry.seq) && entry.seq > 0;

export function App() {
  const [room, setRoom] = useState<Room | null>(null);
  const [privateRoom, setPrivateRoom] = useState<Room | null>(null);
  const roomRef = useRef<Room | null>(null);
  const roomContext = useRef<string>();
  const privateRef = useRef<Room | null>(null);
  const openGen = useRef(0);
  const joinFlight = useRef<number>();
  const [joiningAt, setJoiningAt] = useState<{ generation: number; occurrence: Occurrence["id"] }>();
  const [openFailure, setOpenFailure] = useState<{ message: string; retry?: () => void } | null>(null);
  const [privateRecovery, setPrivateRecovery] = useState<{ message: string; retry: () => void } | "loading" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** Changes made offline that the team did not take. It stays until it is put away: `words` is the only copy of what was written. */
  const [refused, setRefused] = useState<{ message: string; words: string } | null>(null);
  /** Something that is not wrong, but the person should know: a drag that did less than it looked like. */
  const [info, setInfo] = useState<string | null>(null);
  /** The days away this person just shared have begun: that line offers to ask whoever covers. */
  const [askCover, setAskCover] = useState<{ said: string; ask: AwayAsk } | null>(null);
  /** What just happened, for screen readers only: the grid shows it by redrawing, which nothing reads out. */
  const [spoken, setSpoken] = useState("");
  const [queuedGridRoom, setQueuedGridRoom] = useState<Room>();
  const gridGesture = useRef(0);
  /** The deletes and moves made here that can still be taken back (undo.ts). */
  const undos = useRef(new UndoStack<Room>());
  const restTimer = useRef<number>();
  const undoLast = useRef<(() => void) | null>(null);
  const showAdded = useRef<(() => void) | null>(null);
  const importBack = useRef<(() => void) | null>(null);
  const [onlyThis, setOnlyThis] = useState<OnlyThis | null>(null);
  const onlyTimer = useRef<number>();
  /** Somebody is away on the day an event was moved to: that waits for the moving to rest as well. */
  const awayTimer = useRef<number>();
  useEffect(() => () => { window.clearTimeout(onlyTimer.current); window.clearTimeout(awayTimer.current); }, []);
  /** Offered once the moving rests, so the grid does not jump under a nudge with the keys. */
  const offerOnly = (next: OnlyThis | null) => {
    window.clearTimeout(onlyTimer.current);
    if (next) onlyTimer.current = window.setTimeout(() => setOnlyThis(next), REST_MS);
    else setOnlyThis(null);
  };
  /** "Block out my week" (weekBlocks.ts): what is ticked while its panel is open. */
  const [blocks, setBlocks] = useState<BlocksChoice | null>(null);
  /** Somebody is typing in the line that an empty schedule begins with: it stays when a teammate's first event comes in. */
  const [startWords, setStartWords] = useState(false);
  const [addingBlocks, setAddingBlocks] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [anchor, setAnchor] = useState(() => startOfDay(Date.now()));
  const [view, setView] = useState<View>(() => (typeof window !== "undefined" && window.innerWidth < 640 ? "day" : "week"));
  const [query, setQuery] = useState("");
  // The header's More menu (⋯): where it opens, and the wrapper of its button so focus can go back to it.
  const [moreAt, setMoreAt] = useState<{ x: number; y: number; /** The line above the grid offers Fit my tasks, so the menu does not. */ fitOnLine: boolean } | null>(null);
  const moreWrap = useRef<HTMLSpanElement>(null);
  // One banner at a time: the one the person stepped to with "N more", while the set of banners is the same.
  const [bannerPick, setBannerPick] = useState<{ keys: string; key: string } | null>(null);
  const focusBannerMore = useRef(false);
  useLayoutEffect(() => {
    if (!focusBannerMore.current) return;
    focusBannerMore.current = false;
    document.querySelector<HTMLElement>(".schedule-app .notice .banner-more")?.focus();
  }, [bannerPick]);
  const searchRegion = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLElement>(null);
  useKeepFocus(page);
  const focusAgendaSearch = useRef(false);
  useLayoutEffect(() => {
    if (!focusAgendaSearch.current) return;
    focusAgendaSearch.current = false;
    if (view === "agenda") searchRegion.current?.querySelector("input")?.focus();
  }, [view]);
  const [open, setOpen] = useState<Open | null>(null);
  // Open links together (Labs): an event's links open the tab group it already has.
  const linksTogether = openLinksLab.use();
  /** "Get ready" (Labs) was put away for these, until Schedule opens again. */
  const [hiddenReady, setHiddenReady] = useState<ReadonlySet<string>>(new Set());
  /** The import window, or the export's question, is open. */
  const [moving, setMoving] = useState<"import" | "export" | null>(null);
  /** "Share when you are free" (Labs): its panel is open. */
  const [sharing, setSharing] = useState(false);
  const [copyingWeek, setCopyingWeek] = useState(false);
  /** "Print or save a picture" (PrintDialog.tsx) is open. */
  const [printing, setPrinting] = useState(false);
  /** Their own days away are open, at the list or at one of them. */
  const [teamAwayOpen, setTeamAwayOpen] = useState<{ change?: Away; days?: Pick<Away, "from" | "to"> } | null>(null);
  /** What the team keeps free of meetings is open. */
  const [keptOpen, setKeptOpen] = useState(false);
  /** Open hours (openHours.ts): their own, or what the others offer. */
  const [meetsOpen, setMeetsOpen] = useState<HoursAt | null>(null);
  // Event templates (templates.ts): the person's own, the window with them, the menu beside New event, and which one a new form was filled in from.
  const templates = useTemplates(!!room), startFrom = useStartFrom();
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [templateMenu, setTemplateMenu] = useState<{ x: number; y: number } | null>(null);
  /** What this person deleted in the last 30 days (deleted.ts), and its window. */
  const deletedBefore = useDeleted(room?.scope.key ?? null, privateRoom?.scope.key ?? null);
  const [deletedOpen, setDeletedOpen] = useState(false);
  /** "Repeat a week" (Labs): its dialog is open. */
  const [repeating, setRepeating] = useState(false);
  const [pickingApps, setPickingApps] = useState(false);
  const [movingItem, setMovingItem] = useState<string | null>(null);
  const [dateMenu, setDateMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  /** "Where the week went" (Labs): its dialog is open. */
  const [wentOpen, setWentOpen] = useState(false);
  const [stepsOpen, setStepsOpen] = useState(false);
  /** "Clashes" (clashList.ts): its dialog is open, and the ones that were left as they are, by their keys. */
  const [clashesOpen, setClashesOpen] = useState(false);
  const [leftClashes, setLeftClashes] = useState<string[]>([]);
  useEffect(() => {
    let alive = true;
    mini.cap<{ value?: unknown }>("storage.kv", "get", { key: LEFT_KEY }).then((r) => { if (alive) setLeftClashes(readLeft(r?.value)); }, () => { /* all of them are shown */ });
    return () => { alive = false; };
  }, []);
  const [catching, setCatching] = useState(false);
  const [makingTasks, setMakingTasks] = useState(false);
  /** "Everyone's day" (Labs): Day has a column for each person. */
  const [together, setTogether] = useState(false);
  /** The panel that goes to a date is open. */
  const [dating, setDating] = useState(false);
  const createAttempts = useRef(new WeakMap<NewEvent, Room>());
  const [hour12] = useState(localeHour12);
  const [weekStart] = useState(localeWeekStart);
  const [shownSources, setShownSources] = useState<Shown>(DEFAULT_SHOWN);
  const shownRef = useRef<Shown>(shownSources);
  shownRef.current = shownSources;
  const [shownLoaded, setShownLoaded] = useState(false);
  const [overlayResult, setGathered] = useState<Gathered | null>(null);
  const ownsOverlayRoom = () => !!room && roomRef.current === room && roomContext.current === scheduleContext();
  const gathered = ownsOverlayRoom() ? overlayResult : null;
  /** The apps here, as the overlays' own reading found them: the name of the one an event came from, and whether Notes can take notes. */
  const [apps, setApps] = useState<AppHere[] | null>(null);
  /** Where the events others see were made from, which only this device knows (origin.ts). */
  const [origins, setOrigins] = useState<Origins>([]);
  useEffect(() => {
    if (!room) return;
    let alive = true;
    mini.cap<{ value?: unknown }>("storage.kv", "get", { key: ORIGINS_KEY }).then((r) => { if (alive) setOrigins(readOrigins(r?.value)); }, () => { /* the lines are not shown */ });
    return () => { alive = false; };
  }, [room]);
  // Polls and More menu reads share one freshness counter per source.
  const overlayReads = useRef({ board: 0, focus: 0, capital: 0, notes: 0 });
  // The day as a river (Labs): Schedule's own `labsRiver` setting, followed live. Off, the River view is not offered.
  const [river, setRiver] = useState(() => { try { return riverLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  const riverRef = useRef(river);
  // Schedule's other Labs switches (labs.ts), followed live with the River's.
  const [labs, setLabs] = useState(() => { try { return labsOf(mini.settings); } catch { return NO_LABS; } });
  // "My working hours" (Labs, workHours.ts): the person's own, from Schedule's settings, so that another window's change counts here
  // too. Null while the lab is off or none are set: everything then goes by the common hours, as it always did.
  const [hours, setHours] = useState<WorkHours | null>(() => { try { return hoursOf(mini.settings); } catch { return null; } });
  const [hoursOpen, setHoursOpen] = useState(false);
  /** What the last save here changed, for the way back. */
  const [hoursKept, setHoursKept] = useState<{ before: WorkHours | null; after: WorkHours | null } | null>(null);
  /** "To-dos from your notes" (Labs) is on: only then is Notes one of the apps asked, offered and shown. */
  const noteTodosRef = useRef(labs.noteTodos);
  noteTodosRef.current = labs.noteTodos;
  const asked = (s: (typeof OVERLAY_SOURCES)[number]) => shownRef.current[s] && (s !== "notes" || noteTodosRef.current);
  /** Whether the open event shows its line about Board tasks (OnTasks.tsx): then its More menu leaves out "Add to a task…". */
  const [taskLine, setTaskLine] = useState(false);
  const { clock: secondClock, dialog: clockDialog } = useSecondClock(labs.secondClock, now, hour12);
  // Which way the river runs, remembered on this device (a narrow pane always runs down, whatever is chosen).
  const [riverLayout, setRiverLayout] = useState<RiverLayout>("vertical");
  const riverLayoutChosen = useRef(false);
  const [planned, renderPlanned] = useState<Planned | null>(null);
  const latestPlan = useRef<Planned | null>(null);
  const setPlanned = (next: Planned | null) => { latestPlan.current = next; renderPlanned(next); };
  const planning = useRef(new WeakMap<Room, Set<string>>());
  const movingDate = useRef(false), finishing = useRef(false);
  /** Taking back what was ticked off in another app, while that is the last thing that was done here. */
  const dateUndo = useRef<{ until: number; run: () => Promise<void> } | null>(null);
  const askedHour = useRef<(() => void) | null>(null);
  askedHour.current = null;
  useEffect(() => { askedHour.current?.(); });
  const undoing = useRef(new Set<Planned>());
  const [, showUndoState] = useState(0);
  const rs = useCollabRoom<ScheduleEvent, never>(room);
  const ps = useCollabRoom<ScheduleEvent, never>(privateRoom);
  useEffect(() => room?.subscribe("refused", ({ message, words }) => setRefused((was) => ({ message, words: [was?.words, words].filter(Boolean).join("\n\n") }))), [room]);
  const timingWatch = useRef<{ room: Room; liveEpoch: number; review?: TimingReview | undefined; edit?: TimingReview | undefined }>();
  const [, invalidateTiming] = useState(0);
  useLayoutEffect(() => {
    const c = collabApi();
    if (!c || typeof c.scope !== "function" || !room || !projectTimingScope(room.scope)) return;
    const watch: NonNullable<typeof timingWatch.current> = { room, liveEpoch: 0 };
    timingWatch.current = watch;
    const retire = (timing: boolean, edit: boolean) => {
      if ((!timing || !watch.review) && (!edit || !watch.edit)) return;
      if (timing) watch.review = undefined;
      if (edit) watch.edit = undefined;
      invalidateTiming(n => n + 1);
    };
    const offs = [
      room.subscribe("replaced", () => retire(true, true)),
      // A queued edit can be compared after reconnect, but not in a replacement room.
      room.subscribe("status", () => {
        if (room.status !== "live") {
          watch.liveEpoch++;
          retire(true, room.status !== "offline");
        }
      }),
      room.subscribe("access", () => retire(!room.capabilities.canRead, !room.capabilities.canRead || room.readOnly)),
      room.subscribe("change", ({ removed }) => retire(!!watch.review && removed.includes(watch.review.id),
        !!watch.edit && removed.includes(watch.edit.id))),
      // A pending overlay can mask a remote deletion; never trust equality after our queued draft is refused.
      room.subscribe("conflict", ({ id }) => retire(false, watch.edit?.id === id)),
      c.onScope(s => {
        const scope = projectTimingScope(s);
        retire(!!watch.review && scope !== watch.review.scope, !!watch.edit && scope !== watch.edit.scope);
      }),
    ];
    return () => { timingWatch.current = undefined; for (const off of offs) off(); };
  }, [room]);


  // A new scope key is another room: open it again (the old one closes itself). The personal room follows it.
  useEffect(() => {
    const c = collabApi();
    const openRooms = async (scopeKind?: string) => {
      const gen = ++openGen.current;
      const context = scheduleContext();
      roomContext.current = undefined;
      if (!c) { setOpenFailure({ message: "This version of Mini cannot open a shared schedule. Update Mini and try again." }); return; }
      roomRef.current?.close();
      privateRef.current?.close();
      roomRef.current = null;
      privateRef.current = null;
      setRoom(null);
      setPrivateRoom(null);
      setGathered(null);
      setOpen(null);
      setMoving(null);
      setSharing(false);
      setPrinting(false); setCopyingWeek(false);
      setTeamAwayOpen(null);
      setMeetsOpen(null);
      setKeptOpen(false);
      setRepeating(false);
      setWentOpen(false);
      setStepsOpen(false);
      setClashesOpen(false);
      setCatching(false);
      setPlanned(null);
      setOpenFailure(null);
      setPrivateRecovery(null);
      setNotice(null);
      setInfo(null); setAskCover(null);
      setQueuedGridRoom(undefined);
      undos.current.clear();
      showAdded.current = null;
      dateUndo.current = null;
      offerOnly(null);
      setBlocks(null);
      window.clearTimeout(restTimer.current);
      const ctx = mini.context as { account?: string; workspace?: string } | undefined;
      const expectTeam = scopeKind ? scopeKind !== "personal" : isTeamWorkspace(ctx);
      const openPrivate = () => c.room<ScheduleEvent, never>(PRIVATE_ROOM, { scope: "personal", validate: validEvent, notifySetConfirmation: true })
        .then((p) => ({ ok: true as const, room: p }), (e) => ({ ok: false as const, error: e }));
      const privatePromise = expectTeam ? openPrivate() : null;
      try {
        const opened = await c.room<ScheduleEvent, never>(SCHEDULE_ROOM, { validate: validEvent, notifySetConfirmation: true });
        const r = opened.scope.kind === "personal" ? opened : withDaysHere(opened);
        if (gen !== openGen.current || scheduleContext() !== context) {
          r.close();
          if (privatePromise) void privatePromise.then((res) => { if (res.ok) res.room.close(); });
          return;
        }
        roomRef.current = r;
        roomContext.current = context;
        setOpenFailure(null);
        setRoom(r);
        // Mini's own bar already says that this is Personal.
        try { mini.ui.setTitle("Schedule", r.scope.label.project ?? (r.scope.kind === "personal" ? undefined : r.scope.label.workspace)); } catch { /* a host without titles */ }
        // In a personal workspace everything is already only yours: there is nothing to keep apart.
        if (r.scope.kind === "personal") {
          if (privatePromise) void privatePromise.then((res) => { if (res.ok) res.room.close(); });
          return;
        }
        const sameSchedule = () => gen === openGen.current && scheduleContext() === context && roomRef.current === r &&
          r.status !== "closed" && r.status !== "access-removed";
        const settlePrivate = async (reading: ReturnType<typeof openPrivate>) => {
          const res = await reading;
          if (!sameSchedule()) { if (res.ok) res.room.close(); return; }
          if (res.ok) {
            privateRef.current = res.room;
            setPrivateRoom(res.room);
            setPrivateRecovery(null);
            return;
          }
          let retried = false;
          setPrivateRecovery({
            message: `Your Only me events could not be opened: ${explain(res.error)}`,
            retry: () => {
              if (retried || !sameSchedule()) return;
              retried = true;
              setPrivateRecovery("loading");
              void settlePrivate(openPrivate());
            },
          });
        };
        await settlePrivate(privatePromise ?? openPrivate());
      } catch (e) {
        if (privatePromise) void privatePromise.then((res) => { if (res.ok) res.room.close(); });
        if (gen === openGen.current && scheduleContext() === context) setOpenFailure({
          message: explain(e),
          retry: () => {
            if (gen === openGen.current && scheduleContext() === context) void openRooms(scopeKind);
          },
        });
      }
    };
    void openRooms();
    const off = c?.onScope((s) => {
      const r = roomRef.current;
      if (!r || r.status === "closed" || s.key !== r.scope.key || roomContext.current !== scheduleContext()) void openRooms(s.kind);
    });
    return () => { off?.(); openGen.current++; roomRef.current?.close(); roomRef.current = null; privateRef.current?.close(); privateRef.current = null; };
  }, []);

  useEffect(() => {
    try {
      return mini.on("settings", (s) => {
        riverRef.current = riverLab(s);
        setRiver(riverRef.current);
        setLabs(labsOf(s));
        // The same hours stay the same value: what is worked out from them is not done again for another setting.
        const own = hoursOf(s);
        setHours((was) => (sameHours(was, own) ? was : own));
        setHoursKept((k) => (k && !sameHours(k.after, own) ? null : k));
        setRemind(remindersOn(s));
      });
    } catch { return undefined; }
  }, []);
  useEffect(() => { if (!river) { setPlanned(null); setView((v) => (v === "river" ? "day" : v)); } }, [river]);

  useEffect(() => { if (!labs.typeEvent) setOpen((o) => (o?.mode === "line" ? null : o)); }, [labs.typeEvent]);
  useEffect(() => { if (!labs.shareFree) setSharing(false); }, [labs.shareFree]);
  useEffect(() => { if (!labs.workHours) { setHoursOpen(false); setHoursKept(null); } }, [labs.workHours]);
  useEffect(() => { if (!labs.repeatWeek) setRepeating(false); }, [labs.repeatWeek]);
  useEffect(() => { if (!labs.dateTime && !labs.dateDone) setDateMenu(null); }, [labs.dateTime, labs.dateDone]);
  // It is about the week on screen, so it goes with it.
  useEffect(() => { if (!labs.weekWent || view !== "week") setWentOpen(false); }, [labs.weekWent, view]);
  useEffect(() => { if (!labs.everyonesDay) setTogether(false); }, [labs.everyonesDay]);

  // Meeting reminders (opt-in): the `meetingReminders` setting, followed live. The worker arms or removes its one-minute
  // check to match. Nothing is asked while it is off, unless it was on earlier in this session and must now be taken away.
  // The host keeps one check per workspace and runs it with that workspace's context, so the workspace is part of what was
  // synced: a person who switches workspace under the same account gets the check armed there too.
  const [remind, setRemind] = useState(() => { try { return remindersOn(mini.settings); } catch { return false; /* not hosted yet */ } });
  const remindSynced = useRef<string>();
  const selfId = room?.scope.self?.id;
  const scopeKey = room?.scope.key;
  useEffect(() => {
    if (!room || (!remind && remindSynced.current === undefined)) return;
    const key = `${remind}|${selfId ?? ""}|${scopeKey ?? ""}`;
    if (remindSynced.current === key) return;
    remindSynced.current = key;
    try {
      // The worker reads who the person is from storage, so it is saved here first (only while reminders are on) and the action itself takes no input.
      const saveMe = async () => {
        if (!remind || !selfId) return;
        const got = await mini.cap<{ value?: unknown }>("storage.kv", "get", { key: ME_KEY });
        const next = withMe(readMeIds(got?.value), selfId);
        if (next) await mini.cap("storage.kv", "set", { key: ME_KEY, value: next });
      };
      void saveMe()
        .catch(() => { /* not remembered: the check still turns on, it just cannot tell which events are theirs yet */ })
        .then(() => mini.call("schedule.reminder.sync.v1", {}) as Promise<{ problem?: string } | undefined>)
        .then((r) => { if (r?.problem) setNotice(r.problem); })
        .catch(() => { /* the check could not be changed; reminders stay as they were */ });
    } catch { /* not hosted yet */ }
  }, [remind, selfId, scopeKey, !!room]);
  const remindOffer = useRemindOffer(remind, { done: (text) => toast(text), failed: setNotice });

  // Reminders of an event's own (ownRemind.ts): beside the schedule on this device, for this person alone.
  const minds = useMinds(scopeKey ?? null);
  const [usualOpen, setUsualOpen] = useState(false);
  /** What the open form holds for the event it is about to write; null when no form is writing. */
  const mindAsked = useRef<{ remind: string | undefined } | null>(null);
  /** Kept for events that were just written: what the form held, else what the event they come from (`of`, on a day) had. */
  const keepMind = (ids: readonly string[], of?: { id: string; day?: string }) => {
    const asked = mindAsked.current, was = of && minds ? ownOf(minds, of.id, of.day) : undefined;
    if (!asked && !was) return;
    const own = asked ? ownFromText(asked.remind) : was, chosen = ids.filter((id) => own || minds?.own.has(id));
    if (chosen.length) keepOwn(chosen.map((id) => [id, own] as const)).catch((e) => setNotice(explain(e)));
  };
  const setUsual = async (usual: Parameters<typeof keepUsual>[0]) => { await keepUsual(usual); };
  /** The small bell: only for times of its own, and only while they would come. */
  const bellOf = (o: Occurrence): string | null => {
    if (!remind || !minds?.own.size) return null;
    const whole = isWholeDays(o.value), own = ownFor(ownOf(minds, o.eventId, o.repeating ? o.day : undefined), whole);
    return own?.times.length ? `Reminds you ${timesSaid(own.times, whole, hour12)}` : null;
  };
  const usualTimed = minds ? usualTimes(minds).timed : [LEAD_MIN];
  const usualWords = usualTimed.length === 1 && usualTimed[0] ? timesSaid(usualTimed, false, hour12) : null;
  /** What the switch in More turns on, in words: nothing is said of all events where only chosen ones remind. */
  const remindsOf = usualTimed.length > 0 || (minds && usualTimes(minds).whole.length > 0) ? "of my events" : "of events I choose";

  // Who the person is on a shared schedule, kept on this device for the worker (openTime.ts), which is not told: the open times it
  // offers go by the events they are on.
  useEffect(() => {
    const self = room?.scope.self;
    if (!room || !self || room.scope.kind === "personal") return;
    const key = personKey(room.scope.key), person = { id: self.id, name: self.name, ...(rs.readOnly ? { viewer: true as const } : {}) };
    void mini.cap<{ value?: unknown }>("storage.kv", "get", { key })
      .then((got) => {
        const was = readPerson(got?.value);
        return was?.id === person.id && was.name === person.name && was.viewer === person.viewer ? undefined : mini.cap("storage.kv", "set", { key, value: person });
      })
      .catch(() => { /* not remembered: every event here then counts as taking their time */ });
  }, [selfId, scopeKey, rs.readOnly]);
  useLastLive(room && room.scope.kind !== "personal" ? room.scope.key : null, rs.status === "live");

  // "Now" moves: the line, what is live, and what is next are read from it. Paused while hidden.
  useEffect(() => mini.activeInterval(() => setNow(Date.now()), 30_000, { resume: "always" }), []);

  // Which other apps' dates are shown is remembered on this device.
  useEffect(() => {
    let alive = true;
    mini.cap<{ value?: unknown }>("storage.kv", "get", { key: SHOWN_KEY })
      .then((r) => { if (alive) { const parsed = parseShown(r?.value); shownRef.current = parsed; setShownSources(parsed); } })
      .catch(() => { /* nothing remembered, or no storage: the default stands */ })
      .finally(() => { if (alive) setShownLoaded(true); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    let alive = true;
    mini.cap<{ value?: unknown }>("storage.kv", "get", { key: LAYOUT_KEY })
      // A saved starting value must not replace a choice made while it was loading.
      .then((r) => { if (alive && !riverLayoutChosen.current) setRiverLayout(parseLayout(r?.value)); })
      .catch(() => { /* nothing remembered, or no storage: the river runs down */ });
    return () => { alive = false; };
  }, []);
  const chooseRiverLayout = (l: RiverLayout) => {
    riverLayoutChosen.current = true;
    setRiverLayout(l);
    mini.cap("storage.kv", "set", { key: LAYOUT_KEY, value: l }).catch(() => { /* kept for this session only */ });
  };

  // Ask the apps that are shown, each on its own: one that is missing or fails is "unavailable" and nothing else changes.
  // Paused while hidden; turning a source off in More filters locally without refetching other apps.
  useEffect(() => {
    if (!shownLoaded || !room) return;
    let alive = true;
    const currentRoom = () => alive && ownsOverlayRoom();
    const client: OverlayClient = {
      ...overlayClient,
      // The app list can finish after changing scope. Don't dispatch old reads in the new scope. Other parts want the Board's tasks
      // at the same moment (useBoardTasks.ts), so that read is shared with them.
      invoke: (action, input) => currentRoom() ? oneRead<never>(mini, action, input) : Promise.reject(new Error("Schedule scope changed.")),
      installed: async () => {
        const list = await mini.request<unknown>("GET", APPS_PATH);
        if (currentRoom()) setApps(appsHere(list));
        return installedApps(list);
      },
    };
    const ask = () => {
      if (!currentRoom()) return;
      const reads = overlayReads.current;
      for (const s of OVERLAY_SOURCES) reads[s]++;
      const started = { ...reads };
      void gatherOverlays(client, { ...shownRef.current, notes: asked("notes") }).then((g) => {
        if (!currentRoom()) return;
        setGathered((prev) => {
          if (!currentRoom()) return prev;
          const current = OVERLAY_SOURCES.filter((s) => reads[s] === started[s]);
          if (!current.length) return prev;
          const state = { ...(prev?.state ?? g.state) };
          for (const s of current) state[s] = g.state[s] === "missing" || g.state[s] === "access-denied" || asked(s) ? g.state[s] : "off";
          return {
            items: OVERLAY_SOURCES.flatMap((s) =>
              (current.includes(s) ? g.items : prev?.items ?? []).filter((i) => i.source === s)),
            state,
          };
        });
      });
    };
    // Asks at once, then every OVERLAY_REFRESH_MS while shown, and each time it is shown again: what was finished, moved or planned
    // in another app a moment ago should show here now and not at the next refresh.
    const stop = mini.activeInterval(ask, OVERLAY_REFRESH_MS, { immediate: true, resume: "always" });
    return () => { alive = false; stop(); };
  }, [shownLoaded, room]);

  const offered = gathered ? OVERLAY_SOURCES.filter((s) => (s !== "notes" || labs.noteTodos) && gathered.state[s] !== "missing" && gathered.state[s] !== "access-denied") : [];

  const readSource = (s: (typeof OVERLAY_SOURCES)[number], started: number) => {
    const single: Shown = { board: false, focus: false, capital: false, notes: false, [s]: true };
    const current = () => ownsOverlayRoom() && overlayReads.current[s] === started && asked(s);
    void gatherOverlays({
      ...overlayClient,
      invoke: (action, input) => current() ? overlayClient.invoke(action, input) : Promise.reject(new Error("Schedule scope changed.")),
    }, single).then((g) => {
      if (!current()) return;
      if (g.state[s] === "access-denied") {
        // The permission covers every overlay, not just the one whose chip was pressed.
        for (const source of OVERLAY_SOURCES) overlayReads.current[source]++;
        setGathered(g);
        return;
      }
      setGathered((prev) => {
        if (!current()) return prev;
        if (!prev) return g;
        return {
          items: [...prev.items.filter((i) => i.source !== s), ...g.items.filter((i) => i.source === s)],
          state: { ...prev.state, [s]: g.state[s] },
        };
      });
    });
  };

  const reviewedTaskRead = overlayReads.current.board;
  const unavailableTasks = shownSources.board && gathered?.state.board === "unavailable";
  const checkingTasks = shownSources.board && gathered?.state.board === "off";
  const retryTasks = () => {
    if (!unavailableTasks || !ownsOverlayRoom() || !shownRef.current.board || overlayReads.current.board !== reviewedTaskRead) return;
    const started = ++overlayReads.current.board;
    setGathered(prev => ownsOverlayRoom() && prev ? { ...prev, state: { ...prev.state, board: "off" } } : prev);
    readSource("board", started);
  };

  const toggleSource = (s: (typeof OVERLAY_SOURCES)[number]) => {
    if (!ownsOverlayRoom()) return;
    const enabling = !shownSources[s];
    const started = ++overlayReads.current[s];
    const next = { ...shownSources, [s]: enabling };
    shownRef.current = next;
    setShownSources(next);
    mini.cap("storage.kv", "set", { key: SHOWN_KEY, value: next }).catch(() => { /* kept for this session only */ });
    if (!enabling) {
      setGathered((prev) => (ownsOverlayRoom() && prev ? {
        items: prev.items.filter((item) => item.source !== s),
        state: { ...prev.state, [s]: prev.state[s] === "missing" ? "missing" : "off" },
      } : prev));
      return;
    }
    readSource(s, started);
  };

  // To-dos from your notes: asked for as soon as the switch goes on.
  const readNotes = useRef(() => {});
  readNotes.current = () => { if (shownLoaded && gathered && gathered.state.notes !== "missing" && gathered.state.notes !== "access-denied" && asked("notes")) readSource("notes", ++overlayReads.current.notes); };
  const notesWaiting = labs.noteTodos && gathered?.state.notes === "off";
  useEffect(() => { if (notesWaiting) readNotes.current(); }, [notesWaiting]);

  // The person's own labels (labels.ts): the colours of the events, and which of them are shown. What is shown is for now, as a search
  // is: a schedule that opens tomorrow without half of its events would look empty when it is not.
  const labels = useLabels();
  const [chosenLabels, setOnlyLabels] = useState<Only>(SHOW_ALL);
  const onlyLabels = useMemo(() => stillThere(labels.kept, chosenLabels), [labels.kept, chosenLabels]), byLabel = onlyLabels.size > 0;
  const [labelsOpen, setLabelsOpen] = useState(false);
  /** The label chosen in the New event form, before there is an event to have it. */
  const [newLabel, setNewLabel] = useState<{ id: string; label: string | undefined } | null>(null);

  // Another version of the app may have written something this one cannot read: it is left alone, not shown.
  const shared = !!room && room.scope.kind !== "personal";
  const stored = useMemo<Stored[]>(() => {
    const valid = (e: { value: unknown }) => eventProblem(e.value) === null;
    return [
      // What a shared event says it is for is not this person's: only their own events say it (model.ts, `about`).
      ...rs.entries.filter(valid).map((e) => ({ id: e.id, value: shared ? withoutAbout(e.value) : e.value, private: false, readOnly: rs.readOnly })),
      // Older entries may still say live, but Only me items cannot open a shared Creative session.
      ...ps.entries.filter(valid).map((e) => ({
        id: e.id, value: e.value.live ? { ...e.value, live: false } : e.value, private: true, readOnly: ps.readOnly,
      })),
    ];
  }, [shared, rs.entries, rs.readOnly, ps.entries, ps.readOnly]);
  // "thursday afternoon" in the search box asks whether the person is free then (freeAsk.ts). It hides nothing on screen, unless an event is called that.
  const typed = query.trim().toLowerCase(), minuteNow = now - (now % MINUTE);
  const ask = useMemo(() => (typed && readsEnglish(navigator.language) ? readAsk(typed, { now: minuteNow, weekStart }) : null), [typed, minuteNow, weekStart]);
  const q = useMemo(() => (ask && !stored.some((s) => matches(s.value, typed, labels.of(s.id))) ? "" : typed), [ask, stored, typed, labels.of]);
  const oneDay = view === "day" || view === "river";
  // How this person likes the week and the month drawn (viewOptions.ts).
  const looks = useViewOptions();
  const dayLines = useDayLines(room !== null && (looks.lines || printing));
  const lineOf = (day: number, x: { tabIndex?: number; late?: boolean } = {}) => looks.lines && <DayLine key={day} day={day} words={dayLines.lines.get(dayKey(day)) ?? ""} {...x} onKeep={(words) => { dayLines.keep(dayKey(day), words).catch((e) => setNotice(explain(e))); }} />;
  const weeks = useMemo(() => (view === "month" ? monthShown(monthWeeks(anchor, weekStart), anchor, startOfDay(now), looks) : []), [anchor, view, weekStart, looks.weekend, startOfDay(now)]);
  // The days of a year stay the same list while another of them is picked, so what is counted over them is counted once.
  const yearFrom = view === "year" ? startOfYear(anchor) : null, wholeYear = useMemo(() => (yearFrom === null ? null : yearDays(yearFrom)), [yearFrom]);
  const days = useMemo(() => wholeYear ?? (oneDay ? [startOfDay(anchor)] : view === "month" ? weeks.flat() : view === "week" ? weekShown(anchor, weekStart, looks) : weekDays(anchor, weekStart)), [anchor, oneDay, view, weeks, weekStart, wholeYear, looks.weekend, looks.few]);
  const firstDay = days[0];
  if (firstDay === undefined) throw new Error("The schedule has no days to show.");
  const portfolioWeekStart = view === "week" && room && ownsOverlayRoom() && room.scope.kind !== "personal" &&
    room.status !== "closed" && room.status !== "access-removed" && mini.context?.account && mini.context?.org
    ? dayKey(startOfWeek(firstDay, weekStart)) : null;
  const portfolioRoomContext = roomContext.current;
  const portfolioScope = useMemo<PortfolioWeekScope | null>(() => room && portfolioWeekStart
    ? { weekStart: portfolioWeekStart, days: weekDays(firstDay, weekStart).map(dayKey) } : null, [room, portfolioWeekStart, portfolioRoomContext, room?.scope.self?.id]);
  const portfolio = usePortfolioWeek(portfolioScope, () => ownsOverlayRoom() &&
    room?.status !== "closed" && room?.status !== "access-removed");
  const occurrences = useMemo(() => expandEvents(stored, { start: firstDay, end: addDays(days[days.length - 1], 1) }), [stored, days]);
  // Events in projects (Labs, ProjectLine.tsx): while only the project's events are drawn, nothing else is.
  const project = useProjectOnly(), only = project.only;
  const projectHas = project.has;
  const drawn = useMemo(() => (only ? occurrences.filter(projectHas) : occurrences), [occurrences, only, projectHas]);
  const labelled = useMemo(() => (byLabel ? drawn.filter((o) => passes(labels.kept, onlyLabels, o.eventId)) : drawn), [drawn, labels.kept, onlyLabels, byLabel]);
  const shown = useMemo(() => (q ? labelled.filter((o) => matches(o.value, q, labels.of(o.eventId))) : labelled), [labelled, q, labels.of]);
  /** The same choice for days that are not on screen: what is printed, and what the hidden weekend holds. */
  const choice = useMemo(() => (q || only || byLabel ? (o: Occurrence) => (!only || projectHas(o)) && (!byLabel || passes(labels.kept, onlyLabels, o.eventId)) && (!q || matches(o.value, q, labels.of(o.eventId))) : undefined), [q, only, projectHas, byLabel, labels.kept, onlyLabels, labels.of]);
  const atWeekend = useMemo(() => {
    if (looks.weekend || (view !== "month" && (view !== "week" || looks.few))) return 0;
    const all = view === "month" ? monthWeeks(anchor, weekStart).flat().filter((d) => startOfMonth(d) === startOfMonth(anchor)) : weekDays(anchor, weekStart);
    return hiddenEvents(stored, daysHidden(all, days), days, choice ?? (() => true)).length;
  }, [stored, days, looks.weekend, looks.few, view, anchor, weekStart, choice]);
  const printKeep = choice;
  // A search is not only for the days on screen: what matches at other times is one press away (elsewhere.ts).
  const searchDay = startOfDay(now);
  const elsewhereFound = useMemo(() => (q && view !== "river" ? foundElsewhere(only ? stored.filter((s) => projectHas({ eventId: s.id, private: s.private })) : stored, occurrences, (e, id) => matches(e, q, labels.of(id)), searchDay) : []), [stored, occurrences, q, view, searchDay, only, projectHas, labels.of]);
  const agendaRoot = useRef<HTMLElement>(null);
  /** An event just made on a day that is on screen. Its hour may be above or below what shows: once it is drawn, the hours move just
   *  as far as it takes to see it. */
  const landing = useRef<{ eventId: string; day: string; until: number } | null>(null);
  useLayoutEffect(() => {
    const to = landing.current;
    if (!to) return;
    const card = [...(page.current?.querySelectorAll<HTMLElement>(`[data-day="${to.day}"] button[data-event]`) ?? [])].find((c) => c.dataset.event === to.eventId);
    if (card || Date.now() > to.until) landing.current = null;
    card?.scrollIntoView?.({ block: "nearest" });
  });
  const goingTo = useRef<Pick<Occurrence, "eventId" | "day"> | null>(null);
  const [going, setGoing] = useState(0);
  // The Agenda of the week that is going on opens at today, not at what was on Monday; the days before are above it. Once for each
  // time it is opened: an event that changes, or a search, does not move what somebody reads.
  const agendaAt = view === "agenda" && stored.length > 0 && startOfWeek(now, weekStart) === firstDay ? firstDay : null, atToday = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (agendaAt === atToday.current) return;
    atToday.current = agendaAt;
    const list = agendaRoot.current, today = dayKey(now);
    if (agendaAt === null || !list || goingTo.current) return;
    const day = [...list.querySelectorAll<HTMLElement>(".agenda-day")].find((d) => (d.dataset.day ?? "") >= today)?.getBoundingClientRect(), box = list.getBoundingClientRect();
    // A pane that shows all of today already stays at the start of the week.
    if (day && day.bottom > box.bottom) list.scrollTop += day.top - box.top;
  });
  useLayoutEffect(() => {
    const to = goingTo.current;
    if (!to) return;
    goingTo.current = null;
    // Focus also brings the event into sight, whatever its hour, and its ring says which one it is.
    const cards = page.current?.querySelectorAll<HTMLElement>(`[data-day="${to.day}"] button[data-event]`);
    [...(cards ?? [])].find((c) => c.dataset.event === to.eventId)?.focus(BY_KEY);
  }, [anchor, going]);
  // "Dates from your apps" (Labs): what the apps the person picked have on these days (appDates.ts).
  // The dates of the team's own apps stand here for everyone once somebody puts them here; that needs no switch.
  const appDates = useAppDates({ place: room, own: labs.appDates, room });
  const teamDates = appDates.team, offersTeamDates = teamDates.apps.length > 0 && (teamDates.canChange || teamDates.on.size > 0 || teamDates.failed);
  useEffect(() => { if (!labs.appDates && !offersTeamDates) setPickingApps(false); }, [labs.appDates, offersTeamDates]);
  const overlays = useMemo<OverlayItem[]>(
    () => only || byLabel ? [] : [...withoutPutHere(gathered?.items ?? [], stored).filter((i) => i.source !== "app" && shownSources[i.source] && (i.source !== "notes" || labs.noteTodos)), ...appDates.items].filter((i) => !q || i.title.toLowerCase().includes(q)),
    [gathered, stored, shownSources, labs.noteTodos, appDates.items, q, only, byLabel],
  );
  const todayStart = startOfDay(now);
  const todayOccurrences = useMemo(
    () => (view === "river" ? expandEvents(stored, { start: todayStart, end: addDays(todayStart, 1) }).filter((o) => !only || projectHas(o)) : []),
    [view, stored, todayStart, only, projectHas],
  );
  // A whole day neither starts in a few minutes nor is on in a way to join: it stands in the All day row.
  const next = useMemo(() => upNext(expandEvents(stored, { start: now, end: addDays(startOfDay(now), NEXT_DAYS) }).filter((o) => !isWholeDays(o.value)), now, 3), [stored, now]);
  // Gravity (labs, gravitySoon.ts): tell the shell which pages the events on now or soon point to, so tabs that sank and are
  // linked from them can be offered back, on the person's press.
  useGravitySoon(stored, now);
  const tasks = useMemo<RiverTask[]>(
    () => (view === "river" && shownSources.board ? riverTasks(gathered?.items ?? [], firstDay) : []),
    [view, shownSources.board, gathered, days],
  );
  const known = useMemo(() => {
    const people = new Map<string, Person>();
    for (const p of rs.peers) people.set(p.id, { id: p.id, name: p.name });
    for (const e of stored) for (const p of [e.value.host, ...e.value.attendees]) if (!people.has(p.id)) people.set(p.id, p);
    return [...people.values()];
  }, [rs.peers, stored]);
  // An event that is only looked at asks for nobody: its people are asked about once their field is there to fill in.
  const [naming, setNaming] = useState(false);
  // While an event is written, the names on it may be anybody in the team, also somebody who has never opened the schedule.
  const team = useTeammates(!!room && room.scope.kind !== "personal" && (open?.mode === "new" || (open?.mode === "edit" && naming)));
  const nameable = useMemo(() => withTeam(known, team), [known, team]);

  // Ask which time suits (whichTime.ts): what is offered and answered before there is an event, in a room beside the shared schedule.
  const which = useWhichTime({ room, read: rs.status !== "loading", stored, known, now, owns: ownsOverlayRoom });
  const marks = useMemo(() => (only || byLabel ? [] : marksOf(which.open, !which.readOnly)).filter((m) => !q || m.title.toLowerCase().includes(q)), [which.open, which.readOnly, q, only, byLabel]);
  // Motion (docs/design/design-system/motion.md): another view settles in the place of the last one. The grids settle another week
  // or month by themselves, under heads and hours that stay; the river does it here. In the Agenda an event goes where its new
  // time puts it, and a day that got its first event, or lost its last, comes and goes with it.
  const viewRoot = useRef<HTMLDivElement & HTMLElement>(null);
  const surface = view === "week" || view === "day" ? "grid" : view === "river" ? `river/${firstDay}/${riverLayout}` : view;
  useSettle(viewRoot, surface, SETTLE_SM);
  useSettle(agendaRoot, surface, SETTLE_SM);
  useListMotion(agendaRoot, view === "agenda" ? [...shown, ...overlays, ...marks].map((x) => x.id) : [],
    { view: `${surface}/${firstDay}/${q}/${only}`, layout: placeSig(shown) });

  // Who is coming (replies.ts): a room beside the shared schedule. An event missing from a schedule that was fully read is gone.
  const replies = useReplies({ room, stored, known, gone: room && rs.status === "live" ? (id) => room.get(id) === undefined : null, owns: ownsOverlayRoom, carried: which.carried });
  const whoOf = (o: Occurrence) => replies.turnout(askedOf(o));
  // How long the way to each event takes (travel.ts): this person's own, kept on this device. An event they said they can't come to has none.
  const travel = useTravel(room !== null);
  const travelOf = (o: Occurrence): Way | null => { const way = wayFor(travel.ways, o); return way && whoOf(o)?.mine?.answer !== "no" ? way : null; };
  const goer: Person = { id: room?.scope.self?.id ?? "me", name: room?.scope.self?.name ?? "You" };
  /** The person's own events around a stretch of time, for what the way to them takes of it. */
  const goesTo = (range: Span): Occurrence[] => expandEvents(stored, { start: range.start - WAY_MOST * MINUTE, end: range.end + WAY_MOST * MINUTE })
    .filter((o) => (room?.scope.kind === "personal" || o.private || takesTimeOf(o, goer, goer)) && !isWholeDays(o.value) && whoOf(o)?.mine?.answer !== "no");
  const legsIn = (range: Span): Leg[] => (travel.ways.size === 0 ? [] : goesTo(range).flatMap((o) => legsOf(o, travelOf(o))));
  const usedBefore = useMemo(() => (open?.mode === "new" || open?.mode === "edit" ? usedPlaces(stored, (id) => travel.ways.get(id)) : []), [stored, travel.ways, open?.mode]);
  // What to talk about (talk.ts): another room beside it, with an agenda for each time of each shared event.
  const talk = useTalk({ room, read: rs.status === "live" || rs.status === "offline", stored, known, now, owns: ownsOverlayRoom, shown: !!open || stepsOpen || catching || labs.getReady || isBeside(mini.view) });
  const share = useSharePoint(talk, room !== null);
  /** When this person last closed "Catch up on meetings" (Labs), for this schedule. */
  const [seen, setSeen] = useState<number | null>(null);
  const seenKey = labs.catchUp && room ? caughtKey(room.scope.key) : null;
  useEffect(() => {
    setSeen(null);
    if (!seenKey) return;
    let alive = true;
    mini.cap<{ value?: unknown }>("storage.kv", "get", { key: seenKey }).then((r) => { if (alive) setSeen(readSeen(r?.value, Date.now())); }, () => { /* nothing is called new then */ });
    return () => { alive = false; };
  }, [seenKey]);
  // What this person wants to have ready for an event (bring.ts, Labs): kept on this device beside the schedule on screen.
  const bring = useBring(labs.bring && room ? room.scope.key : null);
  const talkOf = (o: Occurrence) => { const on = askedOf(o); return on.private ? 0 : talk.open(on.eventId, on.day); };
  // Take turns (turns.ts): who leads each time of a repeating one, kept in that same room.
  const turns = useTurns({ talk, now, pending: (id) => !!room?.get(id)?.pending });
  const leadsOf = (o: Occurrence) => { const on = askedOf(o); return !on.private && turns.mine(on.eventId, on.day); };
  // With an event open its own dialog says it; otherwise the page does, until it is closed.
  useEffect(() => { if (turns.lost && open?.mode !== "edit") { setInfo(LOST); turns.forget(); } }, [turns.lost, open?.mode]);
  // Share when I'm busy (busy.ts): the times of the Only me events beside this schedule, once this person turns it on here.
  const busy = useBusy({ room, onlyMe: privateRoom, changed: ps.entries, known, now, owns: ownsOverlayRoom });
  // Days away (away.ts): what people said of their own days, in a room of its own.
  const teamAway = useAway({ room, known, team: turns.team, now, owns: ownsOverlayRoom });
  // Time kept free of meetings (kept.ts): what the team agreed on, in a room of its own.
  const kept = useKept({ room, known, owns: ownsOverlayRoom, onLost: setNotice });
  // Open hours (openHours.ts): times people offer the others. A taken one is an event of the shared schedule like any other.
  const meets = useOpenHours({ room, readOnly: rs.readOnly, onlyMe: privateRoom, changed: ps.entries, stored, shared: busy.shared, away: teamAway.all, kept: kept.times, known, team: turns.team, now, owns: ownsOverlayRoom, onLost: setNotice });

  // "Type an event" (Labs) matches a "with" to these. The person themselves hosts what they make, so they are not among them.
  const otherNames = useMemo(() => known.filter((p) => p.id !== selfId).map((p) => p.name), [known, selfId]);

  // "Fit my tasks" (Labs, useFitTasks.ts): tasks of the Board go into the open time of the week, written where the River's planned blocks go.
  const width = useFrameWidth();
  const fitWeek = useMemo<Span>(() => { const w = weekDays(anchor, weekStart); return { start: w[0] ?? anchor, end: addDays(w[6] ?? anchor, 1) }; }, [anchor, weekStart]);
  const fitWhere = room ? planTarget({ hasPrivate: privateRoom !== null, privateReadOnly: ps.readOnly, scopeKind: room.scope.kind, roomReadOnly: rs.readOnly }) : null;
  const alsoTaken = useRef<readonly Span[]>([]);
  const todosShown = useMemo(() => (labs.noteTodos && gathered?.state.notes === "ok" ? itemTasks(gathered.items) : null), [labs.noteTodos, gathered]);
  const fitWritten = useRef<(written: Written[], said: string) => void>(() => {});
  const fit = useFitTasks({
    on: labs.fitTasks, place: room && ownsOverlayRoom() ? room.scope.key : null, stored, allMine: room?.scope.kind === "personal", now, hour12,
    me: { id: room?.scope.self?.id ?? "me", name: room?.scope.self?.name ?? "You" }, turnout: replies.turnout,
    ready: rs.status !== "loading" && (privateRoom === null ? privateRecovery !== "loading" : ps.status !== "loading"), canWrite: fitWhere !== null,
    othersSeeBusy: fitWhere === "private" && busy.on && !busy.readOnly,
    week: fitWeek, drawn: { start: firstDay, end: addDays(days[days.length - 1] ?? firstDay, 1) },
    hours: hours ?? undefined,
    alsoTaken: () => alsoTaken.current,
    roomNow: () => (ownsOverlayRoom() ? fitWhere === "private" ? privateRef.current : fitWhere === "room" ? roomRef.current : null : null),
    onShowDay: (day, ask) => { setAnchor(day); if (ask) setView(ask === "week" && window.innerWidth >= 640 ? "week" : "day"); },
    onCannot: setNotice, todosShown,
    onWritten: (written, said) => fitWritten.current(written, said),
  });
  // Time still to come for a task that is done, or that somebody else has now (spent.ts).
  const onGrid = view === "week" || view === "day";
  const spent = useSpent({
    place: room && ownsOverlayRoom() && rs.status !== "loading" && (privateRoom === null ? privateRecovery !== "loading" : ps.status !== "loading") ? room.scope.key : null,
    stored, allMine: room?.scope.kind === "personal", now, drawn: { start: firstDay, end: onGrid ? addDays(days[days.length - 1] ?? firstDay, 1) : firstDay },
    open: open?.mode === "edit" ? open.reviewed.value : undefined, board: labs.fitTasks ? fit : null,
    roomNow: () => (ownsOverlayRoom() ? fitWhere === "private" ? privateRef.current : fitWhere === "room" ? roomRef.current : null : null),
    onCannot: setNotice, onFreed: (written, said) => fitWritten.current(written, said),
  });
  // A meeting that landed on time set aside (landedOn.ts): said once the events and the answers to them have been read.
  const landedMoved = useRef<(undo: Undoable<Room>[], said: string) => void>(() => {});
  const landed = useLanded({
    place: room && ownsOverlayRoom() && rs.status !== "loading" && replies.state !== "opening" && (privateRoom === null ? privateRecovery !== "loading" : ps.status !== "loading") ? room.scope.key : null,
    stored, rows: { own: ps.entries, shared: rs.entries }, allMine: room?.scope.kind === "personal", now, hour12, week: fitWeek,
    me: { id: room?.scope.self?.id ?? "me", name: room?.scope.self?.name ?? "You" },
    declined: (o) => whoOf(o)?.mine?.answer === "no", board: labs.fitTasks ? fit : spent.board, hours: hours ?? undefined,
    roomNow: (own) => (ownsOverlayRoom() ? own ? privateRef.current : roomRef.current : null),
    onCannot: setNotice, onMoved: (undo, said) => landedMoved.current(undo, said),
  });
  // "Days away" (Labs, daysAway.ts): what falls inside whole days the person marked.
  const daysAway = useDaysAway({
    place: labs.away && room && ownsOverlayRoom() ? room.scope.key : null, stored, allMine: room?.scope.kind === "personal", now, hour12, hours: hours ?? undefined, replies,
    ready: rs.status !== "loading" && replies.state !== "opening" && (privateRoom === null ? privateRecovery !== "loading" : ps.status !== "loading"),
    me: { id: room?.scope.self?.id ?? "me", name: room?.scope.self?.name ?? "You" }, opened: open?.mode === "edit" ? open.reviewed.id : null,
    roomNow: (own) => (ownsOverlayRoom() ? own ? privateRef.current : roomRef.current : null),
  });
  // Only where the week is drawn and a block can stay on this device.
  const fitShown = labs.fitTasks && fitWhere !== null && (view === "week" || view === "day");
  const fitNarrow = width <= PANEL_NARROW;

  // Your events from other workspaces (Labs, otherPlaces.ts): the shell tells them, and they are only ever drawn, never in `stored`.
  const [looking, setLooking] = useState<Span | null>(null);
  const others = useOtherPlaces({
    schedule: room && ownsOverlayRoom() ? room.scope.key : null, first: view === "year" ? startOfMonth(anchor) : firstDay, last: view === "year" ? addMonths(anchor, 1) : days[days.length - 1] ?? firstDay,
    ahead: sharing ? { start: todayStart, end: addDays(todayStart, 16) } : fit.open ? { start: todayStart, end: addDays(todayStart, 42) } : looking ?? (ask && daysOfAsk(ask)),
  });
  // Tasks are placed at most this far ahead.
  alsoTaken.current = [...others.shown, ...legsIn({ start: todayStart, end: addDays(Math.max(todayStart, firstDay), FIT_DAYS) })];
  const drawnDays: Span = { start: firstDay, end: addDays(days[days.length - 1] ?? firstDay, 1) };
  const keptShown = useMemo(() => keptSpans(kept.times, drawnDays), [kept.times, drawnDays.start, drawnDays.end]);
  const awayHere = awayIn(others.shown, drawnDays), away = only || byLabel ? [] : q ? awayHere.filter((i) => awayMatches(i, q)) : awayHere;
  const [awayAt, setAwayAt] = useState<{ key: string; x: number; y: number } | null>(null);
  const awayOpen = awayAt && away.find((i) => i.key === awayAt.key);
  const openAway = (i: AwayItem, at: { x: number; y: number }) => setAwayAt({ key: i.key, ...at });
  const clashAt = useRef(-1);
  // "Move the rest of the day" (Labs, useRestOfDay.ts): written where Fit my tasks writes, around what is on in the other workspaces too.
  const rest = useRestOfDay({
    on: labs.restOfDay, place: room && ownsOverlayRoom() ? room.scope.key : null, stored, allMine: room?.scope.kind === "personal", now, hour12,
    me: { id: room?.scope.self?.id ?? "me", name: room?.scope.self?.name ?? "You" }, turnout: replies.turnout, away: travel.ways.size === 0 ? others.shown : [...others.shown, ...legsIn({ start: todayStart, end: addDays(todayStart, FIT_DAYS) })], hours: hours ?? undefined,
    ready: !!room && rs.status !== "loading" && (room.scope.kind === "personal" || (privateRoom ? ps.status !== "loading" : privateRecovery !== null && privateRecovery !== "loading")),
    canWrite: fitWhere !== null, focusHere: !!apps?.some((x) => x.id === FOCUS_APP && x.enabled),
    roomNow: () => (ownsOverlayRoom() ? fitWhere === "private" ? privateRef.current : fitWhere === "room" ? roomRef.current : null : null),
    onShow: () => { if (fit.open) fit.setOpen(false); setBlocks(null); setTogether(false); setAnchor(startOfDay(Date.now())); setView((v) => (v === "week" ? v : "day")); },
    onCannot: setNotice,
    onWritten: (written, said) => fitWritten.current(written, said),
  });
  const restCan = labs.restOfDay && fitWhere !== null;
  const restShown = restCan && (view === "week" || view === "day") && days.includes(todayStart);
  const restOpen = restShown && rest.open;
  // Elsewhere there is nothing to see it in: the panel goes, and with it what was only looked at.
  useEffect(() => { if (rest.open && !restShown) rest.close(); }, [rest.open, restShown]);
  useEffect(() => { if (fit.open && rest.open) rest.close(); }, [fit.open]);
  // What does not fit today looks for a time in the weeks ahead.
  useEffect(() => { setLooking(rest.open ? { start: todayStart, end: addDays(todayStart, 42) } : null); }, [rest.open]);
  const closeRest = () => { rest.close(); requestAnimationFrame(() => (document.querySelector<HTMLElement>(".schedule-app .rest-line button") ?? moreWrap.current?.querySelector("button"))?.focus({ preventScroll: true })); };
  // "Plans that move with the day" (Labs, usePlansMove.ts): in the last working hour, what did not happen today. Running late is the lab above.
  const plansOn = labs.plansMove && fitWhere !== null;
  const plansBoard = useBoardTasks(plansOn && !labs.fitTasks && room && ownsOverlayRoom() ? room.scope.key : null);
  const notComing = useCallback((o: Occurrence) => isOut(replies.turnout(askedOf(o))), [replies.turnout]);
  const plans = usePlansMove({
    on: plansOn, place: room && ownsOverlayRoom() ? room.scope.key : null, stored, allMine: room?.scope.kind === "personal", now, hour12, hours: hours ?? undefined,
    ready: rs.status !== "loading" && (privateRoom === null ? privateRecovery !== "loading" : ps.status !== "loading") && (labs.fitTasks || plansBoard.state !== "loading"),
    tasks: labs.fitTasks ? fit.tasks : plansBoard.tasks, alsoTaken: alsoTaken.current, out: notComing,
    shown: view === "week" || view === "day", today: (view === "week" || view === "day") && days.includes(todayStart),
    me: { id: room?.scope.self?.id ?? "me", name: room?.scope.self?.name ?? "You" },
    roomNow: () => (ownsOverlayRoom() ? fitWhere === "private" ? privateRef.current : fitWhere === "room" ? roomRef.current : null : null),
    onShowDay: setAnchor, onWritten: (written, said) => fitWritten.current(written, said),
  });
  /** The window whose menu marked its days a moment ago. */
  const tickedIn = useRef<Open | null>(null);
  const closeFit = () => { fit.setOpen(false); requestAnimationFrame(() => (document.querySelector<HTMLElement>(".schedule-app .fit-line button") ?? moreWrap.current?.querySelector("button"))?.focus({ preventScroll: true })); };

  // "Join meeting" (joinAction.ts): cleared on every render and set again only once there is a room (below), so a render
  // without one, or after a change of scope, never leaves a closure over the old events for the action to use.
  const joiner = useRef<((id: string | undefined) => Promise<JoinAnswer>) | null>(null);
  joiner.current = null;
  useEffect(() => {
    bindJoiner((id) => (joiner.current ? joiner.current(id) : Promise.resolve(null)));
    return () => bindJoiner(null);
  }, []);
  // The Notes button on the reminder card (aroundPress.ts): bound the same way.
  const noter = useRef<Noter | null>(null);
  noter.current = null;
  useEffect(() => {
    bindNoter((press) => (noter.current ? noter.current(press) : Promise.resolve(null)));
    return () => bindNoter(null);
  }, []);
  // The button for what was wanted ready, on the same card (readyPress.ts, Labs).
  const opener = useRef<Opener | null>(null);
  opener.current = null;
  useEffect(() => {
    bindOpener((press) => (opener.current ? opener.current(press) : Promise.resolve(null)));
    return () => bindOpener(null);
  }, []);
  // "Start focus" for a block of a day plan, on the same card (focusCard.ts).
  const starter = useRef<Starter | null>(null);
  starter.current = null;
  useEffect(() => {
    bindStarter((press) => (starter.current ? starter.current(press) : Promise.resolve(null)));
    return () => bindStarter(null);
  }, []);
  // Header shortcuts (keys.ts): read through a ref so the listener stays put while the handler sees this render's state.
  const [pickAct, setPickAct] = useState<PickAct | null>(null);
  const onShortcut = useRef<((s: Shortcut) => void) | null>(null);
  useEffect(() => {
    const listen = (e: KeyboardEvent) => {
      const s = shortcutFor(e);
      if (!s || !onShortcut.current || (s === "undo" && !undos.current.fresh(Date.now()) && !(dateUndo.current && dateUndo.current.until > Date.now()))) return;
      e.preventDefault();
      onShortcut.current(s);
    };
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  }, []);

  // The Undo on the message after a delete or a move comes back from the shell as `command toast.action`.
  undoLast.current = null;
  useEffect(() => {
    let off: (() => void) | undefined;
    try {
      off = mini.on("command", ({ name, args }) => {
        const action = name === "toast.action" ? (args as { action?: unknown } | undefined)?.action : undefined;
        if (action === UNDO && undoIs("screen")) undoLast.current?.();
        else if (action === SHOW) showAdded.current?.();
        else if (action === TAKE_BACK) importBack.current?.();
      });
    } catch { /* not hosted yet */ }
    return () => { off?.(); window.clearTimeout(restTimer.current); };
  }, []);

  // "Add an event" from Chat (askedEvent.ts): bound the same way, and only once the room it would write to has been read.
  const creator = useRef<((input: unknown) => Promise<CreateAnswer | null>) | null>(null);
  creator.current = null;
  useEffect(() => {
    bindCreator((input) => (creator.current ? creator.current(input) : Promise.resolve(null)));
    return () => bindCreator(null);
  }, []);
  // Calendar files the person brought into Mini and chose Schedule for: the same review as "Import a calendar file".
  const [brought, setBrought] = useState<BroughtFile[] | null>(null);
  const takeBrought = useRef<(files: BroughtFile[]) => unknown>(() => false);
  takeBrought.current = () => false;
  useEffect(() => onBroughtFiles(mini, (files) => takeBrought.current(files)), []);
  // An app, or the person, takes back the event just added (askedEvent.ts): bound the same way.
  const undoer = useRef<((input: unknown, app: string | null | undefined) => Promise<UndoAnswer | null>) | null>(null);
  undoer.current = null;
  useEffect(() => {
    bindUndoer((input, app) => (undoer.current ? undoer.current(input, app) : Promise.resolve(null)));
    return () => bindUndoer(null);
  }, []);
  // Moving one of the person's own events or taking it off, asked from outside this screen (askedChange.ts): bound the same way.
  const changer = useRef<Changer | null>(null);
  changer.current = null;
  useEffect(() => {
    bindChanger({
      change: (input, app, person) => changer.current?.change(input, app, person) ?? Promise.resolve(null),
      remove: (input, app) => changer.current?.remove(input, app) ?? Promise.resolve(null),
    });
    return () => bindChanger(null);
  }, []);
  // Board frees the time of a task that is done, and has it put back (freeForApp.ts): bound the same way.
  const freer = useRef<Freer | null>(null);
  freer.current = null;
  useEffect(() => {
    bindFreer(() => freer.current?.() ?? null);
    return () => bindFreer(null);
  }, []);

  // The Agent's plan for a day (daySave.ts): bound the same way.
  const saver = useRef<((input: unknown) => Promise<SaveAnswer | null>) | null>(null);
  saver.current = null;
  useEffect(() => {
    bindSaver((input) => (saver.current ? saver.current(input) : Promise.resolve(null)));
    return () => bindSaver(null);
  }, []);

  // Plan a live session (Creative's Labs "Live sessions from the Schedule"): Creative opens Schedule with what to plan, and
  // the New event form opens with Live in Mini on, once the shared schedule is open. Nothing is saved until Save.
  const [livePlan, setLivePlan] = useState<LivePlan | null>(null);
  useEffect(() => { try { return mini.onViewParams((p) => { const plan = readLivePlan(p); if (plan) setLivePlan(plan); }); } catch { return undefined; } }, []);
  useEffect(() => {
    if (!livePlan || !room || rs.status === "loading" || open) return;
    setLivePlan(null);
    if (rs.readOnly) { setNotice("Your role cannot add events to this schedule, so the live session was not planned."); return; }
    setOpen({ mode: "new", id: crypto.randomUUID(), draft: liveDraft(livePlan, now) });
  }, [livePlan, room, rs.status, rs.readOnly, open]);
  // One event, from Mini's launcher (openAt.ts): its day comes into view and its details open, once the schedule is read.
  // From a project of the sidebar it comes without a day (projectEvents.ts): it opens at its next time.
  const [eventAt, setEventAt] = useState<((EventAt | EventNext) & { restored: boolean }) | null>(null);
  const canAddToProject = useCanAddToProject();
  const openFound = useRef<(o: Occurrence) => void>(() => {});
  /** What that app would like talked about there (`talk`), until the event's dialog has it in its field. */
  const [talkStart, setTalkStart] = useState<{ event: string; day: string; text: string } | null>(null);
  useEffect(() => { try { return mini.onViewParams((p, h) => { const at = h.resume ? null : readEventNext(p) ?? readEventAt(p); if (at) setEventAt({ ...at, restored: h.initial }); }); } catch { return undefined; } }, []);
  useEffect(() => {
    if (!eventAt || !room || rs.status === "loading") return;
    const found = !("day" in eventAt) ? occurrenceNext(stored, eventAt, Date.now()) : occurrenceAt(stored, eventAt);
    const words = "talk" in eventAt ? eventAt.talk : undefined;
    const toTalk = () => setTalkStart(words && found?.occurrence && !found.occurrence.private ? { event: found.occurrence.eventId, day: found.occurrence.day, text: words } : null);
    // That very time of the event is open already: only the words are new.
    if (words && open?.mode === "edit" && found?.occurrence && !open.reviewed.private && open.reviewed.id === found.occurrence.eventId && open.day === found.occurrence.day) { setEventAt(null); toTalk(); return; }
    // What is being written in an open dialog stays: the event opens when that is closed.
    if (open) return;
    // It can be one of the Only me events, which are read a moment later.
    if (!found?.occurrence && privateRoom && ps.status === "loading") return;
    if (!found?.occurrence && !("day" in eventAt) && room.scope.kind !== "personal" && !privateRoom && (privateRecovery === null || privateRecovery === "loading")) return;
    setEventAt(null);
    toTalk();
    if (found?.occurrence) { setAnchor(found.dayStart); openFound.current(found.occurrence); }
    // What the view was opened with may be a restored view's old question: nothing is said about an event gone long ago.
    else if (!("day" in eventAt)) setNotice(rs.status === "offline" ? SHARED_EVENT_WORDS.offline : SHARED_EVENT_WORDS.gone);
    else if (!eventAt.restored) setNotice("That event is no longer on that day. It was moved or deleted.");
  }, [eventAt, room, rs.status, open, stored, privateRoom, ps.status, privateRecovery]);

  // The open event as one of the team's shared items (sharedEvent.ts): only one that is on the shared schedule, by its title there.
  const openShared = shared && open?.mode === "edit" && !open.reviewed.private && ownsOverlayRoom() ? stored.find((s) => !s.private && s.id === open.reviewed.id) : undefined;
  const onlyMine = (s: Stored) => s.private || room?.scope.kind === "personal";
  const openOne = open?.mode === "edit" && ownsOverlayRoom() ? stored.find((s) => s.id === open.reviewed.id && s.private === open.reviewed.private) : undefined;
  useLinkableEvent(openOne ? { key: eventLinkKey({ id: openOne.id, private: onlyMine(openOne) }), title: openOne.value.title } : null);
  useSharedEvent(openShared ? { key: openShared.id, title: openShared.value.title } : meets.item(meetsOpen), {
    ready: !!room && rs.status !== "loading", waits: (key) => mineId(key) !== null && room?.scope.kind !== "personal" && !(privateRoom ? ps.status !== "loading" : privateRecovery !== null && privateRecovery !== "loading"), busy: !!open || !!moving || sharing || !!teamAwayOpen || !!meetsOpen || keptOpen,
    onWait: (key) => {
      const title = shared && stored.find((s) => !s.private && s.id === key)?.value.title;
      if (!title) return;
      const said = SHARED_EVENT_WORDS.waits(title);
      if (typeof mini.ui.toast === "function") mini.ui.toast(said); else setSpoken(said);
    },
    onOpen: (asked) => {
      const ownId = mineId(asked), mine = ownId ? stored.find((s) => s.id === ownId && onlyMine(s)) : undefined;
      // Everyone may see it since the link was made: it is the same event, on the shared schedule now.
      const everyones = !!ownId && !mine && shared && stored.some((s) => !s.private && s.id === ownId), key = everyones ? ownId : asked;
      if (ownId && !everyones) {
        // One of this person's own, from an item it is linked to in another app.
        const day = mine && dayToOpen(mine.value, Date.now()), at = mine && day ? occurrenceAt([mine], { eventId: ownId, day }) : null;
        if (!at?.occurrence) { setNotice(SHARED_EVENT_WORDS.ownGone); return; }
        setAnchor(at.dayStart);
        openFound.current(at.occurrence);
        return;
      }
      if (!shared) { setNotice(SHARED_EVENT_WORDS.noTeam); return; }
      const offered = hoursKey(key);
      if (offered) { setMeetsOpen(offered); return; }
      // Looked up on the shared schedule alone: a key somebody sent never opens an event that is only this person's.
      const found = stored.find((s) => !s.private && s.id === key), day = found && dayToOpen(found.value, Date.now());
      const at = found && day ? occurrenceAt([found], { eventId: key, day }) : null;
      if (!at?.occurrence) { setNotice(rs.status === "offline" ? SHARED_EVENT_WORDS.offline : SHARED_EVENT_WORDS.gone); return; }
      setAnchor(at.dayStart);
      openFound.current(at.occurrence);
    },
  });

  // An Agent beside the schedule can offer the open event (CONTRACT § 5, `beside.item`): its id, day and title, never an Only me event's.
  const besideDay = openShared && open?.mode === "edit" ? open.day : null;
  useEffect(() => {
    try { return mini.ui?.besideItem?.(openShared && besideDay ? { kind: "event", id: openShared.id, day: besideDay, title: openShared.value.title } : null); } catch { return undefined; /* not hosted */ }
  }, [openShared?.id, openShared?.value.title, besideDay]);

  // The shell's list of things to start: `{ startWith: "week" }` opens "Block out my week" once the events are read.
  const [weekAsked, setWeekAsked] = useState(false);
  useEffect(() => { try { return mini.onViewParams((p) => { if ((p as { startWith?: unknown } | null)?.startWith === "week") setWeekAsked(true); }); } catch { return undefined; } }, []);
  // `{ day: "2027-05-03" }`: at that day, in the view that is open.
  useEffect(() => { try { return mini.onViewParams((p, h) => { const day = (p as { day?: unknown } | null)?.day, at = typeof day === "string" && !h.resume ? dayFromKey(day) : null; if (at !== null) { portfolio.close(); setAnchor(at); } }); } catch { return undefined; } }, []);
  // `{ whichTime: id }`, from the inbox: at the times somebody asks about, once they are read. One that is over is said to be.
  const [whichAsked, setWhichAsked] = useState<{ id: string; restored: boolean } | null>(null);
  useEffect(() => { try { return mini.onViewParams((p, h) => { const id = (p as { whichTime?: unknown } | null)?.whichTime; if (typeof id === "string" && !h.resume) setWhichAsked({ id, restored: h.initial }); }); } catch { return undefined; } }, []);
  useEffect(() => {
    if (!whichAsked || (which.state !== "ready" && which.state !== "failed") || rs.status === "loading" || open) return;
    setWhichAsked(null);
    if (which.open.some((t) => t.id === whichAsked.id)) openQuestion(whichAsked.id);
    // What a view was opened with may be its old question from before a restart.
    else if (!whichAsked.restored) setNotice("That question is over: a time was chosen, or it was withdrawn.");
  });
  const openBlocks = useRef<(() => void) | null>(null);
  openBlocks.current = null;
  useEffect(() => { if (weekAsked && openBlocks.current) { setWeekAsked(false); openBlocks.current(); } });

  // Opened from a task in Board or a shape on a Canvas board (about.ts): on the day of its planned time, or with the New event form filled in for it. The form
  // waits until the Only me events are open, because that is where such an event is kept. Nothing is saved until Save.
  const [planAsk, setPlanAsk] = useState<PlanAsk | null>(null);
  const [dateAsk, setDateAsk] = useState<OverlayItem | null>(null);
  useEffect(() => {
    try {
      return mini.onViewParams((p) => {
        const day = dayAsked(p, Date.now()), ask = planAsked(p, Date.now());
        const date = dateAsked(p, Date.now());
        if (date) setDateAsk(date);
        if (day !== null) setAnchor(day);
        if (ask) { setAnchor(startOfDay(ask.start)); setPlanAsk(ask); }
      });
    } catch { return undefined; }
  }, []);
  useEffect(() => {
    if (!planAsk || !room || rs.status === "loading" || open) return;
    const own = room.scope.kind === "personal";
    if (!own && !privateRoom && !(privateRecovery && privateRecovery !== "loading")) return;
    setPlanAsk(null);
    if (own ? rs.readOnly : !privateRoom || ps.readOnly) { setNotice(`Your Only me events are not available right now, so time for that ${aboutThing(planAsk.about)} was not planned.`); return; }
    setOpen({ mode: "new", id: crypto.randomUUID(), draft: planDraft(planAsk, now, own ? "everyone" : "me"), about: planAsk.about });
  }, [planAsk, room, rs.status, rs.readOnly, privateRoom, ps.readOnly, privateRecovery, open]);
  // "Add to Schedule" (sentIn.ts): another app sent words, a page or an event, and the New event form opens filled in. View params
  // come back when a window is restored, so one that was dealt with (the form was closed or saved) is remembered and left alone.
  const [arrivals, setArrivals] = useState<Arrival[]>([]);
  useEffect(() => {
    try {
      return mini.onViewParams(async (p, h) => {
        const page = readFromPage(p), sent = page ? sentFromPage(page) : readSent(p);
        if (!sent) return;
        const key = handoffKey(mini.view?.instance, p);
        if (h.initial) {
          const done = await mini.cap<{ value?: unknown }>("storage.kv", "get", { key: DONE_KEY }).then((r) => readDone(r?.value), (): string[] => []);
          if (done.includes(key)) return;
        }
        setArrivals((list) => [...list, { key, sent, ...(page ? { page } : {}) }].slice(-ARRIVALS_MAX));
      });
    } catch { return undefined; }
  }, []);
  // Next steps the Agent found in a meeting's notes (meetingSteps.ts): opened from its card, as a list to look over. Kept the same way.
  const [toLookOver, setToLookOver] = useState<{ key: string; steps: MeetingSteps } | null>(null);
  useEffect(() => {
    try {
      return mini.onViewParams(async (p, h) => {
        const steps = readMeetingSteps(p);
        if (!steps) return;
        const key = handoffKey(mini.view?.instance, p);
        if (h.initial && readDone((await mini.cap<{ value?: unknown }>("storage.kv", "get", { key: DONE_KEY }).catch(() => null))?.value).includes(key)) return;
        setToLookOver({ key, steps });
      });
    } catch { return undefined; }
  }, []);
  const settleArrival = (key: string) => {
    if (key.startsWith("paste/")) return; // no view params to come back
    mini.cap<{ value?: unknown }>("storage.kv", "get", { key: DONE_KEY })
      .then((r) => mini.cap("storage.kv", "set", { key: DONE_KEY, value: withDone(readDone(r?.value), key) }))
      .catch(() => { /* not remembered: a reload shows it once more, and nothing is saved by that */ });
  };
  const toldWaiting = useRef(new WeakSet<Arrival>());
  const paste = useRef<((text: string) => boolean) | null>(null);
  paste.current = null;
  useEffect(() => {
    const listen = (e: ClipboardEvent) => {
      const text = e.defaultPrevented || !pasteIsOurs(e.target) ? "" : e.clipboardData?.getData("text/plain") ?? "";
      if (text.trim() && paste.current?.(text)) e.preventDefault();
    };
    document.addEventListener("paste", listen);
    return () => document.removeEventListener("paste", listen);
  }, []);
  const arrive = useRef<(() => void) | null>(null);
  arrive.current = null;
  const waiting = !!(toLookOver || open || daysAway.open || moving || sharing || copyingWeek || teamAwayOpen || meetsOpen || keptOpen || repeating || wentOpen || stepsOpen || clashesOpen);
  useEffect(() => { if (arrivals.length) arrive.current?.(); }, [arrivals, waiting, room, rs.status, rs.readOnly, privateRoom, ps.status, privateRecovery, stored]);

  if (openFailure && !room) return <main class="schedule-app"><EmptyPanel fill kind="error" title="The schedule could not be opened" body={openFailure.message}
    action={openFailure.retry ? { label: "Retry opening Schedule", onClick: openFailure.retry } : undefined} /></main>;
  if (!room) return <main class="schedule-app"><EmptyPanel fill kind="loading" title="Opening the schedule…" /></main>;

  const scope = room.scope;
  const me: Person = { id: scope.self?.id ?? "me", name: scope.self?.name ?? "You" };
  const place = scope.label.project ?? scope.label.workspace;
  /** The events that are drawn one by one: in the year only those of the picked day are. */
  const onScreen = view === "year" ? occurrences.filter((o) => o.value.start < addDays(anchor, 1) && o.value.end > anchor) : occurrences;
  // What clashes: an event here counts when it takes this person's time and they have not said they can't come.
  const clashes: Clash[] = awayHere.length === 0 ? [] : clashesOf(
    onScreen.filter((o) => (scope.kind === "personal" || takesTimeOf(o, me, me)) && whoOf(o)?.mine?.answer !== "no").map((o) => ({ key: o.id, title: o.value.title, where: null, start: o.value.start, end: o.value.end })),
    awayHere.map(takenOf), now);
  const clash = clashWords(clashes, hour12);
  /** Whoever made a shared repeating event, or leads this time of it, hears when half of those invited are away then. */
  const manyAway = (id: string, series: boolean, day: string, value: ScheduleEvent) =>
    (!series || rs.readOnly || !(samePerson(value.host, me) || turns.mine(id, day)) ? null : mostAway(teamAway.all, value, now));
  for (const o of onScreen) {
    const many = o.private ? null : manyAway(o.eventId, o.repeating, o.day, o.value);
    if (many) clash.set(o.id, [clash.get(o.id), mostAwaySaid(many)].filter(Boolean).join(". "));
  }
  /** To the next clash: the event here when one of the two is, brought into sight with the keyboard on it. */
  const nextClash = () => {
    clashAt.current = (clashAt.current + 1) % clashes.length;
    const c = clashes[clashAt.current], all = <T extends HTMLElement>(s: string) => [...(page.current?.querySelectorAll<T>(s) ?? [])];
    if (!c) return;
    const here = occurrences.find((o) => o.id === (c.a.where === null ? c.a.key : c.b.key));
    const to = (here ? all(`[data-day="${here.day}"] button[data-event]`).find((b) => b.dataset.event === here.eventId) : all("[data-away]").find((b) => b.dataset.away === c.a.key))
      ?? all(`[data-day="${dayKey(c.at)}"] .month-open`)[0];
    to?.scrollIntoView?.({ block: "center" });
    to?.focus({ preventScroll: true });
  };
  /** The line under the time in the event dialog. An event of a shared schedule this person is not on takes none of their time. */
  const alsoThen = (own: boolean): EventDialogProps["alsoThen"] => (others.on || appDates.items.length > 0 ? (value, at) => ((own || scope.kind === "personal" || [value.host, ...value.attendees].some((p) => samePerson(p, me))) && (<>
    {/* A trip on that day, or a flight then, of the apps picked in Schedule (duringDate.ts). */}
    {appDates.items.length > 0 && <DuringLine words={duringSaid(at, appDates.items, hour12, value.about?.title)} />}
    {others.on && <AlsoThen span={{ ...at, title: value.title }} items={others.shown} hour12={hour12} days={labs.findTime ? LOOK_DAYS : 1}
      onLook={(day, n) => { const from = day === null ? null : dayFromKey(day); setLooking(from === null ? null : { start: from, end: addDays(from, n) }); }} />}
  </>)) : undefined);
  const everyone = scope.kind === "personal" ? "Only you, on this device" : `Everyone in ${place}`;
  /** This computer shares when they are busy: said wherever Only me is explained. */
  const busyShown = busy.on && !busy.readOnly;
  const audienceOf = (v: Visibility) => (v === "me" ? `Only you, on this device${busyShown ? ". Others here see that you are busy" : ""}` : everyone);
  const chooseVisibility = privateRoom !== null;
  const roomFor = (isPrivate: boolean): Room | null => {
    const reviewed = isPrivate ? privateRoom : room;
    return roomContext.current === scheduleContext() && reviewed === (isPrivate ? privateRef.current : roomRef.current) ? reviewed : null;
  };
  const showGridReceipt = (view === "week" || view === "day") && queuedGridRoom === room && roomFor(false) === room &&
    room.capabilities.canRead && rs.status !== "closed" && rs.status !== "access-removed";
  // A shared schedule this role cannot change still lets the person keep their own events beside it.
  const canCreate = !rs.readOnly || (privateRoom !== null && !ps.readOnly);
  const repeatShown = labs.repeatWeek && canCreate;
  const defaultVisibility: Visibility = rs.readOnly && privateRoom ? "me" : "everyone";
  // The month's grid also holds days of the months either side: "this period" is the month, not the grid.
  const showsToday = view === "month" ? startOfMonth(anchor) === startOfMonth(now) : days.includes(todayStart);
  // The year has a day that is picked: a new event, and a date to go to, start from that one.
  const newEventDay = showsToday && view !== "year" ? todayStart : startOfDay(anchor);
  const plainDraft = (at: number): Draft => newDraft(at, undefined, defaultVisibility, newEventDay);
  /** "End a little early" (Labs). `exact`: the length was chosen (drawn or typed), so it is left as it is. */
  const early = (draft: Draft, exact: boolean) => (labs.endEarly && !exact ? endedEarly(draft) : null) ?? { draft };
  const openNew = (draft: Draft, exact = false) => setOpen({ mode: "new", id: crypto.randomUUID(), ...early(draft, exact) });
  const period = oneDay ? "day" : view === "month" || view === "year" ? view : view === "week" && looks.few ? "three days" : "week";
  const stepBy = (direction: 1 | -1) => {
    portfolio.close();
    setAnchor((current) => (view === "month" ? addMonths(current, direction) : view === "year" ? sameDayMonthsOn(current, 12 * direction) : view === "week" ? weekStep(current, direction, weekStart, looks) : addDays(startOfDay(current), direction * (oneDay ? 1 : 7))));
  };
  onShortcut.current = open || labelsOpen || templatesOpen || deletedOpen || moving || usualOpen || pickAct || sharing || copyingWeek || teamAwayOpen || meetsOpen || keptOpen || (repeating && repeatShown) || wentOpen ? null : (s) => {
    if (s === "search") searchRegion.current?.querySelector("input")?.focus();
    else if (s === "today") goToday();
    else if (s === "date") setDating(true);
    else if (s === "undo") undoLast.current?.();
    else if (s === "new") { if (canCreate) newEvent(); }
    else if (s === "taller" || s === "shorter") { if (view === "week" || view === "day") { const hour = hourBy(looks.hour, s === "taller" ? 1 : -1); if (hour !== looks.hour) looks.change({ hour }); } }
    else if (s === "print") { if (canExport) setPrinting(true); }
    else if (s === "day") {
      // The day the keyboard is on, where it is on one.
      const on = dayFromKey(document.activeElement?.closest<HTMLElement>("[data-day]")?.dataset.day ?? "");
      if (on === null) chooseView("day"); else openDay(on);
    }
    else if (s === "week" || s === "month" || s === "year" || s === "agenda") chooseView(s);
    else stepBy(s === "previous" ? -1 : 1);
  };
  const clearSearch = () => { setQuery(""); searchRegion.current?.querySelector("input")?.focus(); };
  /** The event of something written down in a meeting, on the day it was. */
  const openMeeting = (s: { event: string; day: string }) => {
    const event = stored.find((e) => !e.private && e.id === s.event);
    const at = event && occurrenceNamed(event, s.day);
    if (at) openOccurrence(at); else setNotice("That meeting is no longer on the schedule.");
  };
  const goToFound = (o: Occurrence) => {
    portfolio.close();
    goingTo.current = o;
    // On the day it is on already, nothing changes that would bring the keyboard there.
    if (startOfDay(o.value.start) === anchor) setGoing((n) => n + 1);
    setAnchor(startOfDay(o.value.start));
  };
  /** From the answer to "am I free then" to that day. The words have done their work, and the keyboard is back in the box. */
  const showAsked = (day: number) => { portfolio.close(); setAnchor(day); setView("day"); clearSearch(); };
  /** Raised by "today": the hours go back to now, also when today is on screen already. */
  const [toNow, setToNow] = useState(0);
  const goToday = () => { portfolio.close(); setAnchor(startOfDay(now)); setToNow((n) => n + 1); };
  const viewingRoom = open?.mode === "edit" ? roomFor(open.reviewed.private) : null;
  // The SDK temporarily hides a row while deletion awaits its reply. Keep the reviewed dialog to show any refusal.
  const editing = open?.mode === "edit" && viewingRoom && viewingRoom.capabilities?.canRead !== false
    ? { ...open.reviewed, readOnly: (open.reviewed.private ? ps : rs).readOnly }
    : undefined;
  const occurrenceDay = open?.mode === "edit" ? dayFromKeyLabel(dayKey(open.at.start)) : "";
  const timingScope = () => {
    const active = collabApi()?.scope?.();
    const identity = projectTimingScope(room.scope);
    return active && identity && projectTimingScope(active) === identity ? identity : undefined;
  };
  const timingIsCurrent = (check: TimingReview) =>
    timingWatch.current?.room === room && timingWatch.current.review === check && roomFor(false) === room &&
    room.status === "live" && room.capabilities.canRead && timingScope() === check.scope;
  const selectedSeriesTime = (): Span | "unavailable" | undefined => {
    if (open?.mode !== "edit" || !editing?.readOnly || editing.private || scope.kind !== "project" || oneOff(editing.value)) return;
    const check = open.timing;
    if (!check?.occurrence || !timingIsCurrent(check)) return "unavailable";
    const latest = room.get(check.id);
    return latest && numbered(latest) && latest.seq === open.seq &&
      eventFingerprint(latest.value) === eventFingerprint(open.reviewed.value) ? check.occurrence : "unavailable";
  };
  const savedTiming = (): SavedTiming | undefined => {
    if (open?.mode !== "edit" || !open.timing || open.timing.occurrence || !editing) return;
    const check = open.timing;
    if (!timingIsCurrent(check)) return "unavailable";
    const latest = room.get(check.id);
    if (!latest || !numbered(latest) || latest.seq < open.seq || !oneOff(latest.value) || eventProblem(latest.value)) return "unavailable";
    if (latest.seq === open.seq) return;
    const before = open.reviewed.value, after = latest.value;
    if (before.start !== after.start || before.end !== after.end) return { before, after };
  };
  const openOccurrence = (o: Occurrence) => {
    const entry = (o.private ? ps : rs).entries.find(e => e.id === o.eventId);
    const source = roomFor(o.private);
    const current = source?.get(o.eventId);
    if (!entry || !current || current.pending || current.seq !== entry.seq) {
      setNotice("Wait for the latest event to be confirmed, then open it again.");
      return;
    }
    setNotice(null);
    const beside = daysOfEvent((o.private ? ps : rs).entries.filter((e) => eventProblem(e.value) === null).map((e) => ({ id: e.id, value: e.value, private: o.private, row: e })),
      { id: entry.id, value: entry.value, private: o.private, row: entry }).map((d) => d.row);
    if (beside.some((e) => e.id !== entry.id && source?.get(e.id)?.pending)) { setNotice("Wait for the latest event to be confirmed, then open it again."); return; }
    const watch = timingWatch.current;
    const viewSeries = o.repeating && o.readOnly && room.readOnly && !oneOff(current.value);
    const identity = watch?.room === source && source === room && !o.private &&
      room.status === "live" && room.capabilities.canRead && numbered(current) &&
      (viewSeries || (!o.repeating && oneOff(current.value))) &&
      eventFingerprint(current.value) === eventFingerprint(entry.value) ? timingScope() : undefined;
    const instance = identity && viewSeries ? expandEvents(
      [{ id: entry.id, value: current.value, private: false, readOnly: true }],
      { start: o.value.start, end: o.value.end },
    ).find(item => item.id === o.id && item.day === o.day && item.value.start === o.value.start && item.value.end === o.value.end) : undefined;
    const timing = identity && (!viewSeries || instance) ? { id: entry.id, scope: identity,
      ...(instance ? { occurrence: { start: instance.value.start, end: instance.value.end } } : {}) } : undefined;
    if (watch) {
      watch.review = timing;
      watch.edit = timing && !viewSeries && !o.readOnly && room.scope.workspaceId ? timing : undefined;
    }
    offerOnly(null);
    setOpen({ mode: "edit", day: o.day, at: { start: o.value.start, end: o.value.end }, seq: entry.seq,
      reviewed: { id: entry.id, value: entry.value, private: o.private, readOnly: o.readOnly }, ...(timing ? { timing } : {}),
      ...(beside.length > 1 ? { days: beside.map(({ id, value, seq }) => ({ id, value, seq })) } : {}) });
  };

  // What another app sent, once the schedule and the Only me events are open (Only me is where a shared schedule this role cannot
  // change puts it). One form at a time: with another open, it waits for that one to close.
  const privateSettled = scope.kind === "personal" || (privateRoom ? ps.status !== "loading" : privateRecovery !== null && privateRecovery !== "loading");
  arrive.current = () => {
    const arrival = arrivals[0];
    if (!arrival || rs.status === "loading") return;
    const taken = () => setArrivals((list) => list.filter((a) => a !== arrival));
    if (waiting) {
      for (const a of arrivals) if (!toldWaiting.current.has(a)) {
        toldWaiting.current.add(a);
        toast(`“${a.sent.title || a.sent.origin?.title || "What you sent"}” opens here once you close this.`);
      }
      return;
    }
    if (arrival.sent.everyone && rs.readOnly) {
      taken();
      settleArrival(arrival.key);
      setNotice("Your role cannot add events for everyone here, so nothing was added.");
      return;
    }
    if (!canCreate) {
      if (!privateSettled) return;
      taken();
      settleArrival(arrival.key);
      setNotice("Your role cannot add events to this schedule, so nothing was added.");
      return;
    }
    const t = Date.now();
    if (arrival.page) { taken(); setNotice(null); openPage(arrival.key, arrival.page, t); return; }
    const many = findMany(arrival.sent, { now: t, weekStart, stored });
    taken();
    setNotice(null);
    if (!many.list) { openSent(arrival.key, arrival.sent, many); return; }
    setAnchor(dayFromKey(many.rows[0]?.date ?? "") ?? startOfDay(t));
    setOpen({ mode: "many", key: arrival.key, sent: arrival.sent, many });
  };
  /** The New event form for what was sent. With `whole`, all of it is one event, named as it was sent. */
  const openSent = (key: string, sent: Sent, many: Many, whole = false) => {
    const t = Date.now(), filled = sentDraft(whole ? { ...sent, words: false } : sent, { base: newDraft(t, undefined, defaultVisibility), now: t, weekStart });
    // Said to be for everyone, but it is no place that everyone here can open: then it is this device's to remember, like any other.
    const { from } = filled.draft;
    if (from?.everyone && !sharedOrigin(from, { workspace: scope.workspaceId, project: scope.projectId })) { const { everyone: _all, ...mine } = from; filled.draft = { ...filled.draft, from: mine }; }
    // The week behind the form is the one the event would land in.
    setAnchor(dayFromKey(filled.draft.date) ?? startOfDay(t));
    setOpen({ mode: "new", id: crypto.randomUUID(), ...early(filled.draft, filled.exact), sent: { key, said: filled.said, from: sent, ...(isMany(many) ? { many } : {}) } });
  };
  const keptTicks = useRef<KeptTicks | null>(null);
  /** The dates of a web page (fromPage.ts): one as the filled form, several as a list of which the person ticks the ones they want. */
  const openPage = (key: string, page: FromPage, t: number) => {
    const sent = sentFromPage(page), many = pageRows(page, { now: t, weekStart, hour12, stored, origins }), [first] = many.rows;
    if (!first) {
      settleArrival(key);
      setNotice(many.past > 0 ? `The dates on “${cut(page.title, 60)}” are all over, so there is nothing to add.` : `No date still ahead was found on “${cut(page.title, 60)}”.`);
      return;
    }
    setAnchor(dayFromKey(first.date) ?? startOfDay(t));
    if (!isMany(many)) {
      const one = pageDraft(first, page, { now: t, visibility: defaultVisibility });
      setOpen({ mode: "new", id: crypto.randomUUID(), ...early(one.draft, one.exact), sent: { key, said: one.said, from: sent } });
      return;
    }
    // Closed by a press beside it, the list comes back as it was left. Only the last page, and only until the view closes.
    const found = many.rows.map((r) => ({ ...r, notes: pageNotes(r, page.url) })), place = `${scope.workspaceId}/${scope.projectId}/${page.url}`;
    const rows = page.url ? withTicks(found, keptTicks.current, place) : found;
    keptTicks.current = null;
    setOpen({ mode: "many", key, sent, many: { ...many, rows }, page: true, ...(page.url ? { keep: (now: ManyRow[]) => { keptTicks.current = { page: place, was: found, rows: now }; } } : {}) });
  };
  /** What was pasted here (pasted.ts): several events as the list, one as the filled form. */
  const openPasted = ({ sent, many, list }: Pasted) => {
    const key = `paste/${crypto.randomUUID()}`;
    setNotice(null);
    if (!list) { openSent(key, sent, many); return; }
    setAnchor(dayFromKey(many.rows[0]?.date ?? "") ?? startOfDay(Date.now()));
    setOpen({ mode: "many", key, sent, many, pasted: true });
  };
  /** Pasted on the schedule itself, with no form or menu up. False where it is not taken. */
  paste.current = (text) => {
    if (waiting || moreAt || rs.status === "loading") return false;
    if (!canCreate) { setNotice("Your role cannot add events to this schedule, so nothing was added."); return true; }
    const found = readPasted(text, { now: Date.now(), weekStart, stored });
    if (found.count === 0) toast("No day still ahead was found in what you pasted.", true); else openPasted(found);
    return true;
  };
  /** "Have it ready there" (Labs, readyFor.ts): what was sent goes beside a meeting that is there already, and no event is made. */
  const readyThere = (request: NewEvent) => {
    const thing = labs.bring && request.sent ? thingSent(request.draft.from) : null;
    return thing ? (draft: Draft) => setOpen({ mode: "ready", from: { ...request, draft }, thing }) : undefined;
  };
  const keepReady = async (request: NewEvent, thing: ReadyThing, o: Occurrence) => {
    const to = bringTo(o.eventId, o.private, o.repeating, o.day);
    const why = await bring.change(to.event, (kept) => {
      const r = addThing(kept, to, thing, Date.now(), crypto.randomUUID());
      return r.ok ? { kept: r.kept, said: null } : { kept, said: r.why };
    });
    if (why === "full") throw new Error("That meeting holds as many things as it can. Open it and remove one first.");
    closeNew(request);
    portfolio.close();
    setAnchor(startOfDay(o.value.start));
    toast(why === "here" ? `“${cut(thing.title, 60)}” was ready for “${cut(o.value.title, 60)}” already.` : `“${cut(thing.title, 60)}” is ready for “${cut(o.value.title, 60)}”.`);
  };
  const closeNew = (request: NewEvent) => { if (request.sent) settleArrival(request.sent.key); setOpen(null); };

  /** The meeting a shared event was made to follow, which everyone here can open. */
  const followedBy = (id: string): Origin | undefined => { const at = talk.follows(id), of = at && stored.find((x) => !x.private && x.id === at.event); return at && of ? followsFrom(of.value.title, at.event, at.day) : undefined; };
  /** The event with where it was made from: on it when nobody else can write there or when everyone can go there, else what this device kept. */
  const withFrom = (s: Stored): ScheduleEvent => {
    const own = s.private || scope.kind === "personal", told = own ? null : originHere(s.value, { workspace: scope.workspaceId, project: scope.projectId });
    const from = own ? s.value.from : told ? { ...told, title: s.value.title } : originOf(s.id), { from: _said, ...value } = s.value;
    return from ? { ...value, from } : own ? s.value : value;
  };

  /** Opens what an event was made from: the thing in its own app, else the page it was about. */
  const openOrigin = (o: Origin) => {
    // An event that follows another: that one opens in place of this, without a new view.
    const at = o.app === SELF ? readEventAt(o.back?.params) : null;
    if (at) { setOpen(null); setEventAt({ eventId: at.eventId, day: at.day, restored: false }); return; }
    try {
      if (opensWith(o, apps) === "back" && o.back) mini.ui.openView({ app: o.app, view: o.back.view, params: o.back.params });
      else if (o.url) void mini.intents.send({ intent: "open.url", data: { url: o.url } });
    } catch (e) { toast(`Could not open ${appName(o.app, apps)}: ${explain(e)}`, true); }
  };
  /** "Send to…": the event as the form shows it, on the day that was opened. */
  const sendEvent = async (s: Stored, value: ScheduleEvent, day: string, on: string) => {
    // Of an event on several weekdays, the one that has this day.
    const v = perWeekday(value, on, weekStart).map((e) => onDay(e, day)).find((e) => dayKeyOn(e, e.start) === day) ?? onDay(value, day);
    try {
      await mini.intents.send({ intent: "share.text", choose: true, data: { title: v.title, text: eventText(v, hour12, on), back: eventBack(s.id, day) } });
    } catch (e) { toast(`Could not send the event: ${explain(e)}`, true); }
  };

  /** "Add to a task…": Board asks which task. Mini itself says when no app takes it, so only a send that broke is said here. */
  const eventOnTask = async (s: Stored, title: string, day: string) => {
    try { await mini.intents.send(eventToTask(title, s.id, day)); } catch (e) { toast(`Could not add the event to a task: ${explain(e)}`, true); }
  };

  /** Says what a change did, with Undo, in the shell's own message; `spokenOnly` is for a host without them. */
  const offerUndo = (it: Undoable<Room>, text: string, spokenOnly: string, rest = 0) => {
    undoOffered("screen");
    dateUndo.current = null;
    const kept = undos.current.add(it, Date.now());
    // Made without the form (a planned task, a pasted list), so it is in no project: all events are drawn again, and this one is seen.
    if (it.value === null && it.before === 0) project.setOnly(false);
    window.clearTimeout(restTimer.current);
    if (typeof mini.ui.toast !== "function") setSpoken(spokenOnly);
    else if (rest) restTimer.current = window.setTimeout(() => mini.ui.toast(text, UNDO), rest);
    else mini.ui.toast(text, UNDO);
    return kept;
  };
  /** Take the last delete or move back, only while the event is as that change left it. */
  undoLast.current = () => {
    const elsewhere = dateUndo.current;
    dateUndo.current = null;
    if (elsewhere) { setNotice(null); void elsewhere.run(); return; }
    const it = undos.current.take();
    if (!it) return;
    offerOnly(null);
    window.clearTimeout(restTimer.current);
    setNotice(null); setInfo(null); setSpoken("");
    if (roomFor(it.private) !== it.room) { setNotice("This schedule changed, so the last change was left as it is."); return; }
    if (it.room.readOnly) { setNotice("Your role can no longer change this schedule, so the last change was left as it is."); return; }
    if ((it.made || it.noun === "weekday") && sendsLater(it.room)) { undos.current.add(it, Date.now()); setNotice("You are offline. Undo this change when you are back online."); return; }
    void takeBackAll(it).then(({ done, changed, queued, rest, error }) => {
      if (roomFor(it.private) !== it.room) return;
      for (const d of done) if (d.seq) undos.current.putBack(d.it, d.seq);
      if (done.length > 0 && !rest) {
        const said = it.also || it.value === null || it.noun === "weekday" ? blocksBackSaid(done.length, it.noun) : backSaid(it.day, Date.now());
        if (typeof mini.ui.toast === "function") mini.ui.toast(said); else setSpoken(said);
      }
      if (changed > 0) setNotice(leftSaid(changed, 1 + (it.also?.length ?? 0), it.noun));
      if (queued > 0) setInfo("The undo is queued for syncing. It isn’t confirmed yet.");
      if (!rest) return;
      // Kept, so pressing the keys again tries again.
      undos.current.add(rest, Date.now());
      setNotice(`The change could not be undone. ${explain(error)}`);
    });
  };
  /** Puts one of the person's labels on an event, all the days of it, or takes it off, with an Undo. It is theirs alone: nothing is written into the event. */
  const daysWith = (s: Stored) => daysOfEvent(stored, s).map((d) => d.id);
  const labelBack = (run: () => Promise<void>) => {
    undoOffered("screen");
    dateUndo.current = { until: Date.now() + UNDO_KEY_MS, run: async () => { try { await run(); } catch (e) { setNotice(`That could not be taken back: ${explain(e)}`); } } };
  };
  const putLabel = async (s: Stored, label: string | null) => {
    const ids = daysWith(s), was = await labels.put(ids, label);
    const said = putSaid(labelKnown(labels, label ?? undefined) ?? (label === null ? null : was.labels.find((l) => l.id === label)));
    labelBack(async () => { await labels.change((k) => relabel(k, was, ids)); toast(`“${cut(s.value.title, 60)}” has the label it had`); });
    if (typeof mini.ui.toast === "function") mini.ui.toast(said, UNDO); else setSpoken(`${said}.`);
  };
  const labelOf = (o: Occurrence): Label | undefined => labels.of(o.eventId);
  /** The label of a new event goes on as the event is saved. One that the labels chosen above would hide brings every event back. */
  const labelNew = (id: string) => {
    const label = newLabel?.id === id ? labelKnown(labels, newLabel.label) : undefined;
    if (byLabel && !onlyLabels.has(label?.id ?? "")) setOnlyLabels(SHOW_ALL);
    if (label) labels.put([id], label.id).catch(() => setInfo("The event was saved, but its label could not be kept. Open it to choose the label again."));
  };
  openFound.current = openOccurrence;
  /** "Fit my tasks" or "Move the rest of the day" (Labs) added, moved or took away blocks: one Undo for all of them. */
  fitWritten.current = (written, said) => {
    const own = fitWhere === "private", target = roomFor(own);
    const [first, ...others] = !target ? [] : written.map((w): Undoable<Room> => ({
      room: target, private: own, id: w.id, value: w.before, before: w.ifSeq, ...(w.after ? { after: w.seq } : {}), day: (w.before ?? w.after)?.start ?? now,
    }));
    if (first) offerUndo(others.length ? { ...first, also: others } : first, said, `${said}.`);
  };

  landedMoved.current = ([first, ...others], said) => { if (first) offerUndo(others.length ? { ...first, also: others } : first, said, `${said}.`); };

  // "Repeat a week" (Labs, repeatWeek.ts). A copy goes where a new event would: a shared event's to the shared schedule, or to the Only me
  // events where this role cannot add to it, and an Only me event's to the Only me events.
  const ownCopies: Goes = privateRoom && !ps.readOnly ? "me" : null;
  const sharedCopies: Goes = rs.readOnly ? ownCopies : "everyone";
  /** Writes the copies as new events, and offers one Undo for those that were added. */
  const addCopies = async (asks: CopyAsk[], into: number): Promise<CopyAnswer> => {
    void labels.follow(asks.flatMap((a) => (a.from ? [[a.from, a.id] as const] : [])));
    return addAll(asks, "Repeat a week", (n) => `Added ${eventsWord(n)} to ${weekWords(into, Date.now())}`);
  };
  /** `where`: what to open again when the workspace changed meanwhile; `added`: what is said beside Undo. */
  const addAll = async (asks: CopyAsk[], where: string, added: (n: number) => string): Promise<CopyAnswer> => {
    const answer: CopyAnswer = { added: [], queued: [], why: "" };
    const undo: Undoable<Room>[] = [];
    if (roomContext.current !== scheduleContext()) return { ...answer, why: `This workspace changed. Open ${where} again.` };
    const [mine, all] = [roomFor(true), roomFor(false)];
    for (const own of [true, false]) {
      const target = own ? mine : all;
      const list = asks.filter((a) => a.own === own);
      if (list.length === 0) continue;
      if (!target) { answer.why ||= "That schedule is not available right now."; continue; }
      // One from an earlier try whose answer was lost may be there after all: it is never written twice.
      const { written, error } = await write(target, list.filter((a) => target.get(a.id) === undefined).map((a) => ({ id: a.id, before: null, after: keptIn(target, a.value), ifSeq: 0 })));
      if (error !== undefined) answer.why ||= explain(error);
      const seqs = new Map(written.map((w) => [w.id, w.seq]));
      for (const a of list) {
        const now = target.get(a.id);
        // Added though the answer was lost. One that somebody changed since is there too, but it is no longer only this press's to take back.
        const landed = now && !now.pending ? now : undefined;
        const seq = seqs.get(a.id) ?? (landed && eventFingerprint(landed.value) === eventFingerprint(keptIn(target, a.value)) ? landed.seq : undefined);
        if (seq !== undefined) {
          answer.added.push(a.id);
          undo.push({ room: target, private: own, id: a.id, value: null, before: 0, after: seq, day: a.value.start, noun: "event" });
        } else if (landed) answer.added.push(a.id);
        else if (now) answer.queued.push(a.id);
      }
    }
    // Another workspace was opened meanwhile: what was added stays there, and nothing is said about it here.
    if (roomFor(false) !== all || !all) return answer;
    const [first, ...others] = undo;
    if (first) {
      portfolio.close();
      setAnchor(startOfDay(Math.min(...undo.map((u) => u.day))));
      const said = `${added(undo.length)}${busyShown && undo.some((u) => u.private) ? ". Others here see when you are busy then" : ""}`;
      offerUndo(others.length ? { ...first, also: others } : first, said, `${said}.`);
    }
    return answer;
  };

  /** Several events from what another app sent (SeveralEvents.tsx). Where they came from is kept as for one. */
  const addSent = async (asks: CopyAsk[]): Promise<CopyAnswer> => {
    const answer = await addAll(asks, "what you sent", (n) => `Added ${eventsWord(n)}`);
    const there = new Set([...answer.added, ...answer.queued]);
    if (scope.kind !== "personal") keepOrigins(asks.filter((a) => !a.own && there.has(a.id)).map((a) => [a.id, a.value.from]));
    return answer;
  };
  /** Offered in the New event form while its words name several days. */
  const several = (request: NewEvent): EventDialogProps["several"] => {
    const { sent } = request, many = sent?.many;
    return sent && many ? { days: many.rows.length, open: () => setOpen({ mode: "many", key: sent.key, sent: sent.from, many }) } : undefined;
  };

  /** An occurrence was moved or resized: a single event takes the change, a series shifts by the same amount. */
  /** Who on a shared event is away on the day it was moved to, in the words of the form. Empty when it stays on its day. */
  const awayAfter = (isPrivate: boolean, from: number, to: ScheduleEvent): string => (isPrivate || dayKey(from) === dayKey(to.start) ? ""
    : awayThenSaid(teamAway.all, { people: peopleOn(to), span: to, me, now: Date.now() }).join(" "));
  /** The time kept free of meetings that a move took a shared event into, in the words of the form. A repeating one is looked at as a series. */
  const keptAfter = (isPrivate: boolean, before: ScheduleEvent, after: ScheduleEvent): string => {
    const hit = isPrivate ? null : keptAfterMove(kept.times, before, after, Date.now());
    return hit ? hitSaid(hit, hour12) : "";
  };
  const change = (id: string, to: ScheduleEvent) => {
    if (isGhost(id)) { fit.move(ghostKey(id), to.start); return; }
    const gesture = ++gridGesture.current;
    setNotice(null); setInfo(null); setSpoken(""); setQueuedGridRoom(undefined); offerOnly(null);
    const occ = occurrences.find((o) => o.id === id);
    const target = occ && roomFor(occ.private);
    const source = occ && stored.find((s) => s.id === occ.eventId && s.private === occ.private);
    if (!occ || !target || !source) return;
    const reviewed = (occ.private ? ps : rs).entries.find(e => e.id === source.id);
    if (!reviewed) return;
    try { reviewedRoom(source, reviewed.seq); }
    catch (e) { setNotice(explain(e)); return; }
    const oneDay = occ.repeating && daysOfEvent(stored, source).length > 1;
    const series = shiftSeries(source.value, occ.value, to);
    const problem = eventProblem(series);
    if (problem) { setNotice(problem); return; }
    const onlyTime = ignoresDayChange(source.value) && daysBetween(occ.value.start, to.start) !== 0;
    const cadence = source.value.repeat === "daily" ? "day" : "weekday";
    const awaySaid = [onlyTime ? "" : awayAfter(occ.private, occ.value.start, to), keptAfter(occ.private, source.value, series)].filter(Boolean).join(" ");
    const indicateTime = () => setInfo(`This event repeats every ${cadence}, so only its time changed.`);
    if (series.start === source.value.start && series.end === source.value.end && series.until === source.value.until) {
      if (!onlyTime) return;
      setInfo(`This event repeats every ${cadence}. Moving it to another day without changing its time didn’t change the schedule.`);
      offerOnly({ room: target, private: occ.private, id: source.id, value: reviewed.value, before: reviewed.seq, seq: reviewed.seq, from: occ.value.start, to });
      return;
    }
    target.update(occ.eventId, series, { ifSeq: reviewed.seq }).then((saved) => {
      if (roomFor(occ.private) !== target) return;
      if (saved?.pending) {
        if (gesture === gridGesture.current && !occ.private && target.scope.kind !== "personal") { setQueuedGridRoom(target); if (awaySaid) setInfo(awaySaid); }
        return;
      }
      if (onlyTime) indicateTime();
      if (!saved || !numbered(saved)) return;
      // The move stands: whoever made it can take it back, or knows and leaves it. Said once the moving rests, and only of what is still so.
      window.clearTimeout(awayTimer.current);
      if (awaySaid) awayTimer.current = window.setTimeout(() => {
        if (gesture === gridGesture.current && roomFor(occ.private) === target && target.get(source.id)?.seq === saved.seq) setInfo(occ.repeating && !oneDay ? `${EVERY_TIME} ${awaySaid}` : awaySaid);
      }, REST_MS);
      const kept = offerUndo({ room: target, private: occ.private, id: source.id, value: reviewed.value, before: reviewed.seq, after: saved.seq, day: occ.value.start, step: true },
        movedSaid(occ.value, to, occ.repeating, Date.now(), hour12, oneDay), onlyTime ? "" : `“${to.title}” is now ${spokenSpan(to, hour12)}.`, REST_MS);
      // Steps that count as one move are one here too: the series as it was before the first of them, and the day it began on.
      if (occ.repeating && kept.value) offerOnly({ room: target, private: occ.private, id: source.id, value: kept.value, before: kept.before, seq: saved.seq, from: kept.day, to, undo: kept, ...(oneDay ? { oneDay } : {}) });
    }, (e) => {
      if (roomFor(occ.private) === target) setNotice(explain(e));
    });
  };

  /** Remember, or forget, on this device where an event others see was made from. */
  const keepOrigin = (id: string, from: Origin | undefined) => keepOrigins([[id, from]]);
  const keepOrigins = (asked: [id: string, from: Origin | undefined][]) => {
    // What the event itself tells everyone is not remembered a second time.
    const told = asked.map(([id, from]): [string, Origin | undefined] => [id, from?.everyone ? undefined : from]).filter(([id, from]) => from || origins.some(([k]) => k === id));
    if (told.length === 0) return;
    const add = (list: Origins) => told.reduce((l, [id, from]) => withOrigin(l, id, from), list);
    setOrigins(add);
    mini.cap<{ value?: unknown }>("storage.kv", "get", { key: ORIGINS_KEY })
      .then((r) => mini.cap("storage.kv", "set", { key: ORIGINS_KEY, value: add(readOrigins(r?.value)) }))
      .catch(() => { /* kept for this session only */ });
  };
  const originOf = (id: string): Origin | undefined => origins.find(([k]) => k === id)?.[1];

  /** The offer still stands: nobody changed the series since, and it can be written to. */
  const onlyThisNow = onlyThis && roomFor(onlyThis.private) === onlyThis.room && !onlyThis.room.readOnly &&
    (onlyThis.private ? ps : rs).entries.some((e) => e.id === onlyThis.id && e.seq === onlyThis.seq) ? onlyThis : null;
  /** One date of a series becomes an event by itself, and the message about it can take both back. */
  const changeOne = async (o: { room: Room; private: boolean; id: string; series: ScheduleEvent; before: number; seq: number; at: number; value: ScheduleEvent; from?: Origin | undefined; /** The way to it that the form says, when that is another one now. */ way?: Way | null; /** Set when every later date goes along: the series without them. */ rest?: ScheduleEvent }) => {
    wantsOnline(o.room, o.rest ? "You can change this and later dates" : "You can change one date");
    const newId = crypto.randomUUID();
    const there = { event: o.id, day: dayKeyOn(o.series, o.at) };
    // What is to be talked about that day and what came of it, and with every later date on those too.
    const points = !o.private && (o.rest ? talk.from(o.id, there.day) : talk.points(there).length > 0 || !isEmpty(talk.left(there)));
    // Whose turn that date is goes along too, and before the change: a date that is only gone gives its turn to the next one.
    const turned = !o.private && !!turns.series(o.id)?.kept;
    const kept = turned && await turns.follow({ event: o.id, series: o.series, at: o.at }, { id: newId, value: o.value, later: !!o.rest }).catch(() => false);
    const done = await splitDate(o.room, { id: o.id, seq: o.seq, series: o.series, day: there.day, value: keptIn(o.room, o.value), newId, ...(o.rest ? { rest: o.rest } : {}) });
    if (done.queued) throw new Error("The change is queued for syncing and has not been confirmed. Closing the editor does not cancel it.");
    await keepWay([newId], o.way ?? wayFor(travel.ways, { eventId: o.id, day: there.day, value: o.value }));
    if (o.room.scope.kind !== "personal") keepOrigin(newId, o.from);
    void labels.follow([[o.id, newId]]);
    keepMind([newId], { id: o.id, ...(o.rest ? {} : { day: there.day }) });
    // A date of a series in the project is an event of its own from here on: it stays in sight with the rest.
    if (project.has({ eventId: o.id, private: o.private })) project.made({ id: newId, private: o.private, title: o.value.title });
    const said = (o.rest ? laterChangedSaid : oneChangedSaid)(o.at, Date.now());
    offerUndo({ room: o.room, private: o.private, id: o.id, value: o.series, before: o.before, after: done.seq, made: { id: newId, seq: done.made }, day: o.at }, said, `${said}.`);
    // It goes along. The dates are changed either way.
    if (turned && !kept && o.room === roomFor(o.private)) setInfo(`Whose turn it is ${o.rest ? "on those days" : "that day"} did not go along. Undo the change to have it back.`);
    if (points && !kept) await talk.follow({ event: o.id, start: o.at, of: o.series.start, ...(o.rest ? { onwards: true as const } : {}) }, newId)
      .catch(() => { if (o.room === roomFor(o.private)) setInfo(`What to talk about ${o.rest ? "on those days" : "that day"} stayed behind. Undo the change to see it again.`); });
    await bring.follow(bringTo(o.id, o.private, false, "").event, bringTo(newId, o.private, false, "").event, { day: there.day, onwards: !!o.rest }).catch(() => { /* it is still with the series */ });
  };
  /** "Change only Tue, Feb 6", after a drag moved every time: the series goes back, without that date. */
  const keepOnlyThis = (o: OnlyThis) => {
    offerOnly(null); setNotice(null); setInfo(null);
    window.clearTimeout(restTimer.current);
    const value = oneOf(o.value, o.to), awaySaid = [awayAfter(o.private, o.from, value), keptAfter(o.private, { ...o.value, repeat: "none", start: o.from, end: o.from + (value.end - value.start) }, value)].filter(Boolean).join(" ");
    changeOne({ room: o.room, private: o.private, id: o.id, series: o.value, before: o.before, seq: o.seq, at: o.from, value, from: originOf(o.id) })
      .then(() => { undos.current.drop(o.undo); if (awaySaid && roomFor(o.private) === o.room) setInfo((was) => (was ? `${was} ${awaySaid}` : awaySaid)); }, (e) => { if (roomFor(o.private) === o.room) setNotice(explain(e)); });
  };
  /** Save in the form with only the date that was opened chosen. */
  const saveOne = async (s: Stored, seq: number, at: Span, value: ScheduleEvent) => {
    const source = reviewedRoom(s, seq);
    // Nothing was changed: the date stays part of the series. Its own travel time does not take it out of there.
    if (eventFingerprint(keptIn(source, value)) === eventFingerprint(oneOf(s.value, at))) { const date = [dateKey(s.id, dayKeyOn(s.value, at.start))]; await keepWay(date); keepMind(date); return; }
    await changeOne({ room: source, private: s.private, id: s.id, series: s.value, before: seq, seq, at: at.start, value, from: value.from, way: askedWay.current });
  };
  /** Save in the form with "This and later" chosen: the series ends before this date, and another goes on from it. */
  const saveLater = async (s: Stored, seq: number, at: Span, value: ScheduleEvent, on = "", days: DayKept[] | undefined = undefined) => {
    const source = reviewedRoom(s, seq);
    if (days || on.length > 1) { await saveLaterDays(s, source, days ?? [{ id: s.id, seq, value: s.value }], at, value, on); return; }
    const [rest, from] = [endBefore(s.value, dayKeyOn(s.value, at.start)), fromDate(s.value, at)];
    if (!rest || !from) throw new Error("This date cannot be changed together with the later ones. Change every time instead.");
    // With nothing else changed the event stays one, and its travel time is that of every date.
    if (eventFingerprint(keptIn(source, value)) === eventFingerprint(from)) { await keepWayOf([s.id]); keepMind([s.id]); return; }
    await changeOne({ room: source, private: s.private, id: s.id, series: s.value, before: seq, seq, at: at.start, value, from: value.from, way: askedWay.current, rest });
  };
  /** A new form like the one that is open, which closes without saving. */
  const duplicate = (s: Stored, at: Span) => (draft: Draft) => { const id = crypto.randomUUID(); setNewLabel({ id, label: labels.of(s.id)?.id }); setOpen({
    mode: "new", id, copied: true,
    draft: copyDraft(draft, { from: s.value, day: at.start, now, me, visibility: privateRoom && (s.private || rs.readOnly) ? "me" : "everyone" }),
  }); };

  /** What was ready for a meeting is ready for its follow-up. It is on the list of the old one as well. */
  const bringAlong = async (from: BringTo, to: string) => {
    try {
      const items = broughtTo(await bring.read(from.event), from);
      if (items.length > 0) await bring.change(to, (kept) => ({ said: undefined, kept: items.reduce((k, b) => { const r = addThing(k, { event: to }, b, Date.now(), crypto.randomUUID()); return r.ok ? r.kept : k; }, kept) }));
    } catch { /* they are still with the meeting it follows */ }
  };
  /** A follow-up everyone sees is one family with the meeting it follows (talk.ts): what that one left to do is there at the next. Nothing of an Only me event is said there. */
  const joinFamily = async (request: NewEvent, target: Room, ids: readonly string[]) => {
    const after = request.after;
    if (!after || target !== room || target.scope.kind === "personal") return;
    await talk.followUp(after, ids).catch(() => { if (roomFor(false) === target) setInfo("Its next steps stayed with the meeting before. Open that one to see them."); });
  };
  const newOne = () => labelKnown(labels, newLabel?.label);
  const saveNew = async (request: NewEvent, made: ScheduleEvent, visibility: Visibility, on = "") => {
    if (roomContext.current !== scheduleContext()) throw new Error("This workspace changed. Reopen the event in the current schedule.");
    const target = roomFor(visibility === "me" && chooseVisibility);
    if (!target) throw new Error("Your Only me events are not available right now.");
    const asked = keptIn(target, request.about ? { ...made, about: request.about } : made);
    // Monday to Friday, or all seven, is one event with a repeat of its own.
    const value = perWeekday(asked, on, weekStart)[0] ?? asked;
    const first = createAttempts.current.get(request);
    if (first && first !== target) throw new Error("The event may already be saved for the original audience. Check it there before changing who can see it.");
    const awaitingSync = "The event is queued for syncing and has not been confirmed.";
    if (perWeekday(asked, on, weekStart).length > 1) { await saveNewDays(request, target, asked, on); return; }
    const existing = target.get(request.id);
    if (existing) {
      if (existing.pending) { if (request.after) await joinFamily(request, target, [request.id]); throw new Error(awaitingSync); }
      if (eventFingerprint(existing.value) === eventFingerprint(value)) { if (request.after) await joinFamily(request, target, [request.id]); daysAway.added(request.id, value); return; }
      throw new Error("This event already exists. Check it in the schedule before changing it.");
    }
    createAttempts.current.set(request, target);
    const saved = await target.update(request.id, value, { ifSeq: 0 });
    project.made({ id: request.id, private: target !== room, title: value.title });
    await keepWay([request.id]);
    if (target.scope.kind !== "personal") keepOrigin(request.id, made.from);
    keepMind([request.id]);
    // Offline, what it follows waits to be sent just as the event itself does.
    if (request.after) await joinFamily(request, target, [request.id]);
    if (saved?.pending) throw new Error(awaitingSync);
    daysAway.added(request.id, value);
    remindOffer.made(value);
    if (request.follows && labs.bring) await bringAlong(request.follows, bringTo(request.id, visibility === "me" && chooseVisibility, false, "").event);
    // A copy is shown where it is: a search it does not match would leave it out.
    if (request.copied) { portfolio.close(); setAnchor(startOfDay(value.start)); if (q && !matches(value, q, newOne())) setQuery(""); }
    // On a day that is not on screen, or left out by the search, nothing would tell that it was saved: the message does, and its button goes there.
    else if (typeof mini.ui.toast === "function" && ((q && !matches(value, q, newOne())) ||
      expandEvents([{ id: request.id, value, private: false, readOnly: false }], { start: firstDay, end: addDays(days[days.length - 1] ?? firstDay, 1) }).length === 0)) {
      showAdded.current = () => {
        if (roomFor(target === privateRef.current) !== target) return;
        setQuery("");
        portfolio.close();
        goingTo.current = { eventId: request.id, day: dayKey(value.start) };
        setAnchor(startOfDay(value.start));
      };
      mini.ui.toast(addedSaid(value, Date.now(), hour12), SHOW);
      return;
    }
    landing.current = { eventId: request.id, day: dayKey(value.start), until: Date.now() + LANDING_MS };
    setSpoken(`Added “${value.title}”, ${spokenSpan(value, hour12)}.`);
  };

  // The travel time in the form (travel.ts) is kept once the event is saved, for the events that came of it. Null: it was not changed.
  const askedWay = useRef<Way | null>(null);
  const keepWay = async (ids: readonly string[], way: Way | null = askedWay.current): Promise<void> => {
    if (!way || ids.every((id) => sameWay(travel.ways.get(id), way) && (isWay(way) || !id.includes("@")))) return;
    // The event is saved either way, so this is said beside it and does not hold the form open.
    await travel.keep(ids, way).catch((e) => toast(explain(e), true));
  };
  /** The same for every time of an event. The date that was opened may have had a way of its own. */
  const keepWayOf = async (ids: readonly string[]): Promise<void> => {
    const way = askedWay.current, own = open?.mode === "edit" ? ids.map((id) => dateKey(id, open.day)).filter((k) => travel.ways.has(k)) : [];
    await keepWay(ids, way);
    if (way && own.length) await travel.keep(own, null).catch(() => {});
  };
  const travelIn: EventDialogProps["travel"] = { asked: (way) => { askedWay.current = way; }, keep: (way) => { askedWay.current = way; if (open?.mode === "edit") void keepWayOf([open.reviewed.id]); } };
  /** The form of an event that is there, with the person's own way to it on that day. */
  const withTravelOf = (s: Stored, day: string, draft: Draft): Draft => { const way = wayFor(travel.ways, { eventId: s.id, day, value: s.value }); return way ? { ...draft, ...way } : draft; };

  const reviewedRoom = (s: Stored, seq: number) => {
    const source = roomFor(s.private);
    if (!source) throw new Error("This schedule changed. Reopen the event.");
    const current = source.get(s.id);
    if (!current || current.pending || current.seq !== seq) {
      throw new Error("Someone else changed this event a moment ago. Look at it again, then make your change.");
    }
    return source;
  };

  /** Save over the reviewed event. Changing visibility copies first, but never removes a newer source. */
  const saveEdit = async (s: Stored, seq: number, edited: ScheduleEvent, visibility: Visibility,
    check: TimingReview | undefined, on = "", days: DayKept[] | undefined = undefined): Promise<QueuedEditCheck | undefined> => {
    if (days || on.length > 1) { await saveDays(s, days ?? [{ id: s.id, seq, value: s.value }], edited, on, visibility); return; }
    const toPrivate = chooseVisibility ? visibility === "me" : s.private;
    const source = reviewedRoom(s, seq);
    /** Other days than before: what falls in them is said again, when they are marked as days away. */
    const otherDays = () => { if (edited.start !== s.value.start || edited.end !== s.value.end) daysAway.added(s.id, edited); };
    // Out of a shared schedule, or into one: neither carries what the time was set aside for.
    const value = !toPrivate ? keptIn(room, edited) : s.private ? edited : withoutAbout(edited);
    // Where it was made from is on the event only while nobody else sees it; else this device keeps it.
    const remember = () => { keepOrigin(s.id, !toPrivate && room.scope.kind !== "personal" ? edited.from : undefined); keepMind([s.id]); };
    // Only the travel time (and the reminders) is another one: that is this person's own, so the event stays as it is and nobody hears of a change.
    if (toPrivate === s.private && askedWay.current && eventFingerprint(value) === eventFingerprint(s.value)) { await keepWayOf([s.id]); keepMind([s.id]); setSpoken(`Saved “${value.title}”.`); return; }
    if (toPrivate === s.private) {
      const currentEdit = () => !!check && check.id === s.id && timingWatch.current?.edit === check &&
        timingWatch.current.room === source && roomFor(false) === source && timingScope() === check.scope &&
        source.capabilities.canRead && !source.readOnly;
      const comparable = visibility === "everyone" && !s.private && oneOff(s.value) && oneOff(value) && currentEdit();
      const saved = await source.update(s.id, value, { ifSeq: seq });
      await keepWayOf([s.id]);
      remember();
      if (!saved?.pending) {
        otherDays();
        if (saved && numbered(saved)) offerUndo({ room: source, private: s.private, id: s.id, value: s.value, before: seq, after: saved.seq, day: s.value.start }, savedSaid(s.value, value, Date.now(), hour12), `Saved “${value.title}”.`);
        else setSpoken(`Saved “${value.title}”.`);
        return;
      }
      if (!comparable || !currentEdit()) {
        throw new Error("The event change is queued for syncing and has not been confirmed. Closing the editor does not cancel it.");
      }
      const submitted = eventFingerprint(value);
      const matchingSeq = () => {
        if (!currentEdit() || source.status !== "live") return;
        const row = source.get(s.id);
        if (row?.id === s.id && numbered(row) && row.seq > seq && eventFingerprint(row.value) === submitted) return row.seq;
      };
      return { observe: () => {
        const observed = matchingSeq(), epoch = timingWatch.current?.liveEpoch;
        if (observed !== undefined) return () => timingWatch.current?.liveEpoch === epoch && matchingSeq() === observed;
      } };
    }
    const destination = roomFor(toPrivate);
    if (!destination) throw new Error("Your Only me events are not available right now.");
    wantsOnline(sendsLater(source) ? source : destination, "You can change who sees it");
    if (destination.get(s.id)) throw new Error("That audience already has a copy of this event. Check both copies before moving it.");
    const written = await destination.update(s.id, value, { ifSeq: 0 });
    const delivered = destination.get(s.id);
    if (!delivered || delivered.pending || delivered.seq !== written.seq || roomFor(toPrivate) !== destination || roomFor(s.private) !== source) {
      throw new Error("The destination copy could not be confirmed. The original event was kept.");
    }
    await keepWayOf([s.id]);
    remember();
    let removed = false;
    try {
      await source.batch([{ op: "del", id: s.id, ifSeq: seq }], { onApplied: () => { removed = true; } });
    } catch (e) {
      throw new Error(`The event was copied, but the old one could not be removed: ${explain(e)}`);
    }
    await bring.follow(bringTo(s.id, s.private, false, "").event, bringTo(s.id, toPrivate, false, "").event).catch(() => { /* it is still kept for the old copy */ });
    if (toPrivate && source.scope.kind !== "personal") eventGone(s.id);
    if (!removed) throw new Error("The new copy was saved, but removal from the original calendar is not confirmed. It may still sync. Closing the editor does not cancel it.");
    otherDays();
    // Nothing in the calendar shows who else sees an event, so a change of that is said where everybody can read it.
    if (typeof mini.ui.toast === "function") mini.ui.toast(toPrivate ? `Only you see “${value.title}” now` : `Everyone in ${place} sees “${value.title}” now`);
    else setSpoken(`Saved “${value.title}”.`);
  };

  // An event on several weekdays (weekdays.ts): what is written is one ordinary weekly event for each, as one change with one Undo.
  /** None of its days was changed or deleted since the form opened. */
  const reviewedDays = (s: Stored, days: DayKept[]) => { for (const d of days) reviewedRoom({ ...s, id: d.id }, d.seq); };
  const dayUndo = (target: Room, own: boolean, w: Written): Undoable<Room> => ({
    room: target, private: own, id: w.id, value: w.before, before: w.ifSeq, ...(w.after ? { after: w.seq } : {}), day: (w.before ?? w.after)?.start ?? now, noun: "weekday",
  });
  const offerDays = (target: Room, own: boolean, written: Written[], said: string, spokenOnly: string) => {
    const [first, ...others] = written.map((w) => dayUndo(target, own, w));
    if (first) offerUndo(others.length ? { ...first, also: others } : first, said, spokenOnly);
  };
  /** Writes all of it or, as far as the room lets it, nothing: what went through before a refusal is taken back. */
  const writeDays = async (target: Room, own: boolean, changes: Change[]): Promise<Written[]> => {
    const { written, error } = await write(target, changes);
    if (written.length === changes.length) return written;
    if (error === undefined) throw new Error("The event change is queued for syncing and has not been confirmed. Closing the editor does not cancel it.");
    const [first, ...others] = written.map((w) => dayUndo(target, own, w));
    if (first) {
      const back = await takeBackAll(others.length ? { ...first, also: others } : first);
      if (back.rest || back.changed || back.queued) throw new Error(`Only some of its days were changed. Close this and look at each of them. ${explain(error)}`);
    }
    throw error;
  };
  /** A new event on several weekdays. The first keeps the id of the request, so pressing again after a lost answer never adds it twice. */
  const saveNewDays = async (request: NewEvent, target: Room, value: ScheduleEvent, on: string) => {
    const values = perWeekday(value, on, weekStart), ids = idsFor(request.id, values, () => false);
    const rows = values.map((v, i) => ({ id: ids[i] ?? request.id, value: v }));
    const there = rows.map((r) => target.get(r.id));
    const join = () => joinFamily(request, target, rows.map((r) => r.id));
    if (there.some((e) => e?.pending)) { await join(); throw new Error("The event is queued for syncing and has not been confirmed."); }
    if (there.some((e, i) => e && eventFingerprint(e.value) !== eventFingerprint(rows[i]?.value ?? value))) throw new Error("This event already exists. Check it in the schedule before changing it.");
    createAttempts.current.set(request, target);
    void labels.follow(rows.map((r) => [request.id, r.id] as const));
    const written = await writeDays(target, target !== room, rows.filter((_, i) => !there[i]).map((r) => ({ id: r.id, before: null, after: r.value, ifSeq: 0 }))).catch(async (e) => {
      // Offline, what they follow waits to be sent just as they do.
      if (rows.some((r) => target.get(r.id)?.pending)) await join();
      throw e;
    });
    project.made({ id: request.id, private: target !== room, title: value.title });
    await keepWay(rows.map((r) => r.id));
    if (target.scope.kind !== "personal") keepOrigins(rows.map((r) => [r.id, request.draft.from]));
    keepMind(rows.map((r) => r.id));
    await join();
    daysAway.added(request.id, value);
    remindOffer.made(value);
    if (request.follows && labs.bring) await bringAlong(request.follows, bringTo(request.id, target !== room, false, "").event);
    portfolio.close();
    if (q && !matches(value, q, newOne())) setQuery("");
    setAnchor(startOfDay(value.start));
    landing.current = { eventId: request.id, day: dayKey(value.start), until: Date.now() + LANDING_MS };
    const said = `Added every ${daysSaid(onOfDays(rows), weekStart)}`;
    if (written.length > 0) offerDays(target, target !== room, written, said, `Added “${value.title}”, ${spokenSpan(value, hour12)}.`);
  };
  /** Save in the form with "Every time" chosen. */
  const saveDays = async (s: Stored, days: DayKept[], edited: ScheduleEvent, on: string, visibility: Visibility) => {
    reviewedDays(s, days);
    const toPrivate = chooseVisibility ? visibility === "me" : s.private, source = roomFor(s.private), target = roomFor(toPrivate), [first] = days;
    if (!source || !target || !first) throw new Error("Your Only me events are not available right now.");
    const value = !toPrivate ? keptIn(room, edited) : s.private ? edited : withoutAbout(edited);
    const changes = changeDays(days, value, on, weekStart, (id) => !!source.get(id) || !!target.get(id));
    void labels.follow(changes.filter((c) => !c.before).map((c) => [s.id, c.id] as const));
    if (source === target) {
      if (changes.length === 0) { await keepWayOf(days.map((d) => d.id)); keepMind(days.map((d) => d.id)); return; }
      if (changes.some((c) => !c.before || !c.after)) wantsOnline(source, "You can change the days it is on");
      const written = await writeDays(source, s.private, changes);
      await keepWayOf([...new Set([...days.map((d) => d.id), ...changes.flatMap((c) => (c.after ? [c.id] : []))])]);
      if (!s.private && room.scope.kind !== "personal") keepOrigins(changes.map((c) => [c.id, c.after ? edited.from : undefined]));
      keepMind([...new Set([...days.map((d) => d.id), ...changes.filter((c) => c.after).map((c) => c.id)])], { id: first.id });
      if (edited.start !== first.value.start || edited.end !== first.value.end) daysAway.added(first.id, edited);
      offerDays(source, s.private, written, savedSaid(first.value, value, Date.now(), hour12), `Saved “${value.title}”.`);
      return;
    }
    wantsOnline(sendsLater(source) ? source : target, "You can change who sees it");
    // Copied first, as one event is, so that a refusal never leaves it nowhere.
    const changed = new Map(changes.map((c) => [c.id, c.after]));
    const after = [...days.map((d) => ({ id: d.id, value: changed.has(d.id) ? changed.get(d.id) ?? null : d.value })), ...changes.filter((c) => !c.before).map((c) => ({ id: c.id, value: c.after }))];
    const rows = after.flatMap((r) => (r.value ? [{ id: r.id, value: r.value }] : []));
    if (rows.some((r) => target.get(r.id))) throw new Error("That audience already has a copy of this event. Check both copies before moving it.");
    await writeDays(target, toPrivate, rows.map((r) => ({ id: r.id, before: null, after: r.value, ifSeq: 0 })));
    if (roomFor(toPrivate) !== target || roomFor(s.private) !== source) throw new Error("The destination copy could not be confirmed. The original event was kept.");
    await keepWayOf(rows.map((r) => r.id));
    keepOrigins(rows.map((r) => [r.id, !toPrivate && room.scope.kind !== "personal" ? edited.from : undefined]));
    keepMind(rows.map((r) => r.id), { id: first.id });
    const { written, error } = await write(source, deleteAll(days));
    if (error !== undefined) throw new Error(`The event was copied, but the old one could not be removed: ${explain(error)}`);
    for (const d of days) {
      await bring.follow(bringTo(d.id, s.private, false, "").event, bringTo(d.id, toPrivate, false, "").event).catch(() => { /* it is still kept for the old copy */ });
      if (toPrivate && source.scope.kind !== "personal") eventGone(d.id);
    }
    if (written.length < days.length) throw new Error("The new copy was saved, but removal from the original calendar is not confirmed. It may still sync. Closing the editor does not cancel it.");
    toast(toPrivate ? `Only you see “${value.title}” now` : `Everyone in ${place} sees “${value.title}” now`);
  };
  /** Save in the form with "This and later" chosen: every one of its days ends before this date, and it goes on from there as another event. */
  const saveLaterDays = async (s: Stored, source: Room, days: DayKept[], at: Span, edited: ScheduleEvent, on: string) => {
    reviewedDays(s, days);
    const value = keptIn(source, edited), before = laterAsOne(days, s.value, at), day = dayKeyOn(s.value, at.start);
    if (before && on === onOfDays(days) && eventFingerprint(value) === eventFingerprint(before)) { await keepWayOf(days.map((d) => d.id)); keepMind(days.map((d) => d.id)); return; }
    wantsOnline(source, "You can change this and later dates");
    const newId = crypto.randomUUID(), { changes, moved } = changeLater(days, day, value, on, weekStart, newId);
    const made = new Map(changes.map((c) => [c.id, c.after]));
    void labels.follow(changes.filter((c) => !c.before).map((c) => [s.id, c.id] as const));
    /** The days whose turns, points or things to bring could not go along. */
    let behind = false;
    if (!s.private) for (const m of moved) {
      const to = made.get(m.to);
      if (to && turns.series(m.from.id)?.kept && !await turns.follow({ event: m.from.id, series: m.from.value, at: m.at }, { id: m.to, value: to, later: true }).catch(() => false)) behind = true;
    }
    const written = await writeDays(source, s.private, changes);
    await keepWay(changes.flatMap((c) => (!c.before && c.after ? [c.id] : [])), askedWay.current ?? wayFor(travel.ways, { eventId: s.id, day, value: s.value }));
    if (source.scope.kind !== "personal") keepOrigins(changes.filter((c) => !c.before).map((c) => [c.id, edited.from]));
    keepMind(changes.filter((c) => !c.before).map((c) => c.id), { id: s.id });
    if (project.has({ eventId: s.id, private: s.private })) project.made({ id: newId, private: s.private, title: value.title });
    const said = laterChangedSaid(at.start, Date.now());
    offerDays(source, s.private, written, said, `${said}.`);
    for (const m of moved) {
      const from = dayKeyOn(m.from.value, m.at);
      if (!s.private && !turns.series(m.from.id)?.kept && talk.from(m.from.id, from)) await talk.follow({ event: m.from.id, start: m.at, of: m.from.value.start, onwards: true }, m.to).catch(() => { behind = true; });
      await bring.follow(bringTo(m.from.id, s.private, false, "").event, bringTo(m.to, s.private, false, "").event, { day: from, onwards: true }).catch(() => { /* it is still with the old one */ });
    }
    if (behind && source === roomFor(s.private)) setInfo("Not everything kept with those days went along. Undo the change to see it again.");
  };

  /** Kept for 30 days (deleted.ts), once it is off the schedule. */
  const keepDeleted = (own: boolean, rows: readonly DeletedRow[], what: "event" | "day" | "later", day = "") => deletedBefore.add(own, whatGoes(rows.map(({ id, value }) => ({ id, value })), what, day, { key: crypto.randomUUID(), at: Date.now() }));
  const putBack = async ({ d, own }: DeletedItem): Promise<string> => {
    const target = roomFor(own), first = d.rows[0]?.value;
    if (!target || !first) throw new Error("This schedule changed. Open Recently deleted again.");
    if (!isBack(d, (id) => target.get(id)?.value)) {
      const rows = backTo(d, (id) => target.get(id), () => crypto.randomUUID());
      wantsOnline(target, "You can put it back");
      await target.batch(rows.map((r) => ({ op: "set" as const, ...r, value: keptIn(target, r.value) })));
      const [shown] = rows;
      if (shown) landing.current = { eventId: shown.id, day: dayKey(first.start), until: Date.now() + LANDING_MS };
    }
    portfolio.close(); setQuery(""); setAnchor(startOfDay(first.start));
    await deletedBefore.drop(own, [d.key]);
    return `“${cut(first.title, 60)}” is back on your schedule.`;
  };
  const removeEvent = async (s: Stored, seq: number, which: "one" | "later" | "all", day: string, days: DayKept[] | undefined) => {
    const source = reviewedRoom(s, seq);
    if (days && which !== "one") {
      const shared = !s.private && scope.kind !== "personal", later = which === "later" && hasBefore(days, day), at = startOnDay(s.value, day) ?? dayFromKey(day) ?? s.value.start;
      reviewedDays(s, days);
      const written = await writeDays(source, s.private, later ? deleteLater(days, day) : deleteAll(days));
      offerDays(source, s.private, written, deletedSaid({ series: true, shared, ...(later ? { day: at, later } : {}) }, Date.now()), later ? "Event deleted from this date on." : "Event deleted.");
      keepDeleted(s.private, days, later ? "later" : "event", day);
      return;
    }
    const series = !oneOff(s.value), shared = !s.private && scope.kind !== "personal";
    const was = { room: source, private: s.private, id: s.id, value: s.value, before: seq, day: startOnDay(s.value, day) ?? dayFromKey(day) ?? s.value.start };
    // A date that has begun had its leader: without a word about it, everyone after it would move up.
    if (shared && which === (series ? "one" : "all") && turns.series(s.id)?.kept) await turns.held(s.id, day).catch(() => { setInfo("The turn of that date could not be kept, so whoever leads after it may have moved up by one."); });
    if (which === "one" && series) {
      const skipped = skipDay(s.value, day);
      if (!skipped) throw new Error("Too many days were deleted one at a time. Delete all of them instead.");
      const saved = await source.update(s.id, skipped, { ifSeq: seq });
      if (saved?.pending) throw new Error("This date’s deletion is queued for syncing and has not been confirmed. Closing the editor does not cancel it.");
      offerUndo({ ...was, after: saved?.seq ?? 0 }, deletedSaid({ series, shared, day: was.day }, Date.now()), "Event deleted on this date.");
      keepDeleted(s.private, [s], "day", day);
      return;
    }
    const rest = which === "later" && series ? endBefore(s.value, day) : null;
    if (rest) {
      const saved = await source.update(s.id, rest, { ifSeq: seq });
      if (saved?.pending) throw new Error("The deletion of these dates is queued for syncing and has not been confirmed. Closing the editor does not cancel it.");
      offerUndo({ ...was, after: saved?.seq ?? 0 }, deletedSaid({ series, shared, day: was.day, later: true }, Date.now()), "Event deleted from this date on.");
      keepDeleted(s.private, [s], "later", day);
      return;
    }
    let removed = false;
    await source.batch([{ op: "del", id: s.id, ifSeq: seq }], { onApplied: () => { removed = true; } });
    if (!removed) throw new Error("The deletion has not been confirmed. It may still sync. Closing the editor does not cancel it.");
    offerUndo(was, deletedSaid({ series, shared }, Date.now()), "Event deleted.");
    keepDeleted(s.private, [s], "event");
  };

  const joining = joiningAt?.generation === openGen.current ? joiningAt.occurrence : undefined;
  // Answers every press (the buttons ignore the answer; "Join meeting" in joinAction.ts hands it back to the caller).
  const join = async (o: Occurrence): Promise<JoinAnswer> => {
    if (o.private || !o.value.live) return { joined: false, message: "This event has no live session to join." };
    const generation = openGen.current;
    const source = roomFor(o.private);
    const workspace = mini.context?.workspace, account = mini.context?.account;
    const inScope = () => !!source && generation === openGen.current && source === roomFor(o.private) &&
      workspace === mini.context?.workspace && account === mini.context?.account;
    if (joinFlight.current === generation) return { joined: false, message: "Already joining." };
    if (!inScope()) return { joined: false, message: "The schedule changed. Try again." };
    const reviewed = source?.get(o.eventId);
    const current = () => {
      if (!inScope() || !reviewed?.value.live || reviewed.pending) return false;
      const entry = source?.get(o.eventId);
      return !!entry?.value.live && !entry.pending && entry.seq === reviewed.seq;
    };
    const latest = reviewed && expandEvents(
      [{ id: o.eventId, value: reviewed.value, private: o.private, readOnly: o.readOnly }],
      { start: o.value.start, end: o.value.end },
    ).find(item => item.id === o.id);
    if (!current() || !latest || latest.repeating !== o.repeating ||
        latest.value.title !== o.value.title || latest.value.kind !== o.value.kind ||
        latest.value.start !== o.value.start || latest.value.end !== o.value.end) {
      setNotice(CHANGED);
      return { joined: false, message: CHANGED };
    }
    joinFlight.current = generation;
    setJoiningAt({ generation, occurrence: o.id });
    setNotice(null);
    try {
      const result = await joinInMini(o.eventId, o.repeating, o.value, undefined, current);
      if (result.ok) return { joined: true };
      const message = current() ? result.message : CHANGED;
      if (inScope()) setNotice(message);
      return { joined: false, message };
    } finally {
      if (joinFlight.current === generation) {
        joinFlight.current = undefined;
        if (generation === openGen.current) setJoiningAt(undefined);
      }
    }
  };

  const joinLink = (o: Occurrence, event: MouseEvent) => {
    const reviewed = (o.private ? ps : rs).entries.find((entry) => entry.id === o.eventId);
    const current = roomFor(o.private)?.get(o.eventId);
    if (current && !current.pending && current.seq === reviewed?.seq && current.value.link === o.value.link) {
      setNotice(null);
      return; // Leave ordinary browser link behavior intact for a confirmed occurrence.
    }
    event.preventDefault();
    setNotice("This event changed. Review it before joining.");
  };

  // "Join meeting" (joinAction.ts): from today's start, so an event that has just ended is told apart from one that is unknown.
  joiner.current = async (id) => {
    const t = Date.now();
    const found = pickJoinable(expandEvents(stored, { start: startOfDay(t), end: addDays(startOfDay(t), NEXT_DAYS) }), id, t);
    if (!("occ" in found)) return { joined: false, message: found.message };
    return joinOccurrence(found.occ, {
      join,
      linkIsCurrent: (o) => {
        const entry = (o.private ? ps : rs).entries.find((e) => e.id === o.eventId);
        const current = roomFor(o.private)?.get(o.eventId);
        return !!current && !current.pending && current.seq === entry?.seq && current.value.link === o.value.link;
      },
      openLinks: openMeetingLinks,
    });
  };

  noter.current = async ({ id, onlyMe, day }) => {
    const source = roomFor(onlyMe);
    if (!source || (onlyMe ? ps : rs).status === "loading") return null;
    const s = stored.find((e) => e.private === onlyMe && e.id === id), meeting = s && meetingId(id, onlyMe, s.value, day);
    if (!s || !meeting) return { message: "This event is not on your schedule any more." };
    const place = scheduleContext();
    const facts = () => (scheduleContext() === place ? meetingFacts(meeting, source.get(id)?.value ?? s.value, day, me, hour12) : null);
    const answer = await notesOf(notesClient, meeting, facts, mini.context?.workspace);
    return scheduleContext() === place ? answer : { message: "Schedule changed while the notes were opening. Try again." };
  };
  starter.current = async ({ id, onlyMe }) => {
    if ((onlyMe ? ps : rs).status === "loading") return null;
    const s = stored.find((e) => e.private === onlyMe && e.id === id);
    return s ? startBlock(mini, s.value, Date.now()) : { said: "That time is not on your schedule any more.", wrong: true };
  };
  opener.current = async ({ id, onlyMe, day }) => {
    const source = roomFor(onlyMe);
    if (!source || (onlyMe ? ps : rs).status === "loading") return null;
    if (!labs.bring) return { said: "“Have things ready for a meeting” is off in Labs.", wrong: true };
    const s = stored.find((e) => e.private === onlyMe && e.id === id);
    if (!s) return { said: "This event is not on your schedule any more.", wrong: true };
    const to = bringTo(id, onlyMe, !oneOff(s.value), day), items = broughtTo(await bring.read(to.event), to);
    if (roomFor(onlyMe) !== source) return { said: "Schedule changed while they were opening. Try again.", wrong: true };
    if (items.length === 0) return { said: "Nothing is on that list any more." };
    const done = await openAll(items, s.value.title, bringHost, () => true);
    return done.problem ? { said: done.problem, wrong: true } : { said: done.said };
  };

  const openItem = (it: OverlayItem, at?: HTMLElement) => {
    if (!ownsOverlayRoom()) return;
    setNotice(null);
    if (at && (offersTime(it) || canFinish(it) || canMove(it))) {
      const r = at.getBoundingClientRect();
      setDateMenu({ id: it.id, x: Math.max(0, Math.min(r.left, window.innerWidth - DATE_MENU_WIDTH)), y: r.bottom + 4 });
      return;
    }
    try { mini.ui.openView({ app: it.open.app, view: it.open.view, ...(it.open.params ? { params: it.open.params } : {}) }); }
    catch (e) { setNotice(`Could not open ${overlayApp(it)}: ${explain(e)}`); }
  };

  // ---------------------------------------------------------------- the River: planning a task as an Only me block
  // A planned block stays on this device: the Only me room, or the schedule itself only when it is a local one. It has
  // nobody else on it, so nobody is invited or told, and the River never changes an event that is already there.
  const planWhere = planTarget({ hasPrivate: privateRoom !== null, privateReadOnly: ps.readOnly, scopeKind: scope.kind, roomReadOnly: rs.readOnly });

  const blocksRead = rs.status !== "loading" && (privateRoom === null || ps.status !== "loading");
  // "Time for your dates" (Labs, dateTime.ts): an hour set aside for another app's date, where the River's blocks go, and an offer
  // to move it when the date has moved.
  const dateWhose = { stored, allMine: scope.kind === "personal" };
  /** Not the line "3 more from Chores", a date that is over, or while there is nowhere to keep the time: those open the app. */
  const offersTime = (it: OverlayItem) => labs.dateTime && planWhere !== null && blocksRead && isAhead(it, now) && appDates.items.some((i) => i.id === it.id);
  /** "Tick off from Schedule" (Labs): what its app lets a person mark done from here. */
  const canFinish = (it: OverlayItem) => !!it.done && (it.team ? true : labs.dateDone) && mayChange(it.done) && appDates.items.some((i) => i.id === it.id);
  /** A record the team shares is changed as the person: not by someone who may only look. */
  const mayChange = (how: { action: string } | { record: string }) => !("record" in how) || mini.collab.teamScope?.()?.capabilities.canWrite === true;
  const canMove = (it: OverlayItem) => !!it.move && mayChange(it.move);
  /** Says that a date was changed in its app, with the way back. */
  const sayChanged = (said: string, back: Extract<Changed, { ok: true }>["back"], backSaid: string) => {
    const place = scheduleContext();
    undoOffered("screen");
    dateUndo.current = { until: Date.now() + UNDO_KEY_MS, run: async () => {
      const r = await back();
      if (scheduleContext() !== place) return;
      if (r.ok) toast(backSaid); else setNotice(`That could not be taken back: ${r.why}`);
    } };
    if (typeof mini.ui.toast === "function") mini.ui.toast(said, UNDO); else setSpoken(`${said}.`);
  };
  const moveDate = async (it: OverlayItem, to: PutAt) => {
    const place = scheduleContext();
    setNotice(null); setInfo(null);
    const r = await appDates.move(it, to);
    if (!r || scheduleContext() !== place) return;
    const name = cut(it.title, 60), at = (r.ok && r.at) || movedItem(it, to);
    if (r.ok) sayChanged(`Moved “${name}” to ${itemWhen(at)} in ${overlayApp(it)}`, r.back, `“${name}” is back where it was`);
    else setNotice(`“${name}” was not moved: ${r.why}`);
  };
  const itemWhen = (it: OverlayItem) => (it.noEnd && it.start !== undefined ? `${daySaid(it.day)}, ${clock(it.start, hour12)}` : it.start !== undefined && it.end !== undefined ? whenSaid({ start: it.start, end: it.end }, now, hour12) : daySaid(it.day));
  const finish = async (it: OverlayItem) => {
    const { done, open: { app } } = it, place = scheduleContext();
    if (!done || finishing.current) return;
    finishing.current = true;
    setNotice(null); setInfo(null);
    try {
      if ("record" in done) {
        const r = await appDates.set(app, done.record, done.set);
        if (scheduleContext() !== place) return;
        if (!r.ok) { setNotice(`${overlayApp(it)} could not do that: ${r.why}`); return; }
        appDates.refresh(app);
        sayChanged(`${done.said} in ${overlayApp(it)}: ${cut(it.title, 60)}`, r.back, `Taken back in ${overlayApp(it)}: ${cut(it.title, 60)}`);
        return;
      }
      const back = undoOf(await mini.call<unknown>(done.action, done.input ?? {}), appDates.acts(app));
      if (scheduleContext() !== place) return;
      appDates.refresh();
      const said = `${done.said} in ${overlayApp(it)}: ${cut(it.title, 60)}`;
      if (back) {
        undoOffered("screen");
        dateUndo.current = { until: Date.now() + UNDO_KEY_MS, run: async () => {
          try { await mini.call(back.action, back.input); if (scheduleContext() !== place) return; appDates.refresh(); toast(`Taken back in ${overlayApp(it)}: ${cut(it.title, 60)}`); }
          catch (e) { if (scheduleContext() === place) setNotice(`That could not be taken back: ${explain(e)}`); }
        } };
        if (typeof mini.ui.toast === "function") mini.ui.toast(said, UNDO); else setSpoken(`${said}.`);
      } else toast(said);
    } catch (e) { if (scheduleContext() === place) setNotice(`${overlayApp(it)} could not do that: ${explain(e)}`); }
    finally { finishing.current = false; }
  };
  const mineIn = (span: Span) => expandEvents(stored, span).filter((o) => dateWhose.allMine || o.private || takesTimeOf(o, me, me));
  const mineBusy = (span: Span): Span[] => [...mineIn(span).map((o) => o.value), ...legsIn(span)];
  const menuItem = dateMenu ? appDates.items.find((i) => i.id === dateMenu.id) : undefined;
  const movingOne = movingItem ? appDates.items.find((i) => i.id === movingItem) : undefined;
  const timesFor = (it: OverlayItem) => asideTimes(it, mineBusy({ start: todayStart, end: addDays(Math.max(todayStart, dayFromKey(it.day) ?? todayStart), 1) }), now, hours ?? undefined);
  const menuTimes = menuItem && offersTime(menuItem) ? timesFor(menuItem) : null;
  const keepHour = async (it: OverlayItem, at: Span) => {
    const own = planWhere === "private", target = planWhere ? roomFor(own) : null;
    if (!target || !ownsOverlayRoom()) { setNotice("Your Only me events are not available right now, so no time was set aside."); return; }
    const value = asideBlock(it, me, at), id = crypto.randomUUID();
    setNotice(null); setInfo(null);
    try {
      const saved = await target.update(id, value, { ifSeq: 0 });
      if (roomFor(own) !== target || !numbered(saved)) return;
      const said = `Set aside ${whenSaid(at, now, hour12)} for “${cut(value.title, 60)}”${own && busyShown ? ". Others here see that you are busy then" : ""}`;
      offerUndo({ room: target, private: own, id, value: null, before: 0, after: saved.seq, day: at.start }, said, `${said}.`);
    } catch (e) { if (roomFor(own) === target) setNotice(`The time could not be set aside: ${explain(e)}`); }
  };
  const otherHour = (it: OverlayItem) => {
    const draft = asideDraft(it, timesFor(it)[0], now, planWhere === "private" ? "me" : "everyone");
    setAnchor(dayFromKey(draft.date) ?? todayStart);
    setOpen({ mode: "new", id: crypto.randomUUID(), draft, about: aboutDate(it) ?? undefined });
  };
  // Asked for from inside the date's own app: the form opens once the events are read, one form at a time.
  askedHour.current = () => {
    if (!dateAsk || !privateSettled || rs.status === "loading" || open) return;
    setDateAsk(null);
    if (!labs.dateTime) return;
    if (planWhere === null) { setNotice("Your Only me events are not available right now, so no time was set aside."); return; }
    otherHour(dateAsk);
  };
  const openKept = (s: Stored) => {
    const o = expandEvents([s], { start: s.value.start, end: s.value.end })[0];
    if (o) { setAnchor(startOfDay(s.value.start)); openOccurrence(o); }
  };
  /** "Away" on a trip's days, for a schedule others see: the form is filled in, and the person creates it or not. */
  const sayAway = (it: OverlayItem) => {
    const draft = scope.kind === "personal" || rs.readOnly ? null
      : awayDraft(it, stored.filter((s) => !s.private && samePerson(s.value.host, me)).map((s) => s.value), now);
    return draft ? () => { setAnchor(dayFromKey(draft.date) ?? todayStart); openNew(draft, true); } : undefined;
  };
  const openDuring = (o: Occurrence) => { setAnchor(startOfDay(o.value.start)); openOccurrence(o); };
  const moved = labs.dateTime && blocksRead ? movedDates(dateWhose, appDates.items, now)[0] : undefined;
  const movedClash = moved?.to ? expandEvents(stored.filter((s) => s !== moved.event), moved.to).find((o) => dateWhose.allMine || o.private || takesTimeOf(o, me, me)) : undefined;
  const settleMoved = async (m: MovedDate, to: Span | null) => {
    const own = m.event.private, target = roomFor(own), was = target?.get(m.event.id);
    if (!target || !was || movingDate.current) return;
    movingDate.current = true;
    setNotice(null); setInfo(null);
    try {
      const saved = await target.update(m.event.id, withDate(was.value, m, to), { ifSeq: was.seq });
      if (roomFor(own) !== target || !to || !numbered(saved)) return;
      const said = `Moved your time for “${cut(m.item.title, 60)}” to ${whenSaid(to, now, hour12)}`;
      offerUndo({ room: target, private: own, id: m.event.id, value: was.value, before: was.seq, after: saved.seq, day: was.value.start }, said, `${said}.`);
    } catch (e) { if (roomFor(own) === target) setNotice(explain(e)); }
    finally { movingDate.current = false; }
  };
  /** For the event's dialog: its date is no longer among what the app shows. */
  const forDate = (value: ScheduleEvent): EventDialogProps["about"] => {
    const { about } = value;
    const mine = about && appDates.items.find((i) => i.done && canFinish(i) && asideFor({ stored: [{ id: "", value, private: true, readOnly: false }], allMine: true }, i, value.start).length > 0);
    if (mine) return { said: `${overlayApp(mine)} has this on ${daySaid(mine.day)}.`, more: <div class="task-row"><Button size="sm" onClick={() => { setOpen(null); void finish(mine); }}>{mine.done?.label}</Button></div> };
    if (!labs.dateTime || !about || !appDates.picked.includes(about.app) || appDates.asking.has(about.app) || appDates.silent.has(about.app)) return undefined;
    return dateGone(value, appDates.items, rangeAround(now), DATES_LIMITS.dates, now) ? { said: `${appName(about.app, apps)} no longer shows the date this is for.` } : undefined;
  };

  // "Block out my week" (weekBlocks.ts): written where the River's blocks go, so nobody else is told.
  if (planWhere !== null && blocksRead) openBlocks.current = () => {
    const have = new Set(stored.map((s) => s.value.title));
    const choice = firstChoice(have);
    const first = blockEvents(choice, me, now).map((e) => e.start).sort((a, b) => a - b)[0];
    portfolio.close(); fit.setOpen(false);
    // A narrow pane shows one day at a time.
    setView((v) => (v === "week" || v === "day" ? v : window.innerWidth < 640 ? "day" : "week"));
    if (first !== undefined) setAnchor((a) => (view === "week" && startOfWeek(a, weekStart) === startOfWeek(first, weekStart) ? a : startOfDay(first)));
    setQuery(""); setMoreAt(null); setBlocks((b) => b ?? choice);
  };
  const blocksNow = blocks && planWhere !== null && (view === "week" || view === "day") ? blockEvents(blocks, me, now) : null;
  const addBlocks = async () => {
    const target = planWhere ? roomFor(planWhere === "private") : null, isPrivate = planWhere === "private";
    if (!blocks || addingBlocks) return;
    if (!target) { setNotice("Your Only me events are not available right now, so nothing was added."); return; }
    const made = blockEvents(blocks, me, Date.now()).map((value) => ({ id: crypto.randomUUID(), value }));
    setNotice(null); setInfo(null); setAddingBlocks(true);
    let failure: unknown;
    try { await target.batch(made.map((e) => ({ op: "set" as const, id: e.id, value: e.value, ifSeq: 0 }))); } catch (e) { failure = e; }
    setAddingBlocks(false);
    if (roomFor(isPrivate) !== target) return;
    const rows = made.flatMap((e) => { const now = target.get(e.id); return now ? [{ id: e.id, seq: now.seq }] : []; });
    if (rows.length < made.length) setNotice(`${rows.length ? "Some of the blocks" : "The blocks"} could not be added${failure === undefined ? "." : `: ${explain(failure)}`}`);
    if (!rows.length) return;
    setBlocks(null);
    const [one, ...others] = rows.map((r): Undoable<Room> => ({ room: target, private: isPrivate, id: r.id, value: null, before: 0, after: r.seq, day: now }));
    const said = `Added ${namesSaid(made.map((e) => e.value))}`;
    if (one) offerUndo({ ...one, also: others }, said, `${said}.`);
  };

  // "Add an event" from Chat (askedEvent.ts): an Only me event for this person, in the room planned blocks go to, never a team schedule.
  // Not ready while that room is still being read, so a repeated ask finds the event the first one wrote.
  creator.current = async (input) => {
    if ((planWhere === "private" ? ps.status : rs.status) === "loading") return null;
    return createAsked(input, {
      me, now: Date.now(), remindersOn: remind, newId: () => crypto.randomUUID(), inScope: ownsOverlayRoom,
      keepRemind: (ids, own) => { keepOwn(ids.map((id) => [id, own] as const)).catch((e) => setNotice(explain(e))); }, roomFor,
      plan: { hasPrivate: privateRoom !== null, privateReadOnly: ps.readOnly, scopeKind: scope.kind, roomReadOnly: rs.readOnly },
    });
  };
  undoer.current = async (input, app) => {
    if (planWhere && (planWhere === "private" ? ps : rs).status === "loading") return null;
    const room = planWhere ? roomFor(planWhere === "private") : null;
    return await putBackAsked(input, app ?? null, room, BEFORE) ?? (app === undefined ? { removed: false, message: NOT_YOURS } : undoAsked(input, app, room));
  };
  const ownRoom = () => (planWhere && ownsOverlayRoom() ? roomFor(planWhere === "private") : null);
  const ownLoading = () => planWhere !== null && (planWhere === "private" ? ps : rs).status === "loading";
  const reads = (app: string | null, person: boolean) => person || (app === null && chatReadsPrivate(mini.settings));
  changer.current = {
    change: async (input, app, person) => (ownLoading() ? null : changeAsked(input, { app, reads: reads(app, person) }, ownRoom(), BEFORE, Date.now())),
    remove: async (input, app) => {
      if (ownLoading()) return null;
      const id = typeof input === "object" && input !== null ? (input as { id?: unknown }).id : undefined, was = typeof id === "string" ? ownRoom()?.get(id) : undefined;
      const answer = await removeAsked(input, app, ownRoom(), BEFORE);
      if (answer.removed && was) keepDeleted(planWhere === "private", [{ id: was.id, value: was.value }], "event");
      return answer;
    },
  };
  saver.current = async (input) => {
    if (!blocksRead) return null;
    const { answer, written, said } = await saveDay(input, {
      me, now: Date.now(), room: planWhere ? roomFor(planWhere === "private") : null, project: mini.context?.project?.split("/").at(-1) ?? "", remindersOn: remind, newId: () => crypto.randomUUID(),
      taking: (range) => expandEvents(stored, range).filter((o) => dateWhose.allMine || o.private || takesTimeOf(o, me, me)),
    });
    if (written.length) fitWritten.current(written, said);
    return written.length ? { ...answer, ...await planWayBack(written, BEFORE) } : answer;
  };
  freer.current = () => (planWhere && (planWhere === "private" ? ps : rs).status === "loading" ? null
    : { room: planWhere ? roomFor(planWhere === "private") : null, place: scope.key });
  const riverDay = days[0];
  const currentRiverDay = useRef(riverDay);
  currentRiverDay.current = riverDay;
  const visiblePlan = planned?.day === riverDay ? planned : null;
  // The current receipt is the only exact link between a Board task and a planned block.
  const confirmedTaskId = visiblePlan && ownsOverlayRoom() &&
    (visiblePlan.private ? ps : rs).entries.some(entry => entry.id === visiblePlan.id && entry.seq === visiblePlan.seq)
    ? visiblePlan.taskId : undefined;
  const planAttempt = useRef(0);
  const cannotPlan = nowOnDay(riverDay, now) === 1440
    ? "This day has passed, so nothing can be planned on it. Your tasks are listed here to look at."
    : planWhere === null
      ? "Your Only me events are not open here, so a task cannot be planned without putting it where others see it."
      : null;
  const board = OVERLAY_APP.board;
  const tasksNote = gathered?.state.board === "access-denied"
    ? `Schedule isn’t allowed to read ${board} tasks.`
    : !shownSources.board
    ? "Tasks due are hidden. Turn them on in More to plan them."
    : gathered === null || gathered.state.board === "off" ? `Looking for ${board} tasks…`
    : gathered.state.board === "missing" ? `${board} is not installed here, so there are no tasks to plan.`
    : gathered.state.board === "unavailable" ? `${board} did not answer, so its tasks cannot be listed right now.`
    : null;

  const planTask = async (task: RiverTask, span: Reach) => {
    if (!riverRef.current || !ownsOverlayRoom()) return;
    setNotice(null); setInfo(null);
    const target = planWhere ? roomFor(planWhere === "private") : null;
    if (!planWhere || !target) { setNotice("Your Only me events are not available right now, so nothing was planned."); return; }
    const value = taskBlock(task, me, riverDay, span);
    const problem = eventProblem(value);
    if (problem) { setNotice(problem); return; }
    const pending = planning.current.get(target) ?? new Set<string>();
    if (pending.has(task.id)) return;
    planning.current.set(target, pending);
    pending.add(task.id);
    const attempt = ++planAttempt.current;
    const id = crypto.randomUUID();
    try {
      const entry = await target.update(id, value);
      if (attempt !== planAttempt.current || !riverRef.current || roomFor(planWhere === "private") !== target) return;
      setPlanned({ id, taskId: entry.pending ? undefined : task.id, day: riverDay, private: planWhere === "private", seq: entry.seq, title: value.title, when: rangeLabel(value.start, value.end, hour12) });
    } catch (e) {
      if (riverRef.current && attempt === planAttempt.current && riverDay === currentRiverDay.current && roomFor(planWhere === "private") === target) setNotice(explain(e));
    } finally {
      pending.delete(task.id);
    }
  };

  /** Take the block just planned back off, unless it was changed since (then it is opened like any other event). */
  const undoPlanned = async () => {
    const p = planned;
    if (!p || p.day !== currentRiverDay.current || latestPlan.current !== p || undoing.current.has(p)) return;
    setNotice(null); setInfo(null);
    const target = roomFor(p.private);
    const current = target?.get(p.id);
    if (!target || !current) { setPlanned(null); setInfo("That block is already gone."); return; }
    if (current.seq !== p.seq) { setPlanned(null); setNotice("That block changed after you planned it, so it was left as it is. Open it to delete it."); return; }
    const relevant = () => latestPlan.current === p && roomFor(p.private) === target;
    const onPlanDay = () => p.day === currentRiverDay.current;
    undoing.current.add(p);
    showUndoState(n => n + 1);
    try {
      await target.remove(p.id, { ifSeq: p.seq });
      if (relevant()) {
        setPlanned(null);
        if (onPlanDay()) setInfo(`Took “${p.title}” back off the day.`);
      }
    } catch (e) { if (relevant() && onPlanDay()) setNotice(explain(e)); }
    finally { undoing.current.delete(p); if (relevant()) showUndoState(n => n + 1); }
  };

  /** "Start focus" on a time this person set aside for a task (OpenFocus.tsx). A shared event never says what it is for. */
  const startFocus = (value: ScheduleEvent, own: boolean, planned: Span | null) => (own || !shared) && value.about &&
    <OpenFocus about={value.about} planned={planned} now={now} onError={(e) => setNotice(`Could not open Focus: ${explain(e)}`)} />;
  /** What an event the person sees alone was set aside for, for its dialog: a press opens it in its own app. */
  const forTask = (about: EventAbout | undefined, more?: ComponentChildren): EventDialogProps["about"] => {
    const said = aboutSaid(about);
    return about && said ? { said, title: about.title, more, open: () => {
      // `at`: Terminal answers a press once, not again when its window comes back.
      const context = taskPlace(about, mini.context);
      try { mini.ui.openView({ app: about.app, view: "main", params: { task: about.task, ...(about.app === TERMINAL_APP ? { at: Date.now() } : {}) }, ...(context ? { context } : {}) }); }
      catch (e) { setNotice(`Could not open that ${aboutThing(about)}: ${explain(e)}`); }
    } } : undefined;
  };

  /** The same for a block of to-dos from Notes, which only "Fit my tasks" makes: with its switch off, nothing about them is shown. */
  const forTodos = (value: ScheduleEvent): EventDialogProps["about"] => {
    const of = labs.fitTasks ? todosOf(value) : [];
    return of.length > 0 ? { said: todosSaid(of.length), more: <NoteTodos value={value} of={of} fit={fit} now={now} /> } : undefined;
  };

  /** Why the time in the open window is not needed any more: its own window says so, with a press that frees it. */
  const notNeeded = editing && (!shared || editing.private) ? spent.why(editing.value) : null;

  const openTask = (t: RiverTask) => {
    if (!ownsOverlayRoom()) return;
    setNotice(null);
    try { mini.ui.openView({ app: t.open.app, view: t.open.view, ...(t.open.params ? { params: t.open.params } : {}) }); }
    catch (e) { setNotice(`Could not open ${OVERLAY_APP.board}: ${explain(e)}`); }
  };

  // The Agenda counts down to the one event that starts next (within COUNTDOWN_AHEAD), on the day it starts.
  const agendaNextId = view !== "agenda" ? undefined : shown
    .filter((o) => o.value.start > now && o.value.start - now <= COUNTDOWN_AHEAD && !isWholeDays(o.value))
    .sort((a, b) => a.value.start - b.value.start)[0]?.id;
  // Free time left today in working hours (lengths.ts), counted from every event, whatever the search shows.
  const todayFree = view === "agenda" && days.includes(todayStart)
    && (hours === null || worksOn(todayStart, hours)) ? freeLeft(occurrences.map((o) => o.value), todayStart, now, hours ?? undefined) : 0;
  /** Somebody is away, or has times to take. */
  const saysOn = (d: number) => awayOn(teamAway.all, dayKey(d)).length > 0 || openOn(meets.open, d) !== null;
  const agenda = (view === "year" ? [] : days)
    .map((d) => {
      const on = overlaysOnDay(overlays, d);
      return {
        day: d,
        items: shown.filter((o) => o.value.start < addDays(d, 1) && o.value.end > d).sort((a, b) => a.value.start - b.value.start),
        allDay: on.allDay,
        timed: on.timed,
        marks: marks.filter((m) => m.start < addDays(d, 1) && m.end > d),
        // Who is away, and times to take: said at the head of the day, also of a day with nothing else on it. A search is for what is planned.
        says: saysOn(d),
        // Every week the same, so it brings no day into the list by itself.
        kept: keptOn(keptShown, d),
        away: awayIn(away, { start: d, end: addDays(d, 1) }),
      };
    })
    .map((g) => ({ ...g, planned: g.items.length > 0 || g.allDay.length > 0 || g.timed.length > 0 || g.marks.length > 0 || g.away.length > 0 }))
    .filter((g) => g.planned || (g.says && !q));

  const agendaOffline = scope.kind !== "personal" && room.status === "offline";
  const agendaEmptyTitle = agendaOffline
    ? "Shared events can’t be confirmed while offline."
    : only && !q ? `Nothing of ${project.name} is planned this week.` : q ? `Nothing this week matches “${query.trim()}”.` : "Nothing is planned this week.";

  /** Only the chosen labels keep the screen empty: it says so, and one press shows everything again. */
  const labelEmpty = byLabel && shown.length === 0 && drawn.length > 0 ? `No ${q ? "match" : "event"} here for ${onlySaid(labels.kept, onlyLabels)}.` : null;
  /** The Agenda has nothing to show. When nothing is planned at all, its New event is the one that stands out, not the bar's. */
  const agendaEmpty = view === "agenda" && !agenda.some((g) => g.planned), offersNew = agendaEmpty && canCreate && agendaEmptyTitle === "Nothing is planned this week.";
  const newEvent = () => (labs.typeEvent ? setOpen({ mode: "line" }) : openNew(plainDraft(now)));

  /** One kept from an Only me event makes one too, where there is that choice. */
  const templateSeen = (t: EventTemplate): Visibility => (t.own && chooseVisibility ? "me" : defaultVisibility);
  /** Whether what there is to talk about has no list of its own: only this person sees the event, so it goes in the notes. */
  const pointsInNotes = (v: Visibility) => scope.kind === "personal" || (chooseVisibility && v === "me");
  const newFrom = (t: EventTemplate, base = plainDraft(Date.now()), then?: (d: Draft) => Draft) => {
    const id = crypto.randomUUID();
    setTemplatesOpen(false); setTemplateMenu(null);
    setOpen({ mode: "new", id, draft: startFrom.open(id, t, base, me, templateSeen(t), then) });
  };
  const templateUndo = (text: string, undo: () => Promise<void>) => {
    undoOffered("screen");
    dateUndo.current = { until: Date.now() + UNDO_KEY_MS, run: async () => { try { await undo(); toast("Taken back"); } catch (e) { setNotice(explain(e)); } } };
    if (typeof mini.ui.toast === "function") mini.ui.toast(text, UNDO); else setSpoken(`${text}.`);
  };
  /** "Keep as a template", from an event's menu or its form. */
  const keepTemplate = async (value: ScheduleEvent, own: boolean, on: string, points: readonly string[]) => {
    const t = templateOf(value, { id: crypto.randomUUID(), me, own, on, points });
    let instead = "";
    try {
      const did = await templates.change((now) => {
        const k = keptTemplate(now, t);
        if ("made" in k) return { list: k.list, said: `Kept “${cut(k.made.name, 40)}” as a template` };
        instead = "had" in k ? `“${cut(k.had.name, 40)}” is a template already` : "That is as many templates as there is room for. Delete one first.";
        return null;
      });
      if (did) templateUndo(did.said, did.undo); else { toast(instead); setSpoken(instead); }
    } catch (e) { toast(explain(e), true); }
  };
  const templateOfStored = (s: Stored, day: string) => {
    const beside = daysOfEvent(stored, s), on = beside.length > 1 ? onOfDays(beside) : "";
    void keepTemplate(s.value, s.private, on, s.private ? [] : talk.points({ event: s.id, day }).map((p) => p.text));
  };
  /** A template's points go on the event once it is on the schedule here, which can be a moment after it was saved. */
  const addPoints = async (id: string, points: readonly string[]) => {
    const from = scheduleContext();
    for (let i = 0; i < 40 && scheduleContext() === from; i++) {
      const e = roomRef.current?.get(id)?.value;
      if (!e) return;
      try { await talk.add({ event: id, day: dayKey(e.start), start: e.start, end: e.end }, [...points]); return; }
      catch (failed) { if (i === 39) setNotice(`“${cut(e.title, 60)}” was added, but not what to talk about: ${explain(failed)}`); }
      await new Promise((r) => window.setTimeout(r, 100));
    }
  };
  /** A template dropped on the Week: on the schedule at once, with an Undo. One that needs an answer first opens the form there. */
  const placeTemplate = async (t: EventTemplate, start: number) => {
    const visibility = templateSeen(t), target = roomFor(visibility === "me" && chooseVisibility), day = startOfDay(start);
    const base = newDraft(Date.now(), { start, end: start + MINUTE * 60 }, visibility), draft = draftFrom(t, base, me, visibility);
    const made = eventOf(draft, me, nameable), id = crypto.randomUUID();
    if (!made || !target || (t.on && t.on !== String(new Date(day).getDay()) && t.fields.repeat === "weekly") || dayFor(t, day) !== day || eventProblem(made) || sendsLater(target)) { newFrom(t, base); return; }
    const inNotes = pointsInNotes(visibility);
    startFrom.open(id, t, base, me, visibility);
    const value = keptIn(target, startFrom.finish(id, made, inNotes));
    setNotice(null); setInfo(null);
    try {
      const saved = await target.update(id, value, { ifSeq: 0 });
      if (roomFor(target === privateRef.current) !== target) return;
      if (saved.pending) { setInfo(`“${value.title}” is queued for syncing.`); return; }
      landing.current = { eventId: id, day: dayKey(value.start), until: Date.now() + LANDING_MS };
      if (q && !matches(value, q)) setQuery("");
      offerUndo({ room: target, private: target !== room, id, value: null, before: 0, after: saved.seq, day: value.start, noun: "event" }, addedSaid(value, Date.now(), hour12), `Added “${value.title}”, ${spokenSpan(value, hour12)}.`);
      daysAway.added(id, value);
      if (!inNotes && t.points.length > 0) await addPoints(id, t.points);
    } catch (e) { setNotice(`“${cut(value.title, 60)}” was not added: ${explain(e)}`); }
  };
  const saveFrom = (request: NewEvent, value: ScheduleEvent, visibility: Visibility, on?: string): Promise<void> => {
    const inNotes = pointsInNotes(visibility), points = inNotes ? [] : startFrom.points(request.id);
    const saving = saveNew(request, startFrom.finish(request.id, value, inNotes), visibility, on);
    return points.length > 0 ? saving.then(() => { void addPoints(request.id, points); }) : saving;
  };

  const agendaKey = countedKeys();

  const chooseView = (next: View) => {
    if (next !== view) portfolio.close();
    setView(next);
  };
  const openDay = (day: number) => { setAnchor(day); chooseView("day"); };

  // The menu of one event (EventMenu.tsx), and Delete on the one that has the keyboard.
  const storedOf = (o: Occurrence) => stored.find((s) => s.id === o.eventId && s.private === o.private);
  /** Off this person's own schedule at once, with an Undo. What others see too is deleted from the event itself. */
  const mayDelete = (o: Occurrence) => !o.readOnly && (o.private || scope.kind === "personal") && !!storedOf(o);
  const deleteHere = (id: string) => {
    const o = occurrences.find((x) => x.id === id), s = o && storedOf(o);
    const seq = o && (o.private ? ps : rs).entries.find((e) => e.id === o.eventId)?.seq;
    if (!o || !s || seq === undefined || !mayDelete(o)) return;
    setNotice(null); setInfo(null); setSpoken(""); offerOnly(null);
    const cards = () => [...(page.current?.querySelectorAll<HTMLElement>("button[data-occ]") ?? [])];
    const at = cards().findIndex((c) => c.dataset.occ === id);
    void removeEvent(s, seq, "one", o.day, undefined).then(() => requestAnimationFrame(() => {
      // The keyboard goes to the event that took its place, so a second Delete, or an arrow, goes on from there.
      if (document.activeElement && document.activeElement !== document.body) return;
      const left = cards();
      left[Math.min(Math.max(at, 0), left.length - 1)]?.focus({ preventScroll: true });
    }), (e) => setNotice(explain(e)));
  };
  /** On how many events here each label is. */
  const labelsUsed = () => { const n = new Map<string, number>(); for (const s of stored) { const l = labels.of(s.id); if (l) n.set(l.id, (n.get(l.id) ?? 0) + 1); } return n; };
  const eventMenu = useEventMenu(page, onShortcut.current !== null, deleteHere);
  // Several events at once (PickEvents.tsx): picked in the week, the month or the agenda, then moved, copied or deleted together.
  const picked = usePicked(page, shown, onShortcut.current !== null && !eventMenu.at && view !== "river");
  const pickedDays = (days: number) => { const { first, last } = reach(picked.items, days), day = (at: number) => new Date(at).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }); return dayKey(first) === dayKey(last) ? day(first) : `${day(first)} to ${day(last)}`; };
  /** Everything of the plan or nothing: what went through before a refusal is taken back. */
  const writePicked = async (p: PickPlan, said: string) => {
    if (p.changes.length === 0) throw new Error(p.cannot.join(" ") || "There is nothing to change.");
    const parts = [false, true].map((own) => ({ own, target: roomFor(own), list: p.changes.filter((c) => c.private === own) })).filter((x) => x.list.length > 0);
    for (const { target } of parts) { if (!target) throw new Error("That schedule is not available right now."); wantsOnline(target, "You can change several events at once"); }
    const undo: Undoable<Room>[] = [];
    let failure: unknown;
    for (const { own, target, list } of parts) {
      if (!target || failure !== undefined) continue;
      const { written, error } = await write(target, list);
      undo.push(...written.map((w): Undoable<Room> => ({ ...dayUndo(target, own, w), noun: p.made.length ? "weekday" : "event" })));
      if (error !== undefined || written.length < list.length) failure = error ?? new Error("The change is queued for syncing and has not been confirmed.");
    }
    const [first, ...others] = undo, all = first && { ...first, also: others };
    if (failure !== undefined) {
      const back = all ? await takeBackAll({ ...all, noun: "event" }) : null;
      throw new Error(back && (back.rest || back.changed || back.queued) ? `Only some of them were changed. Look at each of them. ${explain(failure)}` : `${explain(failure)} Nothing was changed.`);
    }
    if (all) offerUndo(all, said, `${said}.`);
    // What is kept beside a date that is an event by itself now goes along; it is changed either way.
    void labels.follow(p.made.map(({ from, id }) => [from.eventId, id] as const));
    for (const { from, id } of p.made) {
      const of = { id: from.eventId, day: from.day }, own = minds ? ownOf(minds, of.id, of.day) : undefined, series = p.changes.find((c) => c.before && c.id === from.eventId && c.private === from.private)?.before;
      if (own) keepOwn([[id, own]]).catch(() => { /* the usual reminders come */ });
      if (project.has({ eventId: from.eventId, private: from.private })) project.made({ id, private: from.private, title: from.value.title });
      await bring.follow(bringTo(from.eventId, from.private, false, "").event, bringTo(id, from.private, false, "").event, { day: from.day, onwards: false }).catch(() => { /* it is still with the series */ });
      const there = { event: from.eventId, day: from.day };
      if (!from.private && series && (talk.points(there).length > 0 || !isEmpty(talk.left(there)))) await talk.follow({ event: from.eventId, start: from.value.start, of: series.start }, id).catch(() => { /* it is still with the series */ });
    }
    if (p.cannot.length) setInfo(p.cannot.join(" "));
  };
  const doPicked = async (act: PickAct, days: number, keep: boolean) => {
    setNotice(null); setInfo(null); setSpoken(""); offerOnly(null);
    const items = act === "copy" ? picked.items : picked.items.filter((o) => !o.readOnly), newId = () => crypto.randomUUID();
    if (act === "copy") {
      const { asks, cannot } = planCopies(items, days, { me, keep, goes: (own) => (own ? ownCopies : sharedCopies), allMine: scope.kind === "personal", newId });
      if (asks.length === 0) throw new Error(cannot.join(" "));
      const answer = await addAll(asks.map((a) => ({ ...a, from: a.from.eventId })), "the events", (n) => `Copied ${nOf(n)} to ${pickedDays(days)}`), there = new Set([...answer.added, ...answer.queued]);
      const own = minds ? asks.flatMap((a) => { const o = there.has(a.id) ? ownOf(minds, a.from.eventId, a.from.repeating ? a.from.day : undefined) : undefined; return o ? [[a.id, o] as const] : []; }) : [];
      void labels.follow(asks.flatMap((a) => (there.has(a.id) ? [[a.from.eventId, a.id] as const] : [])));
      if (own.length) keepOwn(own).catch(() => { /* the usual reminders come */ });
      if (answer.why || there.size < asks.length) throw new Error(`${there.size} of ${nOf(asks.length)} were copied. ${answer.why}`);
      if (cannot.length) setInfo(cannot.join(" "));
    } else {
      const rows = stored.flatMap((s): Row[] => { const e = (s.private ? ps : rs).entries.find((x) => x.id === s.id); return e && !roomFor(s.private)?.get(s.id)?.pending ? [{ ...s, seq: e.seq }] : []; });
      if (act === "delete") {
        const plan = planDelete(items, rows);
        // A date that has begun had its leader: without a word about it, everyone after it would move up.
        for (const o of items) if (!o.private && turns.series(o.eventId)?.kept) await turns.held(o.eventId, o.day).catch(() => { /* whoever leads after it may move up by one */ });
        await writePicked(plan, `Deleted ${nOf(items.length - plan.cannot.length)}`);
        if (scope.kind !== "personal") for (const c of plan.changes) if (!c.private && !c.after) eventGone(c.id);
      } else {
        // Whose turn it is goes by the dates of the series, which one date at a time can settle and several at once cannot.
        const turning = items.filter((o) => o.repeating && !o.private && turns.series(o.eventId)?.kept), plan = planMove(items.filter((o) => !turning.includes(o)), rows, days, newId);
        for (const title of new Set(turning.map((o) => o.value.title))) plan.cannot.push(`People take turns leading “${title}”. Open the date to move it.`);
        await writePicked(plan, `Moved ${nOf(items.length - plan.cannot.length)} to ${pickedDays(days)}`);
        portfolio.close();
        setAnchor(reach(items, days).first);
      }
    }
    picked.clear();
    setPickAct(null);
  };
  const actPicked = (act: PickAct, days?: number) => {
    // Straight away where a drag would do it too, or where they are nobody else's; an Undo takes it back.
    const alone = act === "delete" && picked.items.every((o) => o.readOnly || o.private || scope.kind === "personal");
    if (days !== undefined || alone) void doPicked(act, days ?? 0, false).catch((e) => setNotice(explain(e))); else setPickAct(act);
  };
  const menuOn = eventMenu.at ? occurrences.find((o) => o.id === eventMenu.at?.id) : undefined;
  // An event that somebody else deletes takes its menu with it.
  useEffect(() => { if (eventMenu.at && !menuOn) eventMenu.close(); }, [eventMenu, menuOn]);

  // The header's More menu: the other apps' dates to show, a retry for Tasks due, the shared portfolio milestones, and
  // calendar files (export, import). It is drawn only when at least one of those applies here.
  const unavailableShown = offered.filter((s) => shownSources[s] && gathered?.state[s] === "unavailable");
  // Calendar files. Export is everything this person sees here; import only ever adds, and never to where others see it:
  // in a shared schedule the events become Only me events, in a personal one they join the schedule (already theirs alone).
  const importTo: "private" | "own" | null = privateRoom !== null ? (ps.readOnly ? null : "private") : scope.kind === "personal" && !rs.readOnly ? "own" : null;
  const canExport = stored.length > 0;
  takeBrought.current = (files) => {
    // Not while the schedule is still being read: what is in it already is left out of the review.
    if ((privateRoom !== null ? ps : rs).status === "loading") return false;
    if (importTo === null) return "You can look at this schedule, not add to it.";
    setBrought(files);
    setMoving("import");
  };
  const exportEvents = (fromToday: boolean) => {
    setNotice(null); setInfo(null); setMoving(null);
    const going = fromToday ? stored.filter((s) => !isPast(s.value, todayStart)) : stored;
    const name = `schedule-${dayKey(Date.now())}.ics`;
    const text = toIcs(going.map((s) => { const own = minds?.own.get(s.id); return { id: s.id, value: s.value, ...(own ? { remind: own } : {}) }; }), { now: Date.now() });
    if (!downloadText(name, text, ICS_MIME)) { setNotice("Schedule could not save a file here."); return; }
    const mine = scope.kind !== "personal" && going.some((s) => s.private);
    setInfo(`Exported ${eventsSaid(going.length)} to ${name}.${mine ? " The file includes your Only me events." : ""}`);
  };
  // The choice is made where an Only me event is; here it can always be found again, and one press takes back everything.
  const sharesBusy = busy.on || busy.elsewhere;
  const offersBusy = busy.state === "ready" && !busy.readOnly && (privateRoom !== null || sharesBusy);
  const switchBusy = () => {
    setNotice(null); setInfo(null);
    const away = busy.offline;
    (sharesBusy ? busy.stop() : busy.start()).then(() => {
      if (!ownsOverlayRoom()) return;
      setInfo(!sharesBusy ? WHAT_OTHERS_SEE : away ? "You are offline. Others stop seeing when you are busy once you are back online." : "Others here no longer see when you are busy.");
    }, (e) => { if (ownsOverlayRoom()) setNotice(explain(e)); });
  };
  // Days away: the one place where a person says theirs, changes them and takes them back.
  const offersAway = teamAway.state === "ready" && !teamAway.readOnly;
  const nextAway = teamAway.mine[0];
  const offersHours = meets.open.length > 0 || meets.state === "failed" || (meets.state === "ready" && !meets.readOnly);
  const offersKept = kept.state === "failed" || (kept.state === "ready" && (!kept.readOnly || kept.times.length > 0));
  const openMeets = (at: HoursAt) => { setNotice(null); setInfo(null); setMeetsOpen(at); };
  const wentShown = labs.weekWent && view === "week";
  const hoursWords = hours ? hoursSaid(hours, { hour12, weekStart, lunch: true }) : undefined;
  /** Rejects when the setting could not be written, for the form to say. */
  const keepHours = async (next: WorkHours | null) => {
    const before = hours;
    await mini.updateSettings({ [HOURS_KEY]: next });
    // The host tells every window; this one does not wait for it.
    setHours(next);
    setHoursKept({ before, after: next });
    setHoursOpen(false);
  };
  // "Find what was said" (Labs, saidFound.ts): only read through once something is typed.
  const saidLines = labs.findSaid && q ? findSaid(talk.said(), q) : [];
  // "Your next steps" (Labs, nextSteps.ts): from the agendas of this schedule, so there is none without them.
  const stepsShown = labs.nextSteps && talk.state !== "off";
  // "Catch up on meetings" (Labs, catchUp.ts): the last two weeks, gone through only while the menu or the list is open.
  const catchShown = labs.catchUp && talk.state !== "off";
  const caught = catchShown && (catching || moreAt) && talk.state === "ready" ? caughtUp({
    occurrences: expandEvents(stored.filter((s) => !s.private), { start: caughtFrom(now), end: now }), now, me: me.id, seen,
    left: (o) => talk.left({ event: o.eventId, day: o.day }), mine: (o) => takesTimeOf(o, me, me), missed: (o) => whoOf(o)?.mine?.answer === "no",
  }) : [];
  const closeCaught = () => {
    setCatching(false);
    const at = Date.now();
    setSeen(at);
    if (seenKey) mini.cap("storage.kv", "set", { key: seenKey, value: { at } }).catch(() => { /* called new again next time */ });
  };
  /** "Copy a week's plan" (weekText.ts): the week on screen, or the one going on in a month that holds it. */
  const copiesWeek = stored.length > 0;
  /** Without what an Undo, or somebody else, put on the schedule again. Not before it was read: until then all of it looks gone. */
  const deletedItems: DeletedItem[] = [...(rs.status === "loading" ? [] : deletedBefore.shared.map((d) => ({ d, own: false }))), ...(!privateRoom || ps.status === "loading" ? [] : deletedBefore.own.map((d) => ({ d, own: true })))]
    .filter(({ d, own }) => !isBack(d, (id) => stored.find((s) => s.id === id && s.private === own)?.value)).sort((a, b) => b.d.at - a.d.at);
  const fitRow = fitShown && !moreAt?.fitOnLine;
  // "Clashes" (clashList.ts): looked for only while the menu or its dialog is open.
  const holdsOf = (o: Occurrence) => keptClear(o.value, travelOf(o), null);
  const clashing = (moreAt || clashesOpen) && rs.status !== "loading" && (privateRoom === null || ps.status !== "loading") ? clashPairs(goesTo({ start: now, end: addDays(todayStart, CLASH_DAYS) }).filter((o) => o.value.start < addDays(todayStart, CLASH_DAYS)), now, holdsOf) : [];
  const newClashes = clashing.filter((c) => !leftClashes.includes(c.key));
  const clashRows = (): ClashRow[] => {
    const range = { start: todayStart, end: addDays(todayStart, CLASH_DAYS + MOVE_DAYS + 1) }, all = expandEvents(stored, range), mine = new Set(goesTo(range).map((o) => o.id));
    return clashing.map((pair) => {
      const o = movesOf(pair, me, scope.kind === "personal");
      if (!o) return { pair, move: null };
      const own = travelOf(o), people = o.private || scope.kind === "personal" ? [] : peopleOn(o.value).filter((p) => !samePerson(p, me));
      const taken = [...takenAround(o, all, me, (x) => (mine.has(x.id) ? keptClear(x.value, travelOf(x), own) : null)), ...others.shown,
        ...busyOf(busy.shared, people).flatMap((b) => b.spans), ...awaySpans(teamAway.all, [me, ...people]), ...(o.private ? [] : keptSpans(kept.times, range))];
      return { pair, move: { o, to: freeTimeFor(o, taken, now, hours ?? undefined), told: people.length > 0 } };
    });
  };
  const leaveClash = (key: string, on: boolean) => {
    setLeftClashes((was) => withLeft(was, key, on));
    mini.cap<{ value?: unknown }>("storage.kv", "get", { key: LEFT_KEY }).then((r) => mini.cap("storage.kv", "set", { key: LEFT_KEY, value: withLeft(readLeft(r?.value), key, on) })).catch(() => { /* for this session only */ });
  };
  /** One of the two goes to the time that was offered; of a series only that date. The message and the dialog can both take it back. */
  const moveClash = async (o: Occurrence, to: Span): Promise<() => void> => {
    const s = stored.find((e) => e.private === o.private && e.id === o.eventId), entry = (o.private ? ps : rs).entries.find((e) => e.id === o.eventId);
    if (!s || !entry) throw new Error("This event changed a moment ago. Look at it again.");
    const source = reviewedRoom(s, entry.seq), value = { ...oneOf(s.value, o.value), ...to }, problem = eventProblem(value);
    if (problem) throw new Error(problem);
    try {
      if (o.repeating) await changeOne({ room: source, private: s.private, id: s.id, series: s.value, before: entry.seq, seq: entry.seq, at: o.value.start, value, from: originOf(s.id) });
      else {
        const next = { ...s.value, ...to }, saved = await source.update(s.id, next, { ifSeq: entry.seq });
        if (!saved || !numbered(saved)) throw new Error("The move is waiting to be sent, and goes out when you are back online.");
        offerUndo({ room: source, private: s.private, id: s.id, value: s.value, before: entry.seq, after: saved.seq, day: s.value.start }, movedSaid(s.value, next, false, Date.now(), hour12), `“${next.title}” is now ${spokenSpan(next, hour12)}.`);
      }
    } catch (e) { throw new Error(explain(e)); }
    return () => undoLast.current?.();
  };
  const moreGroups = useMenuGroups("schedule-more");
  /** The line of labels has the way to edit them, so the menu has it only while that line is not there. Before the first label, which is made on an event, there is nothing to edit. */
  const labelRow = labels.kept.labels.length > 0 && (view === "river" || !(byLabel || drawn.some((o) => labels.of(o.eventId))));
  const moreRows = offered.length + 1 + [labelRow, clashing.length > 0, labs.appDates || offersTeamDates, unavailableTasks, portfolio.applies, canExport, importTo !== null, canCreate, copiesWeek, restCan, stepsShown, catchShown, fitRow, repeatShown, wentShown, labs.everyonesDay && view === "day",
    offersAway, teamAway.state === "failed", offersKept, meets.open.length > 0, meets.state === "failed" || (meets.state === "ready" && !meets.readOnly), offersBusy, labs.shareFree, labs.workHours].filter(Boolean).length;
  /** The person's own switch for reminders, also in Schedule's settings. */
  const switchRemind = async () => {
    const on = !remind;
    try { await mini.updateSettings({ [REMINDER_KEY]: on }); } catch (e) { toast(`Could not change the reminder: ${explain(e)}`, true); return; }
    setRemind(on);
    toast(on ? `Mini reminds you ${usualWords ? `${usualWords} your events` : remindsOf.replace("my", "your").replace("I", "you")}, while it is open.` : "Reminders are off.");
  };
  /** From the form of one event: for every event as in More, or only for those with times of their own, so that the others stay quiet. */
  const turnOnReminders = async (every: boolean) => {
    if (!every) await keepUsual({ timed: [], whole: [] });
    // "For all my events" has to mean it, also where nothing was left as the usual.
    else if (minds && usualTimes(minds).timed.length === 0) await keepUsual({ ...usualTimes(minds), timed: FIRST_USUAL.timed });
    try { await mini.updateSettings({ [REMINDER_KEY]: true }); } catch (e) { throw new Error(`Could not turn reminders on: ${explain(e)}`); }
    setRemind(true);
  };
  /** The reminders in the form. `s`: the event that is open; its choice stands on the first of its weekdays when it is on several. */
  const remindFor = (s?: Stored, day?: string, days?: DayKept[]): EventDialogProps["remind"] => minds && {
    minds, on: remind, hour12, mine: !s || s.private || scope.kind === "personal" || [s.value.host, ...s.value.attendees].some((p) => p.id === me.id),
    onTurnOn: turnOnReminders, onUsual: setUsual,
    of: (which) => (s ? ownText((which === "one" && day ? minds.own.get(dateKey(s.id, day)) : undefined) ?? minds.own.get(days?.[0]?.id ?? s.id)) : undefined),
    take: (chosen) => { mindAsked.current = chosen; },
    only: async (text, which) => {
      if (!s) return;
      const whole = isWholeDays(s.value), usual = usualTimes(minds)[whole ? "whole" : "timed"];
      // The usual for one date of a series that has times of its own is said for that date: without it the date would go with the series.
      const own = ownFromText(text) ?? (which === "one" && minds.own.has(s.id) ? { times: usual, ...(whole ? { whole: true as const } : {}) } : undefined), ids = which === "one" && day ? [dateKey(s.id, day)] : days?.map((d) => d.id) ?? [s.id];
      await keepOwn(ids.map((id) => [id, own] as const));
      setSpoken(own?.times.length ? `Mini reminds you ${timesSaid(own.times, !!own.whole, hour12)}.` : own ? "No reminder for this event." : "The usual reminders, as for your other events.");
    },
  };
  const moreRow = (run: () => void) => {
    setMoreAt(null);
    run();
    moreWrap.current?.querySelector("button")?.focus();
  };

  // One banner at a time, the most important first; "N more" steps to the next.
  type Notice = { key: string; tone?: "danger"; role: "status" | "alert"; body: ComponentChildren; action?: ComponentChildren; dismiss?: () => void };
  const banners: Notice[] = [];
  if (privateRecovery && privateRecovery !== "loading") {
    banners.push({ key: "private-failed", tone: "danger", role: "alert", body: privateRecovery.message,
      action: <Button size="sm" onClick={privateRecovery.retry}>Retry opening Only me events</Button> });
  }
  if (refused) {
    banners.push({ key: "refused", tone: "danger", role: "alert", body: refused.message, dismiss: () => setRefused(null),
      action: refused.words ? <Button size="sm" onClick={() => { void copyText(refused.words).then((ok) => toast(ok ? "Copied what you wrote" : "Mini could not copy that", !ok)); }}>Copy what you wrote</Button> : undefined });
  }
  if (notice) banners.push({ key: "notice", tone: "danger", role: "alert", body: notice, dismiss: () => setNotice(null) });
  if (privateRecovery === "loading") banners.push({ key: "private-loading", role: "status", body: "Opening your Only me events…" });
  if (showGridReceipt || info || onlyThisNow) {
    banners.push({ key: showGridReceipt ? "receipt" : "info", role: "status",
      body: showGridReceipt ? `The timing change was queued for syncing. It wasn’t confirmed at submission.${info ? ` ${info}` : ""}` : info ?? (onlyThisNow?.oneDay ? `Every ${longDay(weekdayOf(onlyThisNow.from))} was changed. The other days stay as they were.` : EVERY_TIME),
      action: !showGridReceipt && onlyThisNow ? <Button size="sm" onClick={() => keepOnlyThis(onlyThisNow)}>Change only {dayFromKeyLabel(dayKey(onlyThisNow.from))}</Button>
        : !showGridReceipt && askCover && info === askCover.said && mini.collab.away && scope.role !== "guest" ? <Button size="sm" onClick={() => { setInfo(null); mini.collab.away?.(askCover.ask); }}>{askLabel(askCover.ask)}</Button> : undefined,
      dismiss: () => { setInfo(null); if (showGridReceipt) setQueuedGridRoom(undefined); else offerOnly(null); } });
  }
  if (hoursKept && labs.workHours) {
    const back = hoursKept.before;
    banners.push({ key: "hours", role: "status", body: hoursWords ? `Your working hours are ${hoursWords}.` : `Your working hours are Monday to Friday, ${commonSaid(hour12)}, as before.`,
      action: <Button size="sm" onClick={() => { keepHours(back).then(() => setHoursKept(null), () => setNotice("Your hours could not be put back. Open My working hours to change them.")); }}>Undo</Button>,
      dismiss: () => setHoursKept(null) });
  }
  if (moved) {
    const { to } = moved;
    banners.push({ key: "date-moved", role: "status",
      body: `${movedDateSaid(moved, now, hour12)}${movedClash ? ` “${cut(movedClash.value.title, 60)}” is at the new time already.` : ""}`,
      action: to ? <Button size="sm" onClick={() => void settleMoved(moved, to)}>Move it to {whenSaid(to, now, hour12)}</Button> : <Button size="sm" onClick={() => openKept(moved.event)}>Open it</Button>,
      dismiss: () => void settleMoved(moved, null) });
  }
  if (remindOffer.asking) {
    banners.push({ key: "remind", role: "status", body: REMIND_ASK, action: <Button size="sm" onClick={() => void remindOffer.turnOn()}>Remind me</Button>, dismiss: remindOffer.no });
  }
  const bannerKeys = banners.map((b) => b.key).join(" ");
  const banner = (bannerPick?.keys === bannerKeys && banners.find((b) => b.key === bannerPick.key)) || banners[0];
  const nextBanner = () => {
    if (!banner) return;
    const after = banners[(banners.indexOf(banner) + 1) % banners.length];
    if (!after) return;
    focusBannerMore.current = true;
    setBannerPick({ keys: bannerKeys, key: after.key });
  };

  const otherZone = secondClock?.choice;
  const elsewhere: EventDialogProps["elsewhere"] = otherZone ? (span) => spanIn(span, otherZone, hour12) : undefined;

  // Both rooms have been read, so a day without events is one (Labs: an open time is never offered or said before that).
  const eventsRead = rs.status !== "loading" && (privateRoom === null || ps.status !== "loading");
  const onlyMeRead: OnlyMeRead = scope.kind === "personal" ? "none" : privateRoom ? (ps.status === "loading" ? "opening" : "counted")
    : privateRecovery && privateRecovery !== "loading" ? "missing" : "opening";
  /** What is planned then, of the person's own. An answer is given only once everything that takes their time has been read. */
  const askedTaken = !ask || !eventsRead || onlyMeRead === "opening" ? null : [
    ...mineIn(daysOfAsk(ask)).filter((o) => whoOf(o)?.mine?.answer !== "no").map((o) => ({ title: o.value.title, start: o.value.start, end: o.value.end })),
    ...others.shown, ...legsIn(daysOfAsk(ask)),
    ...(awayOn(teamAway.all, dayKey(ask.day)).some((a) => samePerson(a.person, me)) ? [{ title: "You are away", start: ask.day, end: addDays(ask.day, 1) }] : []),
  ];
  // "How full each day is" (Labs, dayLoad.ts), whatever the search shows. The line of Hold focus time already speaks of the open
  // time of the week, so with both on there is still one line.
  const holdShown = labs.holdFocus && planWhere !== null && eventsRead;
  // One line above the grid at a time: what a search found, a question that waits for an answer, then a meeting that landed on planned
  // time, tasks with no time, time for tasks that are done, then time to hold. None beside the panel, and proposals that wait there come first.
  const someoneAsks = which.open.some((t) => t.asksMe);
  // The line about days away answers what was just added, so it goes before all of these until it is put away.
  const awaySays = daysAway.line && daysAway.board !== "loading" && elsewhereFound.length === 0 ? daysAway.line : null;
  const landedSays = !awaySays && !restOpen && (view === "week" || view === "day") && landed.moves.length > 0 && !moved && !blocksNow && !someoneAsks && elsewhereFound.length === 0 && !(fitShown && (fit.open || fit.proposals.length > 0));
  // "Move the rest of the day" (Labs): only where today is on screen, and after a meeting that landed on planned time.
  const restLine = restShown && !awaySays && !landedSays && !moved && !blocksNow && !someoneAsks && elsewhereFound.length === 0 && !(fitShown && (fit.open || fit.proposals.length > 0)) ? rest.line : null;
  // "Plans that move with the day" (Labs): what did not happen today, after those two and before the tasks with no time.
  const missedSays = plans.says && !awaySays && !landedSays && !restLine && !restOpen && !moved && !blocksNow && !someoneAsks && elsewhereFound.length === 0 && !(fitShown && (fit.open || fit.proposals.length > 0));
  const fitSays = fitShown && !awaySays && !landedSays && !restLine && !restOpen && !missedSays && !fit.open && eventsRead && elsewhereFound.length === 0 && (!someoneAsks || fit.proposals.length > 0) ? fitLineSays(fit, now, fitWeek, plans.leftAlone) : null;
  const spentSays = onGrid && !awaySays && spent.line.length > 0 && !landedSays && !restLine && !restOpen && !missedSays && !fitSays && !moved && !blocksNow && !someoneAsks && elsewhereFound.length === 0 && !(fitShown && fit.open);
  const lineTaken = awaySays !== null || someoneAsks || elsewhereFound.length > 0 || (fitShown && fit.open) || landedSays || restLine !== null || restOpen || missedSays || fitSays !== null || spentSays;
  const aboveGrid = landedSays ? <LandedLine landed={landed} moves={landed.moves} now={now} hour12={hour12} inSight={(day) => days.includes(day)} />
    : restLine ? <RestLine rest={rest} line={restLine} hour12={hour12} />
    : missedSays ? <PlansMoveLine plans={plans} now={now} hour12={hour12} />
    : fitSays ? <FitLine fit={fit} says={fitSays} /> : spentSays && <SpentLine use={spent} now={now} hour12={hour12} />;
  const loadsNow = (): WeekGridProps["loads"] => {
    if (!labs.dayLoad || view !== "week" || !eventsRead) return undefined;
    const mine = scope.kind === "personal" ? null : me;
    // What takes the person's time in other workspaces takes the day's hours too.
    const elseBusy = others.on ? others.shown : [];
    const all = dayLoads(occurrences, days, mine, now, hours ?? undefined, elseBusy);
    return { days: all, said: holdShown || awaySays || landedSays || restLine || missedSays || fitSays || spentSays ? null : weekSaid(all, occurrences, mine, now, hours ?? undefined, elseBusy) };
  };

  /** What the event that is open leads to: a focus block for it, and once it is over the one that follows it (doing.ts). */
  const doingFor = (s: Stored, at: Span, day: string): Doing => {
    const t = Date.now(), mine = scope.kind === "personal" ? null : me, value = onDay(s.value, day), single = (s.value.repeat ?? "none") === "none", over = at.end <= t;
    const task = boardTaskOf(value), ownTime = isOwnTime(value);
    // Time of the person's own may be started early; getting ready for a meeting ends when it begins.
    const block = blockFor(value, at, nextOn(ownTime ? stored.filter((x) => x.id !== s.id) : stored, mine, t), t);
    const left: Meeting = { event: s.id, day, start: at.start, end: at.end }, o = labs.afterwards && over ? leftOver(s, left) : null;
    const made = single && over ? followUpOf(stored, s.id, (x) => x.private || scope.kind === "personal" ? readOrigin(x.value.from) ?? undefined : followedBy(x.id) ?? originOf(x.id)) : undefined;
    const todo = s.private || talk.readOnly || talk.state !== "ready" ? [] : talk.left(left).steps.filter((x) => !x.task && !x.done);
    const makeAll = async () => {
      if (makingTasks) return;
      setMakingTasks(true);
      try {
        let done = 0, why = "";
        for (const x of todo) {
          const r = await talk.makeTask(x, { title: s.value.title, when: dayLabel(at.start) }).catch((e: unknown) => ({ is: "refused" as const, why: explain(e) }));
          if (r.is === "refused") { why = r.why; break; }
          if (r.is === "made") done++;
        }
        const words = done > 0 ? `${done === 1 ? "1 next step is" : `${done} next steps are`} on the Board.` : "";
        toast([words, why].filter(Boolean).join(" ") || "Someone else was first: they are on the Board already.", !!why);
      } finally { setMakingTasks(false); }
    };
    const start = async (): Promise<string> => {
      const workspace = mini.context?.workspace, from = Date.now(), now = blockFor(value, at, nextOn(ownTime ? stored.filter((x) => x.id !== s.id) : stored, mine, from), from);
      if (!workspace || now.minutes === null) return blockHint(now, from);
      try {
        const r = await mini.intents.send({ intent: "focus.start", data: focusData({ title: value.title, minutes: now.minutes, eventId: s.id, day, workspace, task }) });
        return r.ok ? startedSaid(now, Date.now(), hour12) : notStarted(r);
      } catch { return notStarted(null); }
    };
    return {
      stands: over && !single ? "" : standsSaid(at, t),
      next: !made ? undefined
        : { said: "It goes on:", press: shortDay(made.value.start), run: () => openOrigin({ app: SELF, title: made.value.title, back: eventBack(made.id, dayKey(made.value.start)) }) },
      // With "After a meeting" (Labs, followUp.ts) also for one time of a series, and again when there is one already.
      followUp: !over || !canCreate || (!labs.afterwards && (!single || made)) ? undefined : () => planFollowUp(s, left),
      // All that is no task yet, in their order. A step somebody makes a task of meanwhile stays one task (stepTask.ts).
      makeTasks: todo.length === 0 || !talk.board ? undefined : { count: todo.length, busy: makingTasks, run: () => void makeAll() },
      sendLeft: !o || !hasSomething(o) ? undefined : () => {
        mini.intents.send({ intent: "share.text", choose: true, data: { title: s.value.title, text: summaryText({ title: s.value.title, when: dayLabel(at.start), points: o.points, left: o.left, over: true }), back: eventBack(s.id, day) } })
          .catch((e: unknown) => toast(`Could not send it: ${explain(e)}`, true));
      },
      // A block for a task or to-dos has its own button there ("Fit my tasks", Labs).
      focus: over || !apps?.some((a) => a.id === FOCUS_APP && a.enabled) ? undefined
        : { hint: blockHint(block, t), off: block.minutes === null, offered: ownTime && at.start <= t && !(labs.fitTasks && (task || todosOf(value).length > 0)), start },
    };
  };
  /** The notes of one occurrence, from the event as it is stored. */
  const notesUse = (s: Stored, day: string): MeetingNotesUse | undefined => {
    const meeting = meetingId(s.id, s.private, s.value, day), source = s.private ? privateRoom : room;
    return meeting ? { meeting, current: () => roomFor(s.private) === source, facts: () => meetingFacts(meeting, source?.get(s.id)?.value ?? s.value, day, me, hour12) } : undefined;
  };
  /** The shared notes that were begun, for every Schedule of the team (begun.ts). */
  const begun: BegunMarks = {
    may: !rs.readOnly,
    has: (key) => isBegun(talk.kept.entries, key),
    leave: (key) => {
      if (talk.readOnly) return;
      // Refused, a teammate's mark is there already, or the notes are opened all the same.
      try { const { mine, self } = talk.kept.at(); mine.update(begunId(key), begunNow(self.name, Date.now()), { ifSeq: 0 }).catch(() => {}); } catch { /* another place by now */ }
    },
  };
  /** Time set aside for a task, with nobody else on it, is no meeting. */
  const ownPlan = (s: Stored) => (s.private || scope.kind === "personal") && !!s.value.about && s.value.attendees.length === 0;
  /** The event that is open, as other apps know it (EventKnown.tsx). */
  const meetingFor = (s: Stored, day: string): EventMeeting | null => {
    const use = notesUse(s, day), value = onDay(s.value, day);
    const team = scope.kind !== "personal", mine = s.private || !team, own = ownPlan(s), others = mine && s.value.about ? [] : othersWith(s.value, me);
    return use ? {
      use, own, shared: !s.private && team, me, begun: s.private ? undefined : begun, recipe: { title: s.value.title, onlyMe: mine },
      seed: () => (use.current() ? eventSeed(s.id, (s.private ? privateRoom : room)?.get(s.id)?.value ?? s.value, day, me, hour12) : null),
      topics: s.private ? null : () => talk.points({ event: s.id, day }).filter((p) => !p.done).map((p) => p.text),
      agent: own || others.length === 0 ? null : { when: whenWords(value, hour12), end: value.end },
      openWith: others.length > 0 ? { id: use.meeting.key, people: others, me, team, shared: !s.private && team, facts: use.facts, current: use.current,
        everyone: s.private || !team || talk.state !== "ready" || talk.readOnly ? null : { sees: seesSaid(s.value, me), ...share } } : null,
    } : null;
  };
  /** What the list of next steps asks other apps for, in the place it was made for. */
  const stepsClient = (m: MeetingSteps): StepsClient => {
    const context = mini.context;
    return {
      call: (action, input, timeoutMs) => mini.call(action as never, input as never, { ...(context ? { context } : {}), ...(timeoutMs ? { timeoutMs } : {}) }) as Promise<unknown>,
      here: async () => new Set(((await actionsHere<{ actions?: { id?: string }[] }>(mini))?.actions ?? []).flatMap((a) => (a.id ? [a.id] : []))),
      mayAdd: () => mayWriteHere(mini),
      openView: (o) => mini.ui.openView(o),
      current: () => m.workspace === mini.context?.workspace && (m.project ?? "") === (mini.context?.project ?? ""),
    };
  };
  const closeLookOver = () => { if (toLookOver) settleArrival(toLookOver.key); setToLookOver(null); };
  /** What can be pressed for an event in Up next: Join, and the same notes beside it. Time set aside for a task has none of its own. */
  const stripActs = (o: Occurrence) => {
    const toJoin = (o.value.link || o.value.live) && <JoinActions occ={o} joining={joining} onJoin={(x) => void join(x)} onJoinLink={joinLink} />;
    const focus = startFocus(o.value, o.private, o.value);
    const s = offersNotes(o) && stored.find((e) => e.private === o.private && e.id === o.eventId), use = s ? notesUse(s, o.day) : undefined;
    return use ? <StripNotes key={use.meeting.key} own={!!s && ownPlan(s)} title={o.value.title} me={me} begun={begun}
      points={s && !s.private && scope.kind !== "personal" ? () => talk.points({ event: s.id, day: o.day }).filter((p) => !p.done).map((p) => p.text) : null} join={<>{toJoin}{focus}</>} {...use} /> : (toJoin || focus) && <span class="card-acts">{toJoin}{focus}</span>;
  };
  /** "Have things ready" (Labs, bring.ts) for the event that is open: this person's own list, whoever else is on the event. */
  const bringFor = (s: Stored, day: string): Fold[] => {
    const source = s.private ? privateRoom : room, to = bringTo(s.id, s.private, !oneOff(s.value), day);
    if (!labs.bring) return [];
    const kept = bring.of(to.event), n = kept ? broughtTo(kept, to).length : 0;
    return [{ id: "ready", title: "Have ready", said: n > 0 ? countSaid(n) : undefined, body: <BringList key={`${to.event}@${to.day ?? ""}`} store={bring} to={to} last={lastEnded(s.value, day)} title={s.value.title} shared={!s.private && scope.kind !== "personal"} current={() => roomFor(s.private) === source} /> }];
  };
  /** "Meetings on Board tasks" (Labs, addToTask.ts): only for an event that everyone on this place's Board sees, and not for time set aside for a task, which names it already. */
  const onTasks = (s: Stored, day: string): ComponentChildren => {
    const allowed = () => canAddEvent({ at: mini.context, scope: room.scope, onlyMe: s.private }) && roomFor(false) === room;
    if (!labs.eventTasks || boardTaskOf(s.value) || !allowed()) return undefined;
    const back = { eventId: s.id, day: oneOff(s.value) ? dayKey(s.value.start) : day };
    return <OnTasks back={back} current={allowed} onShown={setTaskLine} work={() => {
      const saved = room.get(s.id);
      return !saved ? ADD_WORDS.gone : saved.pending ? ADD_WORDS.onItsWay : addEvent(back, saved.value.title, Date.now()) ?? ADD_WORDS.badId;
    }} />;
  };
  // "Find a time" (Labs, findTime.ts): goes by what is on this schedule and in the Only me room, never the event being edited.
  // Without it the form still says when someone on the event shares that they are busy then.
  /** What the person's other events keep clear of this one, by the way to each and back. Nothing where nobody travels. */
  const clearOf = (id: string, value: Span, own: Way | null) => {
    if (!own && travel.ways.size === 0) return undefined;
    const from = Math.max(todayStart, Math.min(startOfDay(value.start), addDays(todayStart, 366)));
    return goesTo({ start: from, end: addDays(from, 2 * LOOK_DAYS) }).filter((o) => o.eventId !== id && (own || travelOf(o)))
      .map((o) => ({ ...keptClear(o.value, travelOf(o), own), title: o.value.title, event: { start: o.value.start, end: o.value.end } }));
  };
  const freeTimes = (id: string, folded: boolean): EventDialogProps["finder"] => labs.findTime ? (value, onPick, series, _onlyMe, way) => (
    <FindTime folded={folded} value={value} except={id} series={series} stored={stored} me={me} onlyMe={privateRoom !== null} shared={busy.shared} sharedMissing={busy.state === "failed"} also={others.on ? others.shown : undefined} travel={clearOf(id, value, way ?? null)}
      away={teamAway.all} kept={kept.times} offers={meets.open.map((o) => o.offer)} offline={rs.status === "offline"} now={now} hour12={hour12} hours={hours ?? undefined} hoursWords={hoursWords} onPick={onPick} />
  ) : busy.shared.length > 0 ? (value) => (busyOf(busy.shared, value.attendees).length > 0 ? <BusyThen value={value} shared={busy.shared} me={me} now={now} /> : null) : undefined;
  // What the person already has at the time the form says. "Find a time" says it for everyone on the event, this person included.
  const alongsideFor = (id: string): EventDialogProps["alongside"] => !eventsRead ? undefined : (value, onPick, way) => (labs.findTime && value.attendees.length > 0 ? null
    : <SameTimeLine found={sameTime({ stored, except: id, me, allMine: scope.kind === "personal", span: value, now, declined: (o) => whoOf(o)?.mine?.answer === "no", holds: (o) => keptClear(o.value, travelOf(o), way ?? null) })} span={value} itself={sameEvent({ stored, except: id, span: value }, value.title)} hour12={hour12} onPick={onPick} />);
  // Whoever is on it and said that they are away that day comes first. `at`: the date of a series that is open, which is not its first.
  const today = dayKey(now), awayAhead = teamAway.all.filter((a) => a.to >= today);
  const finderFor = (id: string, at?: Span, folded = false): EventDialogProps["finder"] => {
    // Whole days have no time to look for. Who is away then is said all the same.
    const free = freeTimes(id, folded), times: typeof free = free && ((value, ...more) => (isWholeDays(value) ? null : free(value, ...more)));
    return awayAhead.length === 0 ? times : (value, onPick, series, onlyMe) => {
      const people = peopleOn(value), found = times?.(value, onPick, series, onlyMe);
      // Nobody is asked to an Only me event, whoever it names.
      if (onlyMe || !people.some((p) => awayAhead.some((a) => samePerson(a.person, p)))) return found;
      return <><AwayThen all={awayAhead} people={people} me={me} span={series && at ? at : value} now={now} />{found}</>;
    };
  };
  const onlyMeNote = busy.state === "off" ? undefined : <BusyChoice busy={busy} />;

  // Who is coming, in the dialog of a shared event: read from the event as it is now, not from the copy that is being changed.
  const askedNow = (): { on: Asked; end: number } | null => {
    if (open?.mode !== "edit" || open.reviewed.private) return null;
    const event = stored.find((s) => !s.private && s.id === open.reviewed.id)?.value;
    const start = event && startOnDay(event, open.day);
    if (!event || typeof start !== "number") return null;
    return { on: { eventId: open.reviewed.id, private: false, day: oneOff(event) ? dayKey(start) : open.day, start }, end: start + (event.end - event.start) };
  };
  const asking = askedNow();
  const askingWho = asking && replies.turnout(asking.on);
  const whoIsComing = !asking ? undefined : replies.state === "failed" ? <RepliesFailed onRetry={replies.retry} />
    : askingWho && <WhoIsComing turnout={askingWho} day={editing && !oneOff(editing.value) ? occurrenceDay : undefined} readOnly={replies.readOnly}
      over={asking.end <= now} offline={replies.offline} onAnswer={(answer, note) => replies.answer(asking.on, answer, note)} />;

  // What to talk about: the same time of the same event.
  const meeting: Meeting | null = asking && { event: asking.on.eventId, day: asking.on.day, start: asking.on.start, end: asking.end };
  const theirs = asking && stored.find((s) => !s.private && s.id === asking.on.eventId)?.value;
  const toTalkAbout = whoIsComing && meeting && theirs && editing && talk.state !== "off" ? <TalkAbout key={`${meeting.event}@${meeting.day}`} talk={talk} meeting={meeting}
    start={talkStart?.event === meeting.event && talkStart.day === meeting.day ? talkStart.text : undefined} onStart={() => setTalkStart(null)}
    title={theirs.title} people={[theirs.host, ...theirs.attendees]} known={known} now={now}
    notesKey={meetingId(meeting.event, false, theirs, meeting.day)?.key} ticksSteps={labs.nextSteps} startsFrom={labs.pointSets ? theirs.kind : undefined} openTask={(task) => { try { mini.ui.openView({ app: BOARD_APP, view: "main", params: { task } }); } catch (e) { setNotice(`Could not open that task: ${explain(e)}`); } }}
    day={oneOff(editing.value) ? undefined : occurrenceDay} over={meeting.end <= now} hosts={!!talk.me && editing.value.host.id === talk.me.id} /> : undefined;

  const manyThen = meeting && theirs && manyAway(meeting.event, !oneOff(theirs), meeting.day, { ...theirs, start: meeting.start, end: meeting.end });

  // Who leads it, under who is coming.
  const whoLeads = whoIsComing && meeting && theirs && editing && talk.state === "ready" ? <TurnsAbout key={`${meeting.event}@${meeting.day}`} turns={turns} id={meeting.event} event={theirs} day={meeting.day} over={meeting.end <= now} awayAt={(p, at) => goneAt(teamAway.all, p, at)} /> : undefined;

  // "Earlier times of a meeting" (Labs, earlier.ts): the thread of a repeating event.
  const earlier = labs.earlier && meeting && toTalkAbout && talk.me ? talk.earlier(meeting) : [];
  const threadOf = earlier.length > 0 && meeting && talk.me ? <EarlierTimes key={`${meeting.event}@${meeting.day}`} times={earlier} me={talk.me} points={talk.points(meeting)}
    onAgain={talk.readOnly || meeting.end <= now ? undefined : async (what) => {
      const done = "text" in what ? await talk.add(meeting, [what.text]) : (await talk.bring(meeting, { start: what.start, points: [what.point] })).count;
      if (done === 0) throw new Error("This is as many points as one meeting holds, or somebody was first.");
    }}
    openTask={(task) => { try { mini.ui.openView({ app: BOARD_APP, view: "main", params: { task } }); } catch (e) { setNotice(`Could not open that task: ${explain(e)}`); } }} /> : null;

  const leftOver = (s: Stored, over: Meeting) => ({ left: s.private ? NOTHING : talk.left(over), points: s.private ? [] : talk.points(over) });
  /** The New event form for the one that goes on from this time of an event, with the way back to it (doing.ts). */
  const planFollowUp = (s: Stored, over: Meeting) => {
    const what = leftOver(s, over), draft = followDraft({ ...what, event: s.value, day: over.start, when: dayLabel(over.start), now: Date.now(), me, visibility: privateRoom && (s.private || rs.readOnly) ? "me" : "everyone" });
    const id = crypto.randomUUID();
    setNewLabel({ id, label: labels.of(s.id)?.id });
    setOpen({ mode: "new", id, copied: true, follows: bringTo(s.id, s.private, !oneOff(s.value), over.day), ...(s.private || talk.readOnly ? {} : { after: { event: s.id, start: over.start } }), notesFor: followNotesFor({ ...what, when: dayLabel(over.start) }), draft: { ...draft, from: followsFrom(s.value.title, s.id, over.day) } });
  };
  // Folded under the fields, each with what is in it (dialogLayout.ts).
  const isOver = !!meeting && meeting.end <= now;
  const whoFor = (): EventDialogProps["who"] => {
    const kept = meeting && turns.series(meeting.event)?.kept, leader = kept && turns.of(meeting.event, meeting.day)?.leader;
    const led = leader ? leadSaid(leader.name, !!turns.me && samePerson(leader, turns.me), isOver) : null;
    const leads = whoLeads && (kept || (turns.canWrite && !isOver && theirs && !oneOff(theirs) && theirs.attendees.length > 0)) ? { said: led, view: whoLeads } : null;
    const drawn = whoIsComing && (!askingWho || hasOthers(askingWho) || (!replies.readOnly && !isOver));
    return drawn || leads ? { title: isOver ? "Answers" : "Who is coming", said: replies.state === "failed" ? "Could not be loaded" : comingSaid(askingWho || null, led), view: whoIsComing,
      asks: !!askingWho?.asks && !replies.readOnly && !isOver, leads } : undefined;
  };
  const foldsFor = (s: Stored, day: string): Fold[] => {
    const points = meeting ? talk.points(meeting) : [], left = meeting ? talk.left(meeting) : NOTHING, since = toTalkAbout && meeting ? talk.carried(meeting) : [], before = since.length, draft = `${meeting?.event}@${meeting?.day}`;
    return [
      ...(toTalkAbout && meeting && (points.length + before > 0 || !isEmpty(left) || !talk.readOnly || talk.drafts.has(draft) || talk.drafts.has(`${draft}/step`)) ? [{ id: "talk" as const, ...talkSaid(points, left, isOver, sinceSaid(since)), ...(talk.state === "failed" ? { said: "Could not be loaded" } : {}),
        // While the meeting is on, what there is to talk about is what it was opened for; and words that were typed and not added are never folded away.
        open: (points.length + before > 0 && meeting.start <= now && !isOver) || talk.drafts.has(draft) || talk.drafts.has(`${draft}/step`), body: toTalkAbout }] : []),
      ...(threadOf ? [{ id: "earlier" as const, title: "Earlier", body: threadOf, bare: true as const }] : []),
      ...bringFor(s, day),
    ];
  };

  /** The list of "Days away" (Labs). An event opened from it comes back to it when it is closed. */
  const awayList = (id: string): AwayListProps | null => {
    const listed = daysAway.viewOf(id);
    return listed && { away: daysAway, view: listed, me, now, hour12, everyone: scope.kind === "personal" ? null : everyone, canAnswer: replies.state === "ready" && !replies.readOnly,
      onOpenEvent: (o) => { daysAway.setOpen(id); setAnchor(startOfDay(o.value.start)); openOccurrence(o); },
      onOpenTask: (task) => { try { mini.ui.openView({ app: BOARD_APP, view: "main", params: { task } }); } catch (e) { setNotice(`Could not open that task: ${explain(e)}`); } } };
  };
  /** From days marked for oneself to telling the team, with those days filled in. Only days ahead that nobody here was told of yet. */
  const tellAway = (view: AwayView): (() => void) | null => {
    const { start, end } = view.event.value, days = { from: dayKey(Math.max(start, now)), to: dayKey(end - 1) };
    if (!offersAway || days.to < days.from || awayWithin(teamAway.all, me, days)) return null;
    return () => { daysAway.setOpen(null); setNotice(null); setInfo(null); setTeamAwayOpen({ days }); };
  };
  /** Its tick, in the window of a whole-day event of the person's own: in sight when the title says it or it is ticked, else in the menu. */
  const awayFor = (id: string, there: boolean, host: Person): EventDialogProps["away"] => !labs.away ? undefined : (value, visibility, changed) => {
    const own = visibility === "me";
    if (!canBeAway(value) || value.end <= now || !isOwn({ value: { host }, private: own }, me, scope.kind === "personal")) return null;
    const on = daysAway.marked(id), tick = (next: boolean) => daysAway.tick(id, next, there), listed = there && on ? awayList(id) : null;
    if (!on && !saysAway(value.title) && !daysAway.problem) return { act: { icon: "cal", label: "I’m away then", run: () => { tickedIn.current = open; tick(true); } } };
    const seen = scope.kind === "personal" ? "Shows what falls in those days. It changes nothing by itself."
      : own ? `Only you see this event${busyShown ? ". Others here see that you are busy then" : ", so nobody here knows"}.` : `${everyone} sees this event. The tick is only for you.`;
    return { fold: { id: "away", title: "", bare: true, body: <AwayTick on={on} onTick={tick} seen={seen} problem={daysAway.problem} show={tickedIn.current === open} list={listed && { ...listed, unsaved: changed }} /> } };
  };

  // Ask which time suits (WhichTimeView.tsx).
  const openQuestion = (id: string) => { setNotice(null); offerOnly(null); setOpen({ mode: "which", id }); };
  const busyThen = (people: Person[], span: Span) => inTheWay({ stored, people, me, span, shared: busy.shared, away: teamAway.all, kept: kept.times });
  // Said of any meeting on the shared schedule, also of one that names nobody yet.
  const keptThen: EventDialogProps["keptThen"] = kept.times.length > 0 ? (value, onlyMe) => (onlyMe ? null : <KeptThen times={kept.times} value={value} now={now} hour12={hour12} />) : undefined;
  const askTimes = (from: NewEvent) => (which.state !== "ready" || which.readOnly || rs.readOnly ? undefined : (draft: Draft) => {
    const chosen = eventOf(draft, me, known);
    // What the form held before all of this is what closing it later compares with.
    if (chosen) setOpen({ mode: "ask", from: { ...from, draft, blank: from.blank ?? from.draft }, chosen });
  });

  const placesShown = others.on && view !== "river" && view !== "year";
  const awayProps = { all: teamAway.all, me, now, readOnly: teamAway.readOnly, onChange: (change: Away) => { setNotice(null); setInfo(null); setTeamAwayOpen({ change }); } };
  const awayLine = <><TeamAwayLine {...awayProps} days={days} /><OpenHoursLine open={meets.open} days={days} onOpen={openMeets} /></>;
  /** The same of one day, for the Month (`tabIndex`: its cells are one Tab stop) and in words for the Agenda. */
  const daySays = (day: number, o: { words?: boolean; tabIndex?: number }) => <><AwayDay {...awayProps} {...o} day={day} /><OpenHoursDay {...o} open={meets.open} day={day} onOpen={openMeets} /></>;
  const riverKept = view === "river" ? keptOn(keptShown, riverDay) : [];
  const openKeptTimes = () => { setNotice(null); setInfo(null); setKeptOpen(true); };
  const togetherShown = view === "day" && together && labs.everyonesDay;

  // Up next is for what is on now or about to start (10 minutes); later events are in the grid, the Agenda and the widget.
  // "Get ready for what is next" (Labs, getReady.ts): the nearest meeting of the person's own, and what there is to know before it.
  const isMine = (o: Occurrence): boolean => takesTimeOf(o, me, me) && whoOf(o)?.mine?.answer !== "no";
  const readyNow = labs.getReady ? readyFor(next, now, isMine) : null;
  // "While a meeting is on" (Labs, during.ts): the point it is at, and a line to write down what came of it.
  const running = labs.during && talk.state === "ready" ? onNow(next, now, isMine) : null;
  // The same card beside another app (MeetingBeside.tsx): there an event opens in Schedule itself.
  const beside = isBeside(mini.view);
  const openInMain = (o: Occurrence) => mini.ui.openView({ app: "dev.mini.schedule", view: "main", params: { eventId: o.eventId, day: o.day } });
  const openHere = beside ? openInMain : openOccurrence;
  /** Who will be late for one that is on or about to begin (RepliesView.tsx). */
  const lateOf = (o: Occurrence) => {
    const who = whoOf(o), at = askedOf(o);
    return who && o.value.start - now <= 60 * MINUTE && <LateLine key={`${at.eventId}@${at.day}`} turnout={who} start={o.value.start} end={o.value.end} now={now} readOnly={replies.readOnly} offline={replies.offline}
      onLate={(min) => replies.answer(at, "yes", who.mine?.note ?? "", min)} />;
  };
  const runningOf = (o: Occurrence) => {
    if (o.id !== running?.id || o.private) return null;
    const meeting: Meeting = { event: o.eventId, day: o.day, start: o.value.start, end: o.value.end };
    const points = talk.points(meeting), alone = samePerson(o.value.host, me) && !o.value.attendees.some((p) => !samePerson(p, me));
    // Time blocked out for oneself is no meeting, unless there is something to go through.
    if (alone && points.length === 0) return null;
    const people = [me, o.value.host, ...o.value.attendees].map((p) => ({ id: p.id, name: cut(p.name, NAME_MAX) })).filter((p, i, all) => p.name && !p.id.startsWith("name:") && all.findIndex((q) => q.id === p.id) === i);
    return <DuringCard key={`${o.id}`} title={o.value.title} meeting={meeting} points={points} during={duringOf({ points, left: talk.left(meeting), end: o.value.end, now })} talk={talk} people={people} onOpenEvent={() => openHere(o)}
      onBeside={beside ? undefined : () => mini.ui.openView({ app: "dev.mini.schedule", view: BESIDE_VIEW, params: {} })} />;
  };
  const readyOf = (o: Occurrence, always = false) => {
    if ((!always && o.id !== readyNow?.id) || hiddenReady.has(`${o.private} ${o.id}`)) return null;
    const kept = labs.bring ? bring.of(bringTo(o.eventId, o.private, o.repeating, o.day).event) : undefined;
    const on: Meeting = { event: o.eventId, day: o.day, start: o.value.start, end: o.value.end };
    const brought = kept ? broughtTo(kept, bringTo(o.eventId, o.private, o.repeating, o.day)) : [];
    // An event made from a note or a page has that ready from the start.
    const event = stored.find((s) => s.private === o.private && s.id === o.eventId), made = labs.bring && event ? thingSent(withFrom(event).from) : null;
    const all = made && !brought.some((b) => sameKey(b.what) === sameKey(made.what)) ? [{ ...made, id: "from", at: 0 }, ...brought] : brought;
    // Once it is on, its card says what is being talked about itself.
    const quiet = o.private || o.id === running?.id;
    const ready = gather({
      who: whoSaid(whoOf(o), o, me), things: all, me, points: quiet ? [] : talk.points(on), open: quiet ? null : talk.last(on),
      left: quiet ? null : talk.earlier(on).find((e) => e.steps.length > 0) ?? null,
    });
    return { ready, all, before: event ? lastEnded(event.value, o.day) : null };
  };
  const nextShown = view === "agenda" ? [] : next.filter((o) => statusOf(o.value, now) !== "upcoming" || o.id === readyNow?.id || isLeaving(o.value, travelOf(o), now));

  if (beside) {
    const about = besideOf(running, next, isMine, now, addDays(startOfDay(now), 1)), live = !!about && about.value.start <= now, v = about?.value;
    const prep = about && (labs.getReady || labs.bring) ? readyOf(about, true) : null, following = about && next.find((o) => o.value.start > now && o.id !== about.id && o.value.start < addDays(startOfDay(now), 1) && isMine(o));
    const wait = v ? Math.max(1, Math.ceil((v.start - now) / MINUTE)) : 0;
    return <MeetingBeside on={labs.during} ready={eventsRead && (talk.state === "ready" || talk.state === "off" || talk.state === "failed")} about={about} live={live} me={me}
      when={!v ? "" : live ? timeLeft(v.end - now) : wait < 60 ? `in ${wait} min` : clock(v.start, hour12)} acts={about && stripActs(about)}
      card={about && <>{lateOf(about)}{live && runningOf(about)}</>}
      prep={about && prep && <GetReady key={about.id} title={about.value.title} ready={prep.ready} all={prep.all} last={prep.before} onOpenEvent={() => openInMain(about)} current={() => roomFor(about.private) !== null}
        load={(again) => { if (labs.bring) bring.load(bringTo(about.eventId, about.private, about.repeating, about.day).event, again); }}
        onHide={() => setHiddenReady((had) => new Set([...had, `${about.private} ${about.id}`]))} />}
      left={about && !about.private ? talk.left({ event: about.eventId, day: about.day }) : NOTHING}
      after={following ? `Then ${following.value.title}, ${clock(following.value.start, hour12)}.` : null}
      onOpenEvent={openInMain} problem={notice} onOpenSchedule={() => mini.ui.openView({ app: "dev.mini.schedule", view: "main", params: {} })} />;
  }

  /** Nothing on the schedule at all: ways to begin, in place of a sentence. */
  const beginning = blocksNow ? (
    <WeekBlocksPanel choice={blocks ?? firstChoice()} events={blocksNow} onlyMe={planWhere === "private"} day={todayStart} hour12={hour12} busy={addingBlocks}
      onChange={setBlocks} onAdd={() => void addBlocks()} onClose={() => setBlocks(null)} />
  ) : stored.length === 0 && eventsRead && !canCreate ? <p class="hint">Nothing is planned here yet.</p>
    : (stored.length === 0 || startWords) && eventsRead && !q && !fitSays ? (
      <StartLine onBlocks={openBlocks.current ?? undefined} onImport={importTo !== null ? () => setMoving("import") : undefined} onPaste={canCreate && readsEnglish(homeDates()) ? () => setOpen({ mode: "paste" }) : undefined}
        typed={readsEnglish(homeDates()) ? { onWords: setStartWords, base: plainDraft, names: otherNames, now, weekStart, hour12, templates: templates.list, onTemplate: (t, base, then) => newFrom(t, base, then), fromTemplate: (t, base) => draftFrom(t, base, me, templateSeen(t)),
          onOpen: (draft, exact) => openNew(draft, exact) } : undefined} />
    ) : null;

  return (
    <main ref={page} class="schedule-app">
      <p class="sr-only" role="status">{spoken}</p>
      <SearchSaid query={q && query.trim()} count={shown.length + (placesShown ? away.length : 0)} elsewhere={elsewhereFound.length} />
      <header class="bar">
        <div class="group">
          <IconButton icon="left" label={`Previous ${period}`} shortcut="ArrowLeft" onClick={() => stepBy(-1)} />
          <IconButton icon="right" label={`Next ${period}`} shortcut="ArrowRight" onClick={() => stepBy(1)} />
          {!showsToday && <Button size="sm" title="Go to today (T)" onClick={goToday}>Today</Button>}
        </div>
        <GoToDate title={view === "month" ? new Date(anchor).toLocaleDateString(undefined, { month: "long", year: "numeric" }) : view === "year" ? String(new Date(anchor).getFullYear()) : rangeTitle(days, now)} day={newEventDay}
          open={dating} setOpen={setDating} onGo={(day) => { portfolio.close(); setAnchor(day); }} />
        {view === "week" && days.length > 3 && <Pill>Week {isoWeek(days[3])}</Pill>}
        <AtTheWeekend count={atWeekend} onShow={() => looks.change({ weekend: true })} />
        <span class="grow" />
        {/* River needs the full timeline to show actual free time, so typing a search there shows the results in Agenda. */}
        {/* biome-ignore lint/a11y/noStaticElementInteractions: hears the search box's own Escape; the button in the box does the same */}
        <div ref={searchRegion} class="bar-search" onKeyDown={(e) => { if (e.key === "Escape" && query && !e.isComposing) { e.preventDefault(); clearSearch(); } }}><Field ariaLabel="Search events" value={query} placeholder="Search" icon="search" width="100%"
          trailing={query ? <IconButton icon="x" label="Clear search" size={13} onClick={clearSearch} /> : <Kbd>/</Kbd>} onEnter={() => {
            const to = elsewhereFound[0];
            // The first match on screen; focus also brings it into sight.
            // In the year the day of the next match is picked, and the keyboard goes to it there.
            const near = view === "year" ? nearestOf(shown, todayStart) : undefined;
            if (near) goToFound(near);
            else if (shown.length > 0) { const ids = new Set(shown.map((o) => o.eventId)); [...(page.current?.querySelectorAll<HTMLElement>("button[data-event]") ?? [])].find((b) => ids.has(b.dataset.event ?? ""))?.focus(BY_KEY); }
            else if (to) goToFound(to);
          }} onInput={(value) => {
          setQuery(value);
          if (view === "river" && value.trim()) { focusAgendaSearch.current = true; chooseView("agenda"); }
        }} />{!query && stored.length > 0 && readsEnglish(navigator.language) && <p class="ask-hint">Type “thursday afternoon” to see if you are free.</p>}</div>
        <Segmented label="View" items={(river ? RIVER_VIEWS : VIEWS).map((v) => ({ value: v.value, label: v.key ? <span title={`${v.label} (${v.key})`}>{v.label}</span> : v.label }))} value={view} onChange={chooseView} />
        <PresenceStack peers={rs.peers} />
        <CollabStatusPill scope={scope} peers={rs.peers} status={rs.status} compact onWho={() => mini.collab.who?.()} />
        <span class="more-wrap" ref={moreWrap}>
          <IconButton icon="more" label="More" haspopup="menu" expanded={!!moreAt}
            title={unavailableShown.length ? `More: ${unavailableShown.map((s) => OVERLAY_LABEL[s]).join(" and ")} ${unavailableShown.length === 1 ? "is" : "are"} not available here` : undefined}
            onClick={(e) => {
              const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
              setMoreAt(moreAt ? null : { x: r.right - MORE_WIDTH, y: r.bottom + 4, fitOnLine: !!document.querySelector(".schedule-app .fit-line[data-fits]") });
            }} />
          {unavailableShown.length > 0 && <span class="more-dot" aria-hidden="true" />}
        </span>
        <Button kind={(fitShown && fit.open) || restOpen || offersNew ? undefined : "primary"} icon="plus" class="new-ev" disabled={!canCreate} title={!canCreate ? "You can see this schedule, but your role cannot change it" : "New event (N)"} onClick={newEvent}><span class="new-ev-t">New event</span></Button>
        {canCreate && templates.list.length > 0 && <span class="new-from"><IconButton icon="down" label="New event from a template" haspopup="menu" expanded={!!templateMenu} onClick={(e) => {
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          setTemplateMenu(templateMenu ? null : { x: Math.max(8, r.right - 288), y: r.bottom + 4 });
        }} /></span>}
      </header>

      {view !== "river" && gathered?.state.board === "access-denied" && OVERLAY_SOURCES.some((s) => shownSources[s]) &&
        <p class="muted" role="status">Schedule isn’t allowed to read dates from other apps.</p>}
      {moreAt && (
        <Popover x={moreAt.x} y={moreAt.y} width={MORE_WIDTH} label="More" onClose={() => setMoreAt(null)}>
          {/* Only the apps that are here are offered, and nothing until that is known: a row that appears and goes is noise. */}
          {offered.map((s) => {
            const unavailable = shownSources[s] && gathered?.state[s] === "unavailable";
            return (
              <MenuItem key={s} icon={OVERLAY_ICON[s]} check={shownSources[s]} onClick={() => moreRow(() => toggleSource(s))}
                sub={unavailable ? "Not available here" : s === "board" && checkingTasks ? "Checking…" : undefined}>{OVERLAY_LABEL[s]}</MenuItem>
            );
          })}
          {(labs.appDates || offersTeamDates) && <MenuItem icon="grid" onClick={() => { setMoreAt(null); setPickingApps(true); }}
            sub={pickedSaid((appDates.apps ?? []).filter((a) => appDates.picked.includes(a.appId) || (teamDates.on.has(a.appId) && teamDates.apps.includes(a) && !teamDates.hidden.includes(a.appId))).map((a) => a.appName))}>{labs.appDates ? "Dates from your apps…" : "Dates from your team’s apps…"}</MenuItem>}
          {unavailableTasks && <MenuItem icon="refresh" onClick={() => moreRow(retryTasks)}>Retry Tasks due</MenuItem>}
          {portfolio.applies && <>
            {offered.length > 0 && <MenuSep />}
            <MenuItem icon="flag" check={portfolio.open} onClick={() => moreRow(portfolio.toggle)}>Shared portfolio milestones</MenuItem>
          </>}
          {(offered.length > 0 || labs.appDates || offersTeamDates || portfolio.applies) && <MenuSep />}
          {labelRow && <MenuItem icon="tag" onClick={() => moreRow(() => setLabelsOpen(true))}>Labels…</MenuItem>}
          <MenuItem icon="bell" check={remind} onClick={() => moreRow(() => void switchRemind())}>{`Remind me ${usualWords ?? remindsOf}`}</MenuItem>
          {(view === "week" || view === "day" || view === "month") && <MenuSep />}
          {(view === "week" || view === "day" || view === "month") && <ViewOptionsRows view={view} options={{ ...looks, change: (next) => {
            // Without the weekend the schedule can not stay at one of its days, and three days begin with today where it is on screen.
            if (next.weekend === false && view === "week") setAnchor((a) => workdayIn(a, weekStart));
            if (next.few && showsToday) setAnchor(todayStart);
            looks.change(next);
          } }} groups={moreGroups} run={moreRow} />}
          {remind && minds && <MenuItem icon="clock" onClick={() => { setMoreAt(null); setUsualOpen(true); }}>Usual reminders…</MenuItem>}
          {(canExport || importTo !== null || canCreate || copiesWeek || deletedItems.length > 0) && <>
            <MenuSep />
            {canExport && <MenuItem icon="download" onClick={() => moreRow(() => (stored.some((s) => isPast(s.value, todayStart)) ? setMoving("export") : exportEvents(false)))}>Export to a calendar file</MenuItem>}
            {canExport && <MenuItem icon="print" shortcut="P" onClick={() => moreRow(() => setPrinting(true))}>Print or save a picture…</MenuItem>}
            {importTo !== null && <MenuItem icon="upload" onClick={() => moreRow(() => setMoving("import"))}>Import a calendar file</MenuItem>}
            {canCreate && <MenuItem icon="list" onClick={() => { setMoreAt(null); setOpen({ mode: "paste" }); }}>Paste a plan…</MenuItem>}
            {deletedItems.length > 0 && <MenuItem icon="trash" onClick={() => moreRow(() => setDeletedOpen(true))}>Recently deleted…</MenuItem>}
            {copiesWeek && <MenuItem icon="copy" onClick={() => moreRow(() => setCopyingWeek(true))}>Copy a week’s plan…</MenuItem>}
          </>}
          {(clashing.length > 0 || offersBusy || offersAway || offersHours || offersKept || teamAway.state === "failed" || labs.shareFree || repeatShown || wentShown || stepsShown || catchShown || (labs.everyonesDay && view === "day") || fitRow || labs.workHours || restCan || canCreate) && <>
            <MenuSep />
            {canCreate && <MenuItem icon="agent" onClick={() => moreRow(() => void askTheAgent((ask) => mini.intents.send(ask), "plan-day", (m) => toast(m, true)))}>Ask the Agent to plan my day</MenuItem>}
            {restCan && <MenuItem icon="clock" onClick={() => { setMoreAt(null); rest.start(); }}>Running late…</MenuItem>}
            {clashing.length > 0 && <MenuItem icon="warn" sub={clashesSaid(newClashes.length)} onClick={() => moreRow(() => setClashesOpen(true))}>Clashes…</MenuItem>}
            {stepsShown && <MenuItem icon="check" onClick={() => moreRow(() => setStepsOpen(true))} sub={talk.state === "ready" ? stepsSaid(nextSteps(talk.steps(), me), now) : undefined}>Your next steps…</MenuItem>}
            {catchShown && <MenuItem icon="history" onClick={() => moreRow(() => setCatching(true))} sub={talk.state === "ready" ? caughtSaid(caught) : undefined}>Catch up on meetings…</MenuItem>}
            {fitRow && <MenuItem icon="kanban" onClick={() => { setMoreAt(null); fit.setOpen(true); }}>Fit my tasks</MenuItem>}
            {repeatShown && <MenuItem icon="sync" onClick={() => moreRow(() => setRepeating(true))}>Repeat a week…</MenuItem>}
            {wentShown && <MenuItem icon="chart" onClick={() => moreRow(() => setWentOpen(true))}>Where the week went…</MenuItem>}
            {labs.everyonesDay && view === "day" && <MenuItem icon="users" check={together} onClick={() => moreRow(() => setTogether(!together))}>Everyone’s day</MenuItem>}
            <MenuGroup id="time" label="Your time" icon="clock" groups={moreGroups} flat={moreRows <= MORE_ROWS}>
            {offersAway && <MenuItem icon="user" onClick={() => moreRow(() => { setNotice(null); setInfo(null); setTeamAwayOpen({}); })}
              sub={nextAway ? `${spanAlone(nextAway, now)}${teamAway.mine.length > 1 ? ` and ${teamAway.mine.length - 1} more` : ""}` : "Everyone here sees which days"}>{nextAway ? "Your days away…" : "Say you are away…"}</MenuItem>}
            {teamAway.state === "failed" && <MenuItem icon="refresh" sub="They could not be loaded" onClick={() => moreRow(teamAway.retry)}>Retry days away</MenuItem>}
            {offersKept && <KeptRow kept={kept} hour12={hour12} onOpen={() => moreRow(openKeptTimes)} onRetry={() => moreRow(kept.retry)} />}
            <OpenHoursRows hours={meets} onOpen={(at) => moreRow(() => openMeets(at))} onRetry={() => moreRow(meets.retry)} />
            {offersBusy && <MenuItem icon="share" check={sharesBusy} disabled={busy.offline && !sharesBusy} onClick={() => moreRow(switchBusy)}
              sub={busy.offline && !sharesBusy ? "You are offline" : WHAT_OTHERS_SEE.replace(/\.$/, "")}>Share when I’m busy</MenuItem>}
            {labs.shareFree && <MenuItem icon="copy" onClick={() => moreRow(() => setSharing(true))}>Copy my free times</MenuItem>}
            {labs.workHours && <MenuItem icon="clock" sub={hours ? hoursShort(hours, { hour12, weekStart }) : `Monday to Friday, ${commonSaid(hour12)}`} onClick={() => moreRow(() => setHoursOpen(true))}>My working hours…</MenuItem>}
            </MenuGroup>
          </>}
        </Popover>
      )}

      {templateMenu && <TemplateMenu at={templateMenu} list={templates.list} onPick={(t) => newFrom(t)} onAll={() => setTemplatesOpen(true)} onClose={() => setTemplateMenu(null)} />}

      {portfolio.controls}

      {view !== "river" && <LabelLine labels={labels} events={drawn.map((o) => o.eventId)} only={onlyLabels} onOnly={setOnlyLabels} onManage={() => setLabelsOpen(true)} />}
      {!togetherShown && <ProjectLine project={project} count={occurrences.filter(project.has).length} onToggle={() => { project.setOnly(!only); setSpoken(only ? "Showing every event." : `Showing only the events in ${project.name}.`); }} />}
      {placesShown && !togetherShown && !only && <PlacesLine key={scope.key} hidden={others.hidden} waiting={others.waiting} onToggle={others.toggle} onNextClash={nextClash}
        places={others.places.map((place) => ({ place, count: awayIn(others.items.filter((i) => i.place.key === place.key), drawnDays).length }))}
        clashes={clashes.length && !q ? clashCount(clashes.length, oneDay ? "day" : view === "month" ? "month" : "week", showsToday) : null} />}

      {banner && (
        <Banner key={banner.key} class="notice" layout="bleed" tone={banner.tone} role={banner.role} onDismiss={banner.dismiss}
          action={banner.action || banners.length > 1 ? <>
            {banner.action}
            {banners.length > 1 && <Button size="sm" kind="ghost" class="banner-more" onClick={nextBanner}>{banners.length - 1} more</Button>}
          </> : undefined}>{banner.body}</Banner>
      )}

      {elsewhereFound.length > 0 && (
        <ElsewhereLine found={elsewhereFound} query={q} none={shown.length === 0} now={now} onGo={goToFound} />
      )}

      {saidLines.length > 0 && <SaidFound found={saidLines} query={q} me={me.id} onOpen={openMeeting} />}

      {ask && askedTaken && <FreeAnswer ask={ask} answer={answerOf(ask, askedTaken, now)} now={now} hour12={hour12} onShow={() => showAsked(ask.day)}
        onAdd={canCreate ? (span) => openNew(newDraft(now, span, defaultVisibility), true) : undefined}
        notes={[...(onlyMeRead === "missing" ? ["Your Only me events could not be opened, so they are not counted."] : []), ...(others.on && others.waiting ? ["Events in your other workspaces are not counted yet."] : [])]} />}

      {awaySays ? <AwayLine view={awaySays} onOpen={() => daysAway.setOpen(awaySays.event.id)} onTell={tellAway(awaySays)} onClose={daysAway.putAway} /> : <WhichTimeLine which={which} onOpen={openQuestion} />}

      {nextShown.length > 0 && (
        <section class="next" aria-label="Up next">
          {nextShown.map((o) => {
            const v = o.value;
            const way = travelOf(o), leaving = isLeaving(v, way, now) ? leavingSaid(v, way, now, hour12) : null, where = whereOf(v);
            const status = statusOf(v, now), prep = readyOf(o), helps = !!prep && hasReady(prep.ready), on = runningOf(o);
            return (
              <article key={o.id} class={`card ${helps || on ? "prep " : ""}${v.kind} ${status}${whoOf(o)?.mine?.answer === "no" ? " cant" : ""}${labelOf(o) ? " labelled" : ""}`} style={paint(labelOf(o))}>
                <button type="button" class="card-open" onClick={() => openOccurrence(o)}>
                  <span class="card-title"><span class="card-kind" title={kindSaid(v)}><Icon name={iconFor(v)} size={14} /></span><span class="sr-only">{kindSaid(v)}{labelOf(o) ? `, ${labelSaid(labelOf(o))}` : ""}, </span><span class="t">{v.title}</span></span>
                  <span class="card-when">{dayWord(v.start, now)} · {rangeLabel(v.start, v.end, hour12)}</span>
                  <Marks occ={o} who={whoOf(o)} talk={talkOf(o)} leads={leadsOf(o)} now={now} leave={leaving || status === "live" ? null : leaveSaid(v, way, hour12)} bell={bellOf(o)} />
                </button>
                <div class="card-foot">
                  {status === "live" ? <Pill kind="ok" dot>Live now · {timeLeft(v.end - now)}</Pill>
                    : leaving ? <Pill kind="warn" dot={leaving.now}>{leaving.said}</Pill>
                    : <Pill kind="warn">Starts in {Math.max(1, Math.ceil((v.start - now) / MINUTE))} min</Pill>}
                  {status !== "upcoming" && lateOf(o)}
                  {where && <WhereLink where={where} small />}
                  {stripActs(o)}
                </div>
                {on}
                {prep && <GetReady key={String(labs.bring)} title={v.title} ready={prep.ready} all={prep.all} last={prep.before} onOpenEvent={() => openOccurrence(o)} current={() => roomFor(o.private) !== null}
                  load={(again) => { if (labs.bring) bring.load(bringTo(o.eventId, o.private, o.repeating, o.day).event, again); }}
                  onHide={() => setHiddenReady((had) => new Set([...had, `${o.private} ${o.id}`]))} />}
              </article>
            );
          })}
        </section>
      )}

      {view === "river" ? (
        <River
          rootRef={viewRoot}
          day={riverDay}
          entries={drawn}
          today={todayOccurrences}
          layout={riverLayout}
          onLayout={chooseRiverLayout}
          kept={riverKept}
          says={saysOn(riverDay) || riverKept.length > 0 ? <>{daySays(riverDay, { words: true })}<KeptDay on={riverKept} day={riverDay} hour12={hour12} onOpen={openKeptTimes} /></> : null}
          tasks={tasks}
          tasksNote={tasksNote}
          now={now}
          hour12={hour12}
          hours={hours ?? undefined}
          cannotPlan={cannotPlan}
          onlyMe={planWhere === "private"}
          othersSeeBusy={busyShown}
          planned={visiblePlan ? { title: visiblePlan.title, when: visiblePlan.when, taskId: confirmedTaskId } : null}
          onOpen={openOccurrence}
          onOpenTask={openTask}
          onPlan={planTask}
          undoPending={!!visiblePlan && undoing.current.has(visiblePlan)}
          onUndo={() => void undoPlanned()}
          onDismissPlanned={() => setPlanned(null)}
        />
      ) : view === "agenda" ? (
        <section class="agenda" aria-label="Agenda" ref={agendaRoot}>
          {agendaEmpty && <EmptyPanel fill={agenda.length === 0} icon={agendaOffline ? "cloudoff" : q ? "search" : "cal"} title={labelEmpty ?? agendaEmptyTitle}
            action={offersNew ? { label: "New event", icon: "plus", onClick: newEvent } : undefined}
            secondary={labelEmpty ? { label: "Show all events", onClick: () => setOnlyLabels(SHOW_ALL) } : q ? { label: "Clear search", onClick: clearSearch } : undefined} />}
          {agenda.map((g) => (
            <div key={g.day} class="agenda-day" data-day={dayKey(g.day)}>
              <h2 data-flip-key={`day/${g.day}`}>{dayWord(g.day, now)}{todayStart === g.day || addDays(todayStart, 1) === g.day ? ` · ${new Date(g.day).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })}` : ""}</h2>
              {dayLines.lines.has(dayKey(g.day)) && lineOf(g.day)}
              {g.day === todayStart && todayFree > 0 && <p class="agenda-free" data-flip-key="free">{shortLength(todayFree)} free until {clock(workDay(todayStart, hours ?? undefined).to, hour12)}</p>}
              {(g.says || g.kept.length > 0) && <div class="agenda-says" data-flip-key={`says/${g.day}`}>{daySays(g.day, { words: true })}<KeptDay on={g.kept} day={g.day} hour12={hour12} onOpen={openKeptTimes} /></div>}
              {/* biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets. */}
              {g.planned && <ul role="list">
                {g.allDay.map((it) => (
                  <li key={it.id} data-flip-key={agendaKey(it.id)} class={`row ov ${it.source}`}>
                    <button type="button" class="row-open" title={`Open in ${overlayApp(it)}`} onClick={(e) => openItem(it, e.currentTarget)}>
                      <span class="row-time">All day</span>
                      <span class="row-title"><Icon name={overlayIcon(it)} size={14} /><span class="t">{it.title}</span></span>
                      <span class="row-who">{overlayApp(it)}{it.detail ? ` · ${it.detail}` : ""}</span>
                    </button>
                  </li>
                ))}
                {[...g.items.map((o) => ({ at: o.value.start, o })), ...g.timed.map((it) => ({ at: it.start, it })), ...g.marks.map((m) => ({ at: m.start, m })), ...g.away.map((a) => ({ at: a.start, a }))].sort((a, b) => a.at - b.at).map((x) => {
                  if ("a" in x) return <AwayRow key={x.a.key} item={x.a} time={agendaTime(x.a, g.day, hour12)} now={now} clash={clash.get(x.a.key)} flipKey={agendaKey(x.a.key)} onOpen={openAway} />;
                  if ("m" in x) return <PossibleRow key={x.m.id} mark={x.m} flipKey={agendaKey(x.m.id)} hour12={hour12} onOpen={openQuestion} />;
                  if ("it" in x) {
                    const it = x.it;
                    return (
                      <li key={it.id} data-flip-key={agendaKey(it.id)} class={`row ov ${it.source}`}>
                        <button type="button" class="row-open" title={`Open in ${overlayApp(it)}`} onClick={(e) => openItem(it, e.currentTarget)}>
                          <span class="row-time">{itemTime(it, hour12)}</span>
                          <span class="row-title"><Icon name={overlayIcon(it)} size={14} /><span class="t">{it.title}</span></span>
                          <span class="row-who">{overlayApp(it)}{it.detail ? ` · ${it.detail}` : ""}</span>
                        </button>
                      </li>
                    );
                  }
                  const o = x.o;
                  const v = o.value;
                  const status = statusOf(v, now);
                  return (
                    <li key={o.id} data-flip-key={agendaKey(o.id)} class={`row ${v.kind} ${status}${whoOf(o)?.mine?.answer === "no" ? " cant" : ""}${labelOf(o) ? " labelled" : ""}`} style={paint(labelOf(o))}>
                      <button type="button" class="row-open" data-event={o.eventId} data-occ={o.id} onClick={() => openOccurrence(o)}>
                        <span class="row-time">{agendaTime(v, g.day, hour12)}</span>
                        <span class="row-title"><Icon name={iconFor(v)} size={14} /><span class="sr-only">{kindSaid(v)}, </span><span class="t">{v.title}</span><LabelTag label={labelOf(o)} /><Marks occ={o} who={whoOf(o)} talk={talkOf(o)} leads={leadsOf(o)} now={now} leave={status === "past" || status === "live" ? null : leaveSaid(v, travelOf(o), hour12)} bell={bellOf(o)} clash={clash.get(o.id)} /></span>
                        {v.end - v.start < DAY_MS && !isWholeDays(v) && <span class="row-len">{shortLength(v.end - v.start)}</span>}
                        {!(scope.kind === "personal" && v.attendees.length === 0) && <span class="row-who">{v.host.name}{v.attendees.length ? ` + ${v.attendees.length}` : ""}</span>}
                      </button>
                      {status === "live" && !isWholeDays(v) && <Pill kind="ok" dot>Live now · {timeLeft(v.end - now)}</Pill>}
                      {o.id === agendaNextId && g.day === startOfDay(v.start) && <Pill kind="progress">{startsIn(v.start - now)}</Pill>}
                      {whereOf(v) && status !== "past" && <WhereLink where={whereOf(v)} small />}
                      {(v.link || v.live) && status !== "past" && <JoinActions occ={o} joining={joining} onJoin={(x) => void join(x)} onJoinLink={joinLink} />}
                    </li>
                  );
                })}
              </ul>}
            </div>
          ))}
        </section>
      ) : view === "year" ? (
        <>
          {beginning}
          <YearView
            rootRef={viewRoot}
            days={days}
            picked={startOfDay(anchor)}
            onPick={setAnchor}
            weekStart={weekStart}
            entries={shown}
            overlays={overlays}
            marks={marks}
            onOpenMark={openQuestion}
            elsewhere={away}
            onOpenElsewhere={openAway}
            clash={clash}
            away={teamAway.all}
            says={saysOn(startOfDay(anchor)) ? daySays(startOfDay(anchor), { words: true }) : null}
            now={now}
            hour12={hour12}
            timeSaid={(at, day) => agendaTime(at, day, hour12)}
            onOpen={openOccurrence}
            onOpenItem={openItem}
            onOpenDay={openDay}
            onOpenMonth={(day) => { setAnchor(day); chooseView("month"); }}
            read={eventsRead}
            search={q && query.trim()}
          />
        </>
      ) : view === "month" ? (
        <>
          {beginning}
          {labelEmpty && <p class="hint">{labelEmpty} <Button size="sm" kind="ghost" onClick={() => setOnlyLabels(SHOW_ALL)}>Show all events</Button></p>}
          {!labelEmpty && stored.length > 0 && q && shown.length === 0 && away.length === 0 && overlays.length === 0 && elsewhereFound.length === 0 && <p class="hint">No event this month matches “{query.trim()}”.</p>}
          <KeptMonth times={kept.times} hour12={hour12} onOpen={openKeptTimes} />
          <MonthGrid
            remindSaid={bellOf}
            rootRef={viewRoot}
            search={byLabel ? `${q}/${[...onlyLabels].join(" ")}` : q}
            weeks={weeks}
            weekNumbers={looks.weekNumbers}
            month={anchor}
            entries={shown}
            overlays={overlays}
            marks={marks}
            onOpenMark={openQuestion}
            away={away}
            onOpenAway={openAway}
            clash={clash}
            now={now}
            hour12={hour12}
            turnout={whoOf}
            leads={leadsOf}
            labelOf={labelOf}
            onOpen={openOccurrence}
            onOpenItem={openItem}
            onOpenDay={openDay}
            onCreate={canCreate ? (day) => openNew(newDraft(now, undefined, defaultVisibility, day)) : undefined}
            beside={(day, tabIndex) => <>{lineOf(day, { tabIndex })}{daySays(day, { tabIndex })}</>}
          />
        </>
      ) : (
        <>
          {beginning}
          {labelEmpty && <p class="hint">{labelEmpty} <Button size="sm" kind="ghost" onClick={() => setOnlyLabels(SHOW_ALL)}>Show all events</Button></p>}
          {!labelEmpty && stored.length > 0 && q && shown.length === 0 && away.length === 0 && overlays.length === 0 && elsewhereFound.length === 0 && <p class="hint">No event matches “{query.trim()}”.</p>}
          {/* "Hold focus time" (Labs): written where the River's planned blocks go, so only where one can stay on this device. */}
          {holdShown && !blocksNow && (
            <HoldFocusLine stored={stored} day={firstDay} oneDay={oneDay} weekStart={weekStart} me={me} allMine={scope.kind === "personal"}
              othersSeeBusy={busyShown} now={now} hour12={hour12} also={legsIn({ start: startOfWeek(firstDay, weekStart), end: addDays(startOfWeek(firstDay, weekStart), 7) })} roomNow={() => (ownsOverlayRoom() ? roomFor(planWhere === "private") : null)} quiet={lineTaken} instead={aboveGrid} hours={hours ?? undefined} kept={kept.times} />
          )}
          {!holdShown && !blocksNow && aboveGrid}
          <div class="grid-side">
          {togetherShown ? (
            <DayTogether day={firstDay} stored={stored} entries={occurrences} faint={(o) => (!!q && !matches(o.value, q, labels.of(o.eventId))) || !passes(labels.kept, onlyLabels, o.eventId)} me={me} allMine={scope.kind === "personal"}
              read={rs.status !== "loading" && onlyMeRead !== "opening"} onlyMe={onlyMeRead} shared={busy.shared} sharedMissing={busy.state === "failed"}
              offline={rs.status === "offline"} now={now} hour12={hour12}
              canCreate={canCreate} secondClock={secondClock} turnout={whoOf} whoIsAway={awayLine} awayDays={teamAway.all} kept={keptShown} onOpen={openOccurrence}
              onCreate={(span, people) => openNew({ ...newDraft(now, span, defaultVisibility), people: people.map((p) => p.name).join(", ") })} />
          ) : <WeekGrid
            remindSaid={bellOf}
            rootRef={viewRoot}
            search={byLabel ? `${q}/${[...onlyLabels].join(" ")}` : q}
            toNow={toNow}
            days={days}
            hourPx={HOUR_OF[looks.hour]}
            dayLine={looks.lines ? (day, late) => lineOf(day, { late }) : undefined}
            entries={restOpen ? shown.filter((o) => !rest.was.has(o.id)) : shown}
            /* The block Focus is on is drawn as it would go on; its running time beside that would be the same thing twice. */
            overlays={restOpen ? overlays.filter((i) => i.id !== "focus:running") : overlays}
            marks={marks}
            onOpenMark={openQuestion}
            away={away}
            onOpenAway={openAway}
            clash={clash}
            sharedMilestones={portfolio.milestones}
            now={now}
            hour12={hour12}
            secondClock={secondClock}
            loads={loadsNow()}
            hours={hours ?? undefined}
            planned={blocksNow ? ghostsOf(blocksNow, days) : undefined}
            turnout={whoOf}
            leads={leadsOf}
            labelOf={labelOf}
            travel={travel.ways.size > 0 ? travelOf : undefined}
            whoIsAway={awayLine}
            kept={keptShown}
            readOnly={!canCreate}
            solo={scope.kind === "personal"}
            draftAudience={defaultVisibility}
            ghosts={restOpen ? rest.ghosts : fitShown ? fit.ghosts : undefined}
            moving={restOpen ? rest.was : undefined}
            onLeaveOut={(id) => { const o = restOpen && rest.ghosts.find((g) => g.id === id); if (o) rest.tick(o.eventId, false); else fit.leaveOut(ghostKey(id)); }}
            taskSaid={labs.fitTasks ? (o) => (o.private || scope.kind === "personal" ? blockSaid(o.value, fit.tasks, now) : null) : (o) => (o.private || scope.kind === "personal" ? doneOnCard(spent, o) : null)}
            onOpen={(id) => { const goes = restOpen && rest.ghosts.find((g) => g.id === id); if (goes) { toRow(goes.eventId); return; } if (isGhost(id)) { fit.reveal(ghostKey(id)); return; } const o = occurrences.find((x) => x.id === id); if (o) openOccurrence(o); }}
            onOpenItem={openItem}
            canMoveItem={canMove}
            onMoveItem={(it, to) => void moveDate(it, to)}
            onOpenDay={days.length > 1 ? openDay : undefined}
            onCreate={(span, clicked) => openNew(newDraft(now, span, defaultVisibility), !clicked)}
            onChange={change}
            onTimingConflict={(occ, reason) => {
              if (occ.private || occ.repeating || room.scope.kind === "personal" || roomFor(false) !== room || !room.capabilities?.canRead) return;
              const confirmed = room.get(occ.eventId);
              if (!confirmed || confirmed.pending || confirmed.value.start !== occ.value.start || confirmed.value.end !== occ.value.end) return;
              setNotice(reason === "missing-clock"
                ? "That clock time doesn’t exist on the target date. Your move wasn’t applied."
                : "The event’s time changed while you were dragging. Your change wasn’t applied.");
            }}
          />}
          {fitShown && fit.open && (
            <FitPanel fit={fit} now={now} hour12={hour12} narrow={fitNarrow} onClose={closeFit}
              othersSeeBusy={busyShown && fitWhere === "private"} week={fitWeek} goesBy={`${goesBy({ onlyMe: privateRoom !== null, offline: rs.status === "offline", unknown: [] })}${hoursWords ? ` Your working hours: ${hoursWords}.` : " Weekdays, 8 AM to 6 PM."}`}
              onHours={labs.workHours ? () => setHoursOpen(true) : undefined} />
          )}
          {restOpen && <RestPanel rest={rest} now={now} hour12={hour12} narrow={fitNarrow} othersSeeBusy={busyShown && fitWhere === "private"} onClose={closeRest} />}
          </div>
        </>
      )}

      <QuickLook page={page} on={view !== "agenda" && onShortcut.current !== null && !eventMenu.at && !moreAt} me={me} find={(id) => occurrences.find((o) => o.id === id)} now={now} hour12={hour12} turnout={whoOf} clash={clash} labelOf={labelOf} travelOf={travelOf} remindSaid={bellOf} />
      {eventMenu.at && menuOn && (
        <EventMenu at={eventMenu.at} occ={menuOn} now={now} onOpen={() => openOccurrence(menuOn)} onClose={eventMenu.close}
          onDuplicate={canCreate && storedOf(menuOn) ? () => { const s = storedOf(menuOn); if (s) { setNotice(null); duplicate(s, menuOn.value)(withTravelOf(s, menuOn.day, draftOf(withFrom(s), s.private ? "me" : "everyone"))); } } : undefined}
          onTemplate={storedOf(menuOn) ? () => { const s = storedOf(menuOn); if (s) templateOfStored(s, menuOn.day); } : undefined}
          onMove={menuOn.readOnly || menuOn.repeating ? undefined : (to) => change(menuOn.id, to)}
          onDelete={mayDelete(menuOn) ? () => deleteHere(menuOn.id) : undefined}
          label={labels.state !== "ready" ? undefined : { labels, now: labelOf(menuOn), onManage: () => setLabelsOpen(true), onPick: (label) => { const s = storedOf(menuOn); return s && putLabel(s, label).catch((e) => setNotice(explain(e))); } }}
          onPick={view === "river" ? undefined : () => picked.toggle(menuOn.id)} />
      )}
      {awayAt && awayOpen && <AwayCard item={awayOpen} at={awayAt} hour12={hour12} clash={clash.get(awayOpen.key)} onClose={() => setAwayAt(null)} onOpen={() => { setAwayAt(null); others.open(awayOpen); }} />}
      {labelsOpen && <LabelsDialog labels={labels} used={labelsUsed()} onUndo={labelBack} onClose={() => setLabelsOpen(false)} />}
      {clockDialog}
      {hoursOpen && labs.workHours && <WorkHoursDialog hours={hours} hour12={hour12} weekStart={weekStart} onSave={keepHours} onClose={() => setHoursOpen(false)} />}
      {sharing && labs.shareFree && (
        <ShareFreeDialog stored={stored} me={me} ready={rs.status !== "loading"} onlyMe={onlyMeRead} also={others.on ? others.shown : undefined} travel={legsIn({ start: todayStart, end: addDays(todayStart, 24) })} kept={kept.times} away={teamAway.all} offline={rs.status === "offline"} hours={hours ?? undefined} hoursWords={hoursWords}
          now={now} hour12={hour12} otherZone={otherZone?.zone} onClose={() => setSharing(false)} />
      )}
      {copyingWeek && eventsRead && (
        <WeekTextDialog first={startOfWeek(view === "month" && showsToday ? now : anchor, weekStart)} thisWeek={startOfWeek(now, weekStart)} now={now} hour12={hour12}
          mine={(span) => mineIn(span).filter((o) => whoOf(o)?.mine?.answer !== "no")} onClose={() => setCopyingWeek(false)}
          notes={onlyMeRead === "missing" ? ["Your Only me events could not be opened, so they are not listed."] : []} />
      )}
      {teamAwayOpen && teamAway.state === "ready" && (
        <TeamAwayDialog key={teamAwayOpen.change?.id ?? ""} away={teamAway} me={me} known={known} place={place} change={teamAwayOpen.change} days={teamAwayOpen.days} now={now}
          onShared={(said, ask) => { setTeamAwayOpen(null); setInfo(said); setAskCover(ask ? { said, ask } : null); }} onClose={() => setTeamAwayOpen(null)} />
      )}
      {keptOpen && kept.state === "ready" && (
        <KeptDialog kept={kept} place={place} weekStart={weekStart} now={now} hour12={hour12} onShared={(said) => { setKeptOpen(false); setInfo(said); }} onClose={() => setKeptOpen(false)} />
      )}
      {meetsOpen && meets.state !== "off" && (
        <OpenHoursDialog hours={meets} work={hours} at={meetsOpen} onAt={setMeetsOpen} place={place} now={now} hour12={hour12}
          onShared={(said) => { setMeetsOpen(null); setInfo(said); }} onClose={() => setMeetsOpen(null)}
          onTaken={({ id, seq, value, person }) => {
            setMeetsOpen(null);
            portfolio.close();
            setAnchor(startOfDay(value.start));
            offerUndo({ room, private: false, id, value: null, before: 0, after: seq, day: value.start, noun: "event" },
              `Took ${cut(slotLabel(value, now, hour12), 40)} with ${cut(person.name, 40)}`, `You took a time with ${person.name}, ${spokenSpan(value, hour12)}.`);
          }} />
      )}
      {templatesOpen && canCreate && (
        <TemplatesDialog templates={templates} me={me} known={nameable} hour12={hour12} weekStart={weekStart} chooseVisibility={chooseVisibility} onWeek={(view === "week" || view === "day") && !togetherShown}
          onUse={(t) => newFrom(t)} onPlace={(t, start) => void placeTemplate(t, start)} onClose={() => setTemplatesOpen(false)} />
      )}
      {deletedOpen && (
        <DeletedDialog items={deletedItems} now={now} hour12={hour12} audience={scope.kind === "personal" ? null : everyone}
          cannot={(own) => ((own ? ps.readOnly : rs.readOnly) ? "Your role cannot change this schedule, so it cannot be put back." : sendsLater(own ? privateRoom ?? room : room) ? "You are offline. It can be put back when you are online again." : null)}
          onBack={putBack} onForget={async (items) => { for (const own of [false, true]) { const keys = items.filter((i) => i.own === own).map((i) => i.d.key); if (keys.length) await deletedBefore.drop(own, keys); } }} onClose={() => setDeletedOpen(false)} />
      )}
      {repeating && repeatShown && (
        <RepeatWeekDialog stored={stored} me={me} allMine={scope.kind === "personal"} ready={rs.status !== "loading"} onlyMe={onlyMeRead}
          shown={startOfWeek(view === "month" && showsToday ? now : anchor, weekStart)} weekStart={weekStart} now={now} hour12={hour12}
          shared={sharedCopies} own={ownCopies} audience={everyone} offline={rs.status === "offline"} onAdd={addCopies} onClose={() => setRepeating(false)} />
      )}
      {dateMenu && menuItem && <DateMenu key={menuItem.id} item={menuItem} at={dateMenu} now={now} hour12={hour12} kept={asideFor(dateWhose, menuItem, now)} times={menuTimes}
        during={eventsDuring(menuItem, mineIn, now)} onOpenEvent={openDuring} onAway={sayAway(menuItem)} onShowDays={() => setAnchor(Math.max(todayStart, dayFromKey(menuItem.day) ?? todayStart))}
        onDone={canFinish(menuItem) ? () => void finish(menuItem) : undefined}
        onMove={canMove(menuItem) ? () => setMovingItem(menuItem.id) : undefined}
        onOpenApp={() => openItem(menuItem)} onOpenKept={openKept} onKeep={(at) => void keepHour(menuItem, at)} onOther={() => otherHour(menuItem)} onClose={() => setDateMenu(null)} />}
      {daysAway.open && !open && (() => { const list = awayList(daysAway.open.event.id); return list && <AwayDialog {...list} onTell={tellAway(list.view)} onClose={() => daysAway.setOpen(null)} />; })()}
      {movingOne && canMove(movingOne) && <MoveDateDialog key={movingOne.id} item={movingOne} onMove={(to) => void moveDate(movingOne, to)} onClose={() => setMovingItem(null)} />}
      {pickingApps && (labs.appDates || offersTeamDates) && <AppDatesDialog dates={appDates} own={labs.appDates} place={place} now={now} onClose={() => setPickingApps(false)} />}
      {catching && catchShown && (
        <CatchUpDialog list={caught} state={talk.state === "failed" ? "failed" : talk.state === "ready" ? "ready" : "opening"} me={me} onRetry={talk.retry} onClose={closeCaught}
          onOpenEvent={(o) => { closeCaught(); openOccurrence(o); }} />
      )}
      {clashesOpen && !open && (() => {
        const rows = clashRows(), isLeft = (r: ClashRow) => leftClashes.includes(r.pair.key);
        return <ClashesDialog rows={rows.filter((r) => !isLeft(r))} left={rows.filter(isLeft)} hour12={hour12} onMove={moveClash} onLeave={leaveClash} onClose={() => setClashesOpen(false)}
          missing={onlyMeRead === "missing" ? "Your Only me events could not be opened, so they are not counted." : others.on ? "Events in your other workspaces are not listed here. No free time is offered over them." : null}
          onOpen={(o) => { setClashesOpen(false); setAnchor(startOfDay(o.value.start)); openOccurrence(o); }} />;
      })()}
      {stepsOpen && stepsShown && (
        <NextStepsDialog talk={talk} me={me} now={now} onClose={() => setStepsOpen(false)}
          onOpenEvent={(s) => { setStepsOpen(false); openMeeting(s); }} />
      )}
      {wentOpen && wentShown && (
        <WeekWentDialog labels={labels} stored={stored} me={me} week={firstDay} ready={rs.status !== "loading"} onlyMe={onlyMeRead}
          answers={replies.state === "off" ? "none" : replies.state === "failed" ? "missing" : replies.state === "opening" ? "opening" : "read"}
          declined={(o) => whoOf(o)?.mine?.answer === "no"} offline={rs.status === "offline"} hours={hours ?? undefined} hoursWords={hoursWords} now={now} hour12={hour12} onClose={() => setWentOpen(false)} />
      )}
      <CalendarImport open={moving === "import"} files={brought} onClose={() => { setMoving(null); setBrought(null); }} to={importTo} roomFor={roomFor} host={me} othersSeeBusy={busyShown} mayShare={!rs.readOnly} back={importBack} show={(day) => { portfolio.close(); setAnchor(startOfDay(day)); }}
        held={(isPrivate) => (isPrivate ? ps : rs).entries.length} explain={explain} say={(text, wrong) => { setNotice(wrong ? text : null); setInfo(wrong ? null : text); }} />
      {printing && <PrintDialog lines={dayLines.lines} labels={labels.kept} view={view === "river" ? "day" : view} at={showsToday ? now : anchor} stored={stored} shared={scope.kind !== "personal"} away={teamAway.all}
        keep={printKeep} filtered={q ? `Only events that match “${query.trim()}”` : only ? "Only this project’s events" : undefined} place={scope.label.project ?? scope.label.workspace} now={now} hour12={hour12} weekStart={weekStart} onClose={() => setPrinting(false)} />}
      {picked.items.length > 0 && <PickBar items={picked.items} canCopy={canCreate} onAct={actPicked} onClear={picked.clear} />}
      {pickAct && picked.items.length > 0 && <PickDialog key={pickAct} act={pickAct} items={picked.items} now={now} hour12={hour12}
        hasPeople={scope.kind !== "personal" && sharedCopies === "everyone" && picked.items.some((o) => !o.private && o.value.attendees.length > 0)}
        audience={scope.kind !== "personal" && picked.items.some((o) => !o.private && !o.readOnly) ? everyone : null}
        onDo={(days, keep) => doPicked(pickAct, days, keep)} onClose={() => setPickAct(null)} />}
      {usualOpen && minds && <UsualDialog minds={minds} hour12={hour12} onUsual={setUsual} onClose={() => setUsualOpen(false)} />}
      {moving === "export" && <ExportDialog all={stored.length} coming={stored.filter((s) => !isPast(s.value, todayStart)).length} onExport={exportEvents} onClose={() => setMoving(null)} />}
      {open?.mode === "line" && labs.typeEvent && (
        <TypeEventLine base={plainDraft} names={otherNames} now={now} weekStart={weekStart} hour12={hour12}
          asOpened={(draft, exact) => early(draft, exact).draft} templates={templates.list} fromTemplate={(t, base) => draftFrom(t, base, me, templateSeen(t))}
          onTemplate={(t, base, then) => newFrom(t, base, then)}
          onOpen={(draft, exact, plain) => setOpen({ mode: "new", id: crypto.randomUUID(), ...early(draft, exact), blank: early(plain, false).draft })} onClose={() => setOpen(null)} />
      )}
      {open?.mode === "new" && (
        <EventDialog
          key={open.id}
          mode="new" initial={open.draft} blank={open.blank} host={me} known={nameable} places={usedBefore} travel={travelIn} team={team} audienceOf={audienceOf} chooseVisibility={chooseVisibility} onlyOwn={rs.readOnly} readOnly={false} hour12={hour12}
          titleReads={readsEnglish(homeDates()) ? weekStart : undefined}
          weekStart={weekStart}
          onSave={(value, visibility, on) => { labelNew(open.id); return saveFrom(open, value, visibility, on); }}
          label={<LabelField labels={labels} now={newLabel?.id === open.id ? labelKnown(labels, newLabel.label) : undefined} onPick={(label) => setNewLabel({ id: open.id, label: label ?? undefined })} />}
          startFrom={open.copied || open.sent || open.follows || open.about ? undefined : startFrom.line(open.id, { list: templates.list, me, visibilityOf: templateSeen, inNotes: pointsInNotes, onAll: () => { closeNew(open); setTemplatesOpen(true); } })}
          away={awayFor(open.id, false, me)}
          openLinks={openMeetingLinks}
          onlyMeNote={onlyMeNote}
          finder={finderFor(open.id)}
          alongside={alongsideFor(open.id)}
          early={labs.endEarly ? open.early : undefined}
          about={forTask(open.about)}
          onAskTimes={askTimes(open)}
          elsewhere={elsewhere}
          several={several(open)} said={open.sent?.said} sent={!!open.sent || !!open.follows} notesFor={open.notesFor} apps={apps} onOpenOrigin={openOrigin} onReadyThere={readyThere(open)}
          alsoThen={alsoThen(false)}
          remind={remindFor()}
          keptThen={keptThen}
          onClose={() => closeNew(open)}
        />
      )}
      {open?.mode === "paste" && <PastePlan stored={stored} now={now} weekStart={weekStart} onOpen={openPasted} onClose={() => setOpen(null)} />}
      {open?.mode === "many" && (
        <SeveralEvents key={open.key} pasted={open.pasted} page={open.page} onKeep={open.keep} many={open.many} title={open.sent.title} from={open.sent.origin ?? undefined} me={me} apps={apps}
          visibility={defaultVisibility} chooseVisibility={chooseVisibility} onlyOwn={rs.readOnly} audienceOf={audienceOf} onOpenOrigin={openOrigin} onAdd={addSent}
          onOne={open.page ? undefined : () => openSent(open.key, open.sent, open.many, true)} onClose={() => { settleArrival(open.key); setOpen(null); }} />
      )}
      {open?.mode === "ask" && (
        <AskTimesDialog draft={open.from.draft} chosen={open.chosen} me={me} known={known} audience={everyone} stored={stored} shared={busy.shared} away={teamAway.all} kept={kept.times} travel={legsIn({ start: todayStart, end: addDays(todayStart, 3 * LOOK_DAYS) })} now={now} hour12={hour12} hours={hours ?? undefined} busyThen={busyThen}
          onAsk={async (value) => {
            await which.ask(open.from.id, value);
            setOpen(null);
            setSpoken(`Asked which time suits for “${value.title}”.`);
          }}
          onBack={(typed) => setOpen({ ...open.from, draft: { ...open.from.draft, ...typed } })} />
      )}
      {open?.mode === "ready" && (
        <ReadyForDialog thing={open.thing} events={stored} now={now} hour12={hour12} mine={isMine}
          onPick={(o) => keepReady(open.from, open.thing, o)} onBack={() => setOpen(open.from)} />
      )}
      {open?.mode === "which" && (
        <WhichTimeDialog key={open.id} which={which} tally={which.open.find((t) => t.id === open.id)} made={stored.find((s) => !s.private && s.id === open.id)?.value}
          me={me} now={now} hour12={hour12} busyThen={busyThen} onClose={() => setOpen(null)}
          onChosen={({ value, queued }) => {
            setOpen(null);
            portfolio.close();
            setAnchor(startOfDay(value.start));
            if (queued) setInfo(`“${value.title}” is queued for syncing. The others see it once you are back online.`);
            setSpoken(`Added “${value.title}”, ${spokenSpan(value, hour12)}.`);
          }} />
      )}
      {open?.mode === "edit" && editing && (
        <EventDialog
          key={`${editing.private ? "me:" : ""}${editing.id}`}
          mode="edit" places={usedBefore} travel={travelIn} initial={withTravelOf(editing, open.day, open.days?.[0] ? { ...draftOf(withFrom({ ...editing, value: asOne(open.days, open.days[0].value) }), editing.private ? "me" : "everyone"), on: onOfDays(open.days) } : draftOf(withFrom(editing), editing.private ? "me" : "everyone"))} host={editing.value.host} known={nameable} team={editing.private ? undefined : team} onNaming={() => setNaming(true)}
          audienceOf={audienceOf} chooseVisibility={chooseVisibility} onlyOwn={rs.readOnly} readOnly={editing.readOnly} hour12={hour12}
          weekStart={weekStart} weekdays={open.days?.[0] ? { first: open.days[0].value, earlier: hasBefore(open.days, open.day), left: timesLeft(open.days, open.day) } : undefined}
          base={editing.value} occurrence={occurrenceDay} savedTiming={savedTiming()} selectedOccurrence={selectedSeriesTime()}
          sharedEvent={!editing.private && scope.kind !== "personal"}
          preserveProjectClockDates={!editing.private && scope.kind === "project"}
          occurrenceAt={open.at}
          label={<LabelField labels={labels} now={labels.of(editing.id)} onPick={(label) => putLabel(editing, label)} />}
          onSaveOne={(value) => saveOne(editing, open.seq, open.at, value)}
          onSaveLater={(value, on) => saveLater(editing, open.seq, open.at, value, on, open.days)}
          onDuplicate={canCreate ? duplicate(editing, open.at) : undefined}
          onTemplate={(value, on, own) => void keepTemplate({ ...beyondEvent(editing.value), ...value }, own, on, editing.private ? [] : talk.points({ event: editing.id, day: open.day }).map((p) => p.text))}
          onSave={(value, visibility, on) => saveEdit(editing, open.seq, value, visibility, open.timing, on, open.days)}
          away={awayFor(editing.id, true, editing.value.host)}
          onDelete={editing.readOnly ? undefined : (which) => removeEvent(editing, open.seq, which, open.day, open.days)}
          openLinks={withWayBack(openMeetingLinks, { eventId: editing.id, day: open.day }, mini)} linksTogether={linksTogether}
          who={whoFor()} folds={foldsFor(editing, open.day)}
          onlyMeNote={onlyMeNote}
          finder={finderFor(editing.id, open.at, true)}
          alongside={alongsideFor(editing.id)}
          meeting={meetingFor(editing, open.day)}
          landed={(changed) => <LandedLine landed={landed} now={now} hour12={hour12} inSight={() => true} dialog={{ changed, onMoved: () => setOpen(null) }}
            moves={landed.moves.filter((m) => m.block.private === editing.private && m.block.eventId === editing.id && (!m.block.repeating || m.block.day === open.day))} />}
          onTasks={onTasks(editing, open.day)}
          about={shared && !editing.private ? undefined : forTodos(editing.value) ?? forDate(editing.value) ?? forTask(editing.value.about, notNeeded
            ? <SpentMore why={notNeeded} freeing={spent.freeing} free={editing.readOnly || !canFree(editing, now) ? undefined : () => void spent.free([editing]).then((all) => { if (all) setOpen(null); })} />
            : labs.fitTasks ? <TaskBlockMore value={editing.value} tasks={fit.tasks} focusHere={fit.focusHere} now={now} /> : undefined)}
          elsewhere={elsewhere}
          apps={apps} onOpenOrigin={openOrigin} follows={editing.private ? undefined : followedBy(editing.id)}
          doing={doingFor(editing, open.at, open.day)}
          onSend={(value, on) => void sendEvent(editing, value, open.day, on)} onToTask={taskLine ? undefined : (value) => void eventOnTask(editing, value.title, open.day)}
          onToProject={canAddToProject ? () => { if (addToProject([{ id: projectKey(editing), title: editing.value.title }])) setNotice("This event can’t go in a project."); } : undefined}
          keptThen={editing.private ? undefined : keptThen}
          remind={remindFor(editing, open.day, open.days)}
          manyAway={manyThen ? `${mostAwaySaid(manyThen)} on ${dayLabel(meeting.start)}.` : undefined}
          alsoThen={askingWho?.mine?.answer === "no" ? undefined : alsoThen(editing.private)}
          onClose={() => setOpen(null)}
        />
      )}
      {/* Last, so that it lies over an event that is still open: that event may be where the Agent was asked. */}
      {toLookOver && (stepsClient(toLookOver.steps).current()
        ? <MeetingStepsDialog key={toLookOver.key} steps={toLookOver.steps} team={scope.kind !== "personal"} me={[me.id]} hour12={hour12} client={stepsClient(toLookOver.steps)} onClose={closeLookOver} />
        : <Dialog title="Next steps from another place" width={440} onClose={closeLookOver} footer={<Button kind="primary" onClick={closeLookOver}>Close</Button>}>
            <p class="who-say">These next steps are from a meeting in another workspace or project. Open that one, then open them again from the chat.</p>
          </Dialog>)}
    </main>
  );
}

/** "8 AM to 6 PM": the hours that count for someone who has set none. */
const commonSaid = (hour12: boolean): string => reachSaid(usualOf(COMMON), hour12);

/** "Tue, Feb 6" for a `YYYY-MM-DD`: what "this one" means in the delete question. */
function dayFromKeyLabel(key: string): string {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}
