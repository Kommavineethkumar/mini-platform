// The editor of the colour rules. Every change is in the table at once, so the table itself is the preview, and beside it a sample
// says how a cell will look. The first rule in the list that fits a cell colours it, so the list has an order. What a rule is and how
// a cell is judged by it is gridRules.ts.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Checkbox, DateField, Field, Icon, IconButton, NumberField, RadioGroup, Segmented, Select, Toggle } from "@mini/kit";
import type { Column, Sheet } from "../types";
import type { GridLayout } from "./gridLayout";
import { HUES, MOST_RULES, type Rule, ruleWords, type Sign, SIGNS, WAY_NAMES, waysFor, type When } from "./gridRules";
import { bestColumn } from "./words";

const DAY = 86_400_000;
const HUE_NAMES = ["Orange", "Blue", "Green", "Pink", "Ochre", "Teal", "Violet", "Red"];
const SIGN_NAMES: Record<Sign, string> = { bold: "Bold words", dot: "A dot", up: "An arrow up", down: "An arrow down", flag: "A flag" };
const isoOf = (ms: number): string => { const d = new Date(ms); return Number.isNaN(d.getTime()) ? "" : d.toISOString().slice(0, 10); };
const newId = (): string => Math.random().toString(36).slice(2, 10);

/** A first guess for a column, so that something is coloured at once: over the middle of a number's reach is for the person to change. */
export function firstRule(sheet: Sheet, col: number, taken: readonly Rule[]): Rule {
  const c = sheet.columns[col], used = new Set(taken.map((r) => r.hue)), hue = Array.from({ length: HUES }, (_, i) => (i + 1) % HUES).find((h) => !used.has(h)) ?? 1, base = { id: newId(), col, hue, by: "value" as const, sign: "bold" as const };
  if (c?.kind === "number" || c?.kind === "date") {
    const some: number[] = [];
    for (let r = 0; r < sheet.rows && some.length < 300; r++) { const k = sheet.key(r, col); if (k !== null) some.push(k); }
    some.sort((a, b) => a - b);
    const mid = some[some.length >> 1] ?? 0;
    return { ...base, when: c.kind === "number" ? { is: "over", n: mid } : { is: "after", day: Math.floor(mid / DAY) * DAY } };
  }
  let text = "";
  for (let r = 0; r < Math.min(sheet.rows, 1_000) && !text; r++) text = sheet.text(r, col).trim();
  return { ...base, when: { is: "text", text: text.length > 60 ? "" : text } };
}
/** The same rule asked in another way, with what was given already kept where it fits. */
function whenAs(is: When["is"], was: When, sheet: Sheet, col: number): When {
  const n = "n" in was ? was.n : "from" in was ? was.from : (() => { const f = firstRule(sheet, col, []); return f.by === "value" && f.when.is === "over" ? f.when.n : 0; })();
  switch (is) {
    case "text": case "has": return { is, text: "text" in was ? was.text : "" };
    case "over": case "under": return { is, n };
    case "between": return "to" in was ? was : { is, from: n, to: n };
    case "before": case "after": { const f = firstRule(sheet, col, []); return { is, day: "day" in was ? was.day : f.by === "value" && f.when.is === "after" ? f.when.day : 0 }; }
    default: return { is: "empty" };
  }
}

export function ColourRules({ sheet, layout, onLayout, column }: { sheet: Sheet; layout: GridLayout; onLayout: (change: Partial<GridLayout>, said?: string) => void; /** Opened from this column's menu: a new rule is about it. */ column?: number }) {
  const rules = (layout.rules ?? []).filter((r) => sheet.columns[r.col]), [at, setAt] = useState<string | null>(null), rule = rules.find((r) => r.id === at);
  const put = (next: Rule[], said?: string) => onLayout({ rules: next.length ? next : undefined }, said);
  const change = (id: string, to: Rule) => put(rules.map((r) => (r.id === id ? to : r)));
  const add = () => { const best = bestColumn(sheet, "sum"), made = firstRule(sheet, column ?? Math.max(0, best), rules); put([...rules, made]); setAt(made.id); };
  const move = (i: number, by: -1 | 1) => { const next = [...rules], [one] = next.splice(i, 1); if (one) next.splice(i + by, 0, one); put(next); };
  // Back in the list the keyboard is on the rule it was in, not on the first of them.
  const list = useRef<HTMLUListElement>(null), was = useRef<string | null>(null);
  useLayoutEffect(() => {
    const from = was.current;
    was.current = at;
    if (!at && from) [...(list.current?.querySelectorAll<HTMLElement>("[data-rule]") ?? [])].find((b) => b.dataset.rule === from)?.focus({ preventScroll: true });
  }, [at]);
  if (rule) return <OneRule key={rule.id} sheet={sheet} rule={rule} onChange={(r) => change(rule.id, r)} onBack={() => setAt(null)} onRemove={() => { setAt(null); put(rules.filter((r) => r !== rule), "Colour rule removed"); }} />;
  return (
    <div class="tb-panel tb-rules">
      <div class="tb-panel-title">{rules.length > 1 ? "The first rule that fits a cell colours it." : rules.length ? "Press the rule to change it." : "Make what matters stand out: a value, a range, or a bar as long as each number."}</div>
      {rules.length > 0 && <ul ref={list} class="tb-rule-list">
        {rules.map((r, i) => (
          <li key={r.id} class={`tb-rule${r.off ? " off" : ""}`}>
            <button type="button" class="tb-rule-open" data-rule={r.id} onClick={() => setAt(r.id)}>
              <Sample rule={r} />
              <span class="tb-rule-t"><span class="tb-rule-col">{sheet.columns[r.col]?.name}</span><span class="tb-rule-w">{ruleWords(sheet, r)}</span></span>
            </button>
            {rules.length > 1 && <><IconButton icon="up" size={24} label={`Put before the rule above it`} disabled={i === 0} onClick={() => move(i, -1)} /><IconButton icon="down" size={24} label={`Put after the rule under it`} disabled={i === rules.length - 1} onClick={() => move(i, 1)} /></>}
            <Toggle on={!r.off} label={`${sheet.columns[r.col]?.name}: ${ruleWords(sheet, r)}`} onChange={(on) => { const { off: _off, ...rest } = r; change(r.id, on ? (rest as Rule) : { ...r, off: true }); }} />
          </li>
        ))}
      </ul>}
      <div class="tb-panel-foot"><Button size="sm" kind={rules.length ? "ghost" : "primary"} disabled={rules.length >= MOST_RULES} onClick={add}><Icon name="plus" size={13} />{rules.length ? "Add another rule" : "Add a rule"}</Button></div>
    </div>
  );
}

/** How a cell looks with this rule. */
function Sample({ rule }: { rule: Rule }) {
  const hue = { "--tb-hue": `var(--peer-${rule.hue})` };
  if (rule.by === "scale") return <span class={`tb-sample scale${rule.turn ? " turn" : ""}`} style={hue} aria-hidden="true"><i /><i /><i /></span>;
  if (rule.by === "bars") return <span class="tb-sample bars" style={hue} aria-hidden="true"><i /><i /><i /></span>;
  return <span class={`tb-sample${rule.sign === "bold" ? " strong" : ""}`} style={hue} aria-hidden="true">{rule.sign !== "bold" && <span class="tb-sign" data-sign={rule.sign} />}Aa</span>;
}

function OneRule({ sheet, rule, onChange, onBack, onRemove }: { sheet: Sheet; rule: Rule; onChange: (r: Rule) => void; onBack: () => void; onRemove: () => void }) {
  const col = sheet.columns[rule.col] as Column, sized = col.kind === "number" || col.kind === "date";
  const onto = (c: number) => {
    const next = sheet.columns[c], fresh = firstRule(sheet, c, []);
    if (rule.by !== "value" && (next?.kind === "number" || next?.kind === "date")) onChange({ ...rule, col: c }); else onChange({ ...fresh, id: rule.id, hue: rule.hue, ...(rule.off ? { off: true } : {}), ...(rule.by === "value" && fresh.by === "value" ? { sign: rule.sign, ...(rule.row ? { row: true } : {}), ...(next?.kind === col.kind ? { when: rule.when } : {}) } : {}) } as Rule);
  };
  const base = { id: rule.id, col: rule.col, hue: rule.hue, ...(rule.off ? { off: true } : {}) };
  const by = (kind: Rule["by"]) => { if (kind === rule.by) return; if (kind === "value") { const f = firstRule(sheet, rule.col, []); onChange({ ...f, ...base } as Rule); } else onChange({ ...base, by: kind }); };
  const w = rule.by === "value" ? rule.when : null, when = (next: When) => { if (rule.by === "value") onChange({ ...rule, when: next }); };
  const unit = col.look.suffix.trim() || col.look.prefix.trim() || undefined;
  return (
    <div class="tb-panel tb-rule-one">
      <div class="tb-rule-top"><IconButton icon="left" size={24} label="Back to the rules" onClick={onBack} /><Sample rule={rule} /><span class="tb-rule-say"><b>{col.name}</b> {ruleWords(sheet, rule).toLowerCase().replace(/“.*”/, () => ruleWords(sheet, rule).match(/“.*”/)?.[0] ?? "")}</span></div>
      <Select label="Column" value={String(rule.col)} options={sheet.columns.map((c, i) => ({ value: String(i), label: c.name }))} onChange={(v) => onto(Number(v))} />
      {sized && <Segmented kind="choice" label="Go by" value={rule.by} onChange={by} items={[{ value: "value", label: "Value" }, { value: "scale", label: "Low to high" }, ...(col.kind === "number" ? [{ value: "bars" as const, label: "Bars" }] : [])]} />}
      {rule.by === "value" && w && <div class="tb-rule-when">
        <Select ariaLabel="Colour when the cell" value={w.is} options={waysFor(col.kind).map((is) => ({ value: is, label: `When it ${WAY_NAMES[is]}` }))} onChange={(is) => when(whenAs(is, w, sheet, rule.col))} />
        {(w.is === "text" || w.is === "has") && <Field ariaLabel="These words" value={w.text} placeholder={w.is === "text" ? "All of the cell" : "Some words"} onInput={(text) => when({ ...w, text })} />}
        {(w.is === "over" || w.is === "under") && <NumberField ariaLabel="This number" value={w.n} step={1} unit={unit} onInput={(n) => { if (n !== null) when({ ...w, n }); }} />}
        {w.is === "between" && <div class="tb-two"><NumberField label="From" value={w.from} unit={unit} onInput={(n) => { if (n !== null) when({ ...w, from: n }); }} /><NumberField label="To" value={w.to} unit={unit} onInput={(n) => { if (n !== null) when({ ...w, to: n }); }} /></div>}
        {(w.is === "before" || w.is === "after") && <DateField label="Day" value={isoOf(w.day)} onInput={(v) => { const d = Date.parse(`${v}T00:00:00Z`); if (!Number.isNaN(d)) when({ ...w, day: d }); }} />}
      </div>}
      <RadioGroup class="tb-hues" label="Colour">{HUE_NAMES.map((name, h) => (
        // biome-ignore lint/a11y/useSemanticElements: colours to pick one from, drawn as buttons
        <button key={name} type="button" role="radio" aria-checked={rule.hue === h} aria-label={name} title={name} class="tb-hue" style={{ "--tb-hue": `var(--peer-${h})` }} onClick={() => onChange({ ...rule, hue: h })}>{rule.hue === h && <Icon name="check" size={12} />}</button>
      ))}</RadioGroup>
      {rule.by === "value" && <>
        <RadioGroup class="tb-signs" label="And without the colour">{SIGNS.map((s) => (
          // biome-ignore lint/a11y/useSemanticElements: as the colours
          <button key={s} type="button" role="radio" aria-checked={rule.sign === s} aria-label={SIGN_NAMES[s]} title={SIGN_NAMES[s]} class="tb-sign-pick" style={{ "--tb-hue": `var(--peer-${rule.hue})` }} onClick={() => onChange({ ...rule, sign: s })}>{s === "bold" ? <b>B</b> : <span class="tb-sign" data-sign={s} />}</button>
        ))}</RadioGroup>
        <Checkbox size="sm" checked={!!rule.row} onChange={(v) => { const { row: _row, ...rest } = rule; onChange(v ? { ...rule, row: true } : rest); }} label="Colour the whole row" />
      </>}
      {rule.by === "scale" && <Checkbox size="sm" checked={!!rule.turn} onChange={(v) => { const { turn: _turn, ...rest } = rule; onChange(v ? { ...rule, turn: true } : rest); }} label="Low is the strong end" />}
      {rule.by !== "value" && <p class="tb-hush">{rule.by === "bars" ? "The longest bar is the highest number. A number under zero goes the other way." : "Five small steps beside each number say the same as the colour."}</p>}
      <div class="tb-panel-foot tb-rule-foot"><Button size="sm" kind="ghost" onClick={onRemove}><Icon name="trash" size={13} />Remove</Button><Button size="sm" onClick={onBack}>Done</Button></div>
    </div>
  );
}
