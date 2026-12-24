// "When something happens in an app you made", in a routine's sheet: the rows in the list of things to wait for, and what is asked
// once one is picked (../recordStart.ts). An app's own words are shown as text.
import { AppIcon, Icon, Select, TimeField } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useState } from "preact/hooks";
import { type MadeTable, upper } from "../made";
import { madeIcon } from "./madeIcon";
import { DAYS_BEFORE, LOOK_EVERY, MOST_AT_ONCE, type RecordKind, type RecordStart, YES, canBeDue, canBecome, daysWords, recordLabel, recordStart, valuesOf } from "../recordStart";

const KINDS: readonly RecordKind[] = ["added", "becomes", "due"];
const rowsOf = (tables: readonly MadeTable[]) => tables.flatMap((t) => KINDS.flatMap((kind) => { const start = recordStart(t, kind); return start ? [{ t, start, label: recordLabel(t, kind) }] : []; }));

/** What the list of events (parts.tsx `EventTrigger`) is given for these apps. Undefined when there are none. */
export const recordPicker = (tables: readonly MadeTable[], now: RecordStart | undefined, onPick: (r: RecordStart) => void) => {
  if (!tables.length && !now) return undefined;
  const t = tables.find((x) => x.list === now?.list);
  return {
    count: rowsOf(tables).length, ...(now ? { now: `${now.app} · ${t ? recordLabel(t, now.kind) : now.one}` } : {}), finds: (q: string) => findsRecords(tables, q),
    rows: (q: string, done: () => void) => <RecordRows tables={tables} q={q} value={now} onPick={(r) => { onPick(r); done(); }} />,
  };
};

/** Each made app with what can happen in it. Null when a search finds none. */
function RecordRows({ tables, q, value, onPick }: { tables: readonly MadeTable[]; q: string; value: RecordStart | undefined; onPick: (r: RecordStart) => void }) {
  const s = q.trim().toLowerCase();
  const apps = new Map<string, ReturnType<typeof rowsOf>>();
  for (const r of rowsOf(tables)) if (!s || `${r.label} ${r.t.app}`.toLowerCase().includes(s)) apps.set(r.t.appId, [...(apps.get(r.t.appId) ?? []), r]);
  return (
    <>
      {[...apps].map(([appId, rows]) => (
        // biome-ignore lint/a11y/useSemanticElements: as the groups beside it (parts.tsx)
        <div key={appId} role="group" aria-label={rows[0]?.t.app} class="rc-evt-app">
          <div class="rc-evt-cap rc-evt-made" aria-hidden="true"><AppIcon src={madeIcon(appId)} size={14} />{rows[0]?.t.app}</div>
          {rows.map(({ t, start, label }) => {
            const on = value?.list === t.list && value.kind === start.kind;
            return <button key={`${t.table} ${start.kind}`} type="button" class="rc-evt-opt" aria-pressed={on} onClick={() => onPick(on && value ? value : start)}><span>{label}</span>{on && <Icon name="check" size={13} />}</button>;
          })}
        </div>
      ))}
    </>
  );
}
const findsRecords = (tables: readonly MadeTable[], q: string): boolean => { const s = q.trim().toLowerCase(); return rowsOf(tables).some((r) => `${r.label} ${r.t.app}`.toLowerCase().includes(s)); };

/** What it waits for exactly, and what that comes to today. */
export function RecordFields({ value, table, onChange }: { value: RecordStart; /** Undefined: the app is gone, or keeps something else now. */ table: MadeTable | undefined; onChange: (r: RecordStart) => void }) {
  const set = (patch: Partial<RecordStart>) => onChange({ ...value, ...patch });
  if (!table) return <div class="rc-err">{value.app} isn’t here, or no longer keeps {value.many}. Pick something else to wait for.</div>;
  const change = canBecome(table), dates = canBeDue(table), now = change.find((f) => f.name === value.field);
  const outs = change.flatMap((f) => valuesOf(f).filter((v) => f.type !== "yesno" || v.value === YES).map((v) => ({ value: JSON.stringify([f.name, v.value]), label: f.type === "yesno" ? `${upper(f.words)} is yes` : `${upper(f.words)} is “${v.label}”` })));
  return (
    <>
      {value.kind === "becomes" && (
        <div class="rc-two">
          {change.length > 1 && <Select<string> label="What changes" value={value.field ?? ""} options={change.map((f) => ({ value: f.name, label: upper(f.words) }))}
            onChange={(field) => { const f = change.find((x) => x.name === field); set({ field, value: f?.type === "yesno" ? YES : f?.options?.[f.options.length - 1] ?? "" }); }} />}
          <Select<string> label={change.length > 1 ? "Becomes" : `${upper(now?.words ?? "It")} becomes`} value={value.value ?? ""} options={valuesOf(now)} onChange={(v) => set({ value: v })} />
        </div>
      )}
      {value.kind === "due" && (
        <>
          <div class="rc-two">
            {dates.length > 1 && <Select<string> label="Which date" value={value.field ?? ""} options={dates.map((f) => ({ value: f.name, label: upper(f.words) }))} onChange={(field) => set({ field })} />}
            <Select<string> label="Which day" value={String(value.days ?? 0)} options={DAYS_BEFORE.map((n) => ({ value: String(n), label: daysWords(n) }))} onChange={(v) => set({ days: Number(v) })} />
            <TimeField label="At" value={value.at ?? ""} onInput={(at) => set({ at })} />
          </div>
          {outs.length > 0 && <Select<string> label="Leave out the ones where" value={value.but ? JSON.stringify([value.but.field, value.but.value]) : ""} options={[{ value: "", label: "Leave none out" }, ...outs]}
            onChange={(v) => { const [field, val] = v ? (JSON.parse(v) as [string, string]) : []; const { but: _was, ...rest } = value; onChange(field && val !== undefined ? { ...rest, but: { field, value: val } } : rest); }} />}
        </>
      )}
      <NowLine value={value} />
      <div class="rc-sub">Looks every {LOOK_EVERY} minutes while Mini is open, and runs once for each {value.one}. More than {MOST_AT_ONCE} at once, such as an import, are left out.</div>
    </>
  );
}

/** How many there are now, so it is clear that those are not counted; and that they are shared, when they are. */
function NowLine({ value }: { value: RecordStart }) {
  const [said, setSaid] = useState<{ total: number; shared: boolean } | null>(null);
  const ask = value.kind === "becomes" ? { [String(value.field)]: value.fields.find((f) => f.name === value.field)?.type === "yesno" ? value.value === YES : value.value } : {};
  const key = JSON.stringify([value.list, ask]);
  useEffect(() => {
    let live = true;
    setSaid(null);
    Promise.resolve().then(() => mini.call<{ total?: unknown; note?: unknown }>(value.list, { ...ask, limit: 1 })).then((o) => { if (live && typeof o?.total === "number") setSaid({ total: o.total, shared: !!o.note }); }, () => undefined);
    return () => { live = false; };
  }, [key]);
  if (!said) return null;
  const n = said.total, some = n === 1 ? value.one : value.many;
  const is = value.kind === "becomes" ? "like that already" : "there now";
  return (
    <>
      {value.kind !== "due" && <div class="rc-sub" role="status">{n === 0 ? `No ${value.many} are ${is}.` : `${n.toLocaleString()} ${some} ${n === 1 ? "is" : "are"} ${is}. It starts with the next one.`}</div>}
      {said.shared && <div class="rc-sub">These {value.many} are shared with your workspace. This runs only in your Mini, also for a teammate’s changes, once you have opened {value.app}.</div>}
    </>
  );
}
