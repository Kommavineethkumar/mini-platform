/** biome-ignore-all lint/a11y/useSemanticElements: the tick stands with the words of its cell on one button, which an <input> cannot hold */
// One column of the open row: its name, and its cell to read or to change. What is typed is kept when the field is left, as one step;
// Escape puts back what was there. A cell that is worked out is read, with what works it out under it.
import { Icon, IconButton } from "@mini/kit";
import type { Column, FileSheet } from "@mini/tables";
import { DAY } from "@mini/tables/ask";
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { PickChoice } from "../cells/Choices";
import { Rate, Slide } from "../cells/Inputs";
import { fitsAs, type Kept, kindOf, opens, progressOf, ratingOf, writeNumber, writeProgress } from "../cells/kinds";
import { Bar, OpenLink, Stars, TickBox } from "../cells/Marks";
import { writeDate } from "../dateText";
import type { Desk } from "../desk";
import { huesOf } from "../hues";
import { tickOf, turned } from "../ticks";
import { Chip } from "../views/Chip";
import { DayPick } from "./DayPick";
import { worksOut } from "./rowText";

/** What a field may do with its cell. */
export interface FieldActs {
  /** What is in the field and not kept yet; null: nothing. */
  draft(col: number, text: string | null): void;
  /** Keeps what was typed. */
  keep(): void;
  /** A change made by a press: kept at once. */
  put(col: number, text: string): void;
  /** On to the field after this one. */
  next(col: number): void;
}
export interface FieldProps { sheet: FileSheet; row: number; col: number; id: string; long: boolean; canType: boolean; acts: FieldActs; desk: Desk; /** How the column is drawn (cells/). */ kept?: Kept }

const KIND: Record<Column["kind"], string> = { text: "text", number: "chart", date: "cal", yesno: "check" };
const kindIcon = (c: Column, long: boolean): string => (c.work ? "wand" : long ? "note" : KIND[c.kind]);

export function Labelled({ column, id, long, why, icon, children }: { column: Column; id: string; long: boolean; why?: string | null; icon?: string; children: ComponentChildren }) {
  return (
    <div class="rowf" data-long={long || undefined}>
      <span class="rowf-n" id={`${id}-n`}><Icon name={icon ?? kindIcon(column, long)} size={13} /><span>{column.name}</span></span>
      <div class="rowf-v">{children}{why && <span class="rowf-why" id={`${id}-why`}>{why}</span>}</div>
    </div>
  );
}

/** Makes fields as tall as their words: all of them are asked together, so a long form is laid out twice and not once for each. */
export function grow(fields: Iterable<HTMLTextAreaElement>): void {
  const all = [...fields];
  for (const f of all) f.style.height = "0";
  const tall = all.map((f) => f.scrollHeight);
  all.forEach((f, i) => { f.style.height = tall[i] ? `${tall[i]}px` : ""; });
}
/** A field that is as tall as its words. */
export function Words({ value, col, id, acts, lines, kind, placeholder = "Empty" }: { value: string; col: number; id: string; acts: FieldActs; /** Return begins a new line; otherwise it goes on to the next field. */ lines?: boolean; kind?: "decimal" | "email" | "tel" | "url"; placeholder?: string }) {
  const [draft, setDraft] = useState<string | null>(null), el = useRef<HTMLTextAreaElement>(null), shown = draft ?? value;
  const drawn = useRef(false);
  // The panel measures all of its fields when it opens (Panel.tsx); after that, each its own when its words change.
  useLayoutEffect(() => { if (drawn.current && el.current) grow([el.current]); drawn.current = true; }, [shown]);
  const leave = () => { acts.keep(); setDraft(null); };
  return (
    <textarea ref={el} id={`${id}-f`} data-field={col} class={`rowf-in${kind === "decimal" ? " num" : ""}`} rows={1} aria-labelledby={`${id}-n`} value={shown} placeholder={placeholder} inputMode={kind} autoComplete="off" spellcheck={lines || !kind}
      onInput={(e) => { setDraft(e.currentTarget.value); acts.draft(col, e.currentTarget.value); }} onBlur={leave}
      onKeyDown={(e) => {
        if (e.isComposing || e.keyCode === 229) return;
        if (e.key === "Escape" && draft !== null) { e.preventDefault(); e.stopPropagation(); acts.draft(col, null); setDraft(null); }
        else if (e.key === "Enter" && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && !lines) { e.preventDefault(); leave(); acts.next(col); }
      }} />
  );
}

function Day({ sheet, row, col, id, acts }: FieldProps) {
  const [at, setAt] = useState<{ x: number; y: number; from: HTMLElement }>(), k = sheet.key(row, col), text = sheet.text(row, col);
  const done = (put?: string) => { setAt(undefined); if (put !== undefined) acts.put(col, put); };
  return <>
    <span class="rowf-with"><Words value={text} col={col} id={id} acts={acts} placeholder="No date" />
      <IconButton icon="cal" size={14} label={`Pick a day for ${sheet.columns[col].name}`} haspopup="dialog" expanded={!!at} onClick={(e) => { acts.keep(); const from = e.currentTarget as HTMLElement, r = from.getBoundingClientRect(); setAt(at ? undefined : { x: Math.max(8, r.right - 264), y: r.bottom + 4, from }); }} /></span>
    {at && <DayPick day={k === null ? null : Math.floor(k / DAY)} at={at} onPick={(d) => done(writeDate(sheet, col, d * DAY, row))} onClear={text.trim() ? () => done("") : undefined} onClose={() => setAt(undefined)} />}
  </>;
}

export function Tick({ sheet, row, col, id, acts, canType }: Pick<FieldProps, "sheet" | "row" | "col" | "id" | "acts" | "canType">) {
  const text = sheet.text(row, col), on = tickOf(text) === true;
  return <button type="button" role="checkbox" class="rowf-tick" data-field={canType ? col : undefined} aria-checked={on} aria-labelledby={`${id}-n`} aria-describedby={`${id}-s`} disabled={!canType} onClick={() => acts.put(col, turned(sheet, col, text))}><TickBox on={on} /><span id={`${id}-s`} data-dim={!text.trim() || undefined}>{text.trim() || "Not said"}</span></button>;
}

/** A cell that is only read: all of it, to be selected and copied. */
export const Read = ({ text, blank = "Empty" }: { text: string; blank?: string }) => <div class="rowf-read" data-dim={!text.trim() || undefined}>{text.trim() || blank}</div>;

function Choice({ desk, sheet, row, col, id, acts }: FieldProps) {
  const [at, setAt] = useState<{ x: number; y: number; from: HTMLElement }>(), text = sheet.text(row, col).trim();
  return <>
    <button type="button" id={`${id}-f`} class="rowf-chip" data-field={col} aria-haspopup="dialog" aria-expanded={!!at} aria-labelledby={`${id}-n ${id}-f`} onClick={(e) => { const from = e.currentTarget, r = from.getBoundingClientRect(); setAt(at ? undefined : { x: r.left, y: r.bottom + 4, from }); }}>{text ? <Chip hue={huesOf(sheet, col)(text)}>{text}</Chip> : <span data-dim="">Empty</span>}<Icon name="down" size={12} /></button>
    {at && <PickChoice desk={desk} sheet={sheet} col={col} at={at} from={at.from} canType value={text} onPick={(t) => acts.put(col, t)} onClose={() => setAt(undefined)} />}
  </>;
}
/** The field of a column that is drawn in a way of its own, or undefined where its cell does not fit that. */
function typed(p: FieldProps, free: boolean): ComponentChildren | undefined {
  const { sheet, row, col, id, acts, kept } = p, as = kept?.as, text = sheet.text(row, col), column = sheet.columns[col];
  if (!as || as === "long" || !fitsAs(sheet, row, col, as)) return undefined;
  if (as === "tick") return <Tick {...p} canType={free} />;
  if (!free && !text.trim()) return undefined;
  if (as === "choice") return free ? <Choice {...p} /> : <span class="rowf-mark"><Chip hue={huesOf(sheet, col)(text)}>{text.trim()}</Chip></span>;
  if (as === "rating") return free ? <span class="rowf-rate"><Rate n={ratingOf(sheet, row, col)} label={column.name} field={col} onRate={(n) => acts.put(col, n === null ? "" : writeNumber(sheet, col, n))} /></span> : <span class="rowf-mark"><Stars n={ratingOf(sheet, row, col) ?? 0} /></span>;
  if (as === "progress") { const at = progressOf(sheet, row, col); return free ? <span class="rowf-prog"><Slide p={at} label={column.name} says={(n) => writeProgress(sheet, col, n)} onSlide={(n) => acts.put(col, writeProgress(sheet, col, n))} /><Words value={text} col={col} id={id} acts={acts} kind="decimal" /></span> : <span class="rowf-mark"><Bar p={at ?? 0}>{text}</Bar></span>; }
  const href = opens(as, text);
  return <span class="rowf-with">{free ? <Words value={text} col={col} id={id} acts={acts} kind={as === "link" ? "url" : as === "email" ? "email" : "tel"} /> : <Read text={text} />}{href && <OpenLink as={as} href={href} tab />}</span>;
}

export function RowField(p: FieldProps) {
  const { sheet, row, col, id, canType, acts, kept } = p, column = sheet.columns[col], text = sheet.text(row, col), why = worksOut(sheet, row, col), free = canType && why === null;
  const long = kept?.as ? kept.as === "long" : p.long, plain = kept?.as === "long", tick = tickOf(text);
  const inside = typed(p, free) ?? (column.kind === "yesno" && tick !== undefined && !plain ? <Tick {...p} canType={free} /> : !free ? <Read text={text} blank={why === null ? "Empty" : "Nothing comes out for this row"} />
    : column.kind === "date" && !plain ? <Day {...p} /> : <Words value={text} col={col} id={id} acts={acts} lines={long || text.includes("\n")} kind={column.kind === "number" ? "decimal" : undefined} />);
  return <Labelled column={column} id={id} long={long} why={why} icon={column.work ? undefined : kindOf(kept?.as)?.icon}>{inside}</Labelled>;
}
