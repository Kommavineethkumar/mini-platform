// What "Tidy up" found, as a list: each finding in a sentence, opened to show what it would change, with one button that does it.
// One is open at a time, so there is one button to press and nothing changes that was not on screen. Props in, callbacks out.
import { useMemo, useState } from "preact/hooks";
import { Button, Checkbox, Disclosure, Select } from "@mini/kit";
import { atFirst, type Chosen, type Example, examples, type Finding, marks, type Part, say, size } from "../tidy";
import type { Sheet } from "../types";
import { many } from "./words";
import "./tables.css";

export interface TidyListProps {
  sheet: Sheet;
  findings: readonly Finding[];
  /** The id of the one that is open. */
  open: string | null;
  onOpen: (id: string | null) => void;
  onFix: (f: Finding, chosen: Chosen) => void;
  /** It is meant to be so. */
  onLeave: (f: Finding) => void;
  /** Shows a row in the table. */
  onRow: (row: number, column: number) => void;
  /** The table is being looked at again, so what is said here may be out of date for a moment. */
  busy?: boolean;
}

const FIRST = 6, PARTS = 6, MORE = 20, ROWS = 3;

/** A cell's text with the spaces nobody would see. */
function Cell({ text }: { text: string }) {
  if (!text.trim()) return <span class="tb-tidy-none">nothing</span>;
  return <>{marks(text.length > 80 ? `${text.slice(0, 79)}…` : text).map((m, i) => (m.space ? <span key={i} class="tb-tidy-gap" title="A space">{m.text}</span> : <span key={i}>{m.text}</span>))}</>;
}

export function TidyList({ sheet, findings, open, onOpen, onFix, onLeave, onRow, busy }: TidyListProps) {
  const [all, setAll] = useState(false), at = findings.findIndex((f) => f.id === open), shown = all || at >= FIRST || findings.length === FIRST + 1 ? findings : findings.slice(0, FIRST);
  return (
    <div class="tb-tidy">
      {shown.map((f) => (
        <Disclosure key={f.id} class="tb-tidy-one" title={say.title(sheet, f)} sub={say.where(sheet, f)} open={f.id === open} onToggle={(on) => onOpen(on ? f.id : null)}>
          {f.id === open && <Opened sheet={sheet} f={f} onFix={onFix} onLeave={onLeave} onRow={onRow} busy={busy} />}
        </Disclosure>
      ))}
      {shown.length < findings.length && <button type="button" class="tb-quiet" onClick={() => setAll(true)}>Show {findings.length - shown.length} more</button>}
    </div>
  );
}

function Opened({ sheet, f, onFix, onLeave, onRow, busy }: Pick<TidyListProps, "sheet" | "onFix" | "onLeave" | "onRow" | "busy"> & { f: Finding }) {
  // Only what the person changed is kept, so that it still fits when the table is looked at again.
  const [flipped, setFlipped] = useState<ReadonlySet<string>>(new Set()), [word, setWord] = useState<string>();
  const chosen = useMemo<Chosen>(() => { const parts = new Set(atFirst(f).parts); for (const p of f.parts) if (flipped.has(p.id)) { if (parts.has(p.id)) parts.delete(p.id); else parts.add(p.id); } return { parts, ...(word !== undefined && f.ways?.some((w) => w.text === word) ? { to: word } : {}) }; }, [f, flipped, word]);
  const flip = (p: Part) => () => { const next = new Set(flipped); if (!next.delete(p.id)) next.add(p.id); setFlipped(next); };
  const to = chosen.to ?? f.ways?.[0]?.text, pick = f.what === "spelling" || f.what === "repeated" || (f.what === "empty-columns" && f.parts.length > 1);
  const parts = pick ? f.parts.filter((p) => !f.ways || p.from !== to) : [], n = size(f, chosen), why = say.why(sheet, f), left = say.unclear(f);
  const some = pick || f.what === "empty-columns" ? [] : examples(f, chosen, ROWS);
  return <>
    {why && <p class="tb-tidy-why">{why}</p>}
    {f.ways && f.ways.length > 1 && <div class="tb-tidy-to"><Select label="Write them all as" value={to ?? ""} options={f.ways.map((w) => ({ value: w.text, label: `${w.text} (${many(w.rows, "row")})` }))} onChange={setWord} /></div>}
    {parts.length > 0 && <Parts f={f} parts={parts} to={to} chosen={chosen} flip={flip} onRow={onRow} />}
    {some.length > 0 && <Examples f={f} list={some} rest={n - some.length} onRow={onRow} />}
    {left && <p class="tb-tidy-left">{left}{f.unclear && <> <button type="button" class="tb-tidy-row" onClick={() => onRow(f.unclear?.rows[0] ?? 0, f.column)}>Show row {((f.unclear.rows[0] ?? 0) + 1).toLocaleString("en-US")}</button></>}</p>}
    <div class="tb-tidy-do">
      {f.parts.length > 0 && <Button size="sm" kind="primary" disabled={!n || busy} onClick={() => onFix(f, chosen)}>{say.button(f, chosen)}</Button>}
      <Button size="sm" kind="ghost" onClick={() => onLeave(f)}>Leave as it is</Button>
    </div>
  </>;
}

/** What can be left out one by one. */
function Parts({ f, parts, to, chosen, flip, onRow }: { f: Finding; parts: readonly Part[]; to: string | undefined; chosen: Chosen; flip: (p: Part) => () => void; onRow: TidyListProps["onRow"] }) {
  const [most, setMost] = useState(PARTS), shown = parts.length <= PARTS + 1 ? parts : parts.slice(0, most);
  const row = (r: number): string => (r + 1).toLocaleString("en-US");
  return (
    <ul class="tb-tidy-parts" aria-label="What to change">
      {shown.map((p) => <li key={p.id}>
        <Checkbox checked={chosen.parts.has(p.id)} onChange={flip(p)} label={<span class="tb-tidy-ft"><Cell text={p.from} />{f.what === "spelling" && <><To />{f.ways ? to : p.to}</>}</span>}
          sub={f.what === "repeated" ? `Row ${row(p.kept ?? 0)} stays, ${p.rows.length === 1 ? `row ${row(p.rows[0] ?? 0)} goes` : `rows ${p.rows.slice(0, 3).map(row).join(", ")}${p.rows.length > 3 ? ` and ${p.rows.length - 3} more` : ""} go`}` : f.what === "spelling" ? `${many(p.rows.length, "row")}${p.sure ? "" : ", only looks alike"}` : undefined} />
        {p.rows.length > 0 && <button type="button" class="tb-tidy-row" aria-label={`Show row ${row(p.rows[0] ?? 0)}`} onClick={() => onRow(p.rows[0] ?? 0, Math.max(0, p.column))}>Show</button>}
      </li>)}
      {shown.length < parts.length && <li><button type="button" class="tb-quiet" onClick={() => setMost(most + MORE)}>Show {Math.min(MORE, parts.length - shown.length)} more of {parts.length.toLocaleString("en-US")}</button></li>}
    </ul>
  );
}

const To = () => <span class="tb-tidy-arrow"><span aria-hidden="true">→</span><span class="sr-only"> becomes </span></span>;

/** Some rows as they are and as they will be. */
function Examples({ f, list, rest, onRow }: { f: Finding; list: readonly Example[]; rest: number; onRow: TidyListProps["onRow"] }) {
  const whole = f.what === "empty-rows", kept = f.asNumbers;
  return (
    <ul class="tb-tidy-rows" aria-label="Some of the rows">
      {list.map((e) => <li key={`${e.row} ${e.column}`}>
        <button type="button" class="tb-tidy-row" title="Show it in the table" onClick={() => onRow(e.row, Math.max(0, e.column))}>Row {(e.row + 1).toLocaleString("en-US")}</button>
        {!whole && <span class="tb-tidy-ft"><Cell text={e.from} />{kept && <span class="tb-tidy-none"> as text</span>}<To /><Cell text={e.to} />{kept && <span class="tb-tidy-none"> as a number</span>}</span>}
      </li>)}
      {rest > 0 && <li class="tb-tidy-none">and {rest.toLocaleString("en-US")} more</li>}
    </ul>
  );
}
