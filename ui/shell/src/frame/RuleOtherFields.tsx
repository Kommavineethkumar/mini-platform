// The part of a rule's form in which one app made in Builder reacts to another (RulesDialog.tsx): which record of the other app goes with the
// one that starts the rule, and what happens to it (state/ruleOtherDraft.ts).
import { Field, Select } from "@mini/kit";
import type { OtherStep } from "@mini/types/ruleAmounts";
import { fieldWords } from "@mini/types/ruleRecords";
import { upper } from "@mini/sdk/madeRecords";
import type { Draft, Place, StepDraft } from "../state/ruleDraft";
import { amountChoices, firstChange, firstOther, howChoices, matchChoices, otherFields, otherTables, withHow } from "../state/ruleOtherDraft";
import { tableAt, tableChoices } from "../state/ruleRecordDraft";
import { Gets, need, type Option } from "./RuleRecordFields";

export function OtherStepFields({ draft, s, n, place, people, who, busy, onChange }: { draft: Draft; s: StepDraft; /** ", step 2" */ n: string; place: Place; people: Option[]; who: string; busy: boolean; onChange: (to: Partial<StepDraft>) => void }) {
  const src = tableAt(place.made, draft.records), t = tableAt(place.made, s.table), all = otherTables(place.made, draft.records);
  const ways: Option[] = matchChoices(src, t).map(({ value, label }) => ({ value, label })), fields = otherFields(t, s.match), set = s.sets[0], f = t?.fields.find((x) => x.name === set?.field), number = f?.type === "number";
  const now = set?.now ?? "", fixed = now.startsWith("n "), gets = (to: string) => onChange({ sets: set ? [{ ...set, now: to }] : [] });
  return <>
    <Select ariaLabel={`In which app${n}`} value={s.table} options={need(s.table, tableChoices(t && !all.includes(t) ? [...all, t] : all), "Choose an app")} disabled={busy} onChange={(table) => onChange(firstOther(place.made, draft.records, table))} />
    {t && <Select label={`Which ${t.one}`} value={s.match} options={need(s.match, ways, s.match ? "The one it names now" : "Choose how to find it")} disabled={busy} onChange={(match) => onChange({ match, ...(match.split(" ")[0] === set?.field ? { sets: [] } : {}) })} />}
    {t && <div class="rules-pair">
      <Select label="Change" value={set?.field ?? ""} options={need(set?.field ?? "", fields.map((x) => ({ value: x.name, label: upper(fieldWords(x.words, "its")) })), "Choose a field")} disabled={busy} onChange={(v) => { const to = fields.find((x) => x.name === v); if (to) onChange(firstChange(to, src)); }} />
      {number && <Select label="How" value={s.how} options={howChoices(src)} disabled={busy} onChange={(how: OtherStep["how"]) => onChange({ how, sets: set ? [{ ...set, now: withHow(how, now, src) }] : [] })} />}
      {set && f && !number && <Gets table={s.table} set={set} people={people} nobody={false} who={who} place={place} from={src} busy={busy} onChange={gets} />}
    </div>}
    {number && set && <div class={fixed ? "rules-pair" : undefined}>
      {s.how === "to" ? <Select ariaLabel={`What it becomes${n}`} value={now} options={need(now, amountChoices(src).filter((x) => x.value !== "n").map((x) => ({ ...x, label: upper(x.label.slice(3)) })), "Choose what")} disabled={busy} onChange={gets} />
        : <Select ariaLabel={`By how much${n}`} value={fixed ? "n" : now} options={need(fixed ? "n" : now, amountChoices(src), "Choose by how much")} disabled={busy} onChange={(v) => gets(v === "n" ? "n 1" : v)} />}
      {s.how !== "to" && fixed && <Field ariaLabel={`How many each time${n}`} type="number" value={now.slice(2)} disabled={busy} onInput={(v) => gets(`n ${v.trim()}`)} />}
    </div>}
    {t && <p class="rules-hint">{s.how !== "to" ? `It counts once for each ${src?.one ?? "record"}. When one is corrected or removed later, ${f ? fieldWords(f.words) : "the number"} follows. ` : ""}With no such {t.one}, or more than one, nothing changes and the rule says so.</p>}
  </>;
}
