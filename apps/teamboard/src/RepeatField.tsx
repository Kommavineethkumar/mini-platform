// "Repeat" under a task's due date: the usual patterns in a list, a small form for others, and the choice said back in words
// with the next date. The choice is one line of the task's notes (repeat.ts), so it is saved with the sheet's own Save. On a
// finished task it says when the next one is due and opens it, or makes it when it is missing.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Chip, ChipGroup } from "@mini/kit";
import type { Column, Task } from "./core";
import { DAY_NAMES, EVERY_MAX, WEEK_ORDER, capital, dayWords, firstDate, nextDate, onDay, patternWords, presets, readMark, setMark } from "./repeat";
import type { Repeat } from "./repeat";
import { owed } from "./repeatNext";
import { NOTES_MAX } from "./steps";
import "./repeat.css";

const NONE = "", CUSTOM = "custom";
const isDay = (s: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(s);

export function RepeatField(p: {
  task: Task;
  /** The notes and the due date as the sheet has them, unsaved changes and all. */
  notes: string; due: string; today: string;
  /** The task is in Done on the board. */
  done: boolean;
  /** Where the next one can start: every column but Done. */
  columns: readonly Column[];
  canEdit: boolean; disabled: boolean;
  /** New notes, and a date when the task had none. */
  onChange: (notes: string, due?: string) => void;
  /** The next one, when this board has it. */
  next: Task | undefined;
  onOpenNext: (id: string) => void;
  onMakeNext: (() => Promise<unknown>) | undefined;
}) {
  const mark = readMark(p.notes), rule = mark?.on ? mark.rule : null;
  const [custom, setCustom] = useState(false);
  /** What was changed besides the pattern, so nobody finds a date they did not set. */
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  if (p.done || (!p.canEdit && mark)) {
    if (!mark) return null;
    const missing = p.done && owed(p.task, Date.now());
    const said = mark.on ? (p.done ? "The next one was not made yet." : `Next: ${dayWords(nextDate(mark.rule, p.due || null, p.today), p.today)}.`)
      : missing ? "The next one was not made." : mark.ref ? `The next one is due ${dayWords(mark.next, p.today)}.` : "The next one is being made.";
    return <>
      <span class="k">Repeat</span>
      <div class="repeat-said">
        <span>{capital(patternWords(mark.rule))}</span>
        <span class="muted">{said}</span>
        {!mark.on && p.next && <Button size="sm" kind="ghost" label="Open the next one" onClick={() => p.next && p.onOpenNext(p.next.id)}>Open</Button>}
        {missing && p.canEdit && p.onMakeNext && <Button size="sm" busy={busy} disabled={p.disabled} onClick={() => {
          if (busy) return;
          setBusy(true);
          void p.onMakeNext?.().finally(() => { if (live.current) setBusy(false); });
        }}>Make the next one</Button>}
      </div>
    </>;
  }
  if (!p.canEdit) return null;

  const day = isDay(p.due) ? p.due : p.today;
  const usual = presets(day), words = rule ? patternWords(rule) : NONE;
  const choose = (r: Repeat | null) => {
    const notes = setMark(p.notes, r && { on: true, rule: r });
    if (r && notes.length > NOTES_MAX) { setNote("The notes are full. Shorten them to let this task repeat."); return; }
    const first = r && !isDay(p.due) ? firstDate(r, p.today) : undefined;
    setNote(first ? `Due date set to ${first === p.today ? "today" : dayWords(first, p.today)}, the first day that fits.` : "");
    p.onChange(notes, first);
  };
  const keep = (r: Repeat): Repeat => (rule?.column ? { ...r, column: rule.column } : r);
  const pick = (value: string) => {
    if (value === CUSTOM) { setCustom(true); if (!rule) choose(onDay("week", 1, day)); return; }
    setCustom(false);
    choose(value === NONE ? null : keep(usual.find((r) => patternWords(r) === value) ?? rule ?? onDay("day", 1, day)));
  };
  return <>
    <label for="ts-repeat">Repeat</label>
    <div class="repeat">
      <select id="ts-repeat" class="inp" value={custom && rule ? CUSTOM : words} disabled={p.disabled} aria-describedby="ts-repeat-said" onChange={(e) => pick(e.currentTarget.value)}>
        <option value={NONE}>Does not repeat</option>
        {usual.map((r) => <option key={patternWords(r)} value={patternWords(r)}>{capital(patternWords(r))}</option>)}
        {/* The pattern stays as it was chosen when the date moves to another day. */}
        {rule && !usual.some((r) => patternWords(r) === words) && <option value={words}>{capital(words)}</option>}
        <option value={CUSTOM}>Custom…</option>
      </select>
      {custom && rule && <CustomForm rule={rule} day={day} columns={p.columns} disabled={p.disabled} onChange={choose} />}
      <p id="ts-repeat-said" class="repeat-hint" role="status" data-empty={rule || note ? undefined : ""}>
        {rule && <span>{custom ? `${capital(words)}. ` : ""}Next: {dayWords(nextDate(rule, isDay(p.due) ? p.due : null, p.today), p.today)}{rule.unit === "month" && rule.date > 28 ? ", or the last day of a shorter month" : ""}.</span>}
        {note && <span>{note}</span>}
        {rule && !p.due && !note && <span>Without a due date it goes by the day you finish it.</span>}
      </p>
    </div>
  </>;
}

const UNITS = [{ value: "day", one: "day", more: "days" }, { value: "week", one: "week", more: "weeks" }, { value: "month", one: "month", more: "months" }] as const;

function CustomForm({ rule, day, columns, disabled, onChange }: { rule: Repeat; day: string; columns: readonly Column[]; disabled: boolean; onChange: (r: Repeat) => void }) {
  const unit = rule.unit === "weekday" ? "week" : rule.unit, days = rule.unit === "weekday" ? [1, 2, 3, 4, 5] : rule.days;
  const [text, setText] = useState(String(rule.every));
  const column = rule.column ? { column: rule.column } : {};
  const good = (s: string): number | null => (/^\d{1,2}$/.test(s.trim()) && Number(s) >= 1 && Number(s) <= EVERY_MAX ? Number(s) : null);
  const put = (r: Partial<Repeat>) => onChange({ unit, every: rule.every, days, date: rule.date, ...column, ...r });
  const start = columns.find((c) => c.name.toLowerCase() === rule.column?.toLowerCase()) ?? columns[0];
  return (
    <fieldset class="repeat-form" disabled={disabled}>
      <legend class="sr-only">Custom repeat</legend>
      <div class="repeat-row">
        <label for="ts-repeat-n">Every</label>
        <input id="ts-repeat-n" class="inp num" type="number" inputMode="numeric" min={1} max={EVERY_MAX} value={text} aria-invalid={good(text) === null}
          onInput={(e) => { setText(e.currentTarget.value); const n = good(e.currentTarget.value); if (n) put({ every: n }); }}
          onBlur={() => { if (good(text) === null) setText(String(rule.every)); }} />
        <select class="inp" aria-label="Days, weeks or months" value={unit} onChange={(e) => { const u = e.currentTarget.value as Repeat["unit"]; onChange({ ...onDay(u, rule.every, day), ...column }); }}>
          {UNITS.map((u) => <option key={u.value} value={u.value}>{rule.every === 1 ? u.one : u.more}</option>)}
        </select>
      </div>
      {unit === "week" && <ChipGroup label="On these days">
        {WEEK_ORDER.map((d) => {
          const on = days.includes(d), name = DAY_NAMES[d];
          return <Chip key={d} size="sm" pressed={on} label={name} disabled={disabled} title={on && days.length === 1 ? "At least one day" : undefined}
            onClick={() => { if (!on || days.length > 1) put({ days: on ? days.filter((x) => x !== d) : [...days, d] }); }}>{name.slice(0, 3)}</Chip>;
        })}
      </ChipGroup>}
      {columns.length > 1 && <div class="repeat-row">
        <label for="ts-repeat-col">The next one starts in</label>
        <select id="ts-repeat-col" class="inp" value={start?.id} onChange={(e) => {
          const c = columns.find((x) => x.id === e.currentTarget.value);
          onChange({ unit, every: rule.every, days, date: rule.date, ...(c && c !== columns[0] ? { column: c.name } : {}) });
        }}>{columns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
      </div>}
    </fieldset>
  );
}
