// One chart on the page: its name, which is also what it is carried by, the legend, the drawing, what has to be known about it, and its
// menu. The drawing and its reading are Plot.tsx, the choices Settings.tsx, the order of the cards index.tsx.
import { Button, Dialog, Field, Icon, IconButton, MenuItem, MenuSep, Popover, Segmented } from "@mini/kit";
import type { Filter, Sheet } from "@mini/tables";
import { useId, useRef, useState } from "preact/hooks";
import { Sign } from "./draw";
import { type Figures, narrowed } from "./figures";
import { called, type Chart, conditions, type Tall } from "./model";
import { canCopyPicture, copyPicture, pictureName, pictureOf } from "./picture";
import { FiguresTable, HIGH, type Part, Plot } from "./Plot";
import { Settings } from "./Settings";
import { useFigures } from "./turns";

const MENU = 232, CHOICES = 304;
export interface CardActs {
  change(c: Chart): void; remove(): void; copy(): void; move(by: number): void;
  /** Shows rows in the table by these conditions, or just the first of them where no conditions leave exactly those. */
  show(only: Filter[] | null, row: number, from: string, all: boolean): void;
  /** Writes a picture beside the table. Left out where nothing can be written. */
  save?(name: string, png: Uint8Array): void;
  say(words: string): void;
}
export function Card({ sheet, rows, words, only, c, place, of, acts, opened, wide }: { sheet: Sheet; /** The rows Find and the conditions leave, or null for all. */ rows: readonly number[] | null; words: string; only: readonly Filter[]; c: Chart; place: number; of: number; acts: CardActs; /** Just made: its choices are open. */ opened?: boolean; /** There is room for two beside each other. */ wide: boolean }) {
  const id = useId().replace(/[^a-z0-9]/gi, ""), card = useRef<HTMLElement>(null), mine = c.all ? null : rows, { figures: f, busy } = useFigures(sheet, mine, c), name = called(sheet, c);
  const [menu, setMenu] = useState<{ x: number; y: number }>(), [choosing, setChoosing] = useState<{ x: number; y: number } | "open" | undefined>(opened ? "open" : undefined), [naming, setNaming] = useState<string>(), [table, setTable] = useState(false);
  const under = (el: HTMLElement, width: number) => { const r = el.getBoundingClientRect(); return { x: Math.max(8, Math.min(r.right - width, window.innerWidth - width - 8)), y: r.bottom + 4 }; };
  const put = (change: Partial<Chart>) => { setMenu(undefined); acts.change({ ...c, ...change }); }, high = HIGH[c.tall ?? 1], where = conditions(sheet, c), empty = !!f && (c.kind === "dots" ? !f.dots?.list.length : !f.all.rows.length || (c.kind !== "figure" && !f.steps.length));
  const press = (p: Part) => {
    if (!f) return;
    const d = f.dots?.list[p.i];
    if (d) { acts.show(null, d.row, name, !!c.all); return; }
    const step = p.i >= 0 ? f.steps[p.i] : undefined, one = f.series[p.s], part = step ? (f.series.length > 1 && p.s >= 0 ? step.cells[p.s] : step) : f.now?.cell ?? f.all, more = step ? [step.only, ...(f.series.length > 1 && p.s >= 0 ? [one.only] : [])] : f.now ? [f.now.only] : [];
    if (!part.rows.length) { acts.say(`There are no rows in ${step?.label ?? f.now?.label ?? "this chart"}.`); return; }
    const all = c.all ? f.only : [...only, ...f.only];
    acts.show(narrowed(sheet, c.all ? "" : words, all, more, part.rows), part.rows[0], name, !!c.all);
  };
  const picture = async (how: "copy" | "save") => {
    setMenu(undefined);
    const el = card.current;
    if (!el) return;
    if (how === "copy") { acts.say(await copyPicture(el, name) ? "Copied as a picture" : "This device did not let Mini copy a picture. Save it as a file instead."); return; }
    const png = await pictureOf(el, name);
    if (png) acts.save?.(pictureName(name), new Uint8Array(await png.arrayBuffer())); else acts.say("This device could not make a picture of the chart.");
  };
  const legend = f && f.series.length > 1 && !empty ? f.series : [];
  return (
    <section ref={card} class="ch-card" data-half={c.half ? "" : undefined} data-drop={place} data-id={c.id} aria-label={name} aria-busy={busy}>
      <header class="ch-head">
        <div class="ch-hold" data-row={place}>
          <button type="button" class="ch-grip" data-grip="" aria-label={`Move ${name}. ${place + 1} of ${of}. Arrow keys move it.`} title="Drag to move. Arrow keys move it too." disabled={of < 2}
            onKeyDown={(e) => { const by = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[e.key]; if (by && !e.altKey && !e.ctrlKey && !e.metaKey) { e.preventDefault(); acts.move(by); } }}><Icon name="grip" size={14} /></button>
          <h3 class="ch-name">{name}</h3>
        </div>
        <span class="ch-tools">
          <IconButton icon="sliders" size={14} label={`Change what ${name} shows`} title="Change what it shows" haspopup="dialog" expanded={!!choosing} onClick={(e) => setChoosing(choosing ? undefined : under(e.currentTarget as HTMLElement, CHOICES))} />
          <IconButton icon="more" size={14} label={`More for ${name}`} haspopup="menu" expanded={!!menu} onClick={(e) => setMenu(menu ? undefined : under(e.currentTarget as HTMLElement, MENU))} />
        </span>
      </header>
      {(where || c.all) && <p class="ch-where">{[where && `Only where ${where}`, c.all && rows ? "All rows, also those the conditions leave out" : ""].filter(Boolean).join(". ")}</p>}
      {legend.length > 0 && <ul class="ch-legend">{legend.map((s, i) => <li key={s.label}><Sign id={id} slot={s.slot} rest={s.rest} s={i} as={c.kind === "line" ? "line" : c.kind === "dots" ? "dot" : "fill"} /><span>{s.label}</span></li>)}</ul>}
      {!f ? <div class="ch-wait" style={{ height: `${high}px` }} role="status">Counting…</div>
        : empty ? <div class="ch-none" style={{ minHeight: `${HIGH[0]}px` }}><p>{f.all.rows.length ? "None of these rows has a figure to show." : where ? "No row fits the conditions of this chart." : "There are no rows to show."}</p><Button size="sm" onClick={(e) => setChoosing(under(e.currentTarget as HTMLElement, CHOICES))}>Change what it shows</Button></div>
          : <Plot f={f} c={c} sheet={sheet} id={id} name={name} high={high} onPart={press} />}
      {f?.noRing && !empty && <p class="ch-note">Some of these figures are no parts of a whole, or there are too many, so they are shown as bars.</p>}
      {f && !empty && f.notes.map((n) => <p key={n} class="ch-note">{n}</p>)}
      {f && !empty && <FiguresTable f={f} c={c} sheet={sheet} name={name} hidden={!table} />}
      {choosing && <Settings sheet={sheet} c={c} narrow={!!rows} at={choosing === "open" ? { x: Math.max(8, (card.current?.getBoundingClientRect().right ?? CHOICES) - CHOICES - 16), y: (card.current?.getBoundingClientRect().top ?? 60) + 48 } : choosing} onChange={acts.change} onClose={() => setChoosing(undefined)} />}
      {menu && <Popover x={menu.x} y={menu.y} width={MENU} label={`More for ${name}`} onClose={() => setMenu(undefined)}>
        <div class="ch-sizes"><span id={`${id}-h`}>Height</span><Segmented<string> kind="choice" label="Height" items={[{ value: "0", label: "Low" }, { value: "1", label: "Medium" }, { value: "2", label: "Tall" }]} value={String(c.tall ?? 1)} onChange={(v) => put({ tall: v === "1" ? undefined : Number(v) as Tall })} /></div>
        {wide && <MenuItem icon="columns" onClick={() => put({ half: !c.half || undefined })}>{c.half ? "Make it full width" : "Make it half width"}</MenuItem>}
        {place > 0 && <MenuItem icon="up" onClick={() => { setMenu(undefined); acts.move(-1); }}>Move up</MenuItem>}
        {place < of - 1 && <MenuItem icon="down" onClick={() => { setMenu(undefined); acts.move(1); }}>Move down</MenuItem>}
        <MenuSep />
        <MenuItem icon="edit" onClick={() => { setMenu(undefined); setNaming(name); }}>Rename</MenuItem>
        <MenuItem icon="copy" onClick={() => { setMenu(undefined); acts.copy(); }}>Duplicate</MenuItem>
        <MenuItem icon="grid" onClick={() => { setMenu(undefined); setTable(!table); }}>{table ? "Hide the figures" : "Show the figures"}</MenuItem>
        {canCopyPicture() && !empty && <MenuItem icon="image" onClick={() => void picture("copy")}>Copy as a picture</MenuItem>}
        {acts.save && !empty && <MenuItem icon="download" onClick={() => void picture("save")}>Save as a picture</MenuItem>}
        <MenuSep />
        <MenuItem icon="trash" danger onClick={() => { setMenu(undefined); acts.remove(); }}>Remove</MenuItem>
      </Popover>}
      {naming !== undefined && (() => { const done = () => { setNaming(undefined); const now = naming.trim(); put({ name: now && now !== called(sheet, { ...c, name: undefined }) ? now.slice(0, 200) : undefined }); }; return (
        <Dialog title="Rename the chart" width={400} onClose={() => setNaming(undefined)} footer={<><Button onClick={() => setNaming(undefined)}>Cancel</Button><Button kind="primary" onClick={done}>Rename</Button></>}>
          <Field label="Name" value={naming} onInput={setNaming} onEnter={done} autoFocus hint="Leave it empty to name it after what it shows." />
        </Dialog>
      ); })()}
    </section>
  );
}
export type { Figures };
