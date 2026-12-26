/** biome-ignore-all lint/a11y/useSemanticElements: the tick stands with the words of its cell on one button, which an <input> cannot hold */
// One column of the open row: its name, and its cell to read or to change. What is typed is kept when the field is left, as one step;
// Escape puts back what was there. A cell that is worked out is read, with what works it out under it.
import { Icon, IconButton } from "@mini/kit";
import type { Column, FileSheet } from "@mini/tables";
import { DAY } from "@mini/tables/ask";
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { writeDate } from "../dateText";
import { tickOf, turned } from "../ticks";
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
export interface FieldProps { sheet: FileSheet; row: number; col: number; id: string; long: boolean; canType: boolean; acts: FieldActs }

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

/** A field that is as tall as its words. */
export function Words({ value, col, id, acts, lines, kind, placeholder = "Empty" }: { value: string; col: number; id: string; acts: FieldActs; /** Return begins a new line; otherwise it goes on to the next field. */ lines?: boolean; kind?: "decimal" | "email" | "tel" | "url"; placeholder?: string }) {
  const [draft, setDraft] = useState<string | null>(null), el = useRef<HTMLTextAreaElement>(null), shown = draft ?? value;
  useLayoutEffect(() => { const t = el.current; if (!t) return; t.style.height = "0"; t.style.height = `${t.scrollHeight}px`; });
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

/** The box alone, for a cell and for a field. */
export const TickBox = ({ on }: { on: boolean }) => <span class="tick" data-on={on || undefined}>{on && <Icon name="check" size={12} />}</span>;

export function Tick({ sheet, row, col, id, acts, canType }: Pick<FieldProps, "sheet" | "row" | "col" | "id" | "acts" | "canType">) {
  const text = sheet.text(row, col), on = tickOf(text) === true;
  return <button type="button" role="checkbox" class="rowf-tick" data-field={canType ? col : undefined} aria-checked={on} aria-labelledby={`${id}-n`} aria-describedby={`${id}-s`} disabled={!canType} onClick={() => acts.put(col, turned(sheet, col, text))}><TickBox on={on} /><span id={`${id}-s`} data-dim={!text.trim() || undefined}>{text.trim() || "Not said"}</span></button>;
}

/** A cell that is only read: all of it, to be selected and copied. */
export const Read = ({ text, blank = "Empty" }: { text: string; blank?: string }) => <div class="rowf-read" data-dim={!text.trim() || undefined}>{text.trim() || blank}</div>;

export function RowField(p: FieldProps) {
  const { sheet, row, col, id, long, canType, acts } = p, column = sheet.columns[col], text = sheet.text(row, col), why = worksOut(sheet, row, col), free = canType && why === null;
  const tick = tickOf(text);
  const inside = column.kind === "yesno" && tick !== undefined ? <Tick {...p} canType={free} /> : !free ? <Read text={text} blank={why === null ? "Empty" : "Nothing comes out for this row"} />
    : column.kind === "date" ? <Day {...p} /> : <Words value={text} col={col} id={id} acts={acts} lines={long || text.includes("\n")} kind={column.kind === "number" ? "decimal" : undefined} />;
  return <Labelled column={column} id={id} long={long} why={why}>{inside}</Labelled>;
}
