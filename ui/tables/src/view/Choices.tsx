// The small panels behind the pressable words: a list to pick one thing from, and the editor of one condition (tick some
// values, or say from and to). Used by the sentence and by a column's own menu.
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Checkbox, DateField, Icon, NumberField } from "@mini/kit";
import { answer, endsOf, figureStep, keep, showDate, showNumber, stepOf, values, WEEKDAYS } from "../ask";
import type { Column, Filter, Kind, Question, Sheet } from "../types";
import { many } from "./words";

export const DAY = 86_400_000;
const KIND_WORD: Record<Kind, string> = { number: "Numbers", date: "Dates", yesno: "Yes or no", text: "Words" };

/** What a column holds, at a glance: figures, words, a calendar, a tick. */
export const KindMark = ({ kind }: { kind: Kind }) => <span class="tb-kind" aria-hidden="true">{kind === "number" ? "12" : kind === "text" ? "Aa" : <Icon name={kind === "date" ? "cal" : "check"} size={13} />}</span>;

export interface Option { value: string; label: string; sub?: string; kind?: Kind; chosen?: boolean }
export interface OptionGroup { title?: string; options: Option[] }

/** Where a panel opens: under the word that was pressed. */
export function under(el: Element): { x: number; y: number } { const r = el.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.bottom + 5) }; }

/** Arrow keys, Home and End among the controls of a list that is not a menu. */
function walk(e: KeyboardEvent): void {
  const step = { ArrowDown: 1, ArrowUp: -1, Home: -Infinity, End: Infinity }[e.key];
  if (step === undefined) return;
  const all = [...(e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>("[data-walk]")], i = all.indexOf(document.activeElement as HTMLElement);
  if (e.target instanceof HTMLInputElement && e.target.type !== "checkbox" && e.key !== "ArrowDown") return;
  const next = all[Math.max(0, Math.min(all.length - 1, i < 0 ? 0 : i + step))];
  if (next) { e.preventDefault(); next.focus(); }
}

/** The rows of a list to pick one from, for a `Popover` whose role is "listbox". */
export function Options({ groups, onPick }: { groups: OptionGroup[]; onPick: (value: string) => void }) {
  return (
    <>
      {groups.filter((g) => g.options.length).map((g, i) => (
        // biome-ignore lint/a11y/useSemanticElements: a group of options inside a listbox, which has no element of its own
        <div key={g.title ?? i} role="group" aria-label={g.title} class="tb-opts">
          {g.title && <div class="sec" aria-hidden="true">{g.title}</div>}
          {g.options.map((o) => (
            <button key={o.value} type="button" role="option" aria-selected={!!o.chosen} class="mi tb-opt" onClick={() => onPick(o.value)}>
              {o.kind && <KindMark kind={o.kind} />}
              <span class="t" title={o.label.length > 28 ? o.label : undefined}>{o.label}{o.sub && <span class="mi-sub tb-under">{o.sub}</span>}</span>
              <span class="mi-ic">{o.chosen && <Icon name="check" size={13} />}</span>
            </button>
          ))}
        </div>
      ))}
    </>
  );
}

export const columnOption = (sheet: Sheet, c: number, chosen = false): Option => { const col = sheet.columns[c] as Column; return { value: String(c), label: col.name, kind: col.kind, chosen }; };

/** Every column, to say which one a new condition is about. */
export function ColumnChoice({ sheet, onPick }: { sheet: Sheet; onPick: (column: number) => void }) {
  const [words, setWords] = useState("");
  const list = sheet.columns.flatMap((c, i) => (c.name.toLowerCase().includes(words.trim().toLowerCase()) ? [i] : []));
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: arrow keys move between the buttons inside, which are the controls
    <div class="tb-panel" onKeyDown={walk}>
      <div class="tb-panel-title">Only the rows where…</div>
      {sheet.columns.length > 10 && <Search value={words} onInput={setWords} label="Find a column" />}
      <div class="tb-list">
        {list.map((c) => { const col = sheet.columns[c] as Column; return (
          <button key={c} type="button" data-walk class="tb-line" onClick={() => onPick(c)}><KindMark kind={col.kind} /><span class="tb-line-t">{col.name}</span><span class="tb-count">{KIND_WORD[col.kind]}</span></button>
        ); })}
        {!list.length && <p class="tb-hush">No column is called that.</p>}
      </div>
    </div>
  );
}

function Search({ value, onInput, label, onEnter }: { value: string; onInput: (v: string) => void; label: string; onEnter?: () => void }) {
  return (
    <div class="tb-search">
      <span class="tb-search-ic" aria-hidden="true"><Icon name="search" size={13} /></span>
      <input class="inp" type="text" value={value} placeholder={label} aria-label={label} spellcheck={false} autocomplete="off" onInput={(e) => onInput(e.currentTarget.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.isComposing && onEnter) { e.preventDefault(); onEnter(); } }} />
    </div>
  );
}

const fold = (s: string): string => s.replace(/\s+/g, " ").trim().toLowerCase();
const listed = (f: Filter | null): f is Extract<Filter, { values: string[] }> => f?.is === "any" || f?.is === "none";
/** Numbers that name things (a year, a rating) are picked from a list; amounts have a from and a to. */
const SHORT = 14;
/** More rows than this in the list of values help nobody: the search does. */
const SHOWN = 80;

/**
 * One condition. Each press is a change at once: there is nothing to confirm. `rows` are those the other conditions keep, so
 * the counts say what ticking a value will bring.
 */
export function ConditionPanel({ sheet, column, filter, others, onChange, title }: { sheet: Sheet; column: number; filter: Filter | null; others: readonly Filter[]; onChange: (f: Filter | null) => void; title?: ComponentChildren }) {
  const col = sheet.columns[column] as Column, body = useRef<HTMLDivElement>(null);
  const rows = useMemo(() => (others.length ? keep(sheet, others) : undefined), [sheet, others]);
  const found = useMemo(() => values(sheet, column, rows), [sheet, column, rows]);
  const range = (col.kind === "number" || col.kind === "date") && !listed(filter) && filter?.is !== "has" && (filter?.is === "between" || filter?.is === "outside" || col.kind === "date" || found.length > SHORT);
  // Coming from the list of columns, the keyboard goes on in here.
  useEffect(() => { const el = body.current; if (el && !el.contains(document.activeElement)) el.querySelector<HTMLElement>("input, button")?.focus(); }, []);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: arrow keys move between the controls inside
    <div class="tb-panel" ref={body} onKeyDown={walk}>
      <div class="tb-panel-title">{title ?? <>Only where <b>{col.name}</b> {filter?.is === "outside" || filter?.is === "none" ? "is not…" : "is…"}</>}</div>
      {range ? <Between sheet={sheet} column={column} filter={filter} rows={rows} empties={found.find((v) => !v.value.trim())?.count ?? 0} onChange={onChange} /> : <Values column={column} kind={col.kind} filter={filter} found={found} onChange={onChange} />}
    </div>
  );
}

function Values({ column, kind, filter, found, onChange, plain }: { /** Only ticks: nothing to turn round. */ plain?: boolean; column: number; kind: Kind; filter: Filter | null; found: { value: string; count: number }[]; onChange: (f: Filter | null) => void }) {
  const [words, setWords] = useState("");
  const out = filter?.is === "none", chosen = listed(filter) ? filter.values : [], on = new Set(chosen.map(fold));
  // What is ticked stays in its place while the person ticks; it leads the list the next time.
  const first = useRef(on).current;
  const all = useMemo(() => {
    const have = new Set(found.map((v) => fold(v.value)));
    const lost = chosen.filter((v) => !have.has(fold(v))).map((value) => ({ value, count: 0 }));
    const list = [...lost, ...found];
    return [...list.filter((v) => first.has(fold(v.value))), ...list.filter((v) => !first.has(fold(v.value)))];
  }, [found]);
  const typed = fold(words), list = typed ? all.filter((v) => fold(v.value).includes(typed)) : all;
  const set = (values: string[], leave = out): void => onChange(values.length ? { column, is: leave ? "none" : "any", values } : null);
  const flip = (value: string): void => set(on.has(fold(value)) ? chosen.filter((v) => fold(v) !== fold(value)) : [...chosen, value]);
  const has = filter?.is === "has" ? filter.text : "";
  return (
    <>
      {all.length > 8 && <Search value={words} onInput={setWords} label={`Find in ${many(all.length, "value")}`} onEnter={() => { const one = list[0]; if (one && typed && !on.has(fold(one.value))) flip(one.value); }} />}
      {/* biome-ignore lint/a11y/useSemanticElements: a scrolling list of tick boxes; a fieldset cannot scroll in every engine */}
      <div class="tb-list" role="group" aria-label={out ? "Leave these out" : "Keep these"}>
        {(has || (words.trim() && kind === "text")) && (
          <Tick checked={!!has && fold(has) === (typed || fold(has))} label={<>Contains “{(words.trim() || has).slice(0, 60)}”</>} onChange={(v) => onChange(v ? { column, is: "has", text: words.trim() || has } : null)} />
        )}
        {list.slice(0, SHOWN).map((v) => <Tick key={v.value} checked={on.has(fold(v.value))} label={v.value.trim() ? v.value.replace(/\s+/g, " ").slice(0, 200) : <span class="tb-dim">Empty</span>} count={v.count} onChange={() => flip(v.value)} />)}
        {!list.length && !words.trim() && <p class="tb-hush">This column is empty.</p>}
        {list.length > SHOWN && <p class="tb-hush">{(list.length - SHOWN).toLocaleString("en-US")} more. Type to find one.</p>}
      </div>
      {chosen.length > 0 && !plain && (
        <div class="tb-panel-foot">
          <button type="button" data-walk class="tb-quiet" onClick={() => set(chosen, !out)}>{out ? "Keep only these instead" : "Leave these out instead"}</button>
        </div>
      )}
    </>
  );
}

function Tick({ checked, label, count, onChange }: { checked: boolean; label: ComponentChildren; count?: number; onChange: (v: boolean) => void }) {
  return <div class="tb-tick"><Checkbox checked={checked} onChange={onChange} inputRef={(el) => el?.setAttribute("data-walk", "")} label={<><span class="tb-tick-t">{label}</span>{count !== undefined && <span class="tb-count"><span class="sr-only">, </span>{count.toLocaleString("en-US")}<span class="sr-only"> rows</span></span>}</>} /></div>;
}

const isoOf = (ms: number | undefined): string => { if (ms === undefined || !Number.isFinite(ms)) return ""; const d = new Date(ms); return Number.isNaN(d.getTime()) ? "" : d.toISOString().slice(0, 10); };
const msOf = (iso: string): number | undefined => { const ms = /^\d{4}-\d\d-\d\d$/.test(iso) ? Date.parse(`${iso}T00:00:00Z`) : Number.NaN; return Number.isFinite(ms) ? ms : undefined; };

/** Every one of the days, Monday first. */
const WEEK = [0, 1, 2, 3, 4, 5, 6];
type Spanned = Extract<Filter, { is: "between" | "outside" }>;

function Between({ sheet, column, filter, rows, empties, onChange }: { sheet: Sheet; column: number; filter: Filter | null; rows?: readonly number[]; empties: number; onChange: (f: Filter | null) => void }) {
  const col = sheet.columns[column] as Column, date = col.kind === "date", now = filter?.is === "between" || filter?.is === "outside" ? filter : null, days = filter?.is === "weekday" ? filter.days : [];
  const span = useMemo(() => {
    let low = Number.POSITIVE_INFINITY, high = Number.NEGATIVE_INFINITY;
    const months = new Set<number>(), n = rows ? rows.length : sheet.rows;
    for (let i = 0; i < n; i++) {
      const k = sheet.key(rows ? (rows[i] ?? 0) : i, column);
      if (k === null) continue;
      if (k < low) low = k;
      if (k > high) high = k;
      if (date) { const d = new Date(k); months.add(d.getUTCFullYear() * 12 + d.getUTCMonth()); }
    }
    return { low, high, months: [...months].sort((a, b) => a - b) };
  }, [sheet, rows, column]);
  // The fields keep what is typed even while it is not yet a range (from 100, to 9 on the way to 900).
  const [from, setFrom] = useState(now?.from), [to, setTo] = useState(now?.to), [out, setOut] = useState(now?.is === "outside");
  const wrong = from !== undefined && to !== undefined && from > to;
  const set = (a: number | undefined, b: number | undefined, is: Spanned["is"] = out ? "outside" : "between"): void => {
    setFrom(a); setTo(b);
    if (a !== undefined && b !== undefined && a > b) return;
    onChange(a === undefined && b === undefined ? null : { column, is, ...(a === undefined ? {} : { from: a }), ...(b === undefined ? {} : { to: b }) });
  };
  const other = (f: Filter | null): void => { setFrom(undefined); setTo(undefined); setOut(false); onChange(f); };
  const flip = (day: number): void => { const next = days.includes(day) ? days.filter((d) => d !== day) : [...days, day].sort((a, b) => a - b); other(next.length ? { column, is: "weekday", days: next } : null); };
  const some = Number.isFinite(span.low), show = (n: number): string => (date ? showDate(n) : showNumber(col, n));
  const quick = useMemo(() => (date && some ? spans(span.months) : []), [span]);
  return (
    <>
      {date ? (
        <div class="tb-range">
          <DateField label="From" value={isoOf(from)} onInput={(v) => set(msOf(v), to)} />
          <DateField label="To" value={isoOf(to)} onInput={(v) => { const d = msOf(v); set(from, d === undefined ? undefined : d + DAY - 1); }} />
        </div>
      ) : <Ends step={stepOf(sheet, column)} from={from} to={to} low={some ? span.low : undefined} high={some ? span.high : undefined} onEnds={(a, b) => set(a, b)} />}
      <p class="tb-hush" role="status">{wrong ? "The first one has to be the smaller one." : some ? `The column runs from ${show(span.low)} to ${show(span.high)}.` : `This column has no ${date ? "dates" : "numbers"}.`}</p>
      {quick.length > 1 && (
        // biome-ignore lint/a11y/useSemanticElements: a row of buttons, not form fields
        <div class="tb-quick" role="group" aria-label="Pick a time">
          {quick.map((q) => { const on = from === q.from && to === q.to; return <button key={q.label} type="button" data-walk class="tb-pill" aria-pressed={on} onClick={() => (on ? set(undefined, undefined) : set(q.from, q.to))}>{q.label}</button>; })}
        </div>
      )}
      {date && some && (
        // biome-ignore lint/a11y/useSemanticElements: a row of buttons, not form fields
        <div class="tb-week" role="group" aria-label="Or on these days of the week">
          <p class="tb-hush">Or on these days of the week</p>
          <div class="tb-days">{WEEK.map((d) => <button key={d} type="button" data-walk class="tb-pill" aria-pressed={days.includes(d)} aria-label={WEEKDAYS[d]} title={WEEKDAYS[d]} onClick={() => flip(d)}>{WEEKDAYS[d]?.slice(0, 3)}</button>)}</div>
        </div>
      )}
      {(empties > 0 || filter?.is === "empty") && <div class="tb-list"><Tick checked={filter?.is === "empty"} label="Only the empty ones" count={empties} onChange={(v) => other(v ? { column, is: "empty" } : null)} /></div>}
      {now && !wrong && (from !== undefined || to !== undefined) && (
        <div class="tb-panel-foot"><button type="button" data-walk class="tb-quiet" onClick={() => { setOut(!out); set(from, to, out ? "between" : "outside"); }}>{out ? "Only in this range instead" : "Not in this range instead"}</button></div>
      )}
    </>
  );
}

/** From and to of numbers. "Over 500" is kept as 500.01, and shown the way it was put: the field says "Over" and holds 500. */
function Ends({ step, from, to, low, high, onEnds }: { step: number; from?: number; to?: number; low?: number; high?: number; onEnds: (from: number | undefined, to: number | undefined) => void }) {
  const first = useRef(endsOf(step, from, to)).current, [over] = useState(first.over), [under] = useState(first.under), whole = (n: number): number => Math.round(n * 1e9) / 1e9;
  return (
    <div class="tb-range">
      <NumberField label={over ? "Over" : "From"} value={from === undefined ? null : whole(over ? from - step : from)} step={1} placeholder={low === undefined ? "" : String(low)} onInput={(v) => onEnds(v === null ? undefined : whole(over ? v + step : v), to)} />
      <NumberField label={under ? "Under" : "To"} value={to === undefined ? null : whole(under ? to + step : to)} step={1} placeholder={high === undefined ? "" : String(high)} onInput={(v) => onEnds(from, v === null ? undefined : whole(under ? v - step : v))} />
    </div>
  );
}

/** Only the groups whose own figure lies between two ends. */
export function LimitPanel({ sheet, question: q, onChange, onDone }: { sheet: Sheet; question: Question; onChange: (q: Question) => void; onDone: () => void }) {
  const { groupsWhere: limit, ...bare } = q, body = useRef<HTMLDivElement>(null);
  const [from, setFrom] = useState(limit?.from), [to, setTo] = useState(limit?.to), wrong = from !== undefined && to !== undefined && from > to;
  // How far the figures run without the limit: what there is to choose from.
  const span = useMemo(() => { const all = answer(sheet, bare).groups.flatMap((g) => (g.value === null || g.rest ? [] : [g])).sort((a, b) => (a.value ?? 0) - (b.value ?? 0)); return { low: all[0], high: all.at(-1) }; }, [sheet]);
  useEffect(() => { body.current?.querySelector<HTMLElement>("input")?.focus(); }, []);
  const set = (a: number | undefined, b: number | undefined): void => {
    setFrom(a); setTo(b);
    if (a !== undefined && b !== undefined && a > b) return;
    onChange(a === undefined && b === undefined ? bare : { ...bare, groupsWhere: { ...(a === undefined ? {} : { from: a }), ...(b === undefined ? {} : { to: b }) } });
  };
  return (
    <div class="tb-panel" ref={body}>
      <div class="tb-panel-title">Keep only results…</div>
      <Ends step={figureStep(sheet, q.measure)} from={from} to={to} low={span.low?.value ?? undefined} high={span.high?.value ?? undefined} onEnds={set} />
      <p class="tb-hush" role="status">{wrong ? "The first one has to be the smaller one." : span.low && span.high ? `They run from ${span.low.shown} to ${span.high.shown}.` : ""}</p>
      {limit && <div class="tb-panel-foot"><button type="button" class="tb-quiet" onClick={() => { onChange(bare); onDone(); }}>Keep every result</button></div>}
    </div>
  );
}

/** Which groups stand out among the shares. None ticked: all of them stand alike. */
export function MarkPanel({ sheet, question: q, onChange }: { sheet: Sheet; question: Question; onChange: (q: Question) => void }) {
  const { mark, ...bare } = q, column = q.by?.column ?? 0, body = useRef<HTMLDivElement>(null);
  const found = useMemo(() => values(sheet, column, q.only.length ? keep(sheet, q.only) : undefined), [sheet, column]);
  useEffect(() => { body.current?.querySelector<HTMLElement>("input")?.focus(); }, []);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: arrow keys move between the controls inside
    <div class="tb-panel" ref={body} onKeyDown={walk}>
      <div class="tb-panel-title">Which <b>{sheet.columns[column]?.name}</b> stands out?</div>
      <Values column={column} kind="yesno" plain filter={mark?.length ? { column, is: "any", values: mark } : null} found={found} onChange={(f) => onChange(f?.is === "any" ? { ...bare, mark: f.values } : bare)} />
    </div>
  );
}

/** Whole months or years the dates really cover, ready to press: at most a dozen. */
function spans(months: readonly number[]): { label: string; from: number; to: number }[] {
  const span = (label: string, first: number, count: number) => ({ label, from: Date.UTC(0, first), to: Date.UTC(0, first + count) - 1 });
  const at = (m: number): number => m - 1900 * 12, years = [...new Set(months.map((m) => Math.floor(m / 12)))];
  if (months.length <= 12) return months.map((m) => { const { from, to } = span("", at(m), 1); return { label: showDate(from, "month").replace(years.length === 1 ? /\s+\d{4}$/ : /$^/, ""), from, to }; });
  return years.slice(-12).map((y) => { const s = span(String(y), at(y * 12), 12); return s; });
}

/** A panel's width, kept inside a narrow window. */
export function usePanelWidth(want = 288): number {
  const [w, setW] = useState(want);
  useLayoutEffect(() => { setW(Math.min(want, Math.max(220, window.innerWidth - 16))); }, [want]);
  return w;
}
