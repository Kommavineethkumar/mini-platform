// The hours of one day or week, beside the calendar: each opens to what was written about it, and from there it can be put right.
import { Icon } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useRef, useState } from "preact/hooks";
import { CloseOut } from "../CloseOut";
import { type ActAll, categoryName, type Row } from "../core";
import { focusSoon } from "../focusSoon";
import { clockWord } from "../planTimes";
import { ProjectTag } from "../projects/parts";
import { isPast } from "../review/reviewModel";
import { colourOf } from "../usual/model";
import { shortTime, stepsWords } from "../work/workModel";
import { isClosed, nameOf, scoreOf } from "./monthsModel";

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** Five short marks, as many filled as the value. The words beside them say the same. */
export const Value = ({ score }: { score: number | null }) => score === null ? null
  : <span class="mo-value" role="img" aria-label={`Value ${score} of 5`} title={`Value ${score} of 5`}>{[1, 2, 3, 4, 5].map((n) => <i key={n} class={n <= score ? "is-on" : undefined}/>)}</span>;

export function HourList({ rows, now, actAll }: { rows: readonly Row[]; now: Date; actAll: ActAll }) {
  const [open, setOpen] = useState(""), [form, setForm] = useState(""), box = useRef<HTMLUListElement>(null);
  const back = (id: string) => { setForm(""); focusSoon(() => box.current?.querySelector<HTMLElement>(`[data-hour="${CSS.escape(id)}"]`)); };
  const save = async (h: Row, answers: object, next?: string) => {
    const more = next ? [{ action: "backlog.add", input: { title: next, category: h.category, energy: "Medium", minutes: 60, expectedOutput: "" } }] : [];
    if (await actAll([{ action: "hour.close", input: { id: h.id, ...answers } }, ...more], `${isClosed(h) ? "Changed" : "Closed"} “${nameOf(h)}”${next ? `. Added “${next}” to the backlog` : ""}`)) back(h.id);
  };
  // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
  return <ul ref={box} class="mo-hours" role="list">{rows.map((h) => {
    if (form === h.id) return <li key={h.id} class="mo-form"><CloseOut key={h.id} hour={h} lookedAt={0} energy="Medium" setEnergy={() => {}} onCancel={() => back(h.id)} onSave={(answers, next) => void save(h, answers, next)}/></li>;
    const closed = isClosed(h), shown = open === h.id, facts = factsOf(h);
    return <li key={h.id}>
      <button type="button" class="mo-hour" data-hour={h.id} aria-expanded={shown} onClick={() => setOpen(shown ? "" : h.id)}>
        <i class={`mo-dot${closed ? "" : " is-open"}`} data-cat={colourOf(h.category)} aria-hidden="true"/>
        <span class="mo-hour-main"><span class="mo-hour-name" dir="auto">{nameOf(h)}</span>
          <span class="mo-hour-sub">{clockWord(h.startTime)} · {categoryName(h.category) || "No category"}<ProjectTag row={h}/>{closed ? "" : isPast(h, now) ? " · Still open" : " · Planned"}</span></span>
        <Value score={closed ? scoreOf(h) : null}/>
        <Icon name={shown ? "up" : "down"} size={12}/>
      </button>
      {shown && <div class="mo-facts">
        {facts.length > 0 ? <dl>{facts.map(([name, value]) => <Fact key={name} name={name}>{value}</Fact>)}</dl> : <p class="quiet">{closed ? "Nothing more was written about it." : "It has not been closed out."}</p>}
        {(closed || isPast(h, now)) && typeof h.updatedAt === "string" && <button type="button" onClick={() => setForm(h.id)}>{closed ? "Change" : "Close out"}</button>}
      </div>}
    </li>;
  })}</ul>;
}
const Fact = ({ name, children }: { name: string; children: ComponentChildren }) => <div><dt>{name}</dt><dd dir="auto">{children}</dd></div>;
function factsOf(h: Row): [string, string][] {
  const did = text(h.actualActivity), cut = typeof h.interruptions === "number" && h.interruptions > 0 ? h.interruptions : 0;
  return ([
    ["What happened", did === text(h.intention) ? "" : did], [isClosed(h) ? "Output" : "To have at the end", text(isClosed(h) ? h.output : h.expectedOutput)],
    ["Time spent", typeof h.spentMinutes === "number" && h.spentMinutes > 0 ? shortTime(h.spentMinutes) : ""], ["Steps", stepsWords(h.steps)],
    ["Focus", typeof h.focus === "number" ? `${h.focus} of 5` : ""], ["Interruptions", cut ? String(cut) : ""], ["Notes", text(h.notes)], ["Follow-up", text(h.followUp)],
  ] as [string, string][]).filter(([, v]) => v);
}
