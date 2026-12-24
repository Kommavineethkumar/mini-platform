// Working a column out: say it in plain words, or press the words of a sentence until it says what is wanted, with the first results
// under it all the while. Typing only fills the sentence in (work/read.ts); what counts is what the sentence says. Nothing is added
// here: the app does that with the work it is handed.
import type { ComponentChildren } from "preact";
import { useEffect, useId, useMemo, useRef, useState } from "preact/hooks";
import { Icon, NumberField, Popover, useKeepFocus } from "@mini/kit";
import { showDate } from "../ask";
import type { Filter, Kind, Sheet, Term, Work } from "../types";
import { cutShort, digitWords, filterFrom, isCol, kindOf, kindsFor, nameFor, read, sayWork, testFrom, withDigits, workWords, type WorkPart, type WorkSlot } from "../work";
import { firstTest } from "../work/start";
import { BETWEEN, betweenWords, OPS, PARTS } from "../work/say";
import { columnOption, ConditionPanel, type OptionGroup, Options, under, usePanelWidth } from "./Choices";
import "./tables.css";

export interface WorkBoxProps {
  sheet: Sheet;
  work: Work | null;
  onWork: (work: Work) => void;
  /** What the person called it. "": it is called by what it is (`nameFor`). */
  name: string;
  onName: (name: string) => void;
  /** The columns it may be worked out from. Left out: all. */
  from?: (column: number) => boolean;
  /** The sheet with the column in it, and where: its first results are shown. */
  tried: { sheet: Sheet; column: number } | null;
  /** The column that is worked out another way: its own name is not taken. */
  at?: number;
  /** One quiet line on what the file will hold. */
  foot?: ComponentChildren;
}

type What = Exclude<WorkSlot, never> | "kind" | "number" | "percent";
interface Open { what: What; slot: WorkSlot | "kind"; x: number; y: number; /** The column a new condition is about, before anything is chosen for it. */ filter?: Filter | null; column?: number }
const TITLE: Record<What, string> = { a: "Which column", b: "Which column", col: "Which column", op: "What to do with them", digits: "How exact", part: "Which part", between: "What stands between", test: "When", then: "What to write", other: "What to write otherwise", kind: "Work out something else", number: "A number", percent: "A percentage" };
/** Rows shown before anything is added, and how many are gone through to count those without a result. */
const SHOWN = 4, COUNTED = 50_000;

export function WorkBox({ sheet, work: w, onWork, name, onName, from = () => true, tried, at = -1, foot }: WorkBoxProps) {
  const root = useRef<HTMLDivElement>(null), id = useId(), [open, setOpen] = useState<Open | null>(null), [words, setWords] = useState(""), [note, setNote] = useState(""), width = usePanelWidth();
  useKeepFocus(root);
  const cells = useMemo(() => ({ column: (c: number) => sheet.columns[c], key: (r: number, c: number) => sheet.key(r, c), text: (r: number, c: number) => sheet.text(r, c) }), [sheet]);
  const every = (): number[] => Array.from({ length: sheet.rows }, (_, r) => r);
  const put = (next: Work): void => onWork(withDigits(next, cells, every)), change = (next: Work): void => { setOpen(null); put(next); };
  const kinds = useMemo(() => kindsFor(sheet).filter((k) => usable(k.work)), [sheet]);
  function usable(x: Work): boolean { return "col" in x ? from(x.col) : x.do === "days" ? from(x.from) && from(x.to) : x.do === "join" ? from(x.a) && from(x.b) : x.do !== "math" || [x.a, x.b].every((t) => !isCol(t) || from(t.col)); }

  // ------------------------------------------------------------------ in plain words
  const hear = (typed: string, asked: boolean): void => {
    const r = read(sheet, typed), fits = r.work && usable(r.work) ? r.work : null;
    // While it is being typed only what is certain counts; the rest is said once the person has finished.
    if (fits && (r.sure || asked)) { put(fits); if (r.name) onName(r.name); }
    setNote(asked ? (r.work && !fits ? "This would go round in a circle: that column is worked out from this one." : r.note ?? "") : "");
  };

  // ------------------------------------------------------------------ the sentence
  const press = (what: What, slot: Open["slot"]) => (e: MouseEvent) => { const el = e.currentTarget as HTMLElement; el.focus({ preventScroll: true }); setOpen({ what, slot, ...under(el) }); };
  const panels = new Set<What>(["test", "then", "other", "number", "percent"]);
  const whatOf = (slot: WorkSlot): What => { const t: Term | null = w?.do === "math" && (slot === "a" || slot === "b") ? w[slot] : null; return t && !isCol(t) ? (t.percent ? "percent" : "number") : slot; };
  const parts = useMemo(() => (w ? sayWork(w, (c) => sheet.columns[c], cutShort(w, cells, sheet.rows)) : []), [sheet, w]);
  const draw = (p: WorkPart, i: number) => {
    const slot = p.slot, comma = parts[i + 1]?.text.startsWith(",") && !parts[i + 1]?.slot ? "," : "";
    if (!slot) return i > 0 ? p.text.replace(/^,/, "") : p.text;
    const what = whatOf(slot);
    return <span key={slot} class="tb-hold"><button type="button" class="tb-word" aria-haspopup={panels.has(what) ? "dialog" : "listbox"} aria-expanded={open?.slot === slot} title={TITLE[what]} onClick={press(what, slot)}>{p.text}</button>{comma}</span>;
  };
  const called = name || (w ? nameFor(sheet, w, at) : "");

  // ------------------------------------------------------------------ what a word can be instead
  const ofKind = (kind: Kind | null, now: number): OptionGroup => ({ options: sheet.columns.flatMap((c, i) => ((kind === null || c.kind === kind) && !c.unnamed && from(i) ? [columnOption(sheet, i, i === now)] : [])) });
  const lists = (what: What, slot: Open["slot"]): { groups: OptionGroup[]; pick: (v: string) => void } | null => {
    if (what === "kind") return {
      groups: [{ options: kinds.map((k) => ({ value: k.kind, label: k.label, sub: k.example, chosen: !!w && kindOf(w) === k.kind })) }],
      pick: (v) => { const k = kinds.find((x) => x.kind === v); if (k) { if (at < 0) onName(""); change(k.work); } },
    };
    if (!w) return null;
    if (w.do === "math") {
      if (what === "a" || what === "b") {
        const now = w[what], other = w[what === "a" ? "b" : "a"], number = isCol(other);
        return {
          groups: [ofKind("number", isCol(now) ? now.col : -1), ...(number ? [{ title: "Or", options: [{ value: "number", label: "A number…" }, { value: "percent", label: "A percentage…" }] }] : [])],
          pick: (v) => {
            if (v === "number" || v === "percent") { setOpen((o) => (o ? { ...o, what: v } : o)); return; }
            // A percentage of a column has its percentage in front: with a column there it is a product.
            change({ ...w, op: w.op === "of" && what === "a" ? "times" : w.op, [what]: { col: Number(v) }, digits: -1 });
          },
        };
      }
      if (what === "op") {
        const rate = [w.a, w.b].find((t): t is { n: number; percent: true } => !isCol(t) && !!t.percent), one = [w.a, w.b].find(isCol);
        // "10% of Amount", "Amount plus 10%", "Amount minus 10%": whole, for the words change their places.
        if (rate && one) {
          const ways: Work[] = [{ ...w, op: "of", a: rate, b: one }, { ...w, op: "plus", a: one, b: rate }, { ...w, op: "minus", a: one, b: rate }];
          return { groups: [{ options: ways.map((x, i) => ({ value: String(i), label: workWords(x, (c) => sheet.columns[c]), chosen: x.do === "math" && x.op === w.op })) }], pick: (v) => change({ ...(ways[Number(v)] as typeof w), digits: -1 }) };
        }
        return { groups: [{ options: (["plus", "minus", "times", "by"] as const).map((op) => ({ value: op, label: OPS[op], chosen: op === w.op })) }], pick: (v) => change({ ...w, op: v as typeof w.op, digits: -1 }) };
      }
      if (what === "digits") return { groups: [{ options: [...new Set([0, 1, 2, 3, 4, w.digits])].sort((a, b) => a - b).map((d) => ({ value: String(d), label: digitWords(d), chosen: d === w.digits })) }], pick: (v) => change({ ...w, digits: Number(v) }) };
      return null;
    }
    if (w.do === "days") return { groups: [ofKind("date", what === "a" ? w.from : w.to)], pick: (v) => change(what === "a" ? { ...w, from: Number(v) } : { ...w, to: Number(v) }) };
    if (w.do === "part" && what === "part") {
      const day = firstDate(sheet, w.col), at = new Date(day);
      const like = { month: at.toLocaleString("en-US", { month: "long", timeZone: "UTC" }), monthyear: at.toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }), year: String(at.getUTCFullYear()), weekday: showDate(day, "weekday") };
      return { groups: [{ options: (Object.keys(PARTS) as (keyof typeof PARTS)[]).map((v) => ({ value: v, label: PARTS[v], sub: like[v], chosen: v === w.part })) }], pick: (v) => change({ ...w, part: v as typeof w.part }) };
    }
    if (w.do === "word" && what === "part") return { groups: [{ options: (["first", "last"] as const).map((v) => ({ value: v, label: `${v} word`, chosen: v === w.which })) }], pick: (v) => change({ ...w, which: v as typeof w.which }) };
    if (w.do === "join") {
      if (what === "between") return { groups: [{ options: [...new Set([...BETWEEN.map(([v]) => v), w.between])].map((v) => ({ value: v, label: betweenWords(v), chosen: v === w.between })) }], pick: (v) => change({ ...w, between: v }) };
      return { groups: [ofKind(null, what === "a" ? w.a : w.b)], pick: (v) => change({ ...w, [what]: Number(v) }) };
    }
    if (w.do === "when" && what === "col") return { groups: [ofKind(null, w.col)], pick: (v) => { const c = Number(v), test = firstTest(sheet, c); put({ ...w, col: c, test }); setOpen((o) => (o ? { ...o, what: "test", filter: filterFrom(sheet, c, test) } : o)); } };
    if (what === "col" && "col" in w) return { groups: [ofKind(w.do === "share" ? "number" : w.do === "word" ? "text" : "date", w.col)], pick: (v) => change({ ...w, col: Number(v) } as Work) };
    return slot === "kind" ? null : null;
  };

  const panel = () => {
    if (!open) return null;
    const { what, slot } = open, shut = (): void => setOpen(null), key = `${slot} ${what}`, list = lists(what, slot);
    if (list) return <Popover key={key} role="listbox" x={open.x} y={open.y} width={what === "kind" ? width : Math.min(width, 256)} label={TITLE[what]} onClose={shut}><Options groups={list.groups} onPick={list.pick} /></Popover>;
    if (!w) return null;
    if (w.do === "math" && (what === "number" || what === "percent") && (slot === "a" || slot === "b")) {
      const now = w[slot], percent = what === "percent", start = !isCol(now) && !!now.percent === percent ? now.n : null;
      const set = (n: number): void => {
        // The number may have changed its place since the first key: it is whichever side is no column.
        const mine = !isCol(w.a) ? "a" : !isCol(w.b) ? "b" : slot, t: Term = { n, ...(percent ? { percent: true } : {}) }, other = w[mine === "a" ? "b" : "a"];
        // A percentage of a column is said with the percentage first, and the word that is marked goes along.
        const first = percent && (w.op === "times" || w.op === "of");
        setOpen((o) => (o ? { ...o, slot: first ? "a" : mine } : o));
        put(first ? { ...w, op: "of", a: t, b: other, digits: -1 } : { ...w, op: w.op === "of" ? "times" : w.op, [mine]: t, digits: -1 });
      };
      return <Popover key="number" role="dialog" x={open.x} y={open.y} width={Math.min(width, 256)} label={TITLE[what]} onClose={shut}><NumberPanel percent={percent} start={start} onNumber={set} onColumn={() => setOpen({ ...open, what: slot })} onDone={shut} /></Popover>;
    }
    if (w.do !== "when") return null;
    if (what === "then" || what === "other") return <Popover key={key} role="dialog" x={open.x} y={open.y} width={Math.min(width, 256)} label={TITLE[what]} onClose={shut}><TextPanel title={TITLE[what]} start={w[what]} onText={(t) => put({ ...w, [what]: t })} onDone={shut} /></Popover>;
    if (what !== "test") return null;
    const filter = open.filter === undefined ? filterFrom(sheet, w.col, w.test) : open.filter;
    return (
      <Popover key={key} role="dialog" x={open.x} y={open.y} width={width} label={`When ${sheet.columns[w.col]?.name ?? ""} is`} onClose={shut}>
        <ConditionPanel key={w.col} sheet={sheet} column={w.col} filter={filter} others={NONE} title={<>When <b>{sheet.columns[w.col]?.name}</b> {filter?.is === "none" || filter?.is === "outside" ? "is not…" : "is…"}</>}
          onChange={(f) => { setOpen({ ...open, filter: f }); const test = f && testFrom(sheet, f); if (test) put({ ...w, test }); }} />
        <div class="tb-panel tb-work-other"><button type="button" class="tb-quiet" onClick={() => setOpen({ ...open, what: "col" })}>Go by another column</button></div>
      </Popover>
    );
  };

  return (
    <div ref={root} class="tb-work">
      <div class="tb-ask">
        <form class="tb-ask-line" onSubmit={(e) => { e.preventDefault(); if (words.trim()) hear(words, true); }}>
          <input class="inp" type="text" value={words} maxLength={300} placeholder="Type it, or press the words" aria-label="What the column should hold, in your own words" aria-describedby={note ? id : undefined} autocomplete="off" enterkeyhint="go"
            onInput={(e) => { const t = e.currentTarget.value; setWords(t); hear(t, false); }} onKeyDown={(e) => { if (e.key === "Enter" && (e.isComposing || e.keyCode === 229)) e.preventDefault(); }} />
          <span class="tb-ask-end">{words.trim() && <button type="submit" class="tb-go" aria-label="Fill in the sentence" title="Fill in the sentence"><Icon name="down" size={14} /></button>}</span>
        </form>
        <div class="tb-note" id={id} role="status">{note && <span>{note}</span>}</div>
      </div>
      {w && (
        // biome-ignore lint/a11y/useSemanticElements: a sentence whose words are buttons, not a set of form fields
        <div class="tb-say" role="group" aria-label="The new column">
          <span class="tb-work-name" data-says={called || "Name"}><input class="tb-word" type="text" value={called} maxLength={200} aria-label="Name of the column" title="Name of the column" spellcheck={false} autocomplete="off" onInput={(e) => onName(e.currentTarget.value)} onFocus={(e) => e.currentTarget.select()} /></span>
          {" is "}{parts.map(draw)}{"\u00a0 "}
          <span class="tb-adds"><button type="button" class="tb-word" aria-haspopup="listbox" aria-expanded={open?.slot === "kind"} onClick={press("kind", "kind")}>Something else…</button></span>
        </div>
      )}
      {w && tried && <Peek tried={tried} uses={[...new Set(usedBy(w))]} />}
      {foot && <p class="tb-hush tb-work-foot">{foot}</p>}
      {panel()}
    </div>
  );
}

const NONE: readonly Filter[] = [];
const usedBy = (w: Work): number[] => (w.do === "math" ? [w.a, w.b].flatMap((t) => (isCol(t) ? [t.col] : [])) : w.do === "days" ? [w.from, w.to] : w.do === "join" ? [w.a, w.b] : [w.col]);
const firstDate = (sheet: Sheet, c: number): number => { for (let r = 0; r < Math.min(sheet.rows, 2_000); r++) { const k = sheet.key(r, c); if (k !== null) return k; } return Date.UTC(2026, 2, 2); };

/** The first results beside what they were worked out from, and how many rows have none. */
function Peek({ tried: { sheet, column }, uses }: { tried: { sheet: Sheet; column: number }; uses: number[] }) {
  const { rows, none } = useMemo(() => {
    const good: number[] = [];
    let none = 0;
    for (let r = 0; r < sheet.rows && r < COUNTED; r++) { if (sheet.text(r, column).trim()) { if (good.length < SHOWN) good.push(r); } else none++; }
    return { rows: good.length ? good : Array.from({ length: Math.min(SHOWN, sheet.rows) }, (_, r) => r), none: sheet.rows > COUNTED ? 0 : none };
  }, [sheet, column]);
  const cols = [...uses.filter((c) => c >= 0), column], side = (c: number): string | undefined => (sheet.columns[c]?.kind === "number" ? "n" : undefined);
  if (!sheet.rows) return null;
  return (
    <div class="tb-peek">
      <table>
        <caption class="sr-only">The first results</caption>
        <thead><tr>{cols.map((c) => <th key={c} scope="col" class={side(c)}>{sheet.columns[c]?.name}</th>)}</tr></thead>
        <tbody>{rows.map((r) => <tr key={r}>{cols.map((c) => <td key={c} class={side(c)} title={sheet.text(r, c).length > 24 ? sheet.text(r, c).slice(0, 300) : undefined}>{sheet.text(r, c).replace(/\s+/g, " ").slice(0, 200) || <span class="tb-dim">Empty</span>}</td>)}</tr>)}</tbody>
      </table>
      {none > 0 && <p class="tb-hush">{none === sheet.rows ? "No row has a result: there is nothing to work with in these cells." : `${none.toLocaleString("en-US")} of ${sheet.rows.toLocaleString("en-US")} rows ${none === 1 ? "stays empty, as a cell it needs" : "stay empty, as a cell they need"} is empty or does not fit.`}</p>}
    </div>
  );
}

function NumberPanel({ percent, start, onNumber, onColumn, onDone }: { percent: boolean; start: number | null; onNumber: (n: number) => void; onColumn: () => void; onDone: () => void }) {
  const [n, setN] = useState<number | null>(start), body = useRef<HTMLDivElement>(null);
  useEffect(() => { body.current?.querySelector<HTMLInputElement>("input")?.select(); }, []);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Return closes the panel, as a press outside does
    <div class="tb-panel" ref={body} onKeyDown={(e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); onDone(); } }}>
      <NumberField label={percent ? "Percentage" : "Number"} value={n} step={1} placeholder={percent ? "10" : "2"} onInput={(v) => { setN(v); if (v !== null && Number.isFinite(v)) onNumber(v); }} />
      <div class="tb-panel-foot"><button type="button" class="tb-quiet" onClick={onColumn}>Use a column instead</button></div>
    </div>
  );
}

function TextPanel({ title, start, onText, onDone }: { title: string; start: string; onText: (t: string) => void; onDone: () => void }) {
  const [text, setText] = useState(start), body = useRef<HTMLInputElement>(null);
  useEffect(() => { body.current?.focus(); body.current?.select(); }, []);
  const set = (t: string): void => { setText(t); onText(t); };
  return (
    <div class="tb-panel">
      <div class="tb-panel-title">{title}</div>
      <input ref={body} class="inp" type="text" value={text} maxLength={200} aria-label={title} placeholder="Nothing" autocomplete="off" onInput={(e) => set(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); onDone(); } }} />
      {text.trim() && <div class="tb-panel-foot"><button type="button" class="tb-quiet" onClick={() => { set(""); onDone(); }}>Leave it empty</button></div>}
    </div>
  );
}
