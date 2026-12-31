// One event, to read or to change. The dialog holds a draft of text fields; the event it would save is worked out
// from that draft on every keystroke, so what is wrong is said next to the field before anything is written. The fields come first;
// what Mini knows about the event stands under them as one group (EventKnown.tsx, in the order of dialogLayout.ts).
import { Fragment, type ComponentChildren } from "preact";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { CollabConflictError, openLinksLabel } from "@mini/sdk";
import { TASK_LINK_ICON, TASK_LINK_LABEL } from "@mini/sdk/taskLink";
import { ADD_TO_PROJECT, addName, Button, Checkbox, Dialog, Disclosure, ErrorNote, Field, formatShortcut, Icon, IconButton, MenuItem, MenuSep, PickContact, Popover, Segmented, Select, TextArea } from "@mini/kit";
import { WeekdayPick } from "./WeekdayPick";
import { asWhole, countProblem, dateInput, dayOfInput, endAfter, endsNextDay, eventOf, everyProblem, lastDayProblem, minuteOfInput, onDate, startMoved, timeInput, untilProblem, weekdaysOf, withWeekday, type Draft, type Visibility } from "./form";
import { followsSaid } from "./doing";
import { extrasSaid, hasExtras, menuOf, opensMore, questionOf, roomFor, rowOf, type ActId, type QuestionId } from "./dialogLayout";
import { EventKnown, useMeetingActs, useRow, type Act, type Acts, type EventMeeting, type Fold } from "./EventKnown";
import { NOTES_APP } from "./meetingNotes";
import { BOARD_APP, CANVAS_APP } from "./about";
import { LENGTHS, lengthShort, shortLength } from "./lengths";
import { oneOf, shiftDate } from "./oneDate";
import { daysOf, lastDayOf } from "./wholeDays";
import { endBefore, fromDate } from "./laterDates";
import { meetingLinks, type MeetingLinks } from "./meetingLinks";
import type { EndEarly } from "./endEarly";
import { useEndEarly } from "./EndEarlyNote";
import { OriginLine } from "./OriginLine";
import type { AppHere, Origin } from "./origin";
import { RemindLine, type RemindView } from "./RemindLine";
import { useParts } from "./partsMotion";
import { TitleTime } from "./TitleTime";
import { isWay, sameWay, type Way } from "./travel";
import { mapLink, type Used } from "./where";
import { PlacesBefore, TravelFields, WhereLine, WhereLink } from "./WhereView";
import { PeopleHere } from "./teammates";
import { escapeIsDialogs } from "./TalkView";
import { clockThere } from "./seriesClock";
import { openLinksMessage, type OpenedLinks } from "./openLinks";
import { KINDS, KIND_ICON, KIND_LABEL, DAY_MINUTES, LIMITS, MINUTE, REPEATS, REPEAT_LABEL, REPEAT_UNIT, addDays, atMinute, clockZone, dayFromKey, dayKey, dayKeyOn, dayOn, daysBetween, eventProblem, isJoinLink, minuteOfDay, startOfDay, timeOn, type Person, type ScheduleEvent, type Span, type WeekStart } from "./model";

export type SavedTiming = { before: Span; after: Span } | "unavailable";
/** Which dates of a series a change or a delete is about. */
type Which = "one" | "later" | "all";
export type QueuedEditCheck = { observe: () => (() => boolean) | undefined };

function SavedTimeRange({ value, hour12 }: { value: Span; hour12: boolean }) {
  const format = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short", hour12 });
  return <><time dateTime={new Date(value.start).toISOString()}>{format.format(value.start)}</time>{" – "}
    <time dateTime={new Date(value.end).toISOString()}>{format.format(value.end)}</time></>;
}

export interface EventDialogProps {
  /** "new" for an event that does not exist yet. */
  mode: "new" | "edit";
  initial: Draft;
  /** Who hosts it: the person creating it, or whoever hosts it already. */
  host: Person;
  /** People a typed name may match: teammates here now and people on other events. */
  known: Person[];
  /** The places of the events here, to offer under Place (where.ts). */
  places?: readonly Used<Way>[] | undefined;
  /** The person's own travel time (travel.ts). `asked`: what the form says, right before it is saved, null when that was not changed. `keep`: keeps it
   *  at once, for an event the person may only look at. Left out, it is not asked for. */
  travel?: { asked: (way: Way | null) => void; keep: (way: Way) => void } | undefined;
  /** The people of this place, to offer under People (teammates.tsx). */
  team?: Person[] | undefined;
  /** The People field is on screen to be filled in. */
  onNaming?: (() => void) | undefined;
  /** Who will be able to see it for each choice, in words ("Everyone in Acme · Design" or "Only you, on this device"). */
  audienceOf: (v: Visibility) => string;
  /** Whether there is a choice to make. In a personal workspace everything is only yours already, so there is none. */
  chooseVisibility: boolean;
  /** The person may only look at the shared schedule: what they make is theirs alone, so sharing it is not offered. */
  onlyOwn?: boolean | undefined;
  readOnly: boolean;
  hour12: boolean;
  /** Offer to move a day or time typed in the title to the fields (TitleTime.tsx): the week's first day, by which it is read. Left out where the person does not read English. */
  titleReads?: WeekStart | undefined;
  /** The first day of the week, for the order of the weekdays. */
  weekStart?: WeekStart | undefined;
  /** The event is on several weekdays (weekdays.ts), and `base` is the one that was opened: its first date (`first`), whether it has dates
   *  before the opened one, and how many times are left from there on. */
  weekdays?: { first: ScheduleEvent; earlier: boolean; left: number | undefined } | undefined;
  /** The event being edited, when it is: what the form has no field for is kept from it. */
  base?: ScheduleEvent;
  /** The occurrence that was opened ("Tue, Feb 6"), for a series: what "This one" means when deleting. */
  occurrence?: string;
  /** When that occurrence is. With `onSaveOne`, the form can change only that date. */
  occurrenceAt?: Span | undefined;
  /** Save only the occurrence that was opened, as `value`; the rest of the series stays. */
  onSaveOne?: ((value: ScheduleEvent) => Promise<void>) | undefined;
  /** Save the occurrence that was opened and every later one as a series of its own, from `value` on; the dates before stay. */
  onSaveLater?: ((value: ScheduleEvent, on?: string) => Promise<void>) | undefined;
  /** Start a new event from what the form holds. Without it the dialog has no Duplicate button. */
  onDuplicate?: ((draft: Draft) => void) | undefined;
  /** "Keep as a template" (templates.ts): the event as the form shows it, and its weekdays when it is on several. */
  onTemplate?: ((value: ScheduleEvent, on: string, own: boolean) => void) | undefined;
  /** "Start from a template" (TemplateLine.tsx), under the title of a new event. `opened`: what the form opened with. */
  startFrom?: ((draft: Draft, opened: Draft, fill: (next: Draft) => void) => ComponentChildren) | undefined;
  savedTiming?: SavedTiming | undefined;
  /** Project viewers see the confirmed instance, separately from the series template. */
  selectedOccurrence?: Span | "unavailable";
  /** The existing event is stored in the shared calendar rather than on this device. */
  sharedEvent?: boolean;
  /** Existing timed project events can span several dates even though the editor shows only a start date. */
  /** A queued comparison or a refusal leaves the dialog open. `on`: the weekdays of a weekly event that is on several, as digits (onDays.ts). */
  onSave: (value: ScheduleEvent, visibility: Visibility, on?: string) => Promise<QueuedEditCheck | undefined> | Promise<void>;
  /** `one`: only the occurrence that was opened; `later`: that one and every one after it; `all`: the event, or the whole series. */
  onDelete?: (which: Which) => Promise<void>;
  onClose: () => void;
  /** Opens addresses in Browser as one named tab group. Without it the dialog has no links button. */
  openLinks?: (urls: string[], name: string, current: () => boolean) => Promise<OpenedLinks>;
  /** "Open links together" (Labs): two links or more open the group this event already has, so the button does not say a new one. */
  linksTogether?: boolean;
  /**
   * Who is coming (RepliesView.tsx) and who leads (TurnsView.tsx). While this person is asked (`asks`) the dialog opens on the question, above
   * the form; otherwise it is folded under the fields with the rest. `said`: what the folded line says.
   */
  who?: { title: string; said: string; view: ComponentChildren; asks: boolean; leads: { said: string | null; view: ComponentChildren } | null } | undefined;
  /** What else stands folded under the fields: what to talk about, what to have ready. Saved at once, and never waits for Save. */
  folds?: readonly Fold[];
  /** "Days away" (Labs, DaysAwayView.tsx), for whole days: the tick with what falls in them, or the way to it in the menu. `value`: what the form holds. */
  away?: ((value: ScheduleEvent, visibility: Visibility, changed: boolean) => { act?: Act; fold?: Fold } | null) | undefined;
  /** What Only me means here, and the choice to share when this person is busy (BusyView.tsx). Left out, nothing is shared. */
  onlyMeNote?: ComponentChildren;
  /** "Find a time" (Labs), or without it who shares that they are busy then: what to show for the people on the event. `pick` fills in the date, the start and the end; `onlyMe`: it is this person's alone. */
  finder?: ((value: ScheduleEvent, pick: (span: Span) => void, series: boolean, onlyMe: boolean, way?: Way | null) => ComponentChildren) | undefined;
  /** What the person already has at the chosen time (SameTimeLine.tsx), for an event that is new or was given another time. */
  alongside?: ((value: ScheduleEvent, pick: (span: Span) => void, way?: Way | null) => ComponentChildren) | undefined;
  /** "Second clock" (Labs): the chosen time, in words, in another zone. */
  elsewhere?: ((span: Span) => string) | undefined;
  /** What the person has in their other workspaces at that time (Labs, AwayEvents.tsx). For a whole series, the date that was opened. Only drawn. */
  alsoThen?: ((value: ScheduleEvent, at: Span) => ComponentChildren) | undefined;
  /** What the team keeps free of meetings at that time (KeptView.tsx). `onlyMe`: it is this person's alone. Said, and in the way of nothing. */
  keptThen?: ((value: ScheduleEvent, onlyMe: boolean) => ComponentChildren) | undefined;
  /** Most of those invited are away on the date that was opened (away.ts), as a sentence: that date can be moved or left out from there. */
  manyAway?: string | undefined;
  /** "End a little early" (Labs): the new event in `initial` was made shorter by this much. Left out while the lab is off. */
  early?: EndEarly | undefined;
  /** "Type an event" (Labs): the draft before what was typed was put into it, so closing asks about that as about anything typed here. */
  blank?: Draft | undefined;
  /** The saved event as other apps know it: its notes, its board, what is open with its people. Null where there is nothing of that. */
  meeting?: EventMeeting | null;
  /** A meeting that landed on this time, when it was set aside (LandedLine.tsx). `changed`: the form holds changes that are not saved. */
  landed?: ((changed: boolean) => ComponentChildren) | undefined;
  /** "Meetings on Board tasks" (Labs): which tasks the saved event is on, and a way to add it to one (OnTasks.tsx). */
  onTasks?: ComponentChildren;
  /** "Ask which time suits" (WhichTimeView.tsx): leave the form for it, with what it holds. Left out where nobody can be asked. */
  onAskTimes?: ((draft: Draft) => void) | undefined;
  /** What the time was set aside for in another app: the words, its title there and what opens it (left out where `more` lists several), and how it stands ("Fit my tasks", Labs). */
  about?: { said: string; title?: string; open?: () => void; more?: ComponentChildren } | undefined;
  /** What the date and the times were read from, when another app sent words and not a time. Gone once they are changed. */
  said?: string | undefined;
  /** What the notes were filled in with, for each choice of who sees it: they go along with the choice until the person writes in them. */
  notesFor?: Readonly<Record<Visibility, string>> | undefined;
  /** The apps here, for the name of the one an event came from. */
  apps?: AppHere[] | null;
  /** Opens the thing the event was made from. */
  onOpenOrigin?: (origin: Origin) => void;
  /** The meeting this one follows, as everyone here has it: said where the event itself does not say where it is from. It may be known only after the dialog opened. */
  follows?: Origin | undefined;
  /** What the event leads to (doing.ts): how it stands, and what can be done about it. */
  doing?: Doing | undefined;
  /** The words it was filled in from name several days: how many, and the list of them as events of their own. */
  several?: { days: number; open: () => void } | undefined;
  /** It was filled in from what another app sent, or from the meeting it follows, so its notes stand by the times and not under More options. */
  sent?: boolean;
  /** What it was made from can go beside a meeting that is there already ("Have things ready", Labs): asks which, with the form as it is. */
  onReadyThere?: ((draft: Draft) => void) | undefined;
  /** When this person is told of the event (RemindLine.tsx): theirs alone, so it is kept beside the event and never with it. Null while what was chosen is being read. */
  remind?: RemindProps | null | undefined;
  /** "Send to…": the event as the form shows it, to an app the person picks. */
  onSend?: ((value: ScheduleEvent, /** Its weekdays when it is on several (onDays.ts). */ on: string) => void) | undefined;
  /** "Add to a task…": a link to the event, by its name in the form. */
  onToTask?: ((value: ScheduleEvent) => void) | undefined;
  /** "Add to project…" (Labs): Mini asks which project of the sidebar, in its own picker. */
  onToProject?: (() => void) | undefined;
  /** The person's own label for it (LabelViews.tsx), which is kept beside the event and at once. */
  label?: ComponentChildren;
}
/** `of`: what is chosen now for every time of it, or for the date that was opened. */
export interface RemindProps extends RemindView {
  of: (which: Which) => string | undefined;
  /** What the form holds, just before it is written with the event; null when the write is over. */
  take: (chosen: { remind: string | undefined } | null) => void;
  /** Only the reminders changed, so the event is left as it is. */
  only: (remind: string | undefined, which: Which) => Promise<void>;
}
/** What an event leads to. */
export interface Doing {
  /** Where it stands: "Ended 40 min ago." Empty before it starts. */
  stands: string;
  /** Beside that: the event that goes on from this one. */
  next?: { said: string; press: string; run: () => void } | undefined;
  /** Once it is over: the form for one that goes on from it, and sending what came of it ("After a meeting", Labs). */
  followUp?: (() => void) | undefined;
  /** Its next steps as tasks on the Board, when there is one that is none yet. */
  makeTasks?: { count: number; busy: boolean; run: () => void } | undefined;
  sendLeft?: (() => void) | undefined;
  /** A focus block for it. `offered`: in the row too, and not only in the menu. */
  focus?: { hint: string; off: boolean; offered: boolean; start: () => Promise<string> } | undefined;
}
/** The dialog's More menu, in pixels. */
/** The fields where Enter saves the event. In "People" it may mean the next name, so it does nothing there. */
const ENTER_SAVES = new Set(["title", "date", "last", "start", "end", "every", "until", "count", "where", "link"].map((n) => `schedule-${n}`));
const MORE_WIDTH = 220;

const KIND_ITEMS = KINDS.map((k) => ({ value: k, label: <span class="kind-item"><Icon name={KIND_ICON[k]} size={12} />{KIND_LABEL[k]}</span> }));
const REPEAT_OPTIONS = REPEATS.map((r) => ({ value: r, label: REPEAT_LABEL[r] }));
const VISIBILITY_ITEMS: { value: Visibility; label: ComponentChildren }[] = [
  { value: "everyone", label: <span class="kind-item"><Icon name="users" size={12} />Everyone here</span> },
  { value: "me", label: <span class="kind-item"><Icon name="lock" size={12} />Only me</span> },
];
const explain = (e: unknown): string => (e instanceof Error ? e.message : String(e));
/** A full or read-only disk kept nothing, and Mini's own words say so. Any other failure may have come after the event was written. */
const couldNotSave = (e: unknown): string => {
  const said = explain(e).trim();
  return said.startsWith("Mini could not save") || said.endsWith("Nothing was changed.") ? said : `${/[.!?]$/.test(said) ? said : `${said}.`} Check the schedule before trying again.`;
};
/**
 * Every host that will open (meetingLinks keeps at most a handful), each cut to 40 characters from the front: the notes may come
 * from someone else, and the end of a host is the part that says whose site it is.
 */
const hostsLine = (hosts: string[]): string =>
  hosts.map((h) => (h.length > 40 ? `…${h.slice(-39)}` : h)).join(", ");
/** What to tell the person once the links ran, or null when the screen has moved on. */
const linksSaid = (r: OpenedLinks, name: string): string | null =>
  r.stale ? null
    : openLinksMessage(r) ?? (r.opened > 0 ? `Opened ${r.opened} ${r.opened === 1 ? "tab" : "tabs"} in “${name}”`
      : "Couldn't open any of the links. Try again, or open them yourself.");

/** Whether two drafts say the same. A field that is left out is an empty one. */
const sameDraft = (a: Draft, b: Draft): boolean => [...new Set([...Object.keys(a), ...Object.keys(b)])].every((k) => (a[k as keyof Draft] || undefined) === (b[k as keyof Draft] || undefined));

const wayOf = (d: Draft): Way => ({ there: d.there ?? 0, back: d.back ?? 0 });

const DAY_WORDS: Intl.DateTimeFormatOptions = { weekday: "short", month: "short", day: "numeric" };

export function EventDialog({ mode, initial: stored, linksTogether, host, known, places = [], travel, team = [], onNaming, audienceOf, chooseVisibility, onlyOwn = false, readOnly, hour12, titleReads, weekStart = 1, weekdays, base: whole, occurrence, occurrenceAt, onSaveOne, onSaveLater, onDuplicate, onTemplate, startFrom, savedTiming, selectedOccurrence, sharedEvent, onSave, onDelete, onClose, openLinks, who, folds = [], away, onlyMeNote, finder, alongside, elsewhere, alsoThen, keptThen, manyAway, early, blank, meeting = null, onTasks, landed, onAskTimes, about, said, several, sent = false, notesFor, apps = null, follows, onOpenOrigin, onReadyThere, doing, onToProject, onSend, onToTask, label, remind }: EventDialogProps) {
  // A series can be changed whole, or only on the date that was opened: then the form is that of a single event on that date
  // (`initial` and `base` are its), kept where the series is. Or from that date on: then it is that of a series starting there.
  const [which, setWhich] = useState<Which>("all");
  const series = mode === "edit" && stored.repeat !== "none";
  const canOnly = series && !readOnly && !!onSaveOne && !!occurrenceAt && !!whole;
  const oneDate = canOnly && which === "one";
  // Offered only where it differs from every time: there are dates before this one.
  const openedDay = occurrenceAt ? dayKeyOn(whole ?? {}, occurrenceAt.start) : null;
  const hasEarlier = series && !!whole && !!openedDay && (weekdays?.earlier ?? endBefore(whole, openedDay) !== null);
  const onwards = canOnly && hasEarlier && onSaveLater && whole && occurrenceAt ? fromDate(whole, occurrenceAt) : null;
  const later = !!onwards && which === "later";
  const occurrenceDate = occurrenceAt ? dateInput(occurrenceAt.start) : stored.date;
  const base = oneDate && whole && occurrenceAt ? oneOf(whole, occurrenceAt) : later ? onwards : weekdays?.first ?? whole;
  /** How many times are left from this date on, as the form says it. */
  const countOf = (w: Which) => (w === "later" && onwards?.count !== undefined ? String(weekdays?.left ?? onwards.count) : stored.count);
  /** The clock of the opened date: for a series that keeps the clock of another zone it is not always that of its first date. */
  const clockOf = (w: Which): Pick<Draft, "start" | "end"> => (w === "all" || !whole || !occurrenceAt || clockZone(whole) === null || stored.lastDay !== undefined ? { start: stored.start, end: stored.end } : { start: timeInput(occurrenceAt.start), end: timeInput(occurrenceAt.end) });
  const initial: Draft = oneDate ? { ...stored, ...onDate(stored, occurrenceDate), ...clockOf("one"), repeat: "none" } : later ? { ...stored, ...onDate(stored, occurrenceDate), ...clockOf("later"), count: countOf("later") } : stored;
  /** What the form means: with only one date chosen, how the series repeats is not the form's to change, and who sees it is so for all or none. */
  const meant = (d: Draft): Draft => (oneDate ? { ...d, repeat: "none", visibility: stored.visibility } : later ? { ...d, visibility: stored.visibility } : d);
  const [typed, setDraft] = useState(stored);
  const draft = meant(typed);
  const currentDraft = useRef(stored);
  const openingDraft = useRef(blank ?? stored);
  const [tried, setTried] = useState(false);
  // "More options": open from the start when what it holds has a value and nothing about a meeting stands under it. It never closes by itself.
  // The notes of what another app sent stay where they were shown first, also once they are empty.
  const [notesUp] = useState(() => sent && !!stored.notes.trim());
  const [moreOpen, setMoreOpen] = useState(() => opensMore(stored, { notesInSight: notesUp, meeting: mode === "edit" && !!whole && whole.attendees.length > 0, readOnly }));
  useEffect(() => { if (moreOpen && !readOnly) onNaming?.(); }, [moreOpen, readOnly]);
  const [busy, setBusy] = useState<"save" | "delete" | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [queuedEdit, setQueuedEdit] = useState<QueuedEditCheck>();
  const [comparison, setComparison] = useState<{ stillMatches: (() => boolean) | undefined }>();
  const writing = useRef(false);
  const composing = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  const keep = useRef<HTMLButtonElement>(null);
  const lastField = useRef<HTMLElement | null>(null);
  const returnToField = useRef<HTMLElement | null>(null);
  const [discard, setDiscard] = useState<{ field: HTMLElement | null }>();
  const currentDiscard = useRef<typeof discard>();
  const protectDismiss = useRef(false);
  protectDismiss.current = !readOnly;
  const reviewingDeletion = useRef(false);
  const focusedReview = useRef(false);
  const setDeleteReview = (open: boolean) => {
    reviewingDeletion.current = open;
    setConfirming(open);
  };
  useLayoutEffect(() => {
    const wasReviewing = focusedReview.current;
    const reviewing = confirming || !!discard;
    focusedReview.current = reviewing;
    if (reviewing) keep.current?.focus({ preventScroll: true });
    else if (wasReviewing) {
      const previous = returnToField.current;
      returnToField.current = null;
      (previous && form.current?.contains(previous) && !previous.matches(":disabled")
        ? previous : form.current?.querySelector("input"))?.focus({ preventScroll: true });
    }
  }, [confirming, discard]);
  // Asked when it opened: the question keeps its place above the form, also once it is answered.
  const [asked] = useState(() => !!who?.asks);
  const people: Fold | null = !who ? null : !asked ? { id: "people", title: who.title, said: who.said, body: <>{who.view}{who.leads?.view}</> }
    : who.leads ? { id: "people", title: "Who leads", said: who.leads.said ?? undefined, body: who.leads.view } : null;
  const active = useRef(true);
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  // Opening the links in Browser: ask first, naming the pages. What was asked about is what opens, even if the notes change meanwhile.
  const links = openLinks ? meetingLinks({ title: draft.title, notes: draft.notes, link: draft.link }) : null;
  const [asking, setAsking] = useState<MeetingLinks | null>(null);
  const askingRef = useRef<MeetingLinks | null>(null);
  const setAskingBoth = (v: MeetingLinks | null) => { askingRef.current = v; setAsking(v); };
  const [opening, setOpening] = useState(false);
  const [linksNote, setLinksNote] = useState<string | null>(null);
  const group = useRef<HTMLDivElement>(null);
  const openButton = useRef<HTMLButtonElement>(null);
  const wasAsking = useRef(false);
  useLayoutEffect(() => {
    const before = wasAsking.current;
    wasAsking.current = !!asking;
    if (asking) openButton.current?.focus({ preventScroll: true });
    else if (before && active.current) (group.current?.querySelector<HTMLElement>('[data-act="links"] button') ?? moreWrap.current?.querySelector("button"))?.focus({ preventScroll: true });
  }, [asking]);
  const lastDate = useRef(stored.date);
  const changed = !sameDraft(typed, openingDraft.current);
  /** The reminders that were kept, once they were read: until the person touches them the form follows what is kept. */
  const keptRemind = mode === "edit" && remind ? remind.of(which) ?? "" : null;
  useEffect(() => {
    if (keptRemind === null) return;
    const kept = keptRemind || undefined, was = openingDraft.current.remind;
    openingDraft.current = { ...openingDraft.current, remind: kept };
    if (currentDraft.current.remind === was && was !== kept) { currentDraft.current = { ...currentDraft.current, remind: kept }; setDraft(currentDraft.current); }
  }, [keptRemind]);
  const patch = (p: Partial<Draft>) => {
    if (writing.current || currentDiscard.current) return;
    // The last of several whole days goes along with the first, also over a date that is only half typed.
    const next = { ...currentDraft.current, ...p, ...(p.date === undefined || "lastDay" in p ? {} : onDate(currentDraft.current, p.date, lastDate.current)), ...("on" in p ? { on: p.on } : {}) };
    if (dayOfInput(next.date) !== null) lastDate.current = next.date;
    currentDraft.current = next;
    setDraft(next); setFailure(null);
  };
  /** Between every time and this date the day in the form goes along, so a day already moved stays moved by as much. */
  const choose = (next: Which) => {
    if (next === which || writing.current || composing.current || currentDiscard.current) return;
    const dateOf = (w: Which) => (w === "all" ? stored.date : occurrenceDate);
    const was = clockOf(which), to = clockOf(next);
    const along = (d: Draft): Pick<Draft, "date" | "count" | "start" | "end"> => ({
      start: d.start === was.start ? to.start : d.start, end: d.end === was.end ? to.end : d.end, date: shiftDate(d.date, dateOf(which), dateOf(next)), count: d.count === countOf(which) ? countOf(next) : d.count,
    });
    openingDraft.current = { ...openingDraft.current, ...along(openingDraft.current) };
    setWhich(next);
    patch(along(currentDraft.current));
  };
  const ending = useEndEarly(early, draft, (end) => patch({ end }), (end) => {
    // The form would have opened this way with the lab off, so this is not a change of the person's to ask about later.
    if (openingDraft.current.end === currentDraft.current.end) openingDraft.current = { ...openingDraft.current, end };
    patch({ end });
  });
  const closeEditor = () => {
    if (!active.current) return;
    active.current = false;
    onClose();
  };
  const dismiss = () => {
    if (!active.current || writing.current || composing.current || currentDiscard.current) return;
    if (reviewingDeletion.current) setDeleteReview(false);
    else closeEditor();
  };
  /** Enter in the title of a new event: what it says about when goes to the fields first (TitleTime.tsx). */
  const titleEnter = useRef<() => boolean>();
  const settleDiscard = (review: NonNullable<typeof discard>, leave: boolean) => {
    if (!active.current || currentDiscard.current !== review) return;
    currentDiscard.current = undefined;
    if (leave) closeEditor();
    else { returnToField.current = review.field; setDiscard(undefined); }
  };
  const passiveDismiss = () => {
    if (!active.current || writing.current || composing.current) return;
    // While the links question is open, Escape and the backdrop answer only that. Once the links are opening there is no question,
    // so this closes the dialog as usual and the `current` given to openLinks turns false. When the delete review is up the form is
    // disabled, so the links question is not the one the person is looking at: that press answers the review instead.
    if (askingRef.current && !reviewingDeletion.current) { setAskingBoth(null); return; }
    const review = currentDiscard.current;
    if (review) { settleDiscard(review, false); return; }
    const opened = openingDraft.current;
    if (!reviewingDeletion.current && protectDismiss.current && !sameDraft(opened, currentDraft.current)) {
      const next = { field: lastField.current };
      currentDiscard.current = next;
      setDiscard(next);
    } else dismiss();
  };

  const keepsTimes = (d: Draft) => d.start === initial.start && d.end === initial.end &&
    (d.date === initial.date || (!!base && initial.repeat === "none" && d.repeat === "none" && dayKey(base.start) !== dayKey(base.end)));
  // The form has one date, so an event that lasts longer than a day keeps the day it ends on while its times are changed: a stay from
  // Friday 18:00 to Sunday 12:00 that begins at 17:00 still ends on Sunday. One of the lengths under the times ends that.
  const [sized, setSized] = useState(false);
  const keepsClockDates = (d: Draft) => !!base && mode === "edit" && !sized && d.lastDay === undefined && initial.lastDay === undefined &&
    initial.repeat === "none" && d.repeat === "none" && base.end > atMinute(addDays(startOfDay(base.start), 1), minuteOfDay(base.start)) + MINUTE;
  const clockProblem = (d: Draft, value: Span) => {
    const movedDate = sharedEvent && d.visibility === initial.visibility && d.date !== initial.date && keepsTimes(d);
    if ((movedDate || keepsClockDates(d)) &&
        (minuteOfInput(d.start) !== minuteOfDay(value.start) || minuteOfInput(d.end) !== minuteOfDay(value.end))) {
      if (movedDate) return "An original clock time does not exist on the moved dates. Choose a different date.";
      return d.date !== initial.date ? "That clock time does not exist on the moved dates. Choose a different date or time."
        : "That clock time does not exist on the event date.";
    }
  };
  const eventFor = (d: Draft) => {
    const value = eventOf(d, host, known, base);
    if (!value || !base || d.lastDay !== undefined || initial.lastDay !== undefined) return value;
    const useSavedDates = keepsClockDates(d);
    if (!useSavedDates && !keepsTimes(d)) return value;
    // Move saved endpoints by calendar days; apply deliberate clock edits on their own shifted dates.
    const days = d.date === initial.date ? 0 : daysBetween(base.start, value.start);
    const shifted = (at: number) => {
      if (!days) return at;
      const date = new Date(at);
      return date.setDate(date.getDate() + days);
    };
    if (useSavedDates) {
      const start = minuteOfInput(d.start), end = minuteOfInput(d.end);
      if (start === null || end === null) return null;
      return { ...value,
        start: d.start === initial.start ? shifted(base.start) : atMinute(addDays(base.start, days), start),
        end: d.end === initial.end ? shifted(base.end) : atMinute(addDays(base.end, days), end),
      };
    }
    return { ...value, start: shifted(base.start), end: shifted(base.end) };
  };
  // A new start takes the end along. A field that is being typed in can be empty for a moment, so the last real start is kept.
  const realStart = useRef(stored.start);
  const moveStart = (start: string) => {
    ending.settle();
    const now = currentDraft.current;
    // An event over several days keeps the end it has: only its clock times are in the form.
    patch(keepsClockDates(meant(now)) ? { start } : startMoved(now, start, now.start || realStart.current));
    if (minuteOfInput(start) !== null) realStart.current = start;
  };
  const value = eventFor(draft);
  const linkProblem = draft.link.trim() && !isJoinLink(draft.link.trim()) ? "The join link must start with https://" : undefined;
  const repeatProblem = untilProblem(draft);
  const everyError = everyProblem(draft);
  const countError = countProblem(draft);
  const everyUnit = REPEAT_UNIT[draft.repeat];
  const allDay = draft.lastDay !== undefined, lastError = draft.repeat === "none" ? lastDayProblem(draft) : undefined;
  const clockError = value && !allDay ? clockProblem(draft, value) : undefined;
  const problem = clockError || (value ? eventProblem(value) : allDay ? lastError ?? "Choose a date." : "Choose a date, a start and an end time.");
  const draftDay = dayFromKey(draft.date);
  const leavesSkippedDates = sharedEvent && !readOnly && series && draft.visibility === "everyone" &&
    draft.repeat === "weekly" && base?.repeat === "weekly" && draftDay !== null && daysBetween(base.start, draftDay) % 7 !== 0 &&
    base.skipped?.some(key => {
      const day = dayFromKey(key);
      if (day === null || (base.until && key > base.until)) return false;
      const offset = daysBetween(base.start, day);
      return offset >= 0 && offset % 7 === 0;
    });
  const audience = audienceOf(draft.visibility);
  // Only an "Only me" event the person chose to keep private cannot be live: nobody else could join it.
  const liveBlocked = chooseVisibility && draft.visibility === "me";
  // Where it was kept when the dialog opened is where "delete" deletes from.
  const wasPrivate = audienceOf(initial.visibility).startsWith("Only");
  // A missing title is the state of every new event: say so only once they have tried to save.
  const titleProblem = tried && !draft.title.trim() ? "Give the event a title." : undefined;
  // Once a save was refused for the day or the times, those fields point at the message under the form.
  const minutes = value ? (value.end - value.start) / MINUTE : null;
  const whereLong = (draft.where ?? "").trim().length > LIMITS.where;
  const showProblem = tried && !!problem && !whereLong && !lastError && !titleProblem && !linkProblem && !repeatProblem && !everyError && !countError;
  const timesRefused = showProblem && (minutes === null || !!clockError || minutes < LIMITS.minMinutes || minutes > LIMITS.maxDays * DAY_MINUTES);
  // A message about a field under "More options" opens it, so the field is seen; a refused save does the same in save().
  const needsMore = !!(repeatProblem || everyError || countError || linkProblem || whereLong || leavesSkippedDates);
  useEffect(() => { if (needsMore) setMoreOpen(true); }, [needsMore]);

  // Why a save came to nothing stands at the end of the fields, which may be scrolled out of sight.
  useEffect(() => {
    if (failure || showProblem) [...(form.current?.querySelectorAll<HTMLElement>(".mini-error-note") ?? [])].at(-1)?.scrollIntoView?.({ block: "nearest" });
  }, [failure, showProblem]);
  // The form is off while it is written, which takes focus from whatever was pressed. When the write is refused the dialog
  // stays, so focus goes back there: Enter tries again, Tab goes on from the same place.
  const pressed = useRef<Element | null>(null);
  useLayoutEffect(() => {
    const el = pressed.current;
    if (busy || !el) return;
    pressed.current = null;
    const now = document.activeElement;
    if (el instanceof HTMLElement && el.isConnected && !el.matches(":disabled") && (!now || now === document.body) && document.hasFocus()) el.focus({ preventScroll: true });
  }, [busy]);
  const submit = async (kind: "save" | "delete", write: () => Promise<QueuedEditCheck | undefined> | Promise<void>) => {
    if (readOnly || writing.current || currentDiscard.current || !active.current) return;
    writing.current = true;
    pressed.current = document.activeElement;
    setBusy(kind);
    setFailure(null);
    try {
      const queued = await write();
      if (!active.current) return;
      if (queued) { setQueuedEdit(queued); setComparison(undefined); }
      else closeEditor();
    } catch (e) {
      if (active.current) {
        setFailure(e instanceof CollabConflictError
          ? "Someone else changed this event. Look at it again before trying again."
          : couldNotSave(e));
        setDeleteReview(false);
      }
    } finally {
      writing.current = false;
      remind?.take(null);
      if (active.current) setBusy(null);
    }
  };
  const save = () => {
    if (!active.current || reviewingDeletion.current || composing.current || currentDiscard.current) return;
    setTried(true);
    const exact = meant(currentDraft.current);
    const event = eventFor(exact);
    // Only this person's reminders changed: nothing is written that others would see.
    if (remind && mode === "edit" && !later && exact.remind !== openingDraft.current.remind && sameDraft({ ...typed, ...currentDraft.current, remind: undefined }, { ...openingDraft.current, remind: undefined })) {
      void submit("save", () => remind.only(exact.remind, which));
      return;
    }
    if (event && (exact.lastDay !== undefined || !clockProblem(exact, event)) && !eventProblem(event)) {
      travel?.asked(mode === "new" || !sameWay(wayOf(exact), wayOf(openingDraft.current)) ? wayOf(exact) : null);
      const on = weekdaysOf(exact), several = on.length > 1 ? [on] as const : [];
      if (mode === "new" || exact.remind !== openingDraft.current.remind) remind?.take({ remind: exact.remind });
      void submit("save", () => (oneDate && onSaveOne ? onSaveOne(event) : later && onSaveLater ? onSaveLater(event, ...several) : onSave(event, exact.visibility, ...several)));
    }
    else if (hasExtras(exact, notesUp)) setMoreOpen(true);
  };
  const duplicate = () => {
    if (active.current && !writing.current && !composing.current && !currentDiscard.current && !reviewingDeletion.current) onDuplicate?.(meant(currentDraft.current));
  };
  const remove = (dates: Which) => {
    if (!composing.current && reviewingDeletion.current && onDelete) void submit("delete", () => onDelete(dates));
  };
  const moveOne = () => { choose("one"); form.current?.querySelector<HTMLElement>('input[type="date"]')?.focus(); };
  /** With an Undo in the page. Something typed and not saved would go with it, so then the question of Delete comes first. */
  const leaveOut = () => {
    if (!onDelete || composing.current || writing.current || currentDiscard.current) return;
    if (changed) setDeleteReview(true); else void submit("delete", () => onDelete("one"));
  };
  const askLinks = () => {
    if (!active.current || opening || !links || links.urls.length === 0) return;
    setLinksNote(null);
    setAskingBoth(links);
  };
  const runLinks = async () => {
    const picked = askingRef.current;
    if (!picked || !openLinks || !active.current) return;
    setAskingBoth(null);
    setOpening(true);
    try {
      const result = await openLinks(picked.urls, picked.groupName, () => active.current);
      if (active.current) setLinksNote(linksSaid(result, picked.groupName));
    } catch {
      if (active.current) setLinksNote("Couldn't open the links. Try again, or open them yourself.");
    } finally {
      if (active.current) setOpening(false);
    }
  };

  /** When to leave stands under the times from the start, or once More options is closed: never coming in above a field that is being used. */
  const wayUp = isWay(wayOf(openingDraft.current));
  /** The way the form holds, when the event has hours. */
  const wayNow = travel && !allDay && isWay(wayOf(draft)) ? wayOf(draft) : null;
  const setWay = (way: Way) => { patch(way); if (readOnly) travel?.keep(way); };
  const pickTime = (span: Span) => {
    patch({ date: dateInput(span.start), start: timeInput(span.start), end: timeInput(span.end) });
    realStart.current = timeInput(span.start);
  };
  // Once someone is on the event: under People while its fields are open, else by the times, so typing a name never moves its own field.
  const finding = finder && !readOnly && value && value.attendees.length > 0
    ? finder(value, pickTime, series && draft.repeat !== "none", draft.visibility === "me", wayNow) : null;
  // An event that is only looked at, or whose words change, says nothing: the grid shows what is beside it.
  const beside = alongside && !readOnly && !allDay && value && !clockError && draft.repeat === "none" && (mode === "new" || !keepsTimes(draft) || !sameWay(wayOf(draft), wayOf(openingDraft.current))) ? alongside(value, pickTime, wayNow) : null;

  // More: what can be done with an event that is already there. It closes back onto its button.
  const [moreAt, setMoreAt] = useState<{ x: number; y: number } | null>(null);
  const moreWrap = useRef<HTMLSpanElement>(null);
  const closeMore = () => { setMoreAt(null); moreWrap.current?.querySelector("button")?.focus({ preventScroll: true }); };
  const sendable = value && !clockError && !eventProblem(value) ? value : base;
  // A focus block for the event: from the line by the times, or from the menu, and what came of it said on that line.
  const [focusSaid, setFocusSaid] = useState("");
  const starting = useRef(false);
  const startFocus = async () => {
    if (!doing?.focus || starting.current) return;
    starting.current = true;
    const words = await doing.focus.start();
    starting.current = false;
    if (active.current) setFocusSaid(words);
  };
  // Every button about the event, once: at most three in the row under the fields, one question by the times, the rest in More.
  const isHere = (id: string) => !!apps?.some((a) => a.id === id && a.enabled);
  const others = useMeetingActs(mode === "edit" ? meeting : null, changed, apps === null || isHere(NOTES_APP) || isHere(CANVAS_APP));
  const asksTimes = onAskTimes && value && !clockError && !allDay && draft.visibility === "everyone" && draft.repeat === "none";
  const days = away && allDay && !readOnly && value ? away(value, draft.visibility, changed) : null;
  const acts: Acts = {
    ...others.acts,
    ...(days?.act ? { away: days.act } : {}),
    ...(onDuplicate ? { duplicate: { icon: "copy", label: "Duplicate", run: duplicate } } : {}),
    ...(onTemplate && sendable ? { template: { icon: "layers", label: "Keep as a template", run: () => onTemplate(sendable, weekdaysOf(draft), draft.visibility === "me") } } : {}),
    ...(onSend && sendable ? { send: { icon: "send", label: "Send to…", run: () => onSend(sendable, draft.on ?? "") } } : {}),
    ...(onToTask && sendable ? { toTask: { icon: TASK_LINK_ICON, label: TASK_LINK_LABEL, run: () => onToTask(sendable) } } : {}),
    ...(onToProject ? { toProject: { icon: "folder", label: ADD_TO_PROJECT, run: onToProject } } : {}),
    ...(doing?.focus ? { focus: { icon: "clock", label: "Focus on this", sub: doing.focus.hint, off: doing.focus.off, run: () => void startFocus() } } : {}),
    ...(doing?.followUp ? { followUp: { icon: "cal", label: "Plan a follow-up", title: "Opens the New event form with the same people", run: doing.followUp } } : {}),
    ...(doing?.makeTasks ? { makeTasks: { icon: "kanban", label: `Put ${doing.makeTasks.count} next ${doing.makeTasks.count === 1 ? "step" : "steps"} on the Board`, title: "Each becomes a task for whoever does it", busy: doing.makeTasks.busy, run: doing.makeTasks.run } } : {}),
    ...(doing?.sendLeft ? { sendLeft: { icon: "send", label: "Send what came of it…", run: doing.sendLeft } } : {}),
    ...(links && links.urls.length > 0 ? { links: { icon: "link", waits: opening, asking: !!asking, run: askLinks,
      label: opening ? "Opening…" : linksTogether && links.urls.length > 1 ? openLinksLabel(links.urls.length) : `Open ${links.urls.length} ${links.urls.length === 1 ? "link" : "links"} in a new group` } } : {}),
    ...(draft.from && onReadyThere ? { readyThere: { icon: "link", label: "Have it ready at a meeting", run: () => onReadyThere(currentDraft.current) } } : {}),
    ...(several ? { several: { icon: "cal", label: `Add them as ${several.days} events`, run: several.open } } : {}),
    ...(asksTimes ? { askTimes: { icon: "users", label: "Ask which time suits", run: () => onAskTimes(currentDraft.current) } } : {}),
  };
  const here = (Object.keys(acts) as ActId[]).filter((a) => acts[a]);
  const question = questionOf(here.filter((a): a is QuestionId => a === "readyThere" || a === "several" || a === "askTimes"));
  const can = here.filter((a) => a !== "focus" || (!!doing?.focus?.offered && !doing.focus.off));
  const row = useRow(can, others.settled);
  const inMenu = menuOf(here, question ? [...row, question] : row);
  const menuAct = (act: Act) => () => { closeMore(); act.run(); };
  const more = inMenu.length > 0 && <span class="more-wrap" ref={moreWrap}>
    <IconButton icon="more" label="More" haspopup="menu" expanded={!!moreAt} disabled={busy !== null} onClick={(e) => {
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      setMoreAt(moreAt ? null : { x: r.left, y: r.top - 4 });
    }} />
    {moreAt && <Popover x={moreAt.x} y={moreAt.y} up width={MORE_WIDTH} label="More" onClose={closeMore}>
      {inMenu.map((group, g) => <Fragment key={group[0]}>
        {g > 0 && <MenuSep />}
        {group.map((a) => { const act = acts[a]; return act && <MenuItem key={a} icon={act.icon} sub={act.sub} disabled={act.off} onClick={menuAct(act)}>{act.label}</MenuItem>; })}
      </Fragment>)}
    </Popover>}
  </span>;
  // Room for what other apps answer a moment later (dialogLayout.ts).
  const room = roomFor({ acts: rowOf(can, []).length > 0, notes: mode === "edit" && !!meeting && !meeting.own && isHere(NOTES_APP), repeats: !!meeting?.use.meeting.series,
    people: !!meeting?.openWith && (isHere(NOTES_APP) || isHere(BOARD_APP)) });
  // What a press asked or came to is said in the group, which may be out of sight when it was pressed in the menu.
  const newsAt = linksNote || others.said || others.failure || asking ? ".known-acts" : focusSaid ? ".ask-times" : null;
  useEffect(() => { if (newsAt) group.current?.querySelector(newsAt)?.scrollIntoView?.({ block: "nearest" }); }, [newsAt, linksNote, others.said, others.failure, asking, focusSaid]);

  // What was read from the text is said while the form still holds it.
  const stillSaid = said && draft.date === initial.date && draft.start === initial.start && draft.end === initial.end && draft.lastDay === initial.lastDay ? said : undefined;
  // A whole series is looked at on the date that was opened, at the time the form gives it.
  const seenAt = (v: ScheduleEvent): Span => {
    const away = series && !oneDate && !later && whole && occurrenceAt ? daysBetween(dayOn(whole, whole.start), dayOn(whole, occurrenceAt.start)) : 0;
    const start = away ? timeOn(v, addDays(dayOn(v, v.start), away)).start : v.start;
    return { start, end: start + (v.end - v.start) };
  };

  const notesField = (rows: number) => <TextArea label="Notes" value={draft.notes} onInput={(notes) => patch({ notes })} rows={rows} maxLength={LIMITS.notes} disabled={readOnly} placeholder="Agenda, what to bring, what to read first" />;
  const notesId = useId(), timesId = useId(), askId = useId();
  // Show the already-open shared notes as readable text, not an editor. A role change must not present a private draft as shared.
  const showSharedNotes = readOnly && sharedEvent && mode === "edit" && draft.notes === openingDraft.current.notes && !!draft.notes.trim();
  const saveLabel = mode === "new" ? "Create event" : "Save";
  const title = readOnly ? draft.title || "Event" : mode === "new" ? "New event" : series ? "Edit repeating event" : "Edit event";
  // What the fields do not say themselves: the weekday, and how long it is.
  const weekday = (at: number) => new Date(at).toLocaleDateString(undefined, { weekday: "long" });
  const when = value && allDay ? (daysOf(value) > 1 ? `${weekday(value.start)} to ${weekday(lastDayOf(value))}, ${daysOf(value)} days` : weekday(value.start)) : value && !clockError ? `${new Date(value.start).toLocaleDateString(undefined, { weekday: "long" })}, ${shortLength(value.end - value.start)}` : null;
  const endHint = value && (keepsTimes(draft) || keepsClockDates(draft)) && dayKey(value.end) !== dayKey(value.start)
    ? `Ends on ${new Date(value.end).toLocaleDateString(undefined, DAY_WORDS)}`
    : endsNextDay(draft) ? "The next day" : undefined;
  const repeats = draft.repeat !== "none", there = series && value ? clockThere(value, hour12) : null;
  // What a press shows or takes away comes in where it stands, and the fields under it slide (motion.md).
  const repeatRoom = useRef<HTMLDivElement>(null);
  useParts(form, {
    [`which/${which}`]: canOnly && ".which-dates > .when-said", [`question/${question}`]: !!question && "[data-asks]",
    onlyMe: chooseVisibility && draft.visibility === "me" && ".who-sees > :not(.lbl) ~ *",
  });
  useParts(repeatRoom, { days: draft.repeat === "weekly" && ".on-days", every: !!everyUnit && ".every", ends: repeats && ".ends" });

  return (
    <Dialog
      title={title}
      sub={<span class="audience"><Icon name={audience.startsWith("Only") ? "lock" : "users"} size={12} /> {audience}</span>}
      width={520}
      onClose={passiveDismiss}
      canEscape={escapeIsDialogs}
      footer={
        discard ? <>
          <span class="confirm" id={askId}>Discard unsaved changes to this event?</span>
          <button ref={keep} type="button" class="btn" aria-describedby={askId} onClick={() => settleDiscard(discard, false)}>Keep editing</button>
          <Button kind="danger" onClick={() => settleDiscard(discard, true)}>Discard draft</Button>
          <Button kind="primary" onClick={() => { settleDiscard(discard, false); save(); }}>{saveLabel}</Button>
        </> : readOnly ? <>{more}<span class="grow" /><Button onClick={dismiss}>Close</Button></> : confirming ? (
          <>
            <span class={`confirm${series ? " which" : ""}`} id={askId}>
              {series ? (hasEarlier ? `Delete only ${occurrence ?? "this one"}, this and every later one, or every time it happens?` : `Delete only ${occurrence ?? "this one"}, or every time it happens?`)
                : wasPrivate ? "Delete this event from this device?" : "Delete this event for everyone who can see it?"}
            </span>
            <button ref={keep} type="button" class="btn" aria-describedby={askId} onClick={dismiss} disabled={busy !== null}>Keep {series ? "them" : "it"}</button>
            {series && <Button kind="danger" onClick={() => void remove("one")} disabled={busy !== null}>{busy === "delete" ? "Deleting…" : "This one"}</Button>}
            {hasEarlier && <Button kind="danger" onClick={() => void remove("later")} disabled={busy !== null}>{busy === "delete" ? "Deleting…" : "This and later"}</Button>}
            <Button kind="danger" onClick={() => void remove("all")} disabled={busy !== null}>{busy === "delete" ? "Deleting…" : series ? "All of them" : "Delete"}</Button>
          </>
        ) : (
          <>
            {onDelete && <Button kind="ghost" icon="trash" onClick={() => { if (active.current && !writing.current && !composing.current && !currentDiscard.current) setDeleteReview(true); }} disabled={busy !== null}>Delete</Button>}
            {more}
            <span class="grow" />
            <Button onClick={dismiss} disabled={busy !== null}>Cancel</Button>
            <Button kind="primary" title={`${saveLabel} (${formatShortcut("Mod+Enter")})`} onClick={() => void save()} disabled={busy !== null}>{busy === "save" ? "Saving…" : saveLabel}</Button>
          </>
        )
      }
    >
      {asked && who?.view}
      <form ref={form} class="event-form"
        onFocusCapture={e => { if (e.target instanceof HTMLElement) lastField.current = e.target; }}
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={e => {
          if (!composing.current) return;
          composing.current = false;
          if (!active.current || readOnly) return;
          const input = e.target;
          if (input instanceof HTMLTextAreaElement) patch({ notes: input.value });
          else if (input instanceof HTMLInputElement) {
            if (input.name === "schedule-title") patch({ title: input.value });
            else if (input.name === "schedule-people") patch({ people: input.value });
            else if (input.name === "schedule-link") patch({ link: input.value });
            else if (input.name === "schedule-where") patch({ where: input.value });
          }
        }}
        onKeyDown={(e) => {
          if (e.defaultPrevented || e.key !== "Enter" || composing.current || e.isComposing || e.keyCode === 229) return;
          // From any field, the notes and the people too, where Enter alone means something else.
          if (e.metaKey || e.ctrlKey) { e.preventDefault(); if (!e.repeat) save(); return; }
          if (!(e.target instanceof HTMLInputElement)) return;
          if (e.repeat || ENTER_SAVES.has(e.target.name)) {
            e.preventDefault();
            if (!e.repeat && !(e.target.name === "schedule-title" && mode === "new" && titleEnter.current?.())) save();
          }
        }}
        onSubmit={(e) => { e.preventDefault(); save(); }}>
        <fieldset disabled={confirming || !!discard || busy !== null} style={{ display: "contents" }}>
          {/* No autofocus attribute: the kit's Dialog already focuses the first field, and browsers refuse the attribute
              inside an app's frame (it is cross-origin to the shell) with a console error. */}
          <Field label="Title" value={draft.title} onInput={(title) => patch({ title })} placeholder="What is it?" error={titleProblem} disabled={readOnly} name="schedule-title" />
          {titleReads !== undefined && mode === "new" && !readOnly && <TitleTime enter={titleEnter} draft={draft} known={known.filter((p) => p.id !== host.id)} weekStart={titleReads} hour12={hour12}
            onUse={(fields) => { patch(fields); form.current?.querySelector("input")?.focus(); }} />}
          {mode === "new" && !readOnly && startFrom?.(draft, openingDraft.current, (next) => { ending.settle(); patch(next); if (minuteOfInput(next.start) !== null) realStart.current = next.start; })}
          {/* After the title, so the title keeps the first focus. */}
          {draft.from && <OriginLine origin={draft.from} apps={apps} beside={draft.title} shared={!audience.startsWith("Only")} onOpen={(o) => onOpenOrigin?.(o)}
            still={followsSaid(draft.from) !== null && (mode === "new" || changed)}
            onRemove={readOnly ? undefined : () => { patch({ from: undefined }); form.current?.querySelector("input")?.focus(); }} />}
          {!draft.from && follows && <OriginLine origin={follows} apps={apps} beside={draft.title} still={changed} onOpen={(o) => onOpenOrigin?.(o)} />}
          <div class="kind-row">
            <span class="lbl" id="schedule-kind">Kind</span>
            {readOnly
              ? <span class="kind-item"><Icon name={KIND_ICON[draft.kind]} size={12} />{KIND_LABEL[draft.kind]}</span>
              : <Segmented kind="choice" label="Kind" items={KIND_ITEMS} value={draft.kind} onChange={(kind) => patch({ kind })} />}
          </div>
          {label}
          {readOnly && selectedOccurrence && <section aria-label="This date" class="when-said" role="status">
            {selectedOccurrence === "unavailable" ? "This date’s time can’t be confirmed here." :
              <>This date: <SavedTimeRange value={selectedOccurrence} hour12={hour12} /></>}
          </section>}
          {canOnly && <div class="kind-row which-dates">
            <span class="lbl">Change</span>
            <Segmented kind="choice" label="Change" value={which} onChange={choose}
              items={[{ value: "all" as Which, label: "Every time" }, ...(onwards ? [{ value: "later" as Which, label: "This and later" }] : []), { value: "one" as Which, label: `Only ${occurrence ?? "this date"}` }]} />
            {/* The date below is the first day of the series, which is often long before the day that was pressed. */}
            <p class="when-said">{later ? `The dates before ${occurrence ?? "this one"} stay as they are.${who ? " Everyone is asked again whether they are coming." : ""}`
              : oneDate ? `The other dates stay as they are.${who ? " Everyone is asked again whether they are coming that day." : ""}` : "The date below is the first day it happens."}</p>
          </div>}
          <div class={`when-row${allDay ? " whole" : ""}`}>
            <Field label={readOnly && selectedOccurrence ? "Series starts" : allDay && draft.repeat === "none" ? "First day" : "Date"} name="schedule-date" type="date" value={draft.date} onInput={(date) => patch({ date })} disabled={readOnly} invalid={timesRefused} describedBy={timesId} />
            {allDay ? draft.repeat === "none" && <Field label="Last day" name="schedule-last" type="date" value={draft.lastDay ?? ""} onInput={(lastDay) => patch({ lastDay })} disabled={readOnly} error={lastError} invalid={timesRefused} describedBy={timesId} /> : <>
            <Field label="Starts" name="schedule-start" type="time" value={draft.start} onInput={moveStart} disabled={readOnly} invalid={timesRefused} describedBy={timesId} />
            <Field label="Ends" name="schedule-end" type="time" value={draft.end} onInput={(end) => { ending.settle(); patch({ end }); }} disabled={readOnly} hint={endHint} invalid={timesRefused} describedBy={timesId} />
            </>}
          </div>
          <div class="when-lines">
            {(!readOnly || allDay) && <Checkbox label="All day" checked={allDay} disabled={readOnly} onChange={(on) => patch({ ...asWhole(currentDraft.current, on), ...(on && value && keepsClockDates(draft) ? { lastDay: dateInput(value.end - 1) } : {}) })} />}
            {when && <p class="when-said" aria-live="polite">{when}</p>}
            {!readOnly && !allDay && value && !clockError && <span class="lengths" role="group" aria-label="How long">{LENGTHS.map((m) =>
              <button type="button" key={m} aria-pressed={minutes === m} aria-label={shortLength(m * MINUTE)} onClick={() => { ending.settle(); setSized(true); patch({ end: endAfter(currentDraft.current.start, m) ?? currentDraft.current.end }); }}>{lengthShort(m)}</button>)}</span>}
            {when && value && !allDay && elsewhere && <p class="when-said">{elsewhere(value)}{draft.repeat !== "none" ? ", on its first day" : ""}</p>}
          </div>
          {(!moreOpen || readOnly || wayUp) && <WhereLine where={moreOpen && !readOnly ? "" : (draft.where ?? "").trim()} at={value && !clockError ? seenAt(value) : null} way={wayNow} hour12={hour12} />}
          {stillSaid && <p class="when-said">{stillSaid}</p>}
          {beside}
          {when && value && alsoThen?.(value, seenAt(value))}
          {!readOnly && !allDay && value && keptThen?.(value, draft.visibility === "me")}
          {canOnly && manyAway && !(oneDate && draft.date !== occurrenceDate) && <p class="when-said ask-times away-most"><span>{manyAway}</span>
            {!oneDate && <button type="button" onClick={moveOne}>Move only this one</button>}
            {onDelete && <button type="button" onClick={leaveOut}>Leave out this day</button>}</p>}
          {!allDay && ending.note}
          {question && <p class="when-said ask-times" data-asks>{question === "readyThere" ? "Is there a meeting for it already?" : question === "several" ? `These words name ${several?.days ?? 0} days.` : "Not sure when?"}{" "}
            <button type="button" onClick={acts[question]?.run}>{question === "readyThere" ? "Have it ready there" : acts[question]?.label}</button></p>}
          {!moreOpen && finding}
          {savedTiming && draft.visibility === initial.visibility && <section aria-label="Saved timing changes" class="when-said" role="status">
            {savedTiming === "unavailable" ? <p>The latest saved time can’t be confirmed here.</p> : <>
              <p>The shared time changed. Your draft hasn’t been changed.</p>
              <div>When opened: <SavedTimeRange value={savedTiming.before} hour12={hour12} /></div>
              <div>Latest seen in Schedule: <SavedTimeRange value={savedTiming.after} hour12={hour12} /></div>
            </>}
          </section>}
          {notesUp && notesField(4)}
          {chooseVisibility && !oneDate && !later && (
            <div class="kind-row who-sees">
              <span class="lbl">Who can see it</span>
              {/* Taken to view only while the form was open on Everyone here: the choice stays, to choose Only me. */}
              {readOnly || (onlyOwn && draft.visibility === "me")
                ? <span class="kind-item"><Icon name={draft.visibility === "me" ? "lock" : "users"} size={12} />{draft.visibility === "me" ? "Only me" : "Everyone here"}</span>
                : <Segmented kind="choice" label="Who can see it" items={VISIBILITY_ITEMS} value={draft.visibility} onChange={(visibility) => patch({ visibility, ...(notesFor && draft.notes === notesFor[draft.visibility] ? { notes: notesFor[visibility] } : {}) })} />}
              {/* "Everyone here" needs no sentence: the dialog's sub line already names who can see it. */}
              {draft.visibility === "me" && (onlyMeNote ?? <p class="when-said">Stays on this device. It is not shared and not synced to anyone.</p>)}
            </div>
          )}
          {remind && !later && <RemindLine {...remind} value={draft.remind} whole={allDay} start={value?.start ?? null} repeats={repeats} now={Date.now()} disabled={confirming || !!discard || busy !== null}
            onChange={(next) => { patch({ remind: next }); if (readOnly) { openingDraft.current = { ...openingDraft.current, remind: next }; void remind.only(next, "all"); } }} />}
          <Disclosure title="More options" sub={moreOpen ? undefined : extrasSaid(draft, { notesInSight: notesUp, oneDate })} open={moreOpen} onToggle={setMoreOpen}>
            <div ref={repeatRoom} style={{ display: "contents" }}>
            {!oneDate && <div class="repeat-row">
              <Select label="Repeat" value={draft.repeat} options={REPEAT_OPTIONS} onChange={(repeat) => patch({ repeat })} disabled={readOnly} />
              {everyUnit && (
                <div class="every"><Field label="Every" name="schedule-every" type="number" value={draft.every} onInput={(every) => patch({ every })} disabled={readOnly} error={everyError}
                  trailing={<span class="unit">{draft.every.trim() === "1" || !draft.every.trim() ? everyUnit : `${everyUnit}s`}</span>} /></div>
              )}
            </div>}
            {!oneDate && draft.repeat === "weekly" && dayOfInput(draft.date) !== null && <WeekdayPick on={weekdaysOf(draft)} weekStart={weekStart} disabled={readOnly} onToggle={(d) => patch(withWeekday(meant(currentDraft.current), d))} />}
            {repeats && (
              <div class="repeat-row ends">
                <Field label="Until" name="schedule-until" type="date" value={draft.until} onInput={(until) => patch({ until })} disabled={readOnly} error={repeatProblem}
                  hint={draft.until.trim() && draft.count.trim() ? "It ends on whichever comes first" : draft.until.trim() || draft.count.trim() ? undefined : "Leave both empty to repeat for ever"} />
                <Field label="Or stop after" name="schedule-count" type="number" value={draft.count} onInput={(count) => patch({ count })} disabled={readOnly} error={countError}
                  trailing={<span class="unit">{draft.count.trim() === "1" ? "time" : "times"}</span>} />
              </div>
            )}
            </div>
            {there && <p class="when-said">It is always at {there}, so your time for it can change when clocks do.</p>}
            {series && !canOnly && <p class="when-said">{readOnly && selectedOccurrence ? "The fields above describe the start of the whole series." :
              "This repeats, so a change here applies to the whole series. The date is its first day."}</p>}
            {leavesSkippedDates && <p class="when-said" role="status" aria-label="Weekly cancellations">
              Previously skipped dates stay on their original dates. They won’t move to the new weekday.
            </p>}
            <Field label="People" name="schedule-people" value={draft.people} onInput={(people) => patch({ people })} placeholder="Names, separated by commas" hint={`Hosted by ${host.name}`} disabled={readOnly}
              trailing={!readOnly && <PickContact onPick={(name) => { patch({ people: addName(currentDraft.current.people, name) }); form.current?.querySelector<HTMLElement>('[name="schedule-people"]')?.focus(); }} />} />
            {!readOnly && draft.visibility !== "me" && <PeopleHere typed={draft.people} team={team} host={host}
              onPick={(people) => { patch({ people }); form.current?.querySelector<HTMLElement>('[name="schedule-people"]')?.focus(); }} />}
            {moreOpen && finding}
            <Field label="Place" name="schedule-where" value={draft.where ?? ""} onInput={(where) => patch({ where })} placeholder="A room, or an address" disabled={readOnly}
              error={whereLong ? `Keep the place under ${LIMITS.where} characters.` : undefined} trailing={mapLink(draft.where ?? "") && <WhereLink where={draft.where ?? ""} small />} />
            {!readOnly && <PlacesBefore typed={draft.where ?? ""} used={places} onPick={(u) => {
              // The way there is most likely what it was the last time. One that was said already stays.
              patch({ where: u.where, ...(travel && !allDay && u.way && !isWay(wayOf(currentDraft.current)) ? u.way : {}) });
              form.current?.querySelector<HTMLElement>('[name="schedule-where"]')?.focus();
            }} />}
            {travel && !allDay && (!!draft.where?.trim() || isWay(wayOf(draft))) && <TravelFields way={wayOf(draft)} at={value && !clockError && !wayUp ? seenAt(value) : null} shared={!audience.startsWith("Only")} hour12={hour12} onChange={setWay} />}
            <Field label="Join link" name="schedule-link" value={draft.link} onInput={(link) => patch({ link })} placeholder="https://" icon="link" error={linkProblem} disabled={readOnly} />
            {!(onlyOwn && liveBlocked) && <div class="live-row">
              <Checkbox
                checked={draft.live && !liveBlocked}
                onChange={(live) => patch({ live })}
                disabled={readOnly || liveBlocked}
                label={<span class="kind-item"><Icon name="play" size={12} />Live in Mini</span>}
                sub={liveBlocked
                  ? "An Only me event cannot be live: nobody else could join it. Choose Everyone here to make it live."
                  : "People join from Schedule with one button. Needs the Creative app."}
              />
            </div>}
            {showSharedNotes ? <div>
              <span class="lbl" id={notesId}>Notes</span>
              {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a viewer must be able to focus and scroll long notes by keyboard. */}
              <section class="shared-agenda-notes" aria-labelledby={notesId} tabIndex={0}>{draft.notes}</section>
            </div> : !notesUp && notesField(3)}
          </Disclosure>
        </fieldset>
        {/* The title, the link and the end of a repeat have their own messages; anything else the event is refused for is said here. */}
        {showProblem && <ErrorNote id={timesId} error={problem} />}
        {failure && <ErrorNote error={failure} />}
        {queuedEdit && !readOnly && !confirming && !discard && <section aria-label="Queued event edit">
          <p role="status">{!comparison
            ? "The event change is queued for syncing and has not been confirmed. Closing the editor does not cancel it."
            : comparison.stillMatches?.() ? "The current shared event matches the submitted edit."
            : "The current shared event could not be confirmed as matching."}</p>
          <Button type="button" disabled={busy !== null} onClick={() => {
            if (!active.current || writing.current || reviewingDeletion.current || currentDiscard.current || composing.current) return;
            setComparison({ stillMatches: queuedEdit.observe() });
          }}>Check saved edit</Button>
        </section>}
      </form>
      <div ref={group} style={{ display: "contents" }}>
        <EventKnown heading={mode === "new" ? undefined : series && occurrence ? `About ${occurrence}` : "About this event"} off={confirming || !!discard || busy !== null}
          landed={landed?.(changed)}
          stands={mode === "edit" && (doing?.stands || focusSaid) && <p class="when-said ask-times" role="status">{focusSaid || <>
            {doing?.stands}{doing?.next && <> {doing.next.said} <button type="button" onClick={doing.next.run}>{doing.next.press}</button></>}
          </>}</p>}
          about={about && <>
            <p class="when-said about-line">{about.said}{about.open && <> <button type="button" class="about-open" onClick={about.open}>{about.title}</button></>}</p>
            {about.more}
          </>}
          acts={acts} can={can} row={row} meeting={others} openWith={meeting?.openWith ?? null} folds={[...(people ? [people] : []), ...(days?.fold ? [days.fold] : []), ...folds]} room={room}
          news={(asking || linksNote || mode === "edit" && onTasks) && <>
            {mode === "edit" && onTasks}
            {asking && (
              <section aria-label="Open meeting links">
                <p role="status">{`Open ${asking.urls.length === 1 ? "this page" : `these ${asking.urls.length} pages`} in Browser? ${hostsLine(asking.hosts)}`}</p>
                <button ref={openButton} type="button" class="btn" onClick={() => void runLinks()}>Open</button>
                <button type="button" class="btn ghost" onClick={() => setAskingBoth(null)}>Not now</button>
              </section>
            )}
            {linksNote && <p class="when-said" role="status">{linksNote}</p>}
          </>} />
      </div>
    </Dialog>
  );
}
