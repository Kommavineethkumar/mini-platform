// The part of a rule's form that is about an app made in Builder (RulesDialog.tsx): which of its records start the rule and when, and what
// a rule adds there or changes. The lists come from the app's own words for what it keeps (state/ruleRecordDraft.ts).
import { Field, IconButton, Select } from "@mini/kit";
import { upper } from "@mini/sdk/madeRecords";
import { linkTo } from "@mini/types/recordLinks";
import { dayChoices, typedTitle, type Draft, type Place, type StepDraft } from "../state/ruleDraft";
import { controlOf, fieldsFor, firstSet, firstWhat, maySet, needed, newOf, tableAt, tableChoices, typedWords, valueChoices, whatChoices, wordsIn, type SetDraft } from "../state/ruleRecordDraft";

type Option = { value: string; label: string };
const need = (value: string, options: Option[], ask: string): Option[] => (options.some((o) => o.value === value) ? options : [{ value, label: ask }, ...options]);

/** A rule for records starts with the first app there is, and with what most wait for. */
export const withTable = (d: Draft, place: Place, table = place.made?.[0] ? `${place.made[0].appId} ${place.made[0].table}` : ""): Draft => {
  const first = firstWhat(tableAt(place.made, table));
  return { ...d, records: table, ...first, steps: d.steps.map((s) => (s.do === "set" ? { ...s, sets: [] } : s)) };
};
export function RecordWhenFields({ draft, place, busy, says, onChange }: { draft: Draft; place: Place; busy: boolean; /** The id of the line under it. */ says: string; onChange: (d: Draft) => void }) {
  const t = tableAt(place.made, draft.records), values = valueChoices(t, draft.what);
  return <>
    <Select ariaLabel="In which app" value={draft.records} options={need(draft.records, tableChoices(place.made), "Choose an app")} disabled={busy} onChange={(table) => onChange(withTable(draft, place, table))} />
    <div class="rules-pair">
      <Select ariaLabel="What happens to it" value={draft.what} options={whatChoices(t)} disabled={busy} onChange={(what) => onChange({ ...draft, what, value: valueChoices(t, what).at(0)?.value ?? "" })} />
      {draft.what && <Select ariaLabel="What it becomes" value={draft.value} options={need(draft.value, values, "Choose what")} disabled={busy} onChange={(value) => onChange({ ...draft, value })} />}
    </div>
    <p class="rules-hint" id={says}>The Mini of whoever does it in the app sees to the rest, once. Many at once, as in an import, are left alone.</p>
  </>;
}

/** What one field gets. */
function Gets({ table, set, step, people, nobody, who, place, busy, onChange }: { table: string; set: SetDraft; step: string; people: Option[]; nobody: boolean; who: string; place: Place; busy: boolean; onChange: (now: string) => void }) {
  const f = tableAt(place.made, table)?.fields.find((x) => x.name === set.field), c = f && controlOf(f), label = upper(f?.words ?? set.field);
  if (!f || !c) return null;
  if (c === "text") return <Field label={label} value={wordsIn(set.now)} disabled={busy} onInput={(v) => onChange(typedWords(v))} />;
  const days = set.now.startsWith("d ") ? set.now.slice(2) : "1";
  // A name that was typed into the rule by hand, or is somebody's who is not in the team, stays.
  const typed = c === "who" && wordsIn(set.now) ? [{ value: set.now, label: wordsIn(set.now) }] : [];
  const options = c === "day" ? dayChoices(days).filter((d) => d.value).map((d) => ({ ...d, value: `d ${d.value}` }))
    : c === "who" ? [...typed, ...(nobody ? [] : [{ value: "w who", label: who }]), ...people.map((p) => ({ ...p, value: `w ${p.value}` }))]
    : c === "yesno" ? [{ value: "y", label: "Yes" }, { value: "n", label: "No" }] : valueChoices(tableAt(place.made, table), set.field);
  return <Select label={label} value={set.now} options={need(set.now, options, c === "who" ? "Choose somebody" : `Choose${step ? "" : " what"}`)} disabled={busy} onChange={onChange} />;
}

export function RecordStepFields({ draft, s, n, place, people, nobody, who, busy, onChange }: { draft: Draft; s: StepDraft; /** ", step 2" */ n: string; place: Place; people: Option[]; nobody: boolean; /** "Whoever did it" */ who: string; busy: boolean; onChange: (to: Partial<StepDraft>) => void }) {
  const about = draft.on === "record" && s.do === "set", table = about ? draft.records : s.table, t = tableAt(place.made, table);
  // What the rule waits for is not what it changes.
  const fields = fieldsFor(t, about && draft.what ? [draft.what] : []), first = s.sets[0], add = s.do === "record";
  const gets = (x: SetDraft) => <Gets table={table} set={x} step={n} people={people} nobody={nobody} who={who} place={place} busy={busy} onChange={(now) => onChange({ sets: s.sets.map((y) => (y.field === x.field ? { ...y, now } : y)) })} />;
  const left = fields.filter((f) => !s.sets.some((x) => x.field === f.name)), from = draft.on === "record" ? tableAt(place.made, draft.records) : undefined;
  // A note about a request belongs to the request that starts the rule.
  const own = add && t && from?.appId === t.appId ? linkTo(t, from.one) : undefined, missing = add ? t?.required?.find((r) => r !== t.title && r !== own && !fields.some((f) => f.name === r)) : undefined;
  return <>
    {!about && <Select ariaLabel={`${add ? "What to add" : "Which record"}${n}`} value={s.table} options={need(s.table, add ? newOf(place.made) : tableChoices(place.made), "Choose an app")} disabled={busy}
      onChange={(to) => { const at = tableAt(place.made, to); onChange({ table: to, sets: add ? needed(at, nobody) : [] }); }} />}
    {add && t && <Field ariaLabel={`Its name${n}`} placeholder={draft.on === "time" ? `Name of the ${t.one}` : "Named after what the rule is about"} value={s.title} disabled={busy} onInput={(v) => onChange({ title: typedTitle(v) })} />}
    {add && s.sets.map((x) => <div key={x.field} class="rules-kind">{gets(x)}{!t?.required?.includes(x.field) && <IconButton icon="x" label={`Leave out ${t?.fields.find((f) => f.name === x.field)?.words ?? x.field}${n}`} disabled={busy} onClick={() => onChange({ sets: s.sets.filter((y) => y.field !== x.field) })} />}</div>)}
    {add && left.length > 0 && maySet(s.sets) && <Select ariaLabel={`Fill in a field${n}`} value="" options={[{ value: "", label: "Fill in a field…" }, ...left.map((f) => ({ value: f.name, label: upper(f.words) }))]} disabled={busy} onChange={(v) => { const f = left.find((y) => y.name === v); if (f) onChange({ sets: [...s.sets, firstSet(f, nobody)] }); }} />}
    {!add && t && (fields.length ? <div class="rules-pair">
      <Select label="Change" value={first?.field ?? ""} options={need(first?.field ?? "", fields.map((f) => ({ value: f.name, label: upper(f.words) })), "Choose a field")} disabled={busy} onChange={(v) => { const f = fields.find((y) => y.name === v); onChange({ sets: f ? [firstSet(f, nobody)] : [] }); }} />
      {first && gets(first)}
    </div> : <p class="rules-hint">{upper(t.many)} in {t.app} have nothing else a rule can change.</p>)}
    {!add && !about && <p class="rules-hint">For a task that was made from one of these. Other tasks are left alone.</p>}
    {own && from && <p class="rules-hint">It is linked to the {from.one} that starts the rule.</p>}
    {missing && <p class="rules-hint">Every {t?.one} needs “{t?.fields.find((f) => f.name === missing)?.words ?? missing}”, which a rule cannot fill in.</p>}
  </>;
}
