/** biome-ignore-all lint/a11y/noStaticElementInteractions: the keys are heard for the cards and headings in it, which take the focus themselves */
// The cards: every row of a table as a card of one size, beside each other, under headings where the person wants some. Where they stand
// is layout.ts, a card is ../cardParts.tsx, what is done to it ../useCards.tsx. It follows the order, Find and the conditions of the table.
import { Button, EmptyPanel, Icon, MenuItem, MenuSep, Popover, Segmented, textScaleNow } from "@mini/kit";
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { count } from "../../words";
import { beenOn } from "../been";
import { useCarry } from "../calendar/carry";
import { useRoom } from "../calendar/Weeks";
import { CardChoices, ColumnPick, deckOf, type Found, foundFor, laneOfRow, RowCard, under } from "../cardParts";
import { Chip } from "../Chip";
import { adding, keeping, type Kept, keptOf, type Lane, lanesHues, lanesOf, REST, sortingColumns, sumOn } from "../lanes";
import { colOf, refOf } from "../look";
import type { ViewProps } from "../registry";
import { useCards, useOneStop } from "../useCards";
import { across, GAP, HEAD, heightOf, near, planOf, scrollFor, type Size, SIZES, type Spot, spotOf, step, titleLines } from "./layout";
import "./gallery.css";

type At = { x: number; y: number };
const NAMES: Record<Size, string> = { small: "Small", medium: "Medium", large: "Large" };
/** Where nothing can be measured yet. */
const ROOM = { w: 960, h: 720 };
/** Without headings the first cards still need room for their shadow. */
const TOP = 4;

export function CardsView(p: ViewProps) {
  const by = useMemo(() => colOf(p.view.shown, p.set.group), [p.view.shown, p.set.group]);
  // With its first row there is a box to measure and to listen to, so it begins anew.
  return <Gallery key={!p.view.shown.rows ? "none" : by < 0 ? "" : `${by}\n${p.view.shown.columns[by].name}`} {...p} by={by} />;
}

function Gallery({ by, ...given }: ViewProps & { by: number }) {
  /** The row that was opened last: with the panel beside them the cards stand otherwise, and it stays in sight. */
  const opened = useRef<number | null>(null), p: ViewProps = { ...given, onOpen: (row) => { opened.current = row; given.onOpen(row); } };
  const { file, view: { shown, rows }, set, onSet, canType } = p, b = beenOn<{ found: { for: string; is: Found } }>(file, "cards"), grouped = by >= 0;
  const root = useRef<HTMLDivElement>(null), box = useRef<HTMLDivElement>(null), measured = useRoom(box), room = { w: measured.w || ROOM.w, h: measured.h || ROOM.h };
  const size: Size = SIZES.find((s) => s === set.size) ?? "medium";

  // ---- the headings ----------------------------------------------------------------------------------------------
  const kept = useMemo(() => (grouped ? keptOf(shown, set.per, by) : { order: [], shut: [] }), [shown, set.per, by]);
  const lanes = useMemo((): Lane[] => (grouped ? lanesOf(shown, rows, by, kept.order) : [{ key: "", label: "", name: "", rows: [...rows] }]), [shown, rows, by, kept.order.join("\n")]);
  // Under "Everything else" stand rows of many values, so the cards say theirs.
  const mixed = lanes.some((l) => l.key === REST);
  const deck = useMemo(() => { const d = deckOf(shown, set, foundFor(b, shown, -1, 4), grouped ? [by] : []); return mixed ? { ...d, show: [by, ...d.show] } : d; }, [shown, by, mixed, set.title, set.show, set.edge, set.figure]);
  const sums = useMemo(() => (grouped && adding(shown.columns[deck.figure]) ? new Map(lanes.map((l) => [l.key, sumOn(shown, deck.figure, l.rows)])) : undefined), [lanes, deck.figure]);
  const order = lanes.filter((l) => l.key !== REST).map((l) => l.label), hue = lanesHues(lanes);
  const keep = (change: Partial<Kept>) => onSet({ per: keeping(shown, set.per, by, { order, ...change }) });
  const pin = () => { if (order.join("\n") !== kept.order.join("\n")) p.desk.saved.pinned(file, () => keep({})); };
  const isShut = (key: string): boolean => grouped && kept.shut.includes(key), fold = (key: string) => keep({ shut: isShut(key) ? kept.shut.filter((k) => k !== key) : [...kept.shut, key] });

  // ---- where they stand ---------------------------------------------------------------------------------------------
  const scale = textScaleNow(), high = heightOf(size, deck), head = grouped ? HEAD * scale : TOP, cols = across(room.w, size, scale), line = high * scale + GAP;
  const plan = useMemo(() => planOf(lanes.map((l) => ({ rows: l.rows, shut: isShut(l.key) })), cols, line, head), [lanes, kept.shut, cols, line, head]);
  // Drawn again only once it was scrolled by half a line or so.
  const [mark, setMark] = useState(0), top = mark * 60, look = () => setMark(Math.floor((box.current?.scrollTop ?? 0) / 60));
  const scrollTo = (s: Spot) => { const el = box.current, to = el && scrollFor(plan, s, el.scrollTop, room.h, head); if (el && to !== null) { el.scrollTop = to; look(); } };
  /** A card that was just moved stands elsewhere once this is drawn, so it is looked for then. */
  const sought = useRef<number | null>(null);
  const work = useCards(p, root, { deck, by, lanes, hue, pin, seek: (row) => { sought.current = row; } });
  useLayoutEffect(() => { const row = sought.current, s = row === null ? null : spotOf(plan, row); sought.current = null; if (s) scrollTo(s); });
  useLayoutEffect(() => {
    const row = opened.current, s = row === null ? null : spotOf(plan, row);
    if (row === null || !s) return;
    if (document.activeElement === document.body) work.focusOn(row); else scrollTo(s);
  }, [cols]);
  useCarry(root, { may: work.movable, no: work.cannot, drop: (row, where) => work.put(row, where, false) });
  useOneStop(root);

  // ---- the keyboard ---------------------------------------------------------------------------------------------------
  const headOf = (block: number): HTMLElement | null => root.current?.querySelector<HTMLElement>(`[data-head="${block}"]`) ?? null;
  const keys = (e: KeyboardEvent) => {
    const at = (e.target as Element).closest<HTMLElement>("[data-stop]");
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || !at) return;
    const done = () => { e.preventDefault(); e.stopPropagation(); }, x = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0, y = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0, go = (s: Spot | null) => { if (s) work.focusOn(plan.blocks[s.block].rows[s.at]); };
    if (at.dataset.row === undefined) {
      // A heading: down into its cards, up to the ones above it, and across to its "+".
      const block = Number(at.closest<HTMLElement>("[data-block]")?.dataset.block ?? -1);
      if (block < 0 || (!x && !y)) return;
      done();
      if (x) { const all = [...(at.closest("header")?.querySelectorAll<HTMLElement>("[data-stop]") ?? [])]; all[all.indexOf(at) + x]?.focus(); }
      else if (y > 0) { if (plan.blocks[block].rows.length) go({ block, at: 0 }); else headOf(block + 1)?.focus(); }
      else if (block > 0) { const n = plan.blocks[block - 1].rows.length; if (n) go({ block: block - 1, at: n - 1 }); else headOf(block - 1)?.focus(); }
      return;
    }
    const row = Number(at.dataset.row), s = spotOf(plan, row);
    if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) { const r = at.getBoundingClientRect(); done(); work.acts.menu(row, { x: r.left + 8, y: r.bottom }, at); return; }
    if (e.altKey) {
      if (!(x || y) || !grouped) return;
      done();
      const places = lanes.filter((l) => l.key !== REST), now = places.findIndex((l) => l.key === laneOfRow(deck, by, row)), to = now < 0 ? (x + y < 0 ? places.at(-1) : undefined) : places[now + x + y];
      if (!work.movable(row)) work.cannot(); else if (to) work.put(row, to.key, true); else work.tell("There is no heading further that way.");
      return;
    }
    if (!s) return;
    const page = Math.max(1, Math.floor(room.h / line));
    if (x || y) { done(); if (y < 0 && grouped && s.at < cols) headOf(s.block)?.focus(); else go(step(plan, s, x, y)); }
    else if (e.key === "PageUp" || e.key === "PageDown") { done(); go(step(plan, s, 0, e.key === "PageUp" ? -page : page)); }
    else if (e.key === "Home" || e.key === "End") { const all = plan.blocks.map((q, i) => ({ q, i })).filter((o) => o.q.rows.length), o = e.key === "Home" ? all[0] : all.at(-1); done(); if (o) go({ block: o.i, at: e.key === "Home" ? 0 : o.q.rows.length - 1 }); }
  };

  const [picking, setPicking] = useState<At>(), [choosing, setChoosing] = useState<At>(), sorts = sortingColumns(shown), numbers = shown.columns.flatMap((c, i) => (c.kind === "number" ? [i] : []));
  if (!shown.rows) return <EmptyPanel fill icon="layers" level={2} title="No rows yet" body="Each row of the table stands here as a card." action={canType ? { label: "Add a card", onClick: () => work.add("") } : undefined} />;
  return (
    <div ref={root} class="cg" data-size={size} onKeyDown={keys}>
      <div class="vb">
        {sorts.length > 0 && <button type="button" class="vb-pick" aria-haspopup="menu" aria-expanded={!!picking} title="Put the cards under headings" onClick={(e) => setPicking(picking ? undefined : under(e.currentTarget, 240))}><Icon name="layers" size={14} /><span>{grouped ? <>By <b>{shown.columns[by].name}</b></> : "No headings"}</span><Icon name="down" size={12} /></button>}
        <span class="vb-n">{count(rows.length, "row")}</span>
        <span class="grow" />
        <button type="button" class="vb-pick" aria-haspopup="dialog" aria-expanded={!!choosing} title="Choose what the cards show" onClick={(e) => setChoosing(choosing ? undefined : under(e.currentTarget, 288))}><Icon name="sliders" size={14} /><span>Cards</span></button>
      </div>
      {work.line}
      <div ref={box} class="cg-scroll" data-scrolls="" onScroll={look} style={{ "--cols": cols, "--ch": `${high}px`, "--lines": titleLines(size) }}>
        {plan.blocks.map((q, i) => {
          const lane = lanes[i], [from, to] = near(plan, q, top, top + room.h + 60), sum = sums?.get(lane.key), folded = isShut(lane.key);
          return (
            <section key={lane.key} class="cg-group" data-block={i} aria-label={grouped ? `${lane.name}, ${count(lane.rows.length, "row")}` : "Rows"} style={{ height: `${q.height}px`, paddingTop: grouped ? undefined : `${TOP}px` }} {...(grouped && work.adds && lane.key !== REST ? { "data-drop": lane.key } : {})}>
              {grouped && <header class="cg-h">
                <button type="button" class="cg-fold" data-stop="" data-head={i} tabIndex={-1} aria-expanded={!folded} aria-label={`${lane.name}, ${count(lane.rows.length, "row")}`} onClick={() => fold(lane.key)}>
                  <Icon name={folded ? "right" : "down"} size={12} />{lane.key && lane.key !== REST ? <Chip hue={hue(lane.label)}>{lane.name}</Chip> : <span class="cg-none" data-cut-tip="">{lane.name}</span>}<span class="vb-n">{lane.rows.length.toLocaleString("en-US")}</span>
                </button>
                {sum && lane.rows.length > 0 && <span class="cg-sum" title={sum.out ? `${count(sum.out, "cell")} without a number ${sum.out === 1 ? "is" : "are"} left out` : undefined}><b>{sum.shown}</b> {shown.columns[deck.figure].name}</span>}
                {work.adds && lane.key !== REST && <button type="button" class="cg-plus" data-stop="" tabIndex={-1} aria-label={`Add a card under ${lane.name}`} title="Add a card" onClick={() => work.add(lane.key)}><Icon name="plus" size={14} /></button>}
              </header>}
              {to > from && <div class="cg-grid" style={{ paddingTop: `${from * line}px` }}>
                {q.rows.slice(from * cols, to * cols).map((r) => <RowCard key={r} deck={deck} row={r} acts={work.acts} held={r === work.held} movable={work.movable(r)} even coloured />)}
              </div>}
            </section>
          );
        })}
        {!grouped && canType && <div class="cg-end"><Button size="sm" kind="ghost" icon="plus" onClick={() => work.add("")}>Add a card</Button></div>}
      </div>
      {work.over}
      {picking && <Popover x={picking.x} y={picking.y} width={240} label="Headings from" onClose={() => setPicking(undefined)}>
        <MenuItem check={!grouped} onClick={() => { setPicking(undefined); onSet({ group: undefined }); }}>No headings</MenuItem><MenuSep />
        {[...new Set([...sorts, ...(grouped ? [by] : [])])].sort((a, c) => a - c).map((c) => <MenuItem key={c} check={c === by} onClick={() => { setPicking(undefined); if (c !== by) onSet({ group: refOf(shown, c) }); }}>{shown.columns[c].name}</MenuItem>)}
      </Popover>}
      {choosing && <CardChoices deck={deck} label="What the cards show" at={choosing} not={grouped ? [by] : []} onSet={onSet} onClose={() => setChoosing(undefined)}>
        <div><span class="lbl">Size</span><Segmented kind="choice" label="Size" items={SIZES.map((s) => ({ value: s, label: NAMES[s] }))} value={size} onChange={(s) => onSet({ size: s === "medium" ? undefined : s })} /></div>
        {sorts.length > 0 && <ColumnPick sheet={shown} label="Colour" value={deck.edge} from={[...new Set([...sorts, ...(deck.edge >= 0 ? [deck.edge] : [])])].sort((a, c) => a - c)} onPick={(c) => onSet({ edge: c < 0 ? null : refOf(shown, c) })} />}
        {numbers.length > 0 && <ColumnPick sheet={shown} label="Large figure" value={deck.figure} from={numbers} onPick={(c) => onSet({ figure: c < 0 ? undefined : refOf(shown, c) })} />}
      </CardChoices>}
    </div>
  );
}

export const cardsSketch = () => (
  <svg viewBox="0 0 56 36" aria-hidden="true">
    <g fill="currentColor" opacity=".2">{[4, 21, 38].flatMap((x) => [4, 19].map((y) => <rect key={`${x}${y}`} x={x} y={y} width="14" height="13" rx="2" />))}</g>
    <g fill="currentColor" opacity=".45">{[4, 21, 38].flatMap((x) => [4, 19].map((y) => <rect key={`${x}${y}`} x={x + 4} y={y + 3} width="7" height="2" rx="1" />))}</g>
    <g fill="var(--accent)"><rect x="4" y="4" width="2" height="13" rx="1" opacity=".85" /><rect x="21" y="19" width="2" height="13" rx="1" opacity=".85" /><rect x="38" y="4" width="2" height="13" rx="1" opacity=".5" /><rect x="25" y="25" width="6" height="4" rx="1" opacity=".6" /></g>
  </svg>
);
