import { mini } from "@mini/sdk";
import { useState, useEffect, useLayoutEffect, useRef } from "preact/hooks";
import { Checkbox, DateField, TimeField } from "@mini/kit";
import { type Act, categories, type Row } from "./core";
import { DryGhost, type DryMark } from "./BarDryRun";
import { CloseOut } from "./CloseOut";
import { InTheWay } from "./day/HourKnown";
import { IntentionField } from "./day/IntentionField";
import { inTheWay } from "./day/planning";
import { useBoardTasks, useDayEvents, useLookedAt } from "./day/useDay";
import { focusSoon } from "./focusSoon";
import { MoreMenu, type MoreItem } from "./MoreMenu";
import { MoreOptions } from "./MoreOptions";
import { OtherDays } from "./OtherDays";
import { dayAfter, dayInWords, freeTime } from "./planTimes";
import { IntentionChips, NowCard, TodaySoFar } from "./TodayGlance";
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`; };
/** Where the dry run's ghost hour sits among today's hours, which come latest first. */
const GHOST: Row = { id: "" };
function withGhost(rows: Row[], mark: DryMark | null): Row[] {
 const time = mark?.ghost?.time;
 if (!time) return rows;
 const at = rows.findIndex(r => String(r.startTime ?? "") < time);
 return at < 0 ? [...rows, GHOST] : [...rows.slice(0, at), GHOST, ...rows.slice(at)];
}
const label=(text:string, element:preact.ComponentChildren)=><label>{text}{element}</label>;
/** An hour's status in plain words; an unknown one shows as it is. */
const HOUR_WORDS: Record<string, string> = { planned: "Planned", completed: "Completed" };
export function TodayView({dryMark = null, closeHourId, hours, act, intention, setIntention, expectedOutput, setExpected, category, setCategory, energy, setEnergy}: {dryMark?: DryMark | null; closeHourId: {id:string} | null; hours: Row[]; act: Act; intention: string; setIntention: (value: string) => void; expectedOutput: string; setExpected: (value: string) => void; category: string; setCategory: (value: string) => void; energy: string; setEnergy: (value: string) => void}) {
 const [focusMessage,setFocusMessage]=useState("");
 const pendingFocus = useRef(false);
 const active = useRef(false);
 const [startingFocus, setStartingFocus] = useState(false);
 useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
 const startFocus = async (hour: Row) => {
   const workspace = mini.context?.workspace;
   if (pendingFocus.current || !workspace) return;
   pendingFocus.current = true;
   setStartingFocus(true);
   setFocusMessage("");
   const current = () => active.current && mini.context?.workspace === workspace;
   try {
     const r = await mini.intents.send({ intent: "focus.start", data: {
       title: hour.intention, minutes: 60, linkedHourId: hour.id, category: hour.category, expectedWorkspace: workspace,
     } });
     if (!current()) return;
     const session = (r.output as { session?: { status?: unknown; linkedHourId?: unknown } } | undefined)?.session;
     if (r.ok && session?.status === "active" && session.linkedHourId === hour.id) setFocusMessage("Focus timer started.");
     else if (r.status === "pending") setFocusMessage("Focus is waiting for approval in Requests.");
     else if (r.status === "cancelled") setFocusMessage("Focus start cancelled.");
     else if (r.status === "none") setFocusMessage("No app handled this request. Install Focus to start a timer.");
     else setFocusMessage("Mini did not confirm a Focus timer for this hour. Check Focus before trying again.");
   } catch {
     if (current()) setFocusMessage("Mini did not confirm a Focus timer for this hour. Check Focus before trying again.");
   } finally {
     pendingFocus.current = false;
     if (active.current) setStartingFocus(false);
   }
 };
 const [mode,setMode]=useState("human"), [date,setDate]=useState(today()), [selected,setSelected]=useState(""), [reminders,setReminders]=useState(false), [clock,setClock]=useState(Date.now());
 const day = today(), next = dayAfter(day);
 // The day as the other apps know it (day/): today and tomorrow for the lists, and the form's own day when it is another one.
 const lookedAt = useLookedAt(), boardTasks = useBoardTasks(lookedAt);
 const near = useDayEvents(day, next, lookedAt), far = useDayEvents(date === day || date === next ? "" : date, date, lookedAt), events = [...near, ...far];
 // The start time follows the plan (the next hour with nothing on it) until the person picks one. A day that Schedule fills
 // to its end still gets a time, with the line under it that says what is there.
 const [pickedTime,setPickedTime]=useState<string | null>(null);
 const time = pickedTime ?? freeTime(hours, date, new Date(), { events }) ?? freeTime(hours, date, new Date()) ?? "09:00";
 const way = inTheWay({ date, time, hours, events }), wayOut = way ? freeTime(hours, date, new Date(), { events, from: time }) : null;
 const [planned,setPlanned]=useState("");
 useEffect(()=>{if(closeHourId) { setSelected(closeHourId.id); document.getElementById("close-activity")?.focus(); }},[closeHourId]);
 // No timer while the shell has this frame parked; showing it again reads the clock at once.
 useEffect(() => reminders ? mini.activeInterval(() => setClock(Date.now()), 30000, { immediate: true, resume: "always" }) : undefined, [reminders]);
 const ended = reminders && hours.some(h=>h.status==="planned" && typeof h.date==="string" && typeof h.startTime==="string" && clock >= new Date(`${h.date}T${h.startTime}:00`).getTime()+3600000);
 // One notice at a time: the Focus result when there is one, then where the last planned hour went when it is not in the list below, else the close-out reminder.
 const notice = focusMessage || planned || (ended ? "An hour has ended. When you’re ready, take a moment to close it out." : "");
 const todays = hours.filter(h=>h.date===day);
 // An hour handed over before the hours are read opens once they are; one already closed out does not open again.
 const closing = hours.find(h=>h.id===selected && h.status!=="completed");
 const plannedToday = todays.some(h=>h.status==="planned");
 const plan = async () => {
  if (!await act("hour.plan",{intention,category,workMode:mode,expectedOutput,date,startTime:time})) return;
  setPlanned(date === day ? "" : `Planned “${intention.trim()}” for ${dayInWords(date, day)} at ${time}.`);
  // Ready for the next one: the words go, and the time moves on by itself.
  setIntention(""); setExpected(""); setPickedTime(null); setDate(today());
  document.getElementById("intention")?.focus();
 };
 // The row goes or changes section: focus goes on to the next hour's own button, else to the form.
 const rowGone = () => focusSoon(()=>document.querySelector<HTMLElement>("[data-close-out]") ?? document.getElementById("intention"));
 const move = async (h: Row, to: string, at: string) => {
  const { updatedAt } = h;
  if (await act("hour.restore",{hour:{...h,date:to,startTime:at},expectedUpdatedAt:updatedAt},`Moved “${String(h.intention)}” to ${to === day ? "" : `${dayInWords(to, day)} at `}${at}`)) rowGone();
 };
 const remove = async (h: Row) => {
  if (!await act("hour.delete",{id:h.id},`Removed “${String(h.intention)}”`)) return;
  if (selected === h.id) setSelected("");
  rowGone();
 };
 /** What an open hour's menu offers. One brought in from an old backup has no change stamp to move it by, so it can only go. */
 const hourItems = (h: Row): MoreItem[] => {
  const now = new Date(), free = freeTime(hours, day, now, { events, except: h.id });
  const movable = typeof h.updatedAt === "string";
  const slot = freeTime(hours, next, now, { events, except: h.id });
  return [
   ...(movable && free && !(h.date === day && h.startTime === free) ? [{label:h.date === day ? `Move to ${free}` : `Move to today at ${free}`, onSelect:()=>void move(h, day, free)}] : []),
   ...(movable && slot && h.date !== next ? [{label:"Move to tomorrow", onSelect:()=>void move(h, next, slot)}] : []),
   {label:"Remove from plan", danger:true, onSelect:()=>void remove(h)},
  ];
 };
 return <><NowCard hours={hours}/>
  <section><h2>Plan an hour</h2>
   <IntentionChips hours={hours} intention={intention} onPick={p=>{setIntention(p.intention); if((categories as readonly string[]).includes(p.category)) setCategory(p.category); document.getElementById("intention")?.focus();}}/>
   <form onSubmit={e=>{e.preventDefault();void plan();}}>
    <IntentionField value={intention} onInput={words=>{setPlanned("");setIntention(words);}} tasks={boardTasks} today={day}/>
    <TimeField label="Start time" required value={time} onInput={setPickedTime}/>
    <InTheWay words={way} open={wayOut} onUse={setPickedTime}/>
    <MoreOptions hasValue={expectedOutput !== "" || category !== categories[0] || mode !== "human" || date !== day}>
     {label("Expected output",<input value={expectedOutput} onInput={e=>setExpected(e.currentTarget.value)}/>)}
     {label("Category",<select value={category} onChange={e=>setCategory(e.currentTarget.value)}>{categories.map(c=><option key={c}>{c}</option>)}</select>)}
     {label("Work mode",<select value={mode} onChange={e=>setMode(e.currentTarget.value)}><option value="human">Human</option><option value="agent">Agent</option><option value="oversight">Oversight</option></select>)}
     <DateField label="Date" required value={date} onInput={setDate}/>
    </MoreOptions>
    <button type="submit" class={closing ? undefined : "primary"}>Plan hour</button>
   </form></section>
  <section><h2>Timeline{todays.length > 0 && <span class="timeline-count" aria-label={`${todays.length} planned today`}>{todays.length}</span>}</h2>
   <TodaySoFar hours={hours}/>
   {(reminders || plannedToday) && <Checkbox checked={reminders} onChange={setReminders} label="Gentle close-out reminders"/>}
   <p role="status" class={notice ? undefined : "sr-only"}>{notice}</p>
   {todays.length === 0 && !dryMark?.ghost && <p class="quiet">Nothing planned for today yet.</p>}
   {withGhost(todays, dryMark).map(h=>h === GHOST ? (dryMark?.ghost && <DryGhost key="dry-ghost" ghost={dryMark.ghost}/>) : <article key={h.id} class={`cap-row${dryMark?.id === h.id ? " dry-mark" : ""}`}><div class="row-main">
    <strong><span class="time">{String(h.startTime)}</span> · {String(h.intention)}</strong>
    <p>{HOUR_WORDS[String(h.status)] ?? String(h.status)} · {String(h.category)}</p></div>
    {h.status!=="completed"&&<div class="row-acts"><button type="button" class="row-extra" aria-label={`Start Focus timer for ${String(h.intention)}`} disabled={startingFocus} onClick={() => void startFocus(h)}>Start Focus timer</button><button type="button" aria-label={`Close out ${String(h.intention)}`} data-close-out="" onClick={()=>setSelected(h.id)}>Close out</button><MoreMenu label={`More for ${String(h.intention)}`} items={hourItems(h)}/></div>}
   </article>)}</section>
  {closing&&<CloseOut key={selected} hour={closing} lookedAt={lookedAt} energy={energy} setEnergy={setEnergy} onCancel={()=>{setSelected("");rowGone();}}
   onSave={answers=>{void act("hour.close",{id:selected,...answers}).then(ok=>{if(ok) {setSelected("");rowGone();}});}}/>}
  <OtherDays hours={hours} today={day} onClose={h=>setSelected(h.id)} items={hourItems}/></>;
}
