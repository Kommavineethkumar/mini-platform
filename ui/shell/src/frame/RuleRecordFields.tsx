// The part of a rule's form that is about an app made in Builder (RulesDialog.tsx): which of its records start the rule and when, and what
// a rule adds there or changes. The lists come from the app's own words for what it keeps (state/ruleRecordDraft.ts).
import { Field, IconButton, Select } from "@mini/kit";
import { upper } from "@mini/sdk/madeRecords";
import { linkTo } from "@mini/types/recordLinks";
import type { TableHere } from "@mini/types/ruleRecords";
import { dayChoices, typedTitle, type Draft, type Place, type StepDraft } from "../state/ruleDraft";
import { firstOther, fromChoices } from "../state/ruleOtherDraft";
import { controlOf, fieldsFor, firstLine, firstSet, firstWhat, maySet, needed, newOf, tableAt, tableChoices, typedWords, valueChoices, waitsForLine, whatChoices, wordsIn, type SetDraft } from "../state/ruleRecordDraft";

export type Option = { value: string; label: string };
export const need = (value: string, options: Option[], ask: string): Option[] => (options.some((o) => o.value === value) ? options : [{ value, label: ask }, ...options]);

/** A rule for records starts with the first app there is, and with what most wait for. */
export const withTable = (d: Draft, place: Place, table = place.made?.[0] ? `${place.made[0].appId} ${place.made[0].table}` : ""): Draft => {
  const first = firstWhat(tableAt(place.made, table));
  return { ...d, records: table, ...first, steps: d.steps.map((s) => (s.do === "set" ? { ...s, sets: [] } : s.do === "other" ? { ...s, ...firstOther(place.made, table) } : s)) };
};
/** A number that comes to its line changes no other record: two of them could push each other with no end. */
const withWhat = (d: Draft, what: string, value: string): Draft => ({ ...d, what, value, steps: waitsForLine(what) ? d.steps.map((s) => (s.do === "other" ? { ...s, do: "task" } : s)) : d.steps });
export function RecordWhenFields({ draft, place, busy, says, onChange }: { draft: Draft; place: Place; busy: boolean; /** The id of the line under it. */ says: string; onChange: (d: Draft) => void }) {
  const t = tableAt(place.made, draft.records), line = waitsForLine(draft.what), values = valueChoices(t, draft.what);
  return <>
    <Select ariaLabel="In which app" value={draft.records} options={need(draft.records, tableChoices(place.made), "Choose an app")} disabled={busy} onChange={(table) => onChange(withTable(draft, place, table))} />
    <div class="rules-pair">
      <Select ariaLabel="What happens to it" value={draft.what} options={whatChoices(t)} disabled={busy} onChange={(what) => onChange(withWhat(draft, what, waitsForLine(what) ? firstLine(what) : valueChoices(t, what).at(0)?.value ?? ""))} />
      {line && <Field ariaLabel={draft.what.startsWith("under ") ? "This or less" : "This or more"} type="number" value={draft.value} disabled={busy} onInput={(value) => onChange({ ...draft, value })} />}
      {draft.what && !line && <Select ariaLabel="What it becomes" value={draft.value} options={need(draft.value, values, "Choose what")} disabled={busy} onChange={(value) => onChange({ ...draft, value })} />}
    </div>
    <p class="rules-hint" id={says}>The Mini of whoever does it in the app sees to the rest, once{line ? ", and again after it was on the other side" : ""}. Many at once, as in an import, are left alone.</p>
  </>;
}

/** What one field gets. */
export function Gets({ table, set, people, nobody, who, place, from, busy, onChange }: { table: string; set: SetDraft; people: Option[]; nobody: boolean; who: string; place: Place; /** The records that start the rule: what one says can be given on. */ from?: TableHere; busy: boolean; onChange: (now: string) => void }) {
  const f = tableAt(place.made, table)?.fields.find((x) => x.name === set.field), c = f && controlOf(f), label = upper(f?.words ?? set.field);
  const its = f ? fromChoices(from, f) : [], own = !set.now.startsWith("f ");
  if (!f || (!c && !its.length)) return null;
  if (c === "text") {
    const words = <Field {...(its.length ? { ariaLabel: `${label}, in your own words` } : { label })} value={wordsIn(set.now)} disabled={busy} onInput={(v) => onChange(typedWords(v))} />;
    return its.length ? <div class="rules-gets"><Select label={label} value={own ? "" : set.now} options={[{ value: "", label: "Words of your own" }, ...its]} disabled={busy} onChange={onChange} />{own && words}</div> : words;
  }
  const days = set.now.startsWith("d ") ? set.now.slice(2) : "1";
  // A name that was typed into the rule by hand, or is somebody's who is not in the team, stays.
  const typed = c === "who" && wordsIn(set.now) ? [{ value: set.now, label: wordsIn(set.now) }] : [];
  const options = c === "day" ? dayChoices(days).filter((d) => d.value).map((d) => ({ ...d, value: `d ${d.value}` }))
    : c === "who" ? [...typed, ...(nobody ? [] : [{ value: "w who", label: who }]), ...people.map((p) => ({ ...p, value: `w ${p.value}` }))]
    : !c ? [] : c === "yesno" ? [{ value: "y", label: "Yes" }, { value: "n", label: "No" }] : valueChoices(tableAt(place.made, table), set.field);
  return <Select label={label} value={set.now} options={need(set.now, [...options, ...its], c === "who" ? "Choose somebody" : "Choose what")} disabled={busy} onChange={onChange} />;
}

export function RecordStepFields({ draft, s, n, place, people, nobody, who, busy, onChange }: { draft: Draft; s: StepDraft; /** ", step 2" */ n: string; place: Place; people: Option[]; nobody: boolean; /** "Whoever did it" */ who: string; busy: boolean; onChange: (to: Partial<StepDraft>) => void }) {
  const about = draft.on === "record" && s.do === "set", table = about ? draft.records : s.table, t = tableAt(place.made, table);
  // What the rule waits for is not what it changes.
  const src = draft.on === "record" ? tableAt(place.made, draft.records) : undefined, not = about && draft.what ? [draft.what.split(" ").at(-1) ?? ""] : [];
  const add = s.do === "record";
  // A number is given on from the record that starts the rule, or not at all.
  const fields = [...fieldsFor(t, not), ...(t?.fields ?? []).filter((f) => f.type === "number" && add && fromChoices(src, f).length > 0)], first = s.sets[0];
  const gets = (x: SetDraft) => <Gets table={table} set={x} step={n} from={about ? undefined : src} people={people} nobody={nobody} who={who} place={place} busy={busy} onChange={(now) => onChange({ sets: s.sets.map((y) => (y.field === x.field ? { ...y, now } : y)) })} />;
  const left = fields.filter((f) => !s.sets.some((x) => x.field === f.name)), own = add && t && src?.appId === t.appId ? linkTo(t, src.one) : undefined;
  // A note about a request belongs to the request that starts the rule.
  const missing = add ? t?.required?.find((r) => r !== t.title && r !== own && !fields.some((f) => f.name === r)) : undefined;
  return <>
    {!about && <Select ariaLabel={`${add ? "What to add" : "Which record"}${n}`} value={s.table} options={need(s.table, add ? newOf(place.made) : tableChoices(place.made), "Choose an app")} disabled={busy}
      onChange={(to) => { const at = tableAt(place.made, to); onChange({ table: to, sets: add ? needed(at, nobody) : [] }); }} />}
    {add && t && <Field ariaLabel={`Its name${n}`} placeholder={draft.on === "time" ? `Name of the ${t.one}` : "Named after what the rule is about"} value={s.title} disabled={busy} onInput={(v) => onChange({ title: typedTitle(v) })} />}
    {add && s.sets.map((x) => <div key={x.field} class="rules-kind">{gets(x)}{!t?.required?.includes(x.field) && <IconButton icon="x" label={`Leave out ${t?.fields.find((f) => f.name === x.field)?.words ?? x.field}${n}`} disabled={busy} onClick={() => onChange({ sets: s.sets.filter((y) => y.field !== x.field) })} />}</div>)}
    {add && left.length > 0 && maySet(s.sets) && <Select ariaLabel={`Fill in a field${n}`} value="" options={[{ value: "", label: "Fill in a field…" }, ...left.map((f) => ({ value: f.name, label: upper(f.words) }))]} disabled={busy} onChange={(v) => { const f = left.find((y) => y.name === v); if (f) onChange({ sets: [...s.sets, f.type === "number" ? { field: f.name, now: fromChoices(src, f)[0]?.value ?? "" } : firstSet(f, nobody)] }); }} />}
    {!add && t && (fields.length ? <div class="rules-pair">
      <Select label="Change" value={first?.field ?? ""} options={need(first?.field ?? "", fields.map((f) => ({ value: f.name, label: upper(f.words) })), "Choose a field")} disabled={busy} onChange={(v) => { const f = fields.find((y) => y.name === v); onChange({ sets: f ? [firstSet(f, nobody)] : [] }); }} />
      {first && gets(first)}
    </div> : <p class="rules-hint">{upper(t.many)} in {t.app} have nothing else a rule can change.</p>)}
    {!add && !about && <p class="rules-hint">For a task that was made from one of these. Other tasks are left alone.</p>}
    {own && src && <p class="rules-hint">It is linked to the {src.one} that starts the rule.</p>}
    {missing && <p class="rules-hint">Every {t?.one} needs “{t?.fields.find((f) => f.name === missing)?.words ?? missing}”, which a rule cannot fill in.</p>}
  </>;
}
