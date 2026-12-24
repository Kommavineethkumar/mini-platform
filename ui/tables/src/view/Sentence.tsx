// The question as a sentence a person can press: every word that could be otherwise is a quiet button that opens its own
// choices, and what is chosen counts at once. The words come from the engine (ask/say.ts); this draws them and nothing else.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Icon, Popover, useKeepFocus } from "@mini/kit";
import { type Also, canShare, mended, type Part, say } from "../ask";
import type { Every, Question, Sheet } from "../types";
import { ColumnChoice, columnOption, ConditionPanel, LimitPanel, MarkPanel, type OptionGroup, Options, under, usePanelWidth } from "./Choices";
import { canBeLimited, meanChoices, otherWays, periodChoices, pickSizes, pickWays, shareName } from "./further";
import { cap, columnsFor, EVERY, everyName, groupersOf, measureHint, measureName, type Of, orderNames, suits, withFilter, withGroup, withMeasure } from "./words";
import "./tables.css";

export interface SentenceProps { sheet: Sheet; question: Question; onChange: (q: Question) => void }

type What = "measure" | "column" | "by" | "every" | "order" | "add" | "ways" | Exclude<Also, "share"> | { filter: number };
interface Open { what: What; key: string; x: number; y: number; /** The column a new condition is about, once chosen, and where it then stands among the conditions. */ column?: number; at?: number | null }

const MEASURES: readonly Of[] = ["sum", "average", "middle", "lowest", "highest", "rows", "different"];
const TITLE: Record<string, string> = { measure: "What to work out", column: "Which column", by: "One answer for each", every: "Step of time", order: "Order", add: "Add a condition", ways: "Other ways to show this", pick: "Which rows", pickTop: "How many rows", compare: "What to compare", compareWith: "What to compare", mean: "An average or each of them", mark: "What stands out", groupsWhere: "Only some results" };
const PANELS: readonly What[] = ["add", "mark", "groupsWhere"];
const keyOf = (what: What): string => (typeof what === "object" ? `f${what.filter}` : what);

export function Sentence({ sheet, question: q, onChange }: SentenceProps) {
  const root = useRef<HTMLDivElement>(null), [open, setOpen] = useState<Open | null>(null), width = usePanelWidth();
  const parts = useMemo(() => say(sheet, q), [sheet, q]);
  useKeepFocus(root);
  // Another table: what was open was about the last one.
  useEffect(() => setOpen(null), [sheet.columns]);

  // A changed word can leave another one without a meaning: an average has no shares. What no longer fits goes with it.
  const put = (next: Question): void => onChange(mended(sheet, next));
  const change = (next: Question): void => { setOpen(null); put(next); };
  const press = (what: What, key: string) => (e: MouseEvent) => { const el = e.currentTarget as HTMLElement; el.focus({ preventScroll: true }); setOpen({ what, key, ...under(el) }); };
  const word = (what: What, label: ComponentChildren, slot = "") => {
    // "Highest first" and "top 5" open the same choices, and only the one that was pressed is marked.
    const key = slot || keyOf(what), on = open?.key === key;
    return <button key={key} type="button" class="tb-word" aria-haspopup={PANELS.includes(what) || typeof what === "object" ? "dialog" : "listbox"} aria-expanded={on} aria-label={what === "add" ? TITLE.add : undefined} title={typeof what === "object" ? "Change this condition" : TITLE[what]} onClick={press(what, key)}>{label}</button>;
  };
  const draw = (p: Part, i: number) => {
    const slot = p.slot, next = parts[i + 1];
    // A comma stays with the word before it: a line never begins with one.
    const comma = next && !next.slot && !next.also && next.text.startsWith(",") ? "," : "";
    if (!slot && p.also && p.also !== "share") return <span key={`a${p.also}`} class="tb-hold">{word(p.also, p.text, p.also)}{comma}</span>;
    if (!slot) return i > 0 ? p.text.replace(/^,/, "") : p.text;
    if (typeof slot !== "object") { const what = slot === "top" ? "order" : slot; return <span key={`w${slot}`} class="tb-hold">{word(what, p.text, slot)}{comma}</span>; }
    const f = q.only[slot.filter];
    return (
      <span key={`c${slot.filter}-${f?.column ?? i}`} class="tb-hold"><span class="tb-cond">
        {word(slot, p.text)}
        <button type="button" class="tb-drop" aria-label={`Remove: ${p.text}`} title="Remove this condition" onClick={() => change(withFilter(q, slot.filter, null))}><Icon name="x" size={11} /></button>
      </span>{comma}</span>
    );
  };

  const ways = useMemo(() => otherWays(sheet, q), [sheet, q]), groupers = groupersOf(sheet), canGroup = groupers.good.length > 0, hasOrder = parts.some((p) => p.slot === "order" || p.slot === "top");
  const lists = (what: What): { groups: OptionGroup[]; pick: (v: string) => void } | null => {
    const m = q.measure, now = m.of === "rows" ? -1 : m.column;
    if (what === "measure") {
      // Rows on their own are shown, and only counted when there is something to count them for.
      const rows = q.pick && !q.by ? "Show the rows" : undefined, { share: _share, mark: _mark, ...whole } = q;
      const ways = MEASURES.filter((of) => of === "rows" || columnsFor(sheet, of).length).map((of) => ({ value: of as string, label: (of === "rows" && rows) || measureName(of, suits(sheet.columns[now], of) ? sheet.columns[now] : undefined), sub: measureHint(of), chosen: of === m.of && !q.share }));
      const shares = canShare(q) && !q.mean ? [{ value: "share", label: shareName(q), chosen: !!q.share }] : [];
      return { groups: [{ options: [...shares, ...ways] }], pick: (v) => change(v === "share" ? { ...q, share: true } : withMeasure(sheet, whole, v as Of)) };
    }
    if (what === "column" && m.of !== "rows") return { groups: [{ options: columnsFor(sheet, m.of).map((c) => columnOption(sheet, c, c === now)) }], pick: (v) => change({ ...q, measure: { of: m.of, column: Number(v) } }) };
    if (what === "by") return {
      groups: [
        { options: groupers.good.map((c) => columnOption(sheet, c, c === q.by?.column)) },
        { title: "Mostly different in every row", options: groupers.rest.map((c) => columnOption(sheet, c, c === q.by?.column)) },
        ...(q.by ? [{ title: "Or", options: [{ value: "-1", label: "One answer for all of it" }] }] : []),
      ],
      pick: (v) => change(Number(v) === q.by?.column ? q : withGroup(q, Number(v))),
    };
    if (what === "every" && q.by) {
      const by = q.by, now2 = parts.find((p) => p.slot === "every")?.text, alone = !parts.some((p) => p.slot === "by");
      return {
        groups: [
          { options: EVERY.map((v) => ({ value: v, label: everyName(v), chosen: v === (by.every ?? now2) })) },
          // "For each day of the week" leaves its column out, so the way to another one is here.
          ...(alone ? [{ title: "Or", options: [{ value: "by", label: "For each of something else…" }] }] : []),
        ],
        pick: (v) => { if (v === "by") setOpen((o) => (o ? { ...o, what: "by" } : o)); else change({ ...q, by: { ...by, every: v as Every } }); },
      };
    }
    const more = what === "pick" ? pickWays(sheet, q) : what === "pickTop" ? pickSizes(q) : what === "compare" ? periodChoices(sheet, q, 0) : what === "compareWith" ? periodChoices(sheet, q, 1) : what === "mean" ? meanChoices(sheet, q) : what === "ways" ? ways : null;
    if (more) return { groups: more.groups, pick: (v) => change(more.make(v)) };
    if (what === "order") {
      const tops = [...new Set([5, 10, ...(q.top ? [q.top] : [])])].sort((a, b) => a - b), { top: _t, ...all } = q, few = !q.mean && q.by?.every !== "weekday";
      return {
        groups: [
          { title: "Order", options: orderNames(sheet, q).map((o) => ({ ...o, chosen: o.value === q.order })) },
          ...(few ? [{ title: "How many", options: [...tops.map((n) => ({ value: `top${n}`, label: `The first ${n}`, chosen: q.top === n })), { value: "all", label: "All of them", chosen: !q.top && !q.groupsWhere }, ...(canBeLimited(sheet, q) && !q.groupsWhere ? [{ value: "limit", label: "Only some results…" }] : [])] }] : []),
        ],
        pick: (v) => { if (v === "limit") setOpen((o) => (o ? { ...o, what: "groupsWhere" } : o)); else change(v === "all" ? all : v.startsWith("top") ? { ...q, top: Number(v.slice(3)) } : { ...q, order: v as NonNullable<Question["order"]> }); },
      };
    }
    return null;
  };

  const panel = () => {
    if (!open) return null;
    const what = open.what, list = lists(what), shut = () => setOpen(null);
    if ((what === "groupsWhere" || what === "mark") && q.by) return (
      <Popover key={open.key} role="dialog" x={open.x} y={open.y} width={width} label={TITLE[what]} onClose={shut}>
        {what === "mark" ? <MarkPanel sheet={sheet} question={q} onChange={put} /> : <LimitPanel sheet={sheet} question={q} onChange={put} onDone={shut} />}
      </Popover>
    );
    if (list) return <Popover key={`${open.key} ${typeof what === "string" ? what : ""}`} role="listbox" x={open.x} y={open.y} width={Math.min(width, 256)} label={typeof what === "string" ? TITLE[what] : undefined} onClose={shut}><Options groups={list.groups} onPick={list.pick} /></Popover>;
    if (what === "add" && open.column === undefined) return <Popover key={open.key} role="dialog" x={open.x} y={open.y} width={width} label="Add a condition" onClose={shut}><ColumnChoice sheet={sheet} onPick={(column) => setOpen({ ...open, column, at: null })} /></Popover>;
    // A new condition is not among the others until something is chosen for it, and leaves them again when nothing is.
    const at = typeof what === "object" ? (open.at === undefined ? what.filter : open.at) : open.at ?? null, f = at === null ? null : q.only[at] ?? null, column = f?.column ?? open.column;
    if (column === undefined) return null;
    return (
      <Popover key={open.key} role="dialog" x={open.x} y={open.y} width={width} label={`Only where ${sheet.columns[column]?.name ?? ""} is`} onClose={shut}>
        <ConditionPanel key={column} sheet={sheet} column={column} filter={f} others={others(q, at)} onChange={(next) => { const n = q.only.length; setOpen({ ...open, column, at: next ? at ?? n : null }); put(withFilter(q, at, next)); }} />
      </Popover>
    );
  };

  return (
    // biome-ignore lint/a11y/useSemanticElements: a sentence whose words are buttons, not a set of form fields
    <div ref={root} class="tb-say" role="group" aria-label="The question">
      {/* The wide space stays behind at the end of a line, so what can be added begins at the edge like the words above it. */}
      {parts.map(draw)}{"\u2002 "}
      <span class="tb-adds">
        {!q.by && !q.compare && canGroup && word("by", "For each…")}
        {q.only.length < 8 && word("add", <><Icon name="plus" size={11} />{q.only.length ? "Another" : "Add a condition"}</>)}
        {q.by && !hasOrder && word("order", "Order")}
        {ways.groups.some((g) => g.options.length) && word("ways", "Show as…")}
      </span>
      {panel()}
    </div>
  );
}

/** The conditions besides the one being changed. Kept while they are the same ones, so its list of values is not counted anew for every tick. */
let last: { list: Question["only"]; sig: string } = { list: [], sig: "[]" };
function others(q: Question, at: number | null): Question["only"] {
  const list = q.only.filter((_, i) => i !== at), sig = JSON.stringify(list);
  if (sig !== last.sig) last = { list, sig };
  return last.list;
}
