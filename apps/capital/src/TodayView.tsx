import { Button } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import type { Act, ActAll } from "./actions";
import type { DryMark } from "./BarDryRun";
import { CloseOutForm } from "./CloseOutForm";
import type { Row } from "./core";
import { type Gap, nextStart, toTime } from "./dayTime";
import { focusSoon } from "./focusSoon";
import { LeftOpen } from "./LeftOpen";
import { PlanDayPanel } from "./PlanDayPanel";
import { type Pick, type PlanFields, PlanHourForm } from "./PlanHourForm";
import { type Editing, Timeline } from "./Timeline";
import { NowCard } from "./TodayGlance";
import { dayOf } from "./todayGlanceModel";
import { useNow } from "./useNow";
import "./today.css";

const AUTO: Pick = { date: null, time: null };

export function TodayView({ dryMark = null, closeHourId, hours, backlog = [], act, actAll, planDay = false, energy, setEnergy, ...fields }: PlanFields & {
  dryMark?: DryMark | null; closeHourId: { id: string } | null; hours: Row[]; backlog?: Row[];
  act: Act; actAll?: ActAll;
  /** Plan the day in one go (Labs) is on. */
  planDay?: boolean;
  energy: string; setEnergy: (value: string) => void;
}) {
  const now = useNow(), today = dayOf(now);
  const [selected, setSelected] = useState(""), [editing, setEditing] = useState<Editing | null>(null);
  const [pick, setPick] = useState<Pick>(AUTO), [after, setAfter] = useState<{ date: string; end: number } | null>(null);
  const [planning, setPlanning] = useState(false);
  useEffect(() => { if (closeHourId) setSelected(closeHourId.id); }, [closeHourId]);
  useEffect(() => { if (closeHourId) document.getElementById("close-activity")?.focus(); }, [closeHourId]);
  // One main button at a time: an hour being closed or changed has it before the plan form does.
  const quiet = selected !== "" || hours.some(h => h.id === editing?.id);
  const each: ActAll = actAll ?? (async (steps, done) => { let n = 0; for (const s of steps) { if (!await act(s.action, s.input, done)) break; n++; } return n; });
  const planAt = (gap: Gap) => {
    setPlanning(false);
    setPick({ date: null, time: toTime(gap.start) });
    requestAnimationFrame(() => document.getElementById("intention")?.focus());
  };
  return <>
    <NowCard hours={hours}/>
    <LeftOpen hours={hours} today={today} now={now} act={act} actAll={each}/>
    {planDay && planning
      ? <PlanDayPanel hours={hours} backlog={backlog} today={today} now={now} actAll={each} quiet={quiet}
          onClose={() => { setPlanning(false); focusSoon(() => document.querySelector<HTMLElement>("[data-plan-day] button")); }}/>
      : <PlanHourForm hours={hours} act={act} fields={fields} today={today} next={nextStart(hours, pick.date, now, after)} pick={pick} setPick={setPick} onPlanned={setAfter} quiet={quiet}>
          {planDay && <span data-plan-day=""><Button size="sm" onClick={() => setPlanning(true)}>Plan the day</Button></span>}
        </PlanHourForm>}
    <Timeline hours={hours} today={today} now={now} act={act} dryMark={dryMark} onCloseOut={setSelected} onDeleted={id => { if (id === selected) setSelected(""); }} onPlanAt={planAt} editing={editing} setEditing={setEditing} quiet={selected !== ""}/>
    {selected && <CloseOutForm key={selected} id={selected} hours={hours} act={act} energy={energy} setEnergy={setEnergy} onClosed={() => setSelected("")}/>}
  </>;
}
