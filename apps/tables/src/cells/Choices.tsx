/** biome-ignore-all lint/a11y/useKeyWithClickEvents: the list is worked from its field, which keeps the keyboard (aria-activedescendant) */
/** biome-ignore-all lint/a11y/useSemanticElements: eight round colours are one choice, which radio inputs cannot be drawn as */
// The choices of a column, to pick one from or to look after: found by typing, a new one added by typing what is not there, each with a
// colour of its own (kept on this device) and a name that can be changed everywhere at once (one step, with Undo).
import { canHold } from "../parts";
import { Button, Field, Icon, IconButton, Popover } from "@mini/kit";
import type { FileSheet } from "@mini/tables";
import { useEffect, useId, useMemo, useRef, useState } from "preact/hooks";
import type { Desk } from "../desk";
import { huesOf } from "../hues";
import { Chip } from "../views/Chip";
import { count } from "../words";
import { CELLS, changed, keptBy, type Option, optionsOf } from "./kinds";

const HUES = ["Orange", "Blue", "Green", "Magenta", "Ochre", "Teal", "Violet", "Red"];
const DRAWN = 100, WIDTH = 272;
const fold = (s: string): string => s.trim().toLowerCase();

const keptOf = (desk: Desk, col: number) => { const v = desk.view(); return v ? keptBy(v.shown, v.look.sets[CELLS])[col] : undefined; };
const change = (desk: Desk, col: number, to: Parameters<typeof changed>[3]): void => { const v = desk.view(); if (v) desk.setChoices(CELLS, changed(v.shown, v.look.sets[CELLS], col, to)); };
/** Gives a choice a colour, everywhere this sheet is drawn in colours. */
export function recolour(desk: Desk, col: number, value: string, hue: number): void { const f = fold(value); change(desk, col, { hues: [...(keptOf(desk, col)?.hues ?? []).filter(([x]) => x !== f), [f, hue]] }); }
/** Keeps a choice to pick that no cell has any more, or yet. */
export function spare(desk: Desk, col: number, value: string): void { const has = keptOf(desk, col)?.spare ?? []; if (value.trim() && !has.some((s) => fold(s) === fold(value))) change(desk, col, { spare: [...has, value.trim()] }); }
/** Another name for a choice in every cell that has it, as one step. Its colour goes along, and stays with the old name for Undo. False: nothing changed. */
export function renameChoice(desk: Desk, sheet: FileSheet, col: number, from: string, to: string): boolean {
  const name = to.replace(/\s+/g, " ").trim(), was = fold(from), kept = keptOf(desk, col);
  if (!name || name === from) return false;
  const cells: { row: number; col: number; text: string }[] = [];
  for (let row = 0; row < sheet.rows; row++) { const t = sheet.text(row, col); if (fold(t) === was && t !== name && canHold(sheet, row, col)) cells.push({ row, col, text: name }); }
  const there = optionsOf(sheet, col, kept).some((o) => o.fold === fold(name)), hue = huesOf(sheet, col)(from);
  if (fold(name) !== was && !there && hue !== null) recolour(desk, col, name, hue);
  if (kept?.spare?.some((s) => fold(s) === was)) change(desk, col, { spare: kept.spare.flatMap((s) => (fold(s) !== was ? [s] : there ? [] : [name])) });
  if (cells.length) desk.typeSaid(cells, `${there && fold(name) !== was ? "Put" : "Renamed"} “${from.slice(0, 40)}” ${there && fold(name) !== was ? "together with" : "to"} “${name.slice(0, 40)}” in ${count(cells.length, "row")}`);
  return true;
}

export interface PickProps {
  desk: Desk; sheet: FileSheet; col: number; at: { x: number; y: number }; from?: HTMLElement | null; canType: boolean;
  /** What the cell says. Left out: no cell is asked about, and the choices are looked after. */
  value?: string;
  /** What was typed already. */
  query?: string;
  onPick?: (value: string) => void;
  onClose: () => void;
}
export function PickChoice({ desk, sheet, col, at, from, canType, value, query = "", onPick, onClose }: PickProps) {
  const [words, setWords] = useState(query), [on, setOn] = useState<number>(), [editing, setEditing] = useState<string>(), id = useId();
  const box = useRef<HTMLDivElement>(null), input = useRef<HTMLInputElement>(null), kept = keptOf(desk, col), all = optionsOf(sheet, col, kept), hue = huesOf(sheet, col), column = sheet.columns[col];
  const list = useMemo(() => { const f = fold(words); return f ? all.filter((o) => o.fold.includes(f)).sort((a, b) => +b.fold.startsWith(f) - +a.fold.startsWith(f)) : all; }, [all, words]), shown = list.slice(0, DRAWN);
  const exact = all.some((o) => o.fold === fold(words)), add = !!onPick && !!words.trim() && !exact, clear = !!onPick && !words.trim() && !!value?.trim();
  // With nothing typed the one the cell has is at hand; with something typed, the first that fits.
  const mine = value === undefined ? -1 : shown.findIndex((o) => o.fold === fold(value)), last = shown.length + (add || clear ? 1 : 0) - 1, now = Math.min(on ?? (words.trim() ? 0 : Math.max(0, mine)), Math.max(0, last));
  useEffect(() => { if (editing !== undefined) return; const go = () => { const el = input.current; if (el && document.activeElement !== el && !box.current?.contains(document.activeElement)) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }; go(); const frame = requestAnimationFrame(go); return () => cancelAnimationFrame(frame); }, [editing]);
  useEffect(() => { box.current?.querySelector('[data-on=""]')?.scrollIntoView?.({ block: "nearest" }); }, [now, words]);
  const pick = (text: string) => {
    if (!onPick) { setEditing(text); return; }
    // The last cell that had the old one is about to say something else: it stays to be picked.
    const old = value === undefined ? undefined : all.find((o) => o.fold === fold(value));
    if (old?.count === 1 && old.fold !== fold(text)) spare(desk, col, old.label);
    onPick(text); onClose();
  };
  const act = (i: number) => { if (i < shown.length) { if (shown[i]) pick(shown[i].label); } else if (add) pick(words.trim()); else if (clear) pick(""); };
  const key = (e: KeyboardEvent) => {
    if (e.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setOn(Math.max(0, Math.min(last, now + (e.key === "ArrowDown" ? 1 : -1)))); }
    else if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); act(now); }
  };
  const one = editing === undefined ? undefined : all.find((o) => o.fold === fold(editing));
  return (
    <Popover x={at.x} y={at.y} width={WIDTH} role="dialog" label={`Choices of ${column.name}`} from={from} onClose={onClose}>
      {one ? <Edit key={one.fold} desk={desk} sheet={sheet} col={col} one={one} all={all} canType={canType} onDone={(name) => setEditing(name)} onBack={() => setEditing(undefined)} /> : (
        <div ref={box} class="pick">
          <div class="pick-find"><Icon name="search" size={13} /><input ref={input} class="inp" type="text" role="combobox" aria-expanded="true" aria-controls={`${id}-l`} aria-activedescendant={last >= 0 ? `${id}-${now}` : undefined} aria-label={onPick ? "Find or add a choice" : "Find a choice"} placeholder={onPick ? "Find or add" : "Find"} autoComplete="off" spellcheck={false} value={words} onInput={(e) => { setWords(e.currentTarget.value); setOn(undefined); }} onKeyDown={key} /></div>
          <div id={`${id}-l`} class="pick-list" role="listbox" aria-label={column.name}>
            {shown.map((o, i) => (
              <div key={o.fold} class="pick-row" data-on={i === now ? "" : undefined} role="presentation">
                <div id={`${id}-${i}`} role="option" tabIndex={-1} aria-selected={i === mine} class="pick-o" onPointerMove={() => { if (i !== now) setOn(i); }} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(o.label)}><Chip hue={hue(o.label)}>{o.label}</Chip><span class="grow" />{i === mine && <Icon name="check" size={13} />}<span class="pick-n">{o.count ? o.count.toLocaleString("en-US") : ""}</span></div>
                <button type="button" class="pick-edit" tabIndex={i === now ? 0 : -1} aria-label={`Change ${o.label}`} title="Change its colour or name" onClick={() => setEditing(o.label)}><Icon name="more" size={13} /></button>
              </div>
            ))}
            {add && <div id={`${id}-${shown.length}`} role="option" tabIndex={-1} aria-selected={false} class="pick-o pick-row" data-on={now === shown.length ? "" : undefined} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(words.trim())}><Icon name="plus" size={13} /><span class="pick-add">Add “{words.trim()}”</span></div>}
            {clear && <div id={`${id}-${shown.length}`} role="option" tabIndex={-1} aria-selected={false} class="pick-o pick-row" data-on={now === shown.length ? "" : undefined} onMouseDown={(e) => e.preventDefault()} onClick={() => pick("")}><Icon name="x" size={13} /><span class="pick-add">Leave it empty</span></div>}
          </div>
          {!list.length && !add && <p class="pick-none">{words.trim() ? "No choice has these words." : onPick ? "No choices yet. Type the first one." : "No choices yet. They come with what you type in this column."}</p>}
          {list.length > DRAWN && <p class="pick-none">{`${(list.length - DRAWN).toLocaleString("en-US")} more. Type to find them.`}</p>}
        </div>
      )}
    </Popover>
  );
}

function Edit({ desk, sheet, col, one, all, canType, onDone, onBack }: { desk: Desk; sheet: FileSheet; col: number; one: Option; all: readonly Option[]; canType: boolean; onDone: (name: string) => void; onBack: () => void }) {
  const [name, setName] = useState(one.label), hue = huesOf(sheet, col)(one.label) ?? 0, colours = useRef<HTMLDivElement>(null), root = useRef<HTMLDivElement>(null);
  const said = name.replace(/\s+/g, " ").trim(), other = all.find((o) => o.fold === fold(said) && o.fold !== one.fold), worked = !!sheet.columns[col].work;
  useEffect(() => { const frame = requestAnimationFrame(() => root.current?.querySelector<HTMLElement>("input, [role=radio][aria-checked=true]")?.focus()); return () => cancelAnimationFrame(frame); }, []);
  const go = () => { if (said && said !== one.label && renameChoice(desk, sheet, col, one.label, said)) onDone(said); };
  const colour = (h: number) => { recolour(desk, col, one.label, h); requestAnimationFrame(() => colours.current?.querySelector<HTMLElement>("[aria-checked=true]")?.focus()); };
  return (
    <div ref={root} class="pick pick-one">
      <div class="pick-h"><IconButton icon="left" size={14} label="Back to the choices" onClick={onBack} /><Chip hue={hue}>{one.label}</Chip><span class="grow" /><span class="pick-n">{one.count ? count(one.count, "row") : "No rows"}</span></div>
      {canType && !worked && <div class="pick-name"><Field label="Name" value={name} onInput={setName} onEnter={go} /><Button kind="primary" disabled={!said || said === one.label} onClick={go}>{other ? "Put together" : "Rename"}</Button></div>}
      {canType && !worked && <p class="pick-says">{other ? `“${other.label}” is there already, so the two become one in ${count(one.count, "row")}.` : one.count > 1 ? `Changes it in all ${one.count.toLocaleString("en-US")} rows at once.` : "Changes it wherever it stands."}</p>}
      <div class="lbl" id="pick-colour">Colour</div>
      <div ref={colours} class="pick-hues" role="radiogroup" aria-labelledby="pick-colour" onKeyDown={(e) => { const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]; if (by) { e.preventDefault(); colour((hue + by + 8) % 8); } }}>
        {HUES.map((n, h) => <button key={n} type="button" role="radio" aria-checked={h === hue} aria-label={n} title={n} tabIndex={h === hue ? 0 : -1} style={{ "--chip-h": `var(--peer-${h})` }} onClick={() => colour(h)}>{h === hue && <Icon name="check" size={13} />}</button>)}
      </div>
      <p class="pick-says">Colours stay on this device. The file keeps the words.</p>
      {!one.count && <Button size="sm" kind="ghost" icon="trash" onClick={() => { change(desk, col, { spare: (keptOf(desk, col)?.spare ?? []).filter((s) => fold(s) !== one.fold) }); onBack(); }}>Take it off the list</Button>}
    </div>
  );
}
