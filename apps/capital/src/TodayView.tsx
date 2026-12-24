import { mini } from "@mini/sdk";
import { useState, useEffect, useLayoutEffect, useRef } from "preact/hooks";
import { Checkbox, DateField, TimeField, formatShortcut } from "@mini/kit";
import { type Act, categories, type Row } from "./core";
import { DryGhost, type DryMark } from "./BarDryRun";
import { CloseOut } from "./CloseOut";
import { focusSoon } from "./focusSoon";
import { MoreMenu, type MoreItem } from "./MoreMenu";
import { MoreOptions } from "./MoreOptions";
import { OtherDays } from "./OtherDays";
import { clockWord, dayAfter, dayInWords, freeTime, lastPlan } from "./planTimes";
import { IntentionChips, NowCard, TodaySoFar, useMinute } from "./TodayGlance";
import { nowIndex } from "./todayGlanceModel";
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`; };
/** Where the dry run's ghost hour sits among today's hours, which come in time order. */
const GHOST: Row = { id: "" };
function withGhost(rows: Row[], mark: DryMark | null): Row[] {
 const time = mark?.ghost?.time;
 if (!time) return rows;
 const at = rows.findIndex(r => String(r.startTime ?? "") > time);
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
 // The start time follows the plan (the next hour with nothing on it) until the person picks one.
 const [pickedTime,setPickedTime]=useState<string | null>(null);
 const time = pickedTime ?? freeTime(hours, date, new Date()) ?? "09:00";
 const [planned,setPlanned]=useState("");
 useEffect(()=>{if(closeHourId) { setSelected(closeHourId.id); document.getElementById("close-activity")?.focus(); }},[closeHourId]);
 // No timer while the shell has this frame parked; showing it again reads the clock at once.
 useEffect(() => reminders ? mini.activeInterval(() => setClock(Date.now()), 30000, { immediate: true, resume: "always" }) : undefined, [reminders]);
 const ended = reminders && hours.some(h=>h.status==="planned" && typeof h.date==="string" && typeof h.startTime==="string" && clock >= new Date(`${h.date}T${h.startTime}:00`).getTime()+3600000);
 // One notice at a time: the Focus result when there is one, then where the last planned hour went when it is not in the list below, else the close-out reminder.
 const notice = focusMessage || planned || (ended ? "An hour has ended. When you’re ready, take a moment to close it out." : "");
 const day = today(), todays = hours.filter(h=>h.date===day).sort((a,b)=>String(a.startTime ?? "").localeCompare(String(b.startTime ?? "")));
 // The first hour still to come: a line with the time stands over it once earlier ones are behind.
 const now = useMinute(), next = todays[nowIndex(todays, now) ?? -1];
 const plannedToday = todays.some(h=>h.status==="planned");
 const plan = async () => {
  if (!await act("hour.plan",{intention,category,workMode:mode,expectedOutput,date,startTime:time})) return;
  setPlanned(date === day ? "" : `Planned “${intention.trim()}” for ${dayInWords(date, day)} at ${clockWord(time)}.`);
  // Ready for the next one: the words go, and the time moves on by itself.
  setIntention(""); setExpected(""); setPickedTime(null); setDate(today());
  document.getElementById("intention")?.focus();
 };
 // A day with nothing on it yet can start from the last one's plan.
 const last = todays.length === 0 ? lastPlan(hours, new Date(now)) : null;
 const [bringing,setBringing]=useState(false);
 const bring = async () => {
  if (!last || bringing) return;
  setBringing(true);
  let done = 0;
  for (const h of last.hours) {
   if (!await act("hour.plan",{intention:h.intention,category:h.category,workMode:h.workMode,expectedOutput:h.expectedOutput ?? "",date:day,startTime:h.startTime})) break;
   done++;
  }
  setBringing(false);
  if (done) { setPlanned(`Planned ${done} ${done === 1 ? "hour" : "hours"}, the same as ${dayInWords(last.date, day)}.`); rowGone(); }
 };
 // The row goes or changes section: focus goes on to the next hour's own button, else to the form.
 const rowGone = () => focusSoon(()=>document.querySelector<HTMLElement>("[data-close-out]") ?? document.getElementById("intention"));
 const move = async (h: Row, to: string, at: string) => {
  const { updatedAt } = h;
  if (await act("hour.restore",{hour:{...h,date:to,startTime:at},expectedUpdatedAt:updatedAt},`Moved “${String(h.intention)}” to ${to === day ? "" : `${dayInWords(to, day)} at `}${clockWord(at)}`)) rowGone();
 };
 const remove = async (h: Row) => {
  if (!await act("hour.delete",{id:h.id},`Removed “${String(h.intention)}”`)) return;
  if (selected === h.id) setSelected("");
  rowGone();
 };
 /** What an open hour's menu offers. One brought in from an old backup has no change stamp to move it by, so it can only go. */
 const hourItems = (h: Row): MoreItem[] => {
  const now = new Date(), free = freeTime(hours, day, now, h.id), next = dayAfter(day);
  const movable = typeof h.updatedAt === "string";
  const slot = freeTime(hours, next, now, h.id);
  return [
   ...(movable && free && !(h.date === day && h.startTime === free) ? [{label:h.date === day ? `Move to ${clockWord(free)}` : `Move to today at ${clockWord(free)}`, onSelect:()=>void move(h, day, free)}] : []),
   ...(movable && slot && h.date !== next ? [{label:"Move to tomorrow", onSelect:()=>void move(h, next, slot)}] : []),
   {label:"Remove from plan", danger:true, onSelect:()=>void remove(h)},
  ];
 };
 return <><NowCard hours={hours} onClose={h=>setSelected(h.id)}/>
  <section><h2>Plan an hour</h2>
   <IntentionChips hours={hours} intention={intention} onPick={p=>{setIntention(p.intention); if((categories as readonly string[]).includes(p.category)) setCategory(p.category); document.getElementById("intention")?.focus();}}/>
   <form class="plan-form" onSubmit={e=>{e.preventDefault();void plan();}}>
    {label("Intention",<input id="intention" title={`Shortcut: ${formatShortcut("Mod+Shift+K")}`} aria-keyshortcuts="Control+Shift+K Meta+Shift+K" required value={intention} onInput={e=>{setPlanned("");setIntention(e.currentTarget.value);}}/>)}
    <TimeField label="Start time" required value={time} onInput={setPickedTime}/>
    <MoreOptions hasValue={expectedOutput !== "" || category !== categories[0] || mode !== "human" || date !== day}>
     {label("Expected output",<input value={expectedOutput} onInput={e=>setExpected(e.currentTarget.value)}/>)}
     {label("Category",<select value={category} onChange={e=>setCategory(e.currentTarget.value)}>{categories.map(c=><option key={c}>{c}</option>)}</select>)}
     {label("Work mode",<select value={mode} onChange={e=>setMode(e.currentTarget.value)}><option value="human">Human</option><option value="agent">Agent</option><option value="oversight">Oversight</option></select>)}
     <DateField label="Date" required value={date} onInput={setDate}/>
    </MoreOptions>
    <button type="submit" class={selected ? undefined : "primary"}>Plan hour</button>
   </form></section>
  <section><h2>Timeline{todays.length > 0 && <span class="timeline-count" aria-label={`${todays.length} planned today`}>{todays.length}</span>}</h2>
   <TodaySoFar hours={hours}/>
   {(reminders || plannedToday) && <Checkbox checked={reminders} onChange={setReminders} label="Gentle close-out reminders"/>}
   <p role="status" class={notice ? undefined : "sr-only"}>{notice}</p>
   {todays.length === 0 && !dryMark?.ghost && <p class="quiet">Nothing planned for today yet.</p>}
   {last && !dryMark?.ghost && <button type="button" disabled={bringing} title={last.hours.map(h=>`${clockWord(h.startTime)} ${String(h.intention)}`).join("\n")} onClick={()=>void bring()}>{bringing ? "Planning…" : `Use the plan from ${dayInWords(last.date, day)} (${last.hours.length} ${last.hours.length === 1 ? "hour" : "hours"})`}</button>}
   {withGhost(todays, dryMark).flatMap(h=>h === GHOST ? (dryMark?.ghost && <DryGhost key="dry-ghost" ghost={dryMark.ghost}/>) : [h === next && <p key="now" class="now-line"><span>Now, {new Date(now).toLocaleTimeString(undefined,{hour:"numeric",minute:"2-digit"})}</span></p>, <article key={h.id} class={`cap-row${h.status==="completed" ? " is-done" : ""}${dryMark?.id === h.id ? " dry-mark" : ""}`}><div class="row-main">
    <strong><span class="time">{clockWord(h.startTime)}</span> · {String(h.intention)}</strong>
    <p>{HOUR_WORDS[String(h.status)] ?? String(h.status)} · {String(h.category)}{h.status==="completed" && typeof h.score==="number" && typeof h.focus==="number" ? ` · Value ${h.score} of 5, focus ${h.focus} of 5` : ""}</p></div>
    {h.status!=="completed"&&<div class="row-acts"><button type="button" class="row-extra" aria-label={`Start Focus timer for ${String(h.intention)}`} disabled={startingFocus} onClick={() => void startFocus(h)}>Start Focus timer</button><button type="button" aria-label={`Close out ${String(h.intention)}`} data-close-out="" onClick={()=>setSelected(h.id)}>Close out</button><MoreMenu label={`More for ${String(h.intention)}`} items={hourItems(h)}/></div>}
   </article>])}</section>
  {selected&&<CloseOut key={selected} hour={hours.find(h=>h.id===selected)} energy={energy} setEnergy={setEnergy} onCancel={()=>{setSelected("");rowGone();}}
   onSave={(answers,next)=>{void act("hour.close",{id:selected,...answers}).then(async ok=>{if(!ok) return; setSelected("");rowGone(); if(next) await act("backlog.add",{title:next,category,energy,minutes:60,expectedOutput:""},`Added “${next}” to the backlog`);});}}/>}
  <OtherDays hours={hours} today={day} onClose={h=>setSelected(h.id)} items={hourItems}/></>;
}
