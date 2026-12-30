// A usual day as a form: its name and its hours, each with a start, words and what it is for. The rarer fields of an hour open under it.
import { AskLeave, IconButton, TimeField, useListMotion, useUnsaved } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { type Act, categories, categoryName, USUAL_CATEGORY } from "../core";
import { focusSoon } from "../focusSoon";
import { dayWords, HOURS_MOST, NAME_MAX, nextStart, OUTPUT_MAX, overlapping, sameName, type UsualDay, type UsualHour, usualHours, WORDS_MAX } from "./model";
import { ProjectSelect } from "../projects/parts";
import { DayShape } from "./parts";

const MODES = [["human", "Me"], ["agent", "Agent"], ["oversight", "Agent, and I check it"]] as const;
let made = 0;
const line = (startTime: string): UsualHour => ({ id: `n${Date.now().toString(36)}${made++}`, startTime, intention: "", category: USUAL_CATEGORY, workMode: "human", expectedOutput: "" });
const written = (name: string, rows: readonly UsualHour[]) => JSON.stringify([name.trim(), rows.filter((r) => r.intention.trim()).map((r) => [r.startTime, r.intention.trim(), r.category, r.workMode, r.expectedOutput.trim(), r.projectId ?? ""])]);

export function UsualDayEdit({ day, hours, name: given = "", days, act, onDone, onCancel }: { /** The one that is changed; none for a new one. */ day?: UsualDay; /** What a new one starts from. */ hours?: UsualHour[]; name?: string; days: readonly UsualDay[]; act: Act; onDone: () => void; onCancel: () => void }) {
  const free = (n: string) => (days.some((d) => sameName(d.name, n)) ? "" : n);
  const [name, setName] = useState(day?.name ?? free(given)), [rows, setRows] = useState<UsualHour[]>(() => day?.hours ?? (hours?.length ? hours : [line("09:00")]));
  const [opened, setOpened] = useState(""), [asking, setAsking] = useState(false), [tried, setTried] = useState(false), [busy, setBusy] = useState(false);
  const [first] = useState(() => written(name, rows)), [was] = useState({ name, rows }), list = useRef<HTMLOListElement>(null), box = useRef<HTMLInputElement>(null);
  const changed = written(name, rows) !== first, kept = usualHours(rows), over = overlapping(kept);
  useUnsaved(changed);
  useListMotion(list, rows.map((r) => r.id), { layout: opened });
  useEffect(() => { box.current?.focus(); if (!day) box.current?.select(); }, []);
  const taken = days.some((d) => d.id !== day?.id && sameName(d.name, name));
  const wrong = !name.trim() ? "Give it a name." : taken ? "Another usual day has this name." : !kept.length ? "Write what at least one hour is for." : rows.some((r) => r.intention.trim() && !r.startTime) ? "Give each hour a start time." : "";
  const change = (id: string, part: Partial<UsualHour>) => setRows(rows.map((r) => (r.id === id ? { ...r, ...part } : r)));
  const input = (id: string) => list.current?.querySelector<HTMLElement>(`[data-line="${CSS.escape(id)}"] .ud-what`);
  const add = () => { const next = line(nextStart(rows)); setRows([...rows, next]); requestAnimationFrame(() => input(next.id)?.focus()); };
  const drop = (id: string, at: number) => { const left = rows.filter((r) => r.id !== id); setRows(left); focusSoon(() => (left.length ? input(left[Math.min(at, left.length - 1)]?.id ?? "") : list.current?.parentElement?.querySelector<HTMLElement>(".ud-add"))); };
  const leave = () => (changed ? setAsking(true) : onCancel());
  /** Only what was changed goes along for one that is there, so its hours stay as another window left them when only its name is new. */
  const save = async () => {
    setTried(true);
    if (wrong || busy) return;
    if (day && !changed) { onDone(); return; }
    setBusy(true);
    const words = name.trim();
    if (await act("usualday.save", { ...(day ? { id: day.id } : {}), ...(!day || words !== was.name ? { name: words } : {}), ...(!day || written("", rows) !== written("", was.rows) ? { hours: kept } : {}) }, `${day ? "Saved" : "Kept"} “${words}”`)) onDone(); else setBusy(false);
  };
  return <section class="ud-edit"><form noValidate onSubmit={(e) => { e.preventDefault(); void save(); }} onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented && !asking) { e.preventDefault(); leave(); } }}>
    <label class="ud-name">Name<input ref={box} value={name} maxLength={NAME_MAX} placeholder="Workday" aria-invalid={tried && (!name.trim() || taken)} onInput={(e) => setName(e.currentTarget.value)}/></label>
    <div class="ud-live"><DayShape hours={kept}/><p class="ud-sum">{dayWords(kept)}</p></div>
    <ol ref={list} aria-label="Hours of this day">{rows.map((r, at) => <li key={r.id} data-line={r.id} data-flip-key={r.id}>
      <TimeField ariaLabel={`Start of hour ${at + 1}`} value={r.startTime} onInput={(startTime) => change(r.id, { startTime })}/>
      <input class="ud-what" value={r.intention} maxLength={WORDS_MAX} placeholder="What is this hour for?" aria-label={`What hour ${at + 1} is for`} onInput={(e) => change(r.id, { intention: e.currentTarget.value })}/>
      <select value={r.category} aria-label={`Category of hour ${at + 1}`} onChange={(e) => change(r.id, { category: e.currentTarget.value })}>{categories.map((c) => <option key={c} value={c}>{categoryName(c)}</option>)}</select>
      <span class="ud-line-acts"><IconButton icon={opened === r.id ? "up" : "down"} size={13} label={`More about hour ${at + 1}`} expanded={opened === r.id} onClick={() => setOpened(opened === r.id ? "" : r.id)}/>
        <IconButton icon="x" size={13} label={`Take out ${r.intention.trim() || `hour ${at + 1}`}`} onClick={() => drop(r.id, at)}/></span>
      {opened === r.id && <div class="ud-line-more">
        <label>What will be done by the end?<input value={r.expectedOutput} maxLength={OUTPUT_MAX} onInput={(e) => change(r.id, { expectedOutput: e.currentTarget.value })}/></label>
        <label>Who does it?<select value={r.workMode} onChange={(e) => change(r.id, { workMode: e.currentTarget.value })}>{MODES.map(([v, w]) => <option key={v} value={v}>{w}</option>)}</select></label>
        <ProjectSelect value={r.projectId ?? ""} onChange={(projectId) => change(r.id, { projectId })}/>
      </div>}
      {over.has(r.id) && <p class="ud-note">Another hour of this day is at the same time.</p>}
    </li>)}</ol>
    {rows.length < HOURS_MOST ? <button type="button" class="ud-add free-gap" onClick={add}><span>Add an hour</span></button> : <p class="quiet">A usual day has room for {HOURS_MOST} hours.</p>}
    <div class="ud-foot">
      <p role="alert" class="ud-wrong">{tried && wrong}</p>
      {asking ? <AskLeave question="Leave without saving?" stay="Keep editing" leave="Leave" onStay={() => setAsking(false)} onLeave={onCancel}/> : <>
        <button type="button" onClick={leave}>Cancel</button><button type="submit" class="primary" disabled={busy}>{day ? "Save" : "Keep this day"}</button></>}
    </div>
  </form></section>;
}
