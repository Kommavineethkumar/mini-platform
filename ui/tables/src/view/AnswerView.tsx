// The answer: one figure first, large, with words that say what it is, then the groups it is made of, as bars or over time.
// Pressing any figure asks the app to show the rows behind it. Nothing is worked out here (ask/answer.ts did that), and what
// the figures leave out is said beside them, not in a tooltip.
import { useMemo, useRef, useState } from "preact/hooks";
import { Button, RollingTally, useListMotion } from "@mini/kit";
import type { Answer, Group, Sheet } from "../types";
import { scaleOf, share } from "./chartMath";
import { forms } from "./gridMath";
import { type Step, TimeChart } from "./TimeChart";
import { answerTable, figureTitle, leftWords, many } from "./words";
import "./tables.css";

export interface AnswerViewProps {
  sheet: Sheet;
  answer: Answer;
  /** Whose rows are shown: a group by its place, all of them, or nobody's. */
  chosen: number | "all" | null;
  onChoose: (g: number | "all" | null) => void;
  /** Say "Copied" by returning nothing or a promise that comes good. Left out: the app offers it itself. */
  onCopy?: (form: { text: string; html: string }) => unknown;
  /** What else has to be known about the figure, such as a file that is only partly open. */
  note?: string;
  /** Where the question came from, when it was not the person alone who put it. */
  origin?: string;
}

/** Shown before "Show all", and added by each press when there are very many. */
const FIRST = 12, MORE = 200;

export function AnswerView({ sheet, answer: a, chosen, onChoose, onCopy, note, origin }: AnswerViewProps) {
  const { question: q, groups } = a, m = q.measure, title = figureTitle(sheet, m), by = q.by ? sheet.columns[q.by.column] : undefined;
  const [open, setOpen] = useState(0), [asList, setAsList] = useState(false), [copied, setCopied] = useState(false), timer = useRef(0);
  const look = m.of === "rows" || m.of === "different" ? undefined : sheet.columns[m.column]?.look;
  // An earliest or latest date has no length, so it gets no bar.
  const dated = m.of !== "rows" && m.of !== "different" && sheet.columns[m.column]?.kind === "date";
  const steps = useMemo<Step[]>(() => {
    if (by?.kind !== "date" || dated || (q.order && q.order !== "own")) return [];
    return groups.flatMap((g, i) => (g.rest || (g.rows.length > 0 && sheet.key(g.rows[0] ?? 0, q.by?.column ?? 0) === null) ? [] : [{ g, i }]));
  }, [a]);
  const time = steps.length > 1, chart = time && !asList, timed = new Set(chart ? steps.map((s) => s.i) : []);
  const listed = groups.flatMap((g, i) => (timed.has(i) ? [] : [{ g, i }]));
  const left = leftWords(sheet, a);

  const copy = async () => {
    try { await onCopy?.(forms(answerTable(sheet, a), true)); } catch { return; }
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), 1_600);
  };
  const none = !a.rows.length;
  return (
    <section class="tb-answer" aria-label="The answer"><div class="tb-answer-in">
      <div class="tb-answer-say"><div class="tb-answer-top">
        <button type="button" class="tb-figure" aria-pressed={chosen === "all"} aria-label={`${title}: ${a.all.shown}, from ${many(a.rows.length, "row")}. ${chosen === "all" ? "These rows are shown" : "Show these rows"}`} disabled={none} onClick={() => onChoose(chosen === "all" ? null : "all")}>
          <span class="tb-title">{title}</span>
          <RollingTally class="tb-big" value={a.all.shown} />
          <span class="tb-from">{none ? "No row fits these conditions" : m.of === "rows" ? (a.rows.length < sheet.rows ? `of ${many(sheet.rows, "row")}` : "in the whole table") : a.rows.length < sheet.rows ? `from ${a.rows.length.toLocaleString("en-US")} of ${many(sheet.rows, "row")}` : `from all ${many(sheet.rows, "row")}`}</span>
        </button>
        {!none && onCopy && <span class="tb-copy" aria-live="polite"><Button size="sm" kind="ghost" icon={copied ? "check" : "copy"} onClick={copy}>{copied ? "Copied" : "Copy"}</Button></span>}
      </div>
      {(left || note) && <p class="tb-left">{[left, note].filter(Boolean).join(" ")}</p>}
        {origin && <p class="tb-left">{origin}</p>}</div>
      {!none && groups.length > 0 && <div class="tb-answer-show">
      {chart && <TimeChart steps={steps} look={look} chosen={typeof chosen === "number" ? chosen : null} onChoose={onChoose} label={`${title} over time`} />}
      {listed.length > 0 && !none && <Bars key={q.by?.column} list={listed} plain={dated || (chart && listed.length < 3)} view={`${q.by?.column} ${m.of}`} chosen={chosen} onChoose={onChoose} most={open || FIRST} name={`${title} for each ${by?.name ?? "group"}`} />}
      <div class="tb-under-row">
        {listed.length > FIRST && !none && ((open || FIRST) < listed.length
          ? <button type="button" class="tb-quiet" onClick={() => setOpen(listed.length <= MORE ? listed.length : (open || 0) + MORE)}>{listed.length <= MORE ? `Show all ${listed.length}` : `Show ${Math.min(MORE, listed.length - (open || FIRST))} more of ${listed.length.toLocaleString("en-US")}`}</button>
          : <button type="button" class="tb-quiet" onClick={() => setOpen(0)}>Show the first {FIRST}</button>)}
        {time && <button type="button" class="tb-quiet" onClick={() => setAsList(!asList)}>{asList ? "Show as a chart" : "Show as a list"}</button>}
      </div>
      </div>}
    </div></section>
  );
}

function Bars({ list, plain, view, chosen, onChoose, most, name }: { list: { g: Group; i: number }[]; plain: boolean; view: string; chosen: number | "all" | null; onChoose: (g: number | null) => void; most: number; name: string }) {
  const root = useRef<HTMLDivElement>(null), [stop, setStop] = useState(0);
  // The chosen one is never behind "Show all".
  const at = list.findIndex((x) => x.i === chosen), shown = list.slice(0, Math.max(most, at + 1));
  useListMotion(root, shown.map((x) => x.g.label), { view });
  const scale = scaleOf(list.flatMap((x) => (x.g.value === null ? [] : [x.g.value]))), low = Math.min(0, ...list.map((x) => x.g.value ?? 0)), high = Math.max(0, ...list.map((x) => x.g.value ?? 0));
  // Bars run to the longest one, not to a round number: there is no axis to be round for.
  const span = { ...scale, low, high: high === low ? low + 1 : high }, zero = share(0, span);
  const wide = Math.min(26, Math.max(6, ...shown.map((x) => x.g.label.length))), digits = Math.max(3, ...shown.map((x) => x.g.shown.length));
  const focusAt = at >= 0 ? at : Math.min(stop, shown.length - 1);
  const keys = (e: KeyboardEvent): void => {
    const step = { ArrowDown: 1, ArrowUp: -1, Home: -Infinity, End: Infinity }[e.key];
    if (step === undefined) return;
    e.preventDefault();
    const all = [...(root.current?.querySelectorAll<HTMLElement>(".tb-bar") ?? [])], now = all.indexOf(document.activeElement as HTMLElement), next = Math.max(0, Math.min(all.length - 1, now + step));
    setStop(next); all[next]?.focus();
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: a list of buttons, one for each group, not a set of form fields
    <div ref={root} class={`tb-bars${plain ? " plain" : ""}${at >= 0 ? " picked" : ""}`} role="group" aria-label={name} onKeyDown={keys} style={{ "--tb-label": `${wide}ch`, "--tb-digits": `${digits + 1}ch` }}>
      {shown.map(({ g, i }, k) => {
        const v = g.value, up = (v ?? 0) >= 0, part = v === null || plain ? 0 : Math.abs(share(v, span) - zero) / ((up ? 1 - zero : zero) || 1);
        return (
          <button key={g.label} type="button" class={`tb-bar${g.rest ? " rest" : ""}`} data-flip-key={g.label} tabIndex={k === focusAt ? 0 : -1} aria-pressed={i === chosen} aria-label={`${g.label}: ${g.shown}, ${many(g.rows.length, "row")}`} title={`${g.label}\n${many(g.rows.length, "row")}`}
            onFocus={() => setStop(k)} onClick={() => onChoose(i === chosen ? null : i)}>
            <span class="tb-bar-l">{g.label}</span>
            {!plain && <span class="tb-track" aria-hidden="true"><span class={`tb-run${up ? "" : " down"}`} style={up ? { left: `${zero * 100}%`, right: 0 } : { left: 0, right: `${(1 - zero) * 100}%` }}><span class="tb-fill" style={{ transform: `translateX(${(up ? -1 : 1) * (1 - part) * 100}%)` }} /></span>{low < 0 && <span class="tb-zero" style={{ left: `${zero * 100}%` }} />}</span>}
            <RollingTally class="tb-bar-v" value={g.shown} />
          </button>
        );
      })}
    </div>
  );
}
