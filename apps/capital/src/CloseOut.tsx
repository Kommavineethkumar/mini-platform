import { useEffect, useRef, useState } from "preact/hooks";
import { Checkbox } from "@mini/kit";
import type { Row } from "./core";
import { withSuggestion } from "./day/closing";
import { HourKnown } from "./day/HourKnown";
import { useHourSuggestion } from "./day/useDay";
import { MoreOptions } from "./MoreOptions";
import { useFilledIn } from "./motion";
import { OneToFive } from "./OneToFive";
import { useSpent } from "./work/useWork";
import { fromSteps, stepsWords } from "./work/workModel";

const text = (v: unknown) => (typeof v === "string" ? v : "");
const num = (v: unknown, or: number) => (typeof v === "number" ? v : or);

/** What was written for an hour and is not saved yet, as the form holds it. */
export interface CloseDraft { activity: string; output: string; score: number; focus: number; interruptions: number; notes: string; followUp: string; keep: boolean; energy: string; /** Minutes really spent, where they are known. */ spent: string;
  /** What the form held before the person wrote in it. What they left as it was follows the hour, which may have changed since. */ start: CloseStart }
type CloseStart = Omit<CloseDraft, "energy" | "start">;
/** The start of the form for now, with what the person changed in it earlier. */
const withDraft = (start: CloseStart, draft?: CloseDraft): CloseStart =>
  draft ? { ...start, ...Object.fromEntries((Object.keys(start) as (keyof CloseStart)[]).filter(k => draft[k] !== draft.start[k]).map(k => [k, draft[k]])) } : start;
/** The unsaved close-outs by hour, and the one that was open. App keeps it, so a look at another section or hour loses no words. In memory only. */
export interface CloseDrafts { open: { id: string; again: string } | null; byHour: Map<string, CloseDraft> }
export const noDrafts = (): CloseDrafts => ({ open: null, byHour: new Map() });

/** The close-out of one hour. Shown with the hour's id as its key, so each hour starts from its own plan and never from what was
 *  written for the last one. What the day recorded about the hour is offered under "What happened" and put there, after the
 *  person's own words, only by "Use this". An hour that is closed already starts from what was written then, to put it right. */
export function CloseOut({ hour, lookedAt, energy: last, setEnergy: setLast, draft, onDraft, onSave, onCancel, onLeave = onCancel }: {
  hour: Row;
  /** What was written here before and never saved. */ draft?: CloseDraft | undefined;
  /** Told what is written, or null while nothing differs from how the form starts. */ onDraft?: (draft: CloseDraft | null) => void;
  /** When Today last looked at the other apps (day/useDay.ts). */
  lookedAt: number;
  /** What was picked for the last hour. A closed one shows its own. */ energy: string; setEnergy: (value: string) => void;
  /** `next` is the follow-up, when it goes on the backlog too. */
  onSave: (answers: object, next?: string) => void;
  onCancel: () => void;
  /** Escape: the form goes, and what is written stays for the next time it is opened. */ onLeave?: () => void;
}) {
  const again = hour.status === "completed";
  // What was ticked off while it was worked on, and the time Focus counted, are where the form starts.
  const timed = useSpent(hour.id, ""), worked = fromSteps(hour);
  const start: CloseStart = {
    activity: again && text(hour.actualActivity) || text(hour.intention), output: again ? text(hour.output) : worked.output,
    score: num(hour.score, 3), focus: num(hour.focus, 3), interruptions: num(hour.interruptions, 0), notes: text(hour.notes), followUp: text(hour.followUp) || (again ? "" : worked.followUp), keep: false,
    spent: typeof hour.spentMinutes === "number" ? String(hour.spentMinutes) : timed ? String(timed.minutes) : "",
  };
  // The hour can be read again while the form is open: what was written here is told from the hour as it was opened.
  const [asOpened] = useState({ start, hour }), [from] = useState(withDraft(start, draft)), [own, setOwn] = useState(draft?.energy ?? (text(hour.energy) || "Medium"));
  const energy = again ? own : last, setEnergy = again ? setOwn : setLast;
  const [activity, setActivity] = useState(from.activity), [output, setOutput] = useState(from.output);
  const [score, setScore] = useState(from.score), [focus, setFocus] = useState(from.focus), [interruptions, setInterruptions] = useState(from.interruptions);
  const [notes, setNotes] = useState(from.notes), [followUp, setFollowUp] = useState(from.followUp), [keep, setKeep] = useState(from.keep);
  const [ownSpent, setSpent] = useState<string | null>(draft && draft.spent !== draft.start.spent ? draft.spent : null), spent = ownSpent ?? start.spent;
  const written = { spent, activity, output, score, focus, interruptions, notes, followUp, keep };
  const base: CloseStart = { ...asOpened.start, spent: start.spent };
  const changed = (Object.keys(base) as (keyof CloseStart)[]).some(k => written[k] !== base[k]) || (again && own !== (text(hour.energy) || "Medium"));
  useEffect(() => { onDraft?.(changed ? { ...written, energy, start: base } : null); }, [changed, energy, ...Object.values(written)]);
  // What was planned is most often what was done: it is filled in, with the cursor after it. It is not selected: the shell shows
  // its card for selected text, which would cover the form.
  useEffect(() => { const el = document.getElementById("close-activity"); if (el instanceof HTMLInputElement) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }, []);
  const suggestion = useHourSuggestion(hour, lookedAt), steps = stepsWords(hour.steps, !again), known = activity.includes(suggestion) ? "" : suggestion;
  const filledIn = useFilledIn();
  const useKnown = () => { setActivity(withSuggestion(activity, known)); filledIn("#close-activity"); document.getElementById("close-activity")?.focus(); };
  // The whole form in sight when it opens and when its suggestion comes, not only the field that has focus.
  const form = useRef<HTMLElement>(null), offered = known !== "";
  useEffect(() => { if (form.current?.contains(document.activeElement)) form.current.scrollIntoView?.({ block: "nearest" }); }, [offered]);
  const name = text(hour.intention) || "this hour";
  /** Words that are as the hour had them are not sent, so the ones another window or the Agent wrote meanwhile stay. */
  const words = Object.fromEntries(Object.entries({ output, notes, followUp }).filter(([k, v]) => v !== text(asOpened.hour[k])));
  return <section ref={form} data-flip-key={`close/${text(hour.id)}`}><h2>{again ? "Change this hour" : "Close out"}</h2>
    <form class="close-form" aria-label={`${again ? "Change" : "Close out"} ${name}`} onSubmit={e => { e.preventDefault(); onSave({ actualActivity: activity, score, focus, energy, interruptions, ...words, ...(/^\d{1,4}$/.test(spent) ? { spentMinutes: Number(spent) } : {}) }, keep && followUp.trim() ? followUp.trim() : undefined); }}
      onKeyDown={e => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); onLeave(); } }}>
      <label class="close-activity">What happened<input id="close-activity" required value={activity} onInput={e => setActivity(e.currentTarget.value)}/></label>
      <HourKnown words={known} onUse={useKnown}/>
      <label>Output<input value={output} onInput={e => setOutput(e.currentTarget.value)}/></label>
      <div class="close-rate"><span>Value<span class="quiet"> · 1 low, 5 high</span></span><OneToFive label="Value, 1 low to 5 high" value={score} onChange={setScore}/></div>
      <div class="close-rate"><span>Focus<span class="quiet"> · 1 low, 5 high</span></span><OneToFive label="Focus, 1 low to 5 high" value={focus} onChange={setFocus}/></div>
      {(start.spent !== "" || spent !== "") && <label>Time spent (minutes)<input type="number" min="0" max="1440" value={spent} onInput={e => setSpent(e.currentTarget.value)}/></label>}
      {steps && <p class="close-steps quiet" dir="auto">{steps}</p>}
      <MoreOptions hasValue={energy !== "Medium" || interruptions > 0 || notes !== "" || followUp !== ""}>
        <label>Energy<select value={energy} onChange={e => setEnergy(e.currentTarget.value)}>{["Low", "Medium", "High"].map(x => <option key={x}>{x}</option>)}</select></label>
        <label>Interruptions<input type="number" min="0" value={interruptions} onInput={e => setInterruptions(Number(e.currentTarget.value))}/></label>
        <label>Follow-up<input value={followUp} onInput={e => setFollowUp(e.currentTarget.value)}/></label>
        {followUp.trim() !== "" && <Checkbox checked={keep} onChange={setKeep} label="Put the follow-up on the backlog"/>}
        <label class="wide">Notes<textarea value={notes} onInput={e => setNotes(e.currentTarget.value)}/></label>
      </MoreOptions>
      <div class="form-acts"><button type="submit" class="primary">{again ? "Save changes" : "Save close-out"}</button><button type="button" onClick={onCancel}>Cancel</button></div>
    </form></section>;
}
