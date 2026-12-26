// The answer: what was asked first, large, with words that say what it is (headline.ts), then what it is made of: bars, a chart over
// time, two periods side by side, or the few rows that were asked for. Pressing any of them asks the app to show the rows behind
// it. Nothing is worked out here (ask/answer.ts did that), and what the figures leave out is said beside them, not in a tooltip.
import { useMemo, useRef, useState } from "preact/hooks";
import { Button, RollingTally, useListMotion } from "@mini/kit";
import type { Answer, Group, Sheet } from "../types";
import { scaleOf, share } from "./chartMath";
import { forms } from "./gridMath";
import { headline, isRowList, toldRows } from "./headline";
import { FewRows } from "./FewRows";
import { stepped } from "./keys";
import { type Step, TimeChart } from "./TimeChart";
import { answerTable, figureTitle, many } from "./words";
import "./tables.css";

export interface AnswerViewProps {
  sheet: Sheet;
  answer: Answer;
  /** Whose rows are shown: a group by its place, all of them, or nobody's. */
  chosen: number | "all" | null;
  onChoose: (g: number | "all" | null) => void;
  /** Goes to one row in the table, for an answer that is a few rows. Left out: they are only read. */
  onRow?: (row: number) => void;
  /** Say "Copied" by returning nothing or a promise that comes good. Left out: the app offers it itself. */
  onCopy?: (form: { text: string; html: string }) => unknown;
  /** What else has to be known about the figure, such as a file that is only partly open. */
  note?: string;
  /** Where the question came from, when it was not the person alone who put it. */
  origin?: string;
  /** The person's clock, in ms since 1970: a month that is still running is said to be. */
  now?: number;
}

/** Shown before "Show all", and added by each press when there are very many. */
const FIRST = 12, MORE = 200;

export function AnswerView({ sheet, answer: a, chosen, onChoose, onRow, onCopy, note, origin, now }: AnswerViewProps) {
  const { question: q, groups } = a, m = q.measure, title = figureTitle(sheet, m), by = q.by ? sheet.columns[q.by.column] : undefined;
  const [open, setOpen] = useState(0), [asList, setAsList] = useState(false), [copied, setCopied] = useState(false), timer = useRef(0);
  const look = m.of === "rows" || m.of === "different" ? undefined : sheet.columns[m.column]?.look;
  // An earliest or latest date has no length, so it gets no bar.
  const dated = m.of !== "rows" && m.of !== "different" && sheet.columns[m.column]?.kind === "date";
  const steps = useMemo<Step[]>(() => {
    // All Mondays together are no moment between a Sunday and a Tuesday: days of the week do not run on, and stay a list.
    if (by?.kind !== "date" || q.by?.every === "weekday" || dated || (q.order && q.order !== "own")) return [];
    return groups.flatMap((g, i) => (g.rest || (g.rows.length > 0 && sheet.key(g.rows[0] ?? 0, q.by?.column ?? 0) === null) ? [] : [{ g, i }]));
  }, [a]);
  const time = steps.length > 1, chart = time && !asList, timed = new Set(chart ? steps.map((s) => s.i) : []);
  const listed = a.change ? [] : groups.flatMap((g, i) => (timed.has(i) ? [] : [{ g, i }]));
  const head = useMemo(() => headline(sheet, a, now), [sheet, a, now]), few = useMemo(() => (isRowList(a) ? toldRows(sheet, a) : []), [sheet, a]);
  const said = [...head.lines, ...(note ? [note] : [])].join(" "), level = a.mean?.value === null || !a.mean ? undefined : { value: a.mean.value, shown: a.mean.shown };

  const copy = async () => {
    try { await onCopy?.(forms(answerTable(sheet, a), true)); } catch { return; }
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), 1_600);
  };
  const none = !a.rows.length, on = head.press !== null && chosen === head.press;
  const figure = <>
    {head.title && <span class="tb-title">{head.title}</span>}
    {head.big && (head.named ? <span class="tb-big named">{head.big}</span> : <RollingTally class="tb-big" value={head.big} />)}
    {head.from && <span class="tb-from">{head.from}</span>}
  </>;
  const leads = !!(head.big || head.from), notes = <>{said && <p class="tb-left">{said}</p>}{origin && <p class="tb-left">{origin}</p>}</>;
  const shows = !none && (groups.length > 0 || few.length > 0), length = few.length || listed.length, most = open || FIRST;
  return (
    <section class="tb-answer" aria-label="The answer"><div class={`tb-answer-in${leads && shows ? " two" : ""}`}>
      {(leads || (onCopy && !none)) && <div class="tb-answer-say">
        <div class="tb-answer-top">
          {!leads ? <span /> : head.press === null && !none ? <div class="tb-figure still">{figure}</div>
            : <button type="button" class="tb-figure" aria-pressed={on} disabled={none} onClick={() => onChoose(on ? null : head.press)}
              aria-label={`${head.said}. ${on ? "These rows are shown" : "Show these rows"}`}>{figure}</button>}
          {!none && onCopy && <span class="tb-copy" aria-live="polite"><Button size="sm" kind="ghost" icon={copied ? "check" : "copy"} onClick={copy}>{copied ? "Copied" : "Copy"}</Button></span>}
        </div>
        {leads && notes}
      </div>}
      {shows && <div class="tb-answer-show">
        {a.change && <Beside groups={groups} chosen={chosen} onChoose={onChoose} plain={dated} />}
        {few.length > 0 && <FewRows key={`${q.pick?.column} ${q.pick?.down}`} list={few.slice(0, most)} onRow={onRow} name={`${sheet.columns[q.pick?.column ?? 0]?.name ?? ""}, ${q.pick?.down ? "from the top" : "from the bottom"}`} />}
        {chart && <TimeChart steps={steps} look={look} level={level} chosen={typeof chosen === "number" ? chosen : null} onChoose={onChoose} label={`${title} over time`} />}
        {listed.length > 0 && <Bars key={`${q.by?.column} ${!!q.share}`} list={listed} plain={dated || (chart && listed.length < 3)} level={level?.value} view={`${q.by?.column} ${m.of}`} chosen={chosen} onChoose={onChoose} most={most} name={`${title} for each ${by?.name ?? "group"}`} />}
        {(length > FIRST || time) && <div class="tb-under-row">
          {length > FIRST && (most < length
            ? <button type="button" class="tb-quiet" onClick={() => setOpen(length <= MORE ? length : (open || 0) + MORE)}>{length <= MORE ? `Show all ${length}` : `Show ${Math.min(MORE, length - most)} more of ${length.toLocaleString("en-US")}`}</button>
            : <button type="button" class="tb-quiet" onClick={() => setOpen(0)}>Show the first {FIRST}</button>)}
          {time && <button type="button" class="tb-quiet" onClick={() => setAsList(!asList)}>{asList ? "Show as a chart" : "Show as a list"}</button>}
        </div>}
        {/* Where the rows lead, what has to be known about them follows. */}
        {!leads && notes}
      </div>}
    </div></section>
  );
}

/** Two periods next to each other, the earlier one first. The later one is what was asked about, so it has the colour. */
function Beside({ groups, chosen, onChoose, plain }: { groups: readonly Group[]; chosen: number | "all" | null; onChoose: (g: number | null) => void; plain: boolean }) {
  const longest = Math.max(...groups.map((g) => Math.abs(g.value ?? 0))) || 1;
  return (
    // biome-ignore lint/a11y/useSemanticElements: two buttons that belong together, not a set of form fields
    <div class="tb-beside" role="group" aria-label="The two periods">
      {groups.map((g, i) => (
        <button key={g.label} type="button" class={`tb-side${i ? " last" : ""}`} aria-pressed={i === chosen} disabled={!g.rows.length} aria-label={`${g.label}: ${g.shown}, ${many(g.rows.length, "row")}`} onClick={() => onChoose(i === chosen ? null : i)}>
          <span class="tb-side-l">{g.label}</span>
          <RollingTally class="tb-side-v" value={g.shown} />
          {!plain && <span class="tb-side-track" aria-hidden="true"><span class="tb-fill" style={{ transform: `translateX(${(Math.abs(g.value ?? 0) / longest - 1) * 100}%)` }} /></span>}
          <span class="tb-from">{g.rows.length ? many(g.rows.length, "row") : "No rows"}</span>
        </button>
      ))}
    </div>
  );
}

function Bars({ list, plain, level, view, chosen, onChoose, most, name }: { list: { g: Group; i: number }[]; plain: boolean; /** The average of them all, drawn as a line across. */ level?: number; view: string; chosen: number | "all" | null; onChoose: (g: number | null) => void; most: number; name: string }) {
  const root = useRef<HTMLDivElement>(null), [stop, setStop] = useState(0);
  // The chosen one is never behind "Show all", and neither is one that was asked for by name.
  const at = list.findIndex((x) => x.i === chosen), shown = list.filter((x, k) => k < most || k <= at || x.g.marked);
  useListMotion(root, shown.map((x) => x.g.label), { view });
  const parts = list.some((x) => x.g.part !== undefined), marks = list.some((x) => x.g.marked), size = (g: Group): number | null => (parts ? g.part ?? null : g.value);
  const all = list.flatMap((x) => { const v = size(x.g); return v === null ? [] : [v]; }), low = Math.min(0, ...all), high = Math.max(0, ...all);
  // Bars run to the longest one, not to a round number: there is no axis to be round for. Shares run to the whole.
  const span = { ...scaleOf(all), low, high: parts ? 1 : high === low ? low + 1 : high }, zero = share(0, span);
  const wide = Math.min(26, Math.max(6, ...shown.map((x) => x.g.label.length + 1))), digits = Math.max(3, ...shown.map((x) => x.g.shown.length));
  const focusAt = at >= 0 ? shown.findIndex((x) => x.i === chosen) : Math.min(stop, shown.length - 1);
  const keys = (e: KeyboardEvent): void => { const next = stepped(e, root.current, ".tb-bar"); if (next !== null) setStop(next); };
  return (
    // biome-ignore lint/a11y/useSemanticElements: a list of buttons, one for each group, not a set of form fields
    <div ref={root} class={`tb-bars${plain ? " plain" : ""}${parts && !plain ? " parts" : ""}${at >= 0 ? " picked" : marks ? " marks" : ""}`} role="group" aria-label={name} onKeyDown={keys} style={{ "--tb-label": `${wide}ch`, "--tb-digits": `${digits + 1}ch`, "--tb-part": `${Math.max(3, ...shown.map((x) => x.g.partShown?.length ?? 0)) + .5}ch` }}>
      {shown.map(({ g, i }, k) => {
        const v = size(g), up = (v ?? 0) >= 0, part = v === null || plain ? 0 : Math.abs(share(v, span) - zero) / ((up ? 1 - zero : zero) || 1);
        const said = `${g.partShown ? `${g.partShown}, ` : ""}${g.shown}`;
        return (
          <button key={g.label} type="button" class={`tb-bar${g.rest ? " rest" : ""}${g.marked ? " marked" : ""}`} data-flip-key={g.label} tabIndex={k === focusAt ? 0 : -1} aria-pressed={i === chosen} aria-label={`${g.label}: ${said}, ${many(g.rows.length, "row")}`} title={`${g.label}\n${many(g.rows.length, "row")}`}
            onFocus={() => setStop(k)} onClick={() => onChoose(i === chosen ? null : i)}>
            <span class="tb-bar-l">{g.label}</span>
            {!plain && <span class="tb-track" aria-hidden="true"><span class={`tb-run${up ? "" : " down"}`} style={up ? { left: `${zero * 100}%`, right: 0 } : { left: 0, right: `${(1 - zero) * 100}%` }}><span class="tb-fill" style={{ transform: `translateX(${(up ? -1 : 1) * (1 - part) * 100}%)` }} /></span>{low < 0 && <span class="tb-zero" style={{ left: `${zero * 100}%` }} />}{level !== undefined && <span class="tb-level" style={{ left: `${share(level, span) * 100}%` }} />}</span>}
            {parts && <RollingTally class="tb-bar-p" value={g.partShown ?? "–"} />}
            <RollingTally class="tb-bar-v" value={g.shown} />
          </button>
        );
      })}
    </div>
  );
}
