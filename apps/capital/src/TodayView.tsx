import { mini } from "@mini/sdk";
import { useState, useEffect, useLayoutEffect, useRef } from "preact/hooks";
import { Checkbox, DateField, TimeField } from "@mini/kit";
import { categories, type Row } from "./core";
import { DryGhost, type DryMark } from "./BarDryRun";
import { withSuggestion } from "./day/closing";
import { HourKnown, InTheWay } from "./day/HourKnown";
import { IntentionField } from "./day/IntentionField";
import { inTheWay, nextOpenHour } from "./day/planning";
import { useBoardTasks, useDayEvents, useHourSuggestion, useLookedAt } from "./day/useDay";
import { focusSoon } from "./focusSoon";
import { MoreOptions } from "./MoreOptions";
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
export function TodayView({dryMark = null, closeHourId, hours, act, intention, setIntention, expectedOutput, setExpected, category, setCategory, energy, setEnergy}: {dryMark?: DryMark | null; closeHourId: {id:string} | null; hours: Row[]; act: (action: string, input: object) => Promise<boolean>; intention: string; setIntention: (value: string) => void; expectedOutput: string; setExpected: (value: string) => void; category: string; setCategory: (value: string) => void; energy: string; setEnergy: (value: string) => void}) {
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
 const [mode,setMode]=useState("human"), [date,setDate]=useState(today()), [chosenTime,setTime]=useState<string|null>(null), [selected,setSelected]=useState(""), [activity,setActivity]=useState(""), [output,setOutput]=useState(""), [score,setScore]=useState(3), [focus,setFocus]=useState(3), [interruptions,setInterruptions]=useState(0), [notes,setNotes]=useState(""), [followUp,setFollowUp]=useState(""), [reminders,setReminders]=useState(false), [clock,setClock]=useState(Date.now());
 useEffect(()=>{if(closeHourId) { setSelected(closeHourId.id); document.getElementById("close-activity")?.focus(); }},[closeHourId]);
 useEffect(()=>{if(selected) document.getElementById("close-activity")?.focus();},[selected]);
 // No timer while the shell has this frame parked; showing it again reads the clock at once.
 useEffect(() => reminders ? mini.activeInterval(() => setClock(Date.now()), 30000, { immediate: true, resume: "always" }) : undefined, [reminders]);
 const ended = reminders && hours.some(h=>h.status==="planned" && typeof h.date==="string" && typeof h.startTime==="string" && clock >= new Date(`${h.date}T${h.startTime}:00`).getTime()+3600000);
 // One notice at a time: the Focus result when there is one, else the close-out reminder.
 const notice = focusMessage || (ended ? "An hour has ended. When you’re ready, take a moment to close it out." : "");
 const plannedToday = hours.some(h=>h.date===today() && h.status==="planned");
 const closingHour = hours.find(h=>h.id===selected);
 const closing = String(closingHour?.intention ?? "this hour");
 // The day in view (day/): the start time is the next open hour until the person sets one, and a chosen time that is taken says by what.
 const [lookedAt, lookAgain] = useLookedAt(), events = useDayEvents(date, lookedAt), boardTasks = useBoardTasks(lookedAt);
 const openFrom = (from?: string) => nextOpenHour({date, today: today(), now: lookedAt, hours, events, from});
 const time = chosenTime ?? openFrom(), way = inTheWay({date, time, hours, events}), wayOut = way ? openFrom(time) : "";
 // What the day recorded about the hour being closed: offered, and only ever put after the person's own words.
 const suggestion = useHourSuggestion(closingHour, lookedAt), known = activity.includes(suggestion) ? "" : suggestion;
 const taken = useRef("");
 const useKnown = () => { const words = withSuggestion(activity, known); if (!activity.trim()) taken.current = words; setActivity(words); document.getElementById("close-activity")?.focus(); };
 // Another hour: words that were only the last hour's suggestion do not go with it.
 useEffect(()=>{ setActivity(words=>words !== "" && words === taken.current ? "" : words); taken.current = ""; },[selected]);
 // The whole close-out in sight when it opens and when its suggestion comes, not only the field that has focus.
 const closeForm = useRef<HTMLElement>(null), offered = known !== "";
 useEffect(()=>{ const form = closeForm.current; if(form?.contains(document.activeElement)) form.scrollIntoView?.({block: "nearest"}); },[selected, closeHourId, offered]);
 const closed = () => { setSelected(""); setActivity(""); setOutput(""); setScore(3); setFocus(3); setInterruptions(0); setNotes(""); setFollowUp(""); };
 return <><NowCard hours={hours}/><section onFocusCapture={lookAgain}><h2>Plan an hour</h2><IntentionChips hours={hours} intention={intention} onPick={p=>{setIntention(p.intention); if((categories as readonly string[]).includes(p.category)) setCategory(p.category); document.getElementById("intention")?.focus();}}/><form onSubmit={e=>{e.preventDefault();void act("hour.plan",{intention,category,workMode:mode,expectedOutput,date,startTime:time}).then(ok=>{if(ok) setTime(null);});}}><IntentionField value={intention} onInput={setIntention} tasks={boardTasks} today={today()}/>{<TimeField label="Start time" required value={time} onInput={setTime}/>}<InTheWay words={way} open={wayOut} onUse={wayOut === time ? undefined : ()=>setTime(wayOut)}/><MoreOptions hasValue={expectedOutput !== "" || category !== categories[0] || mode !== "human" || date !== today()}>{label("Expected output",<input value={expectedOutput} onInput={e=>setExpected(e.currentTarget.value)}/>)}{label("Category",<select value={category} onChange={e=>setCategory(e.currentTarget.value)}>{categories.map(c=><option key={c}>{c}</option>)}</select>)}{label("Work mode",<select value={mode} onChange={e=>setMode(e.currentTarget.value)}><option value="human">Human</option><option value="agent">Agent</option><option value="oversight">Oversight</option></select>)}{<DateField label="Date" required value={date} onInput={setDate}/>}</MoreOptions><button type="submit" class={selected ? undefined : "primary"}>Plan hour</button></form></section><section><h2>Timeline{hours.some(h=>h.date===today()) && <span class="timeline-count" aria-label={`${hours.filter(h=>h.date===today()).length} planned today`}>{hours.filter(h=>h.date===today()).length}</span>}</h2><TodaySoFar hours={hours}/>{(reminders || plannedToday) && <Checkbox checked={reminders} onChange={setReminders} label="Gentle close-out reminders"/>}<p role="status" class={notice ? undefined : "sr-only"}>{notice}</p>{!hours.some(h=>h.date===today()) && !dryMark?.ghost && <p class="quiet">Nothing planned for today yet.</p>}{withGhost(hours.filter(h=>h.date===today()), dryMark).map(h=>h === GHOST ? (dryMark?.ghost && <DryGhost key="dry-ghost" ghost={dryMark.ghost}/>) : <article key={h.id} class={dryMark?.id === h.id ? "dry-mark" : undefined}><strong><span class="time">{String(h.startTime)}</span> · {String(h.intention)}</strong><p>{HOUR_WORDS[String(h.status)] ?? String(h.status)} · {String(h.category)}</p>{h.status!=="completed"&&<><button type="button" aria-label={`Close out ${String(h.intention)}`} data-close-out="" onClick={()=>setSelected(h.id)}>Close out</button> <button type="button" class="row-extra" aria-label={`Start Focus timer for ${String(h.intention)}`} disabled={startingFocus} onClick={() => void startFocus(h)}>Start Focus timer</button></>}</article>)}</section>{selected&&<section ref={closeForm}><h2>Close out</h2>{closingHour && <p class="close-what quiet"><span class="time">{String(closingHour.startTime ?? "")}</span> · {closing}</p>}<form aria-label={`Close out ${closing}`} onSubmit={e=>{e.preventDefault();void act("hour.close",{id:selected,actualActivity:activity,output,score,focus,energy,interruptions,notes,followUp}).then(ok=>{if(ok) {closed();focusSoon(()=>document.querySelector<HTMLElement>("[data-close-out]") ?? document.getElementById("intention"));}});}}><label class="close-activity">Actual activity<input id="close-activity" required value={activity} onInput={e=>setActivity(e.currentTarget.value)}/></label><HourKnown words={known} onUse={useKnown}/>{label("Output",<input value={output} onInput={e=>setOutput(e.currentTarget.value)}/>)}{label("Value (1–5)",<input type="number" min="1" max="5" value={score} onInput={e=>setScore(Number(e.currentTarget.value))}/>)}{label("Focus (1–5)",<input type="number" min="1" max="5" value={focus} onInput={e=>setFocus(Number(e.currentTarget.value))}/>)}<MoreOptions hasValue={energy !== "Medium" || interruptions > 0 || notes !== "" || followUp !== ""}>{label("Energy",<select value={energy} onChange={e=>setEnergy(e.currentTarget.value)}>{["Low","Medium","High"].map(x=><option key={x}>{x}</option>)}</select>)}{label("Interruptions",<input type="number" min="0" value={interruptions} onInput={e=>setInterruptions(Number(e.currentTarget.value))}/>)}{label("Notes",<textarea value={notes} onInput={e=>setNotes(e.currentTarget.value)}/>)}{label("Follow-up",<input value={followUp} onInput={e=>setFollowUp(e.currentTarget.value)}/>)}</MoreOptions><button type="submit" class="primary">Save close-out</button></form></section>}</>;
}
