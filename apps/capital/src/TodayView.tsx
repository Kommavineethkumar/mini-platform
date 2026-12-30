import { type Dispatch, type StateUpdater, useState, useEffect, useRef } from "preact/hooks";
import { Button, DateField, Segmented, TimeField, RollingNumber, useListMotion } from "@mini/kit";
import { type Act, type ActAll, categories, categoryName, type Row, USUAL_CATEGORY } from "./core";
import type { RefObject } from "preact";
import type { DryMark } from "./BarDryRun";
import { type CloseDrafts, CloseOut, noDrafts } from "./CloseOut";
import { DayPlan, useDayRows } from "./DayPlan";
import { DAY_ROWS, type DayHour } from "./dayHours";
import { InTheWay } from "./day/HourKnown";
import { IntentionField } from "./day/IntentionField";
import { inTheWay } from "./day/planning";
import { dayTaken, eventsOn, startIn } from "./day/around";
import type { DayEvent } from "./day/read";
import { withoutOwn } from "./day/onSchedule";
import { useBoardTasks, useDayEvents, useLookedAt, useWorkingDay } from "./day/useDay";
import { type Offered, useOnSchedule } from "./day/useOnSchedule";
import { type Gap, minutesOf, toMinutes, toTime, workOn } from "./dayTime";
import { FillHours, PlanDayPanel, WeekView, RepeatForm, UsualDays, PlanWeek } from "./later";
import { focusSoon } from "./focusSoon";
import type { Suggestion } from "./hourTargets";
import { HourEdit, type HourPatch } from "./HourEdit";
import { MoreMenu, type MoreItem } from "./MoreMenu";
import { MoreOptions } from "./MoreOptions";
import { useFilledIn } from "./motion";
import { OtherDays } from "./OtherDays";
import { ProjectSelect } from "./projects/parts";
import { useProjectItems, useProjects } from "./projects/useProjects";
import { projectIdOf } from "./projects/projectModel";
import { addDays, clockWord, dayAfter, dayInWords, dayWord, freeTime, lastPlan, comingUp, leftOpen } from "./planTimes";
import { Timeline } from "./Timeline";
import { typedTime } from "./typedTime";
import { IntentionChips, NowCard, TodaySoFar, useMinute } from "./TodayGlance";
import { currentHour, dayOf, daySummary } from "./todayGlanceModel";
import { firstWeekday, slotOn, weekName, weekOf, weekRange } from "./weekPlan";
import { WeekNav } from "./WeekView";
import { dayForUsual, slotOf, stillToCome, usualHours, weekdaysWords } from "./usual/model";
import type { UsualPlace } from "./usual/UsualDays";
import { useUsual } from "./usual/useUsual";
import { isTyping } from "./shortcuts";
import { WorkCard } from "./work/WorkCard";
import { isOn, type Timer } from "./work/workModel";
import "./today.css";
const label=(text:string, element:preact.ComponentChildren)=><label>{text}{element}</label>;
/** The start time of the hour being planned. */
const TIME = ".plan-form input[type=time]";
/** The menu of the row an edit was opened from. */
const menuOf = (h: Row) => [...document.querySelectorAll<HTMLElement>("article[data-row]")].find(r=>r.dataset.row === String(h.id))?.querySelector<HTMLElement>(".ib");
/** What Today knows of the hour being worked on (work/): none without a block of Focus for one of its hours. */
export interface TodayWork { timer: Timer | null; hour: Row | null; start: (hour: Row, events: readonly DayEvent[]) => void; open: (hour: Row) => void; /** Plans an hour from now and starts it. */ startNow: (input: object, events: readonly DayEvent[]) => Promise<boolean> }
/** Whether Today says when a planned hour has ended. Remembered on this device, as the words of Patterns are (wordsView.ts). */
function useReminders(): [boolean, (on: boolean) => void] {
 const [on, setOn] = useState(()=>{ try { return localStorage.getItem("capital.reminders") === "on"; } catch { return false; } });
 return [on, next=>{ setOn(next); try { if (next) localStorage.setItem("capital.reminders", "on"); else localStorage.removeItem("capital.reminders"); } catch { /* It holds until Capital closes. */ } }];
}
/** What a first hour is often for. */
const STARTERS = DAY_ROWS.map(({ text, category })=>({ intention: text, category }));
const REMINDS = "When a planned hour has ended, it is said here.";
export type TodaySpan = "day" | "week";
const SPANS: { value: TodaySpan; label: string }[] = [{value:"day", label:"Day"}, {value:"week", label:"Week"}];
export function TodayView({usualAsked = null, onUsual, work: working, page, loaded = true, dryMark = null, span = "day", setSpan = () => {}, ahead = 0, setAhead = () => {}, planWeek, forItem = null, closeHourId, hours, backlog = [], act, actAll, offer = () => {}, onReview, planDay = false, fill = false, want = null, firstDay = false, wholeDay, drafts: given, intention, setIntention, expectedOutput, setExpected, category, setCategory, energy, setEnergy}: {/** A usual day a link opens. */ usualAsked?: {id: string | null} | null; onUsual?: () => void; work?: TodayWork; /** The week beside the backlog (planweek/), in the place of Today while it is open. */ planWeek?: { open: boolean; set: (open: boolean) => void; toBacklog: () => void; changes: number; undoAll: () => void }; /** The backlog item that the form was filled in for. */ forItem?: Row | null; /** The box this view is drawn in: its sections make room for one another. */ page?: RefObject<HTMLElement | null>; /** Whether the hours have been read. */ loaded?: boolean; dryMark?: DryMark | null; /** Whether the list shows today or this week. */ span?: TodaySpan; setSpan?: (span: TodaySpan) => void; /** The week on show: this one, or so many weeks before or after it. */ ahead?: number; setAhead?: Dispatch<StateUpdater<number>>; closeHourId: {id:string} | null; hours: Row[]; backlog?: Row[]; act: Act; actAll: ActAll; /** Says what was done on Schedule, with its Undo. */ offer?: Offered; /** Look back on the week that begins on a day. */ onReview?: (from: string) => void; /** Plan the day in one go (Labs) is on. */ planDay?: boolean; /** Fill in hours from your day (Labs) is on. */ fill?: boolean; /** What gets the week to the hours wanted (Labs). */ want?: Suggestion | null; /** Nothing was ever planned: it asks for the first hour. */ firstDay?: boolean; /** On the first day: the whole day to tick and reword, in the place of the form. */ wholeDay?: { open: boolean; set: (open: boolean) => void }; /** The close-outs written and not saved, kept while another section is on show. */ drafts?: CloseDrafts; intention: string; setIntention: (value: string) => void; expectedOutput: string; setExpected: (value: string) => void; category: string; setCategory: (value: string) => void; energy: string; setEnergy: (value: string) => void}) {
 const filledIn = useFilledIn(), { forNext, setForNext, of: projectOf } = useProjects(), projectItems = useProjectItems();
 const now = new Date(useMinute()), day = dayOf(now);
 const ownDrafts = useRef(given ?? noDrafts()), drafts = given ?? ownDrafts.current;
 // A close-out with words in it is open again when the person comes back to Today.
 const [back] = useState(()=>drafts.open && drafts.byHour.has(drafts.open.id) ? drafts.open : null);
 const [mode,setMode]=useState("human"), [selected,setSelected]=useState(back?.id ?? ""), [editing,setEditing]=useState(""), [planning,setPlanning]=useState(false), [filling,setFilling]=useState(false), [reminders,setReminders]=useReminders();
 const tomorrow = dayAfter(day);
 const week = span === "week" ? weekOf(hours, addDays(day, 7 * ahead), firstWeekday()) : [];
 // The day as the other apps know it (day/): today and tomorrow for the lists (the whole week for the week), and the form's own day when it is another one.
 const lookedAt = useLookedAt(), boardTasks = useBoardTasks(lookedAt), shown = ahead === 0 ? week : [];
 const from = shown[0]?.date ?? day, to = (shown[6]?.date ?? "") > tomorrow ? String(shown[6]?.date) : tomorrow, near = useDayEvents(from, to, lookedAt);
 const work = workOn(useWorkingDay(day, lookedAt), day);
 // The date and start time follow the plan (the next hour with nothing on it, tomorrow's when today has none left) until the person picks them.
 const [pickedDate,setPickedDate]=useState<string | null>(null), [pickedTime,setPickedTime]=useState<string | null>(null);
 // A time typed with the words counts until one is picked: today while it is still to come, else tomorrow.
 const typed = pickedTime === null ? typedTime(intention) : null, passed = typed !== null && typed.time <= toTime(minutesOf(now));
 const date = pickedDate ?? (typed ? (passed ? tomorrow : day) : freeTime(hours, day, now) ? day : tomorrow);
 const far = useDayEvents(date >= from && date <= to ? "" : date, date, lookedAt), later = useDayEvents(ahead !== 0 ? week[0]?.date ?? "" : "", week[6]?.date ?? "", lookedAt);
 // An hour put on the schedule is not in its own way there.
 const placing = useOnSchedule({ hours, lookedAt, now, offer }), events = withoutOwn([...near, ...far, ...later], placing.links, hours), todaysEvents = eventsOn(events, day);
 // A day that Schedule fills to its end still gets a time, with the line under it that says what is there.
 const time = pickedTime ?? typed?.time ?? freeTime(hours, date, now, { events }) ?? freeTime(hours, date, now) ?? "09:00";
 const way = inTheWay({ date, time, hours, events }), wayOut = way ? freeTime(hours, date, now, { events, from: time }) : null;
 const [planned,setPlanned]=useState("");
 useEffect(()=>{if(closeHourId) { setSelected(closeHourId.id); document.getElementById("close-activity")?.focus(); }},[closeHourId]);
 const overdue = hours.some(h=>h.status==="planned" && h.id !== working?.hour?.id && typeof h.date==="string" && typeof h.startTime==="string" && now.getTime() >= new Date(`${h.date}T${h.startTime}:00`).getTime()+3600000), ended = reminders && overdue;
 // One notice at a time: where the last planned hour went when it is not in the list below, else the close-out reminder.
 const notice = placing.note || (ended && planned === REMINDS ? "" : planned) || (ended ? "An hour has ended. When you’re ready, take a moment to close it out." : "");
 const todays = hours.filter(h=>h.date===day);
 // An hour handed over before the hours are read opens once they are; one already closed out opens only when its own Change was pressed.
 const [again,setAgain]=useState(back?.again ?? "");
 drafts.open = selected ? {id:selected, again} : null;
 const closing = hours.find(h=>h.id===selected && (h.status!=="completed" || h.id===again));
 const plannedToday = todays.some(h=>h.status==="planned");
 // Words written for the next hour while this one was being saved are not cleared with it.
 const typedNow = useRef({intention, expectedOutput});
 typedNow.current = {intention, expectedOutput};
 const clearWords = () => { if (typedNow.current.intention === intention) setIntention(""); if (typedNow.current.expectedOutput === expectedOutput) setExpected(""); };
 const plan = async () => {
  // In the week the new hour can stand anywhere, so it is said by name, with Undo.
  const words = (typed?.words ?? intention).trim();
  if (!await act("hour.plan",{intention:typed ? words : intention,category,workMode:mode,expectedOutput,date,startTime:time,...(forNext ? {project:forNext} : {}),...(forItem?.title === words ? {item:forItem?.id} : {})},span === "week" ? `Planned “${words}” for ${dayInWords(date, day)} at ${clockWord(time)}` : undefined)) return;
  setPlanned(date === day || span === "week" ? "" : `Planned “${words}” for ${dayInWords(date, day)} at ${clockWord(time)}.`);
  // Ready for the next one: the words go, and the time moves on by itself.
  clearWords(); setForNext(""); setPickedTime(null); setPickedDate(null);
  document.getElementById("intention")?.focus();
 };
 /** The words of the form, from this minute on, with their time running: nothing had to be planned for it. */
 const beginNow = async () => {
  const form = document.querySelector<HTMLFormElement>(".plan-form"), words = (typed?.words ?? intention).trim(), at = new Date();
  if (!words || !working) { document.getElementById("intention")?.focus(); form?.reportValidity(); return; }
  if (await working.startNow({intention:words,category,workMode:mode,expectedOutput,date:dayOf(at),startTime:toTime(minutesOf(at)),...(forNext ? {project:forNext} : {})}, events)) { clearWords(); setForNext(""); setPickedTime(null); setPickedDate(null); }
 };
 // A day with nothing on it yet can start from the last one's plan.
 const last = todays.length === 0 ? lastPlan(hours, new Date(now)) : null;
 const [bringing,setBringing]=useState(false);
 /** The project of an hour, for another one made from it. */
 const inProject = (h: Row) => { const project = projectOf(h); return project ? {project:project.id} : {}; };
 const bring = async () => {
  if (!last || bringing) return;
  setBringing(true);
  const n = last.hours.length;
  const done = await actAll(last.hours.map(h=>({action:"hour.plan",input:{intention:h.intention,category:h.category,workMode:h.workMode,expectedOutput:h.expectedOutput ?? "",date:day,startTime:h.startTime,...inProject(h)}})),`Planned ${n} ${n === 1 ? "hour" : "hours"}, the same as ${dayInWords(last.date, day)}`);
  setBringing(false);
  if (done) rowGone();
 };
 // The row goes or changes section: focus goes on to the next hour's own button, else to the form.
 const nextPlace = () => document.querySelector<HTMLElement>("[data-close-out]") ?? document.getElementById("intention");
 const rowGone = () => focusSoon(nextPlace);
 const move = async (h: Row, to: string, at: string) => {
  const { updatedAt } = h;
  if (await act("hour.restore",{hour:{...h,date:to,startTime:at},expectedUpdatedAt:updatedAt},`Moved “${String(h.intention)}” to ${to === day ? "" : `${dayInWords(to, day)} at `}${clockWord(at)}`)) rowGone();
 };
 const remove = async (h: Row) => {
  if (!await act("hour.delete",{id:h.id},`${ruleOf(h) ? `Skipped “${String(h.intention)}” ${/^(Today|Tomorrow)$/.test(dayWord(String(h.date), day)) ? "" : "on "}${dayInWords(String(h.date), day)}` : `Removed “${String(h.intention)}”`}${placing.ahead(h) ? ". It is still on your schedule" : ""}`)) return;
  if (selected === h.id) setSelected("");
  rowGone();
 };
 const closeEdit = (h: Row) => { setEditing(""); focusSoon(()=>menuOf(h)); };
 const save = async (h: Row, patch: HourPatch) => {
  if (!Object.keys(patch).length) return closeEdit(h);
  const called = patch.intention ?? String(h.intention), to = patch.date ?? String(h.date), at = patch.startTime ?? String(h.startTime);
  const note = patch.date !== undefined || patch.startTime !== undefined ? `Moved “${called}” to ${to === day ? "" : `${dayInWords(to, day)} at `}${clockWord(at)}` : `Saved “${called}”`;
  if (await act("hour.restore",{hour:{...h,...patch},expectedUpdatedAt:h.updatedAt},note)) closeEdit(h);
 };
 /** The hour's close-out and, when it is to go on the backlog, its follow-up: one Undo takes both back. */
 const closeOut = async (h: Row, answers: object, next?: string) => {
  const added = next ? [{action:"backlog.add",input:{title:next,category,energy,minutes:60,expectedOutput:"",...inProject(h)}}] : [];
  if (!await actAll([{action:"hour.close",input:{id:h.id,...answers}},...added],`${h.status==="completed" ? "Changed" : "Closed"} “${String(h.intention)}”${next ? `. Added “${next}” to the backlog` : ""}`)) return;
  drafts.byHour.delete(String(h.id));
  setSelected(""); leaveForm(h);
 };
 /** The keyboard goes back to the button that opened the form, where the row still has one. */
 const leaveForm = (h: Row) => h.status === "completed" ? focusSoon(()=>document.querySelector<HTMLElement>(`[data-change="${String(h.id)}"]`) ?? nextPlace()) : rowGone();
 // Usual days and repeating hours (usual/): a page of Today, a form in the place of an hour, and what an hour's menu offers of them.
 const usual = useUsual(hours, loaded), [usualAt,setUsualAt] = useState<UsualPlace | null>(null), [repeating,setRepeating] = useState("");
 const openUsual = (at: UsualPlace = {page:"list"}) => { setPlanning(false); setEditing(""); setUsualAt(at); };
 const usualKey = useRef(openUsual);
 usualKey.current = openUsual;
 useEffect(()=>{
  const onKey = (e: KeyboardEvent) => { if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.key.toLowerCase() !== "u" || isTyping(e.target) || document.querySelector("dialog[open], [role=dialog], [role=menu]")) return; e.preventDefault(); usualKey.current(); };
  window.addEventListener("keydown", onKey);
  return () => window.removeEventListener("keydown", onKey);
 },[]);
 // Once the usual days are read: a link opens the one it names, or the list where that one is gone.
 useEffect(()=>{
  if (!usualAsked || !usual.ready || !loaded) return;
  const asked = usual.days.find(d=>d.id === usualAsked.id);
  openUsual(asked ? {page:"lay", id:asked.id, dates:[dayForUsual(asked.name, day, date=>hours.some(h=>h.date === date))]} : {page:"list"});
  onUsual?.();
 },[usualAsked, usual.ready, loaded]);
 const ruleOf = (h: Row) => h.repeatId ? usual.repeats.find(r=>r.id === h.repeatId) : undefined;
 const repeats = (h: Row) => { const rule = ruleOf(h); return rule ? `Repeats: ${weekdaysWords(rule.weekdays, firstWeekday())}` : ""; };
 const repeatEnd = (h: Row) => { setRepeating(""); usual.again(); closeEdit(h); };
 const stopRepeat = async (h: Row) => { const rule = ruleOf(h); if (rule && await act("repeat.stop",{id:rule.id, from:slotOf(h)},`Stopped repeating “${String(h.intention)}”`)) { usual.again(); rowGone(); } };
 /** An hour that repeats: what is done to it and the later ones. One that does not can start to. */
 const repeatItems = (h: Row): MoreItem[] => {
  if (!movable(h) || String(h.date) < day) return [];
  const rule = ruleOf(h);
  if (!rule) return [{label:"Repeat", onSelect:()=>{ setRepeating(String(h.id)); setEditing(h.id); }}];
  const later = stillToCome(hours, rule.id, day).filter(x=>x.id !== h.id && slotOf(x) >= slotOf(h)).length;
  return [
   {label:"Change this and later ones", onSelect:()=>{ setRepeating(String(h.id)); setEditing(h.id); }},
   {label:"Stop repeating", sub:later ? `Takes ${later + 1} off` : "This is the last one", danger:true, onSelect:()=>void stopRepeat(h)},
  ];
 };
 const editItem = (h: Row): MoreItem => ({label:"Edit", ...(ruleOf(h) ? {sub:"Only this one"} : {}), onSelect:()=>{ setRepeating(""); setEditing(h.id); }});
 const removeItem = (h: Row): MoreItem => ruleOf(h) ? {label:"Skip this one", sub:"The others stay", danger:true, onSelect:()=>void remove(h)} : {label:"Remove from plan", danger:true, onSelect:()=>void remove(h)};
 const edit = (h: Row) => editing === h.id && repeating === h.id ? <RepeatForm key={`repeat-${h.id}`} hour={h} repeat={ruleOf(h)} from={ruleOf(h) ? slotOf(h) : String(h.date)} hours={hours} now={now} today={day} lookedAt={lookedAt} links={placing.links} act={act} onDone={()=>repeatEnd(h)} onCancel={()=>repeatEnd(h)}/>
  : editing === h.id && <HourEdit key={h.id} hour={h} hours={hours} onSave={patch=>void save(h, patch)} onCancel={()=>closeEdit(h)}/>;
 /** One brought in from an old backup has no change stamp to move or edit it by, so it can only go. */
 const movable = (h: Row) => typeof h.updatedAt === "string";
 const toToday = (h: Row) => { const free = movable(h) ? freeTime(hours, day, now, { events, except: h.id }) : null; return free ? {time:free, run:()=>move(h, day, free)} : null; };
 /** An hour that has begun and went as planned closes in one press, in its own words; its Change takes the details later. */
 const happened = (h: Row): MoreItem[] => String(h.date) < day || (h.date === day && (toMinutes(h.startTime) ?? Infinity) <= minutesOf(now)) ? [{label:"Happened as planned", sub:"You can add details later", onSelect:()=>void act("hour.done",{id:h.id},`Closed “${String(h.intention)}” as planned`).then(done => { if (!done) return; if (selected === h.id) setSelected(""); leaveForm({...h, status:"completed"}); })}] : [];
 /** What an open hour's menu offers. One left open from an earlier day has its answers on the row itself, so they are not here again. */
 const hourItems = (h: Row): MoreItem[] => {
  const free = toToday(h), next = tomorrow, old = String(h.date) < day;
  const slot = movable(h) ? freeTime(hours, next, now, { events, except: h.id }) : null;
  return [
   ...(old ? [{label:"Close out with details", onSelect:()=>setSelected(h.id)}] : happened(h)),
   ...(!old && free && !(h.date === day && h.startTime === free.time) ? [{label:h.date === day ? `Move to ${clockWord(free.time)}` : `Move to today at ${clockWord(free.time)}`, onSelect:()=>void free.run()}] : []),
   ...(slot && h.date !== next ? [{label:"Move to tomorrow", onSelect:()=>void move(h, next, slot)}] : []),
   ...(movable(h) ? [editItem(h)] : []),
   ...projectItems(h, "hours"),
   ...placing.items(h),
   ...repeatItems(h),
   ...(old ? [] : [removeItem(h)]),
  ];
 };
 const moveTo = async (h: Row, to: string) => {
  const at = h.date === to ? null : slotOn(hours, h, to, now, events);
  if (!at) return;
  if (await act("hour.restore",{hour:{...h,date:to,startTime:at},expectedUpdatedAt:h.updatedAt},`Moved “${String(h.intention)}” to ${dayInWords(to, day)} at ${clockWord(at)}`)) { setEditing(""); requestAnimationFrame(()=>(menuOf(h) ?? document.querySelector<HTMLElement>(".week-nav button"))?.focus()); /* The keyboard goes with the hour to its new day, or to the arrows when that day is in another week. */ }
 };
 /** What an open hour's menu offers in a week: the days of it still to come that have room, today and tomorrow when they are in another one, and the same day a week on. */
 const weekItems = (h: Row): MoreItem[] => {
  const days = week.map(d=>d.date);
  return [
   ...happened(h),
   ...(String(h.date) <= day ? [{label:"Close out", onSelect:()=>setSelected(h.id)}] : []),
   ...(movable(h) ? [editItem(h)] : []),
   ...(movable(h) ? [...new Set([day, tomorrow, ...days, addDays(String(h.date), 7)])].sort().filter(d=>d !== h.date && slotOn(hours, h, d, now, events)).map(d=>({label:`Move to ${dayInWords(d, day)}`, onSelect:()=>void moveTo(h, d)})) : []),
   ...projectItems(h, "hours"),
   ...placing.items(h),
   ...repeatItems(h),
   removeItem(h),
  ];
 };
 const thisWeek = () => { setEditing(""); setAhead(0); };
 const turnWeek = (weeks: number) => { setEditing(""); setAhead(at=>at + weeks); };
 const openInWeek = (id: string) => { const last = editing; setEditing(id); if (!id) focusSoon(()=>[...document.querySelectorAll<HTMLElement>("article[data-row]")].find(r=>r.dataset.row === last)?.querySelector<HTMLElement>("button")); };
 const planOn = (date: string) => { setPlanning(false); setPlanned(""); setPickedDate(date); setPickedTime(null); requestAnimationFrame(()=>document.getElementById("intention")?.focus()); };
 // The day and the week each draw the switch in their own head: the keyboard goes along to the choice made.
 const spanSwitch = <span class="view-switch"><Segmented kind="choice" label="Show the day or the week" items={SPANS} value={span} onChange={v=>{thisWeek();setSpan(v);if (document.activeElement?.closest(".view-switch")) requestAnimationFrame(()=>document.querySelector<HTMLElement>('.view-switch [aria-checked="true"]')?.focus());}}/></span>;
 const planAt = (gap: Gap) => { setPlanning(false); setPlanned(""); setPickedDate(null); setPickedTime(toTime(startIn(gap, todaysEvents))); filledIn(TIME); requestAnimationFrame(()=>document.getElementById("intention")?.focus()); };
 // One main button at a time: an hour being closed out or edited has it first, then the list that fills the day in, then the plan.
 const answering = closing !== undefined || hours.some(h=>h.id === editing), quiet = answering || !!working?.hour || (fill && filling);
 const [dayRows, setDayRows] = useDayRows();
 /** The whole first day, with one Undo for all of it. */
 const addDay = async (list: DayHour[]) => {
  const note = `Planned ${list.length} ${list.length === 1 ? "hour" : "hours"} for ${list[0]?.date === day ? "today" : "tomorrow"}`;
  return await actAll(list.map(h=>({action:"hour.plan",input:{...h,workMode:"human",expectedOutput:""}})), note) === list.length;
 };
 // Motion (docs/design/design-system/motion.md): an hour that is planned, moved or removed goes there in the timeline, and a section that
 // a press brings, replaces or takes (the close-out, the list that fills the day, the week) makes the ones under it slide.
 const timeline = useRef<HTMLElement>(null), alone = useRef<HTMLElement>(null);
 useListMotion(timeline, todays.map(h=>String(h.id)), {ready: loaded, layout: [notice, ...todays.map(h=>h.status)].join("|")});
 useListMotion(page ?? alone, [], {ready: loaded, selector: ":scope > [data-flip-key]", layout: [firstDay, wholeDay?.open, planning, fill && filling, span, closing?.id, currentHour(hours, now.getTime()) !== null, leftOpen(hours, day).length > 0, comingUp(hours, day).length > 0].join("|")});
 if (usualAt) return <UsualDays place={usualAt} go={setUsualAt} usual={usual} hours={hours} today={day} now={now} lookedAt={lookedAt} links={placing.links} act={act}
  onClose={()=>{setUsualAt(null);focusSoon(()=>document.querySelector<HTMLElement>("[data-usual-days] button") ?? nextPlace());}}
  onPlanned={dates=>{ /* On to where the hours went: today's list, or the week of the first of them. */
   setUsualAt(null);
   if (dates.length > 1 || dates[0] !== day) { const first = weekOf([], day, firstWeekday())[0]?.date ?? day; setSpan("week"); setAhead(Math.max(0, Math.floor((Date.parse(`${dates[0]}T00:00:00Z`) - Date.parse(`${first}T00:00:00Z`)) / 604800000))); }
   focusSoon(()=>document.querySelector<HTMLElement>("[data-close-out]") ?? document.querySelector<HTMLElement>(".week-nav button") ?? document.getElementById("intention"));
  }}/>;
 if (planWeek?.open) return <PlanWeek loaded={loaded} days={week.length ? week : weekOf(hours, addDays(day, 7 * ahead), firstWeekday())} today={day} now={now} ahead={ahead} turn={turnWeek} onBack={thisWeek} events={events} lookedAt={lookedAt} hours={hours} backlog={backlog} act={act} workingOn={working?.hour?.id} changes={planWeek.changes} undoAll={planWeek.undoAll} toBacklog={planWeek.toBacklog}
  onClose={()=>{planWeek.set(false);focusSoon(()=>document.querySelector<HTMLElement>("[data-plan-week] button") ?? document.querySelector<HTMLElement>(".sections [aria-current]"));}}/>;
 const copyDay = () => { void navigator.clipboard?.writeText(daySummary(hours, day)).then(()=>setPlanned("Copied today’s summary."), ()=>setPlanned("Today’s summary could not be copied.")); };
 const asUsual = (date: string) => openUsual({page:"edit", name:"Workday", hours:usualHours(hours.filter(h=>h.date === date).map(({id:_id, ...h})=>h))});
 /** What can be done with the whole day, or with a day of the week on show. */
 const dayItems: MoreItem[] = span === "week" ? [
  ...((week[6]?.date ?? "") >= day ? [{label:"Use a usual day", sub:"On one or more days of this week", onSelect:()=>{ const free = week.find(d=>d.date >= day && !d.hours.length)?.date ?? week.find(d=>d.date >= day)?.date ?? day; openUsual(usual.days.length === 1 && usual.days[0] ? {page:"lay", id:usual.days[0].id, dates:[free]} : {page:"list"}); }}] : []),
  ...week.filter(d=>d.hours.length > 0).map(d=>({label:`Keep ${dayInWords(d.date, day)} as a usual day`, onSelect:()=>asUsual(d.date)})),
 ] : todays.length ? [{label:"Keep as a usual day", sub:"To plan these hours again", onSelect:()=>asUsual(day)}, {label:"Copy today’s summary", onSelect:copyDay},
  ...(reminders || plannedToday ? [reminders ? {label:"Stop close-out reminders", onSelect:()=>setReminders(false)} : {label:"Turn on close-out reminders", sub:"Says when a planned hour has ended", onSelect:()=>{setReminders(true);if(!overdue) setPlanned(REMINDS);}}] : [])] : [];
 const dayMenu = dayItems.length > 0 && <MoreMenu label={span === "week" ? "More for this week" : "More for today"} items={dayItems}/>;
 return <>{working?.hour && working.timer ? (closing?.id !== working.hour.id || isOn(working.timer)) && <WorkCard hour={working.hour} timer={working.timer} onOpen={()=>working.hour && working.open(working.hour)} onClose={()=>setSelected(String(working.hour?.id))}/> : <NowCard hours={hours} onClose={h=>setSelected(h.id)} onStart={working && (h=>working.start(h, events))}/>}
  {firstDay && wholeDay?.open ? <DayPlan rows={dayRows} setRows={setDayRows} onAdd={addDay} onOne={()=>{wholeDay.set(false);focusSoon(()=>document.getElementById("intention"));}}/> : planDay && planning ? <PlanDayPanel usual={usual.days} want={want} hours={hours} busy={todaysEvents} backlog={backlog} today={day} now={now} work={work} actAll={actAll} quiet={quiet} onClose={()=>{setPlanning(false);focusSoon(()=>document.querySelector<HTMLElement>("[data-plan-day] button"));}}/> :
  <section data-flip-key="plan-hour"><div class="card-head"><h2>{firstDay ? "Plan your first hour" : "Plan an hour"}</h2><span class="card-acts">{firstDay && wholeDay && <Button size="sm" onClick={()=>{wholeDay.set(true);focusSoon(()=>document.querySelector<HTMLElement>(".day-plan li > input"));}}>Plan the whole day</Button>}{/* From the second day on, or as soon as there is one or something repeats; U opens them at any time. */}{(usual.failed || usual.days.length > 0 || usual.repeats.length > 0 || hours.some(h=>String(h.date) < day)) && <span data-usual-days=""><Button size="sm" onClick={()=>openUsual()}>Usual days</Button></span>}{planDay && <span data-plan-day=""><Button size="sm" onClick={()=>setPlanning(true)}>Plan the day</Button></span>}</span></div>
   {firstDay && <p class="quiet first-hour">Say what one hour is for. When it ends, note how it went.</p>}
   <IntentionChips hours={hours.filter(h=>h.status === "completed" || String(h.date) < day)} starters={firstDay ? STARTERS : undefined} intention={intention} first={want} onPick={p=>{setIntention(p.intention); filledIn("#intention"); if((categories as readonly string[]).includes(p.category)) setCategory(p.category);
    // What it was put in the last time, it is most likely part of now.
    const last=hours.find(h=>h.intention === p.intention && projectIdOf(h)); setForNext((last && projectOf(last)?.finishedAt === "" && projectOf(last)?.id) || ""); const box=document.getElementById("intention"); box?.focus();
    // Words that only name a category are there to be typed over.
    if(want?.unnamed && p.intention === want.title && box instanceof HTMLInputElement) requestAnimationFrame(()=>box.select());}}/>
   <form class="plan-form" onSubmit={e=>{e.preventDefault();void plan();}}>
    <IntentionField value={intention} onInput={words=>{setPlanned("");setIntention(words);}} tasks={boardTasks} today={day}/>
    <TimeField label="Start time" required value={time} onInput={setPickedTime}/>
    <InTheWay words={way} open={wayOut} onUse={at=>{document.querySelector<HTMLElement>(TIME)?.focus(); /* The button goes with the time it changes. */ if(typed) setIntention(typed.words); setPickedTime(at); filledIn(TIME);}}/>
    <MoreOptions hasValue={expectedOutput !== "" || category !== USUAL_CATEGORY || mode !== "human" || date !== day || forNext !== ""}>
     <ProjectSelect value={forNext} onChange={setForNext}/>
     {label("What will be done by the end?",<input value={expectedOutput} onInput={e=>setExpected(e.currentTarget.value)}/>)}
     {label("Category",<select value={category} onChange={e=>setCategory(e.currentTarget.value)}>{categories.map(c=><option key={c} value={c}>{categoryName(c)}</option>)}</select>)}
     {label("Who does it?",<select value={mode} onChange={e=>setMode(e.currentTarget.value)}><option value="human">Me</option><option value="agent">Agent</option><option value="oversight">Agent, and I check it</option></select>)}
     <DateField label="Date" required value={date} onInput={setPickedDate}/>
    </MoreOptions>
    <button type="submit" class={quiet ? undefined : "primary"}>Plan hour</button>
    {working && !firstDay && <button type="button" title="Plans it from this minute, and starts its time" onClick={()=>void beginNow()}>Start now</button>}
   </form>
   {pickedDate === null && date !== day && <p class="taken-note">{typed ? `${clockWord(typed.time)} has passed today, so this one is for tomorrow.` : "No free hour is left today, so this one is for tomorrow."}</p>}
  </section>}
  {fill && <FillHours links={placing.links} hours={hours} today={day} now={now} actAll={actAll} quiet={answering} open={filling} setOpen={setFilling} onDone={nextPlace}/>}
  {span === "week" ? <section data-flip-key="week"><div class="card-head"><WeekNav days={week} today={day} ahead={ahead} turn={turnWeek} onBack={thisWeek}/>{spanSwitch}{planWeek && backlog.some(b=>b.status === "open") && (week[6]?.date ?? "") >= day && <span data-plan-week=""><Button size="sm" onClick={()=>planWeek.set(true)}>Plan the week</Button></span>}{dayMenu}</div>
   <p role="status" class={notice ? undefined : "sr-only"}>{notice}</p>
   <p role="status" class="sr-only">{ahead !== 0 && `${weekName(ahead)}, ${weekRange(week, day)}`}</p>
   <WeekView loaded={loaded} days={week} today={day} taken={d=>dayTaken(events, d)} open={editing} onOpen={openInWeek} edit={h=>h.status !== "completed" && movable(h) && edit(h)} items={weekItems} repeats={h=>!!ruleOf(h)} canMove={(h,d)=>d !== h.date && slotOn(hours, h, d, now, events) !== null} onMove={(h,d)=>void moveTo(h, d)} onPlan={planOn}/>
   {onReview && ahead <= 0 && week.some(d=>d.hours.length > 0) && <p class="week-review"><Button size="sm" onClick={()=>onReview(week[0]?.date ?? day)}>Review {ahead === 0 ? "this" : "that"} week</Button></p>}</section> :
  <section ref={timeline} data-flip-key="timeline"><div class="card-head"><h2>Timeline{todays.length > 0 && <span class="timeline-count" aria-label={`${todays.length} planned today`}><RollingNumber value={todays.length}/></span>}</h2>{spanSwitch}{dayMenu}</div>
   <TodaySoFar hours={hours}/>
   <p role="status" class={notice ? undefined : "sr-only"}>{notice}</p>
   {todays.length === 0 && !dryMark?.ghost && <p class="quiet">Nothing planned for today yet.</p>}
   {todays.length === 0 && !dryMark?.ghost && usual.days.slice(0, 2).map(d=><button key={d.id} type="button" onClick={()=>openUsual({page:"lay", id:d.id, dates:[day]})}>Use “{d.name}” ({d.hours.length} {d.hours.length === 1 ? "hour" : "hours"})</button>)}
   {last && !dryMark?.ghost && <button type="button" disabled={bringing} title={last.hours.map(h=>`${clockWord(h.startTime)} ${String(h.intention)}`).join("\n")} onClick={()=>void bring()}>{bringing ? "Planning…" : `Use the plan from ${dayInWords(last.date, day)} (${last.hours.length} ${last.hours.length === 1 ? "hour" : "hours"})`}</button>}
   <Timeline hours={hours} workingOn={working?.hour?.id} today={day} now={now} work={work} dryMark={dryMark} events={todaysEvents} onEvent={()=>placing.show(day)} placed={h=>[placing.placed(h), repeats(h)].filter(Boolean).join(" · ")} edit={edit} onPlanAt={planAt} actions={h=>h.status==="completed" ? <button type="button" data-change={String(h.id)} aria-label={`Change ${String(h.intention)}`} onClick={()=>{setAgain(String(h.id));setSelected(String(h.id));}}>Change</button> : <>
    {working && working.hour?.id !== h.id && <button type="button" class="row-extra" aria-label={`Start ${String(h.intention)}`} onClick={()=>working.start(h, events)}>Start</button>}<button type="button" aria-label={`Close out ${String(h.intention)}`} data-close-out="" onClick={()=>setSelected(h.id)}>Close out</button><MoreMenu label={`More for ${String(h.intention)}`} items={hourItems(h)}/></>}/></section>}
  {closing&&<CloseOut key={selected} hour={closing} lookedAt={lookedAt} energy={energy} setEnergy={setEnergy} draft={drafts.byHour.get(selected)} onDraft={d=>{if(d) drafts.byHour.set(selected, d); else drafts.byHour.delete(selected);}}
   onCancel={()=>{drafts.byHour.delete(selected);setSelected("");leaveForm(closing);}} onLeave={()=>{setSelected("");leaveForm(closing);}}
   onSave={(answers,next)=>void closeOut(closing, answers, next)}/>}
  {span === "day" && <OtherDays repeats={h=>{ const rule = ruleOf(h), more = rule ? stillToCome(hours, rule.id, day).filter(x=>String(x.date) > String(h.date)).length : 0; return more ? `${repeats(h)} · ${more} more after it` : repeats(h); }} loaded={loaded} hours={hours} today={day} items={hourItems} edit={edit} act={act} actAll={actAll} remove={remove} toToday={toToday}/>}</>;
}
