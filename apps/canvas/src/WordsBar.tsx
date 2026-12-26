// The controls for how words look (wordStyle.ts): one panel, opened from "Aa" on the bar over the selection, and a small bar of its own
// over the words while they are typed, for the letters picked. A press on the bar over the field leaves the keyboard in the field.
import type { ComponentChildren, JSX, RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { formatShortcut, Popover } from "@mini/kit";
import "./words.css";
import type { Rect } from "./model";
import { BAR_GAP, BAR_MARGIN, barSize, dockRoom, fingerSized, inSight, placeBar, screenBounds } from "./recolour";
import { INK_TOKENS } from "./render";
import { useBoardMoving } from "./ColourBar";
import { TEXT_SIZES, type SizeChoice } from "./textSize";
import type { Viewport } from "./tools";
import type { WordDraft } from "./wordDraft";
import { familyOf, type ListKind } from "./wordLayout";
import { ALIGN_NAME, FONT_NAME, INK_NAME, LIST_KEYS, LIST_NAME, MARK_KEYS, MARK_NAME, PLACE_NAME, type WordChange, type WordsNow } from "./wordOps";
import { ALIGNS, FONTS, INKS, MARKS, PLACES, type Align, type Mark, type Place } from "./wordStyle";

const G = ({ children }: { children: ComponentChildren }) => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">{children}</svg>
);
const MARK_ICON: Record<Mark, JSX.Element> = {
  b: <G><path d="M5 3h3.6a2.4 2.4 0 0 1 0 4.9H5zM5 7.9h4.3a2.55 2.55 0 0 1 0 5.1H5z" stroke-width="1.9" /></G>,
  i: <G><path d="M9.8 3H6.9M9.1 13H6.2M9 3 7 13" /></G>,
  u: <G><path d="M4.5 2.8v4.4a3.5 3.5 0 0 0 7 0V2.8M4 13.5h8" /></G>,
  s: <G><path d="M11 4.6C10.5 3.5 9.400 3 8 3 6.300 3 5 3.800 5 5.200c0 1 .7 1.700 2 2.100M2.500 8h11M10.600 9.300c.3.4.5.900.5 1.400 0 1.500-1.300 2.300-3.100 2.300-1.600 0-2.800-.600-3.200-1.800" /></G>,
};
const LIST_ICON: Record<ListKind, JSX.Element> = {
  bullet: <G><path d="M6.500 4h7M6.500 8h7M6.500 12h7" /><path d="M2.800 4h.01M2.800 8h.01M2.800 12h.01" stroke-width="2.200" /></G>,
  number: <G><path d="M7 4h6.500M7 8h6.500M7 12h6.500" /><path d="M2.300 3.200 3.300 2.600v3.200M2.200 10.300c.2-.5.600-.7 1-.7.6 0 1 .4 1 .9 0 .8-2 1.300-2 2.700h2.100" stroke-width="1.100" /></G>,
};
const ALIGN_ICON: Record<Align, JSX.Element> = {
  left: <G><path d="M2.500 4h11M2.500 8h7M2.500 12h9" /></G>, center: <G><path d="M2.500 4h11M4.500 8h7M3.500 12h9" /></G>, right: <G><path d="M2.500 4h11M6.500 8h7M4.500 12h9" /></G>,
};
const PLACE_ICON: Record<Place, JSX.Element> = {
  top: <G><path d="M2.500 2.800h11M5 6h6M5 8.800h6" /></G>, middle: <G><path d="M2.500 8h1.500M12 8h1.500M5.500 6.500h5M5.500 9.500h5" /></G>, bottom: <G><path d="M2.500 13.200h11M5 7.200h6M5 10h6" /></G>,
};

function Choice({ on, label, keys, press, children, wide, style }: { on: boolean; label: string; keys?: string; press: () => void; children: ComponentChildren; wide?: boolean; style?: JSX.CSSProperties }) {
  return (
    <button type="button" class="word-choice" data-wide={wide ? "" : undefined} aria-pressed={on} aria-label={wide ? undefined : label} title={wide ? undefined : keys ? `${label} (${formatShortcut(keys)})` : label} style={style} onClick={press}>{children}</button>
  );
}
const Row = ({ label, children }: { label: string; children: ComponentChildren }) => (
  <div class="word-row" role="group" aria-label={label}><span class="word-label" aria-hidden="true">{label}</span><div class="word-set">{children}</div></div>
);

const MarkButtons = ({ marks, act }: { marks: Record<Mark, boolean>; act: (c: { mark: Mark }) => void }) => <>{MARKS.map((m) => <Choice key={m} on={marks[m]} label={MARK_NAME[m]} keys={MARK_KEYS[m]} press={() => act({ mark: m })}>{MARK_ICON[m]}</Choice>)}</>;
const ListButtons = ({ list, act }: { list: ListKind | null | undefined; act: (c: { list: ListKind }) => void }) => <>{(["bullet", "number"] as const).map((l) => <Choice key={l} on={list === l} label={LIST_NAME[l]} keys={LIST_KEYS[l]} press={() => act({ list: l })}>{LIST_ICON[l]}</Choice>)}</>;

/** How wide the panel is: its four fonts stand in one row. */
const WIDE = 344;
/** Everything about how words look. While they are typed, the marks and the lists are on the bar and left out here. */
export function WordsPanel({ now, size, act, setSize, typing }: { now: WordsNow; size: SizeChoice | null; act: (c: WordChange) => void; setSize?: ((s: SizeChoice) => void) | undefined; typing?: boolean }) {
  return (
    <div class="words-panel">
      {!typing && <Row label="Style"><MarkButtons marks={now.marks} act={act} /></Row>}
      {!typing && <Row label="List"><ListButtons list={now.list} act={act} /></Row>}
      {setSize && <Row label="Size">{TEXT_SIZES.map(([s, name]) => <Choice key={s} wide on={size === s} label={name} press={() => setSize(s)}>{name}</Choice>)}</Row>}
      <Row label="Place">
        {ALIGNS.map((a) => <Choice key={a} on={now.align === a} label={ALIGN_NAME[a]} press={() => act({ align: a })}>{ALIGN_ICON[a]}</Choice>)}
        <span class="word-gap" />
        {PLACES.map((a) => <Choice key={a} on={now.place === a} label={PLACE_NAME[a]} press={() => act({ place: a })}>{PLACE_ICON[a]}</Choice>)}
      </Row>
      <Row label="Font">
        <Choice wide on={now.font === null} label="Usual" press={() => act({ font: null })}>Usual</Choice>
        {FONTS.map((f) => <Choice key={f} wide on={now.font === f} label={FONT_NAME[f]} press={() => act({ font: f })} style={{ fontFamily: familyOf(f, "") }}>{FONT_NAME[f]}</Choice>)}
      </Row>
      <Row label="Colour">
        {[null, ...INKS].map((ink) => (
          <button key={ink ?? "usual"} type="button" class="word-ink" aria-pressed={now.ink === ink} title={ink ? INK_NAME[ink] : "Usual"} aria-label={ink ? INK_NAME[ink] : "Usual"} style={{ color: `var(${ink ? INK_TOKENS[ink] : "--ink"})` }} onClick={() => act({ ink })}>A</button>
        ))}
      </Row>
      {!typing && !now.plain && <button type="button" class="word-clear" onClick={() => act({ clear: true })}>Clear text style</button>}
    </div>
  );
}

/** "Aa" on the bar over the selection, drawn as the words are, and the panel it opens. */
export function WordsButton({ now, size, act, setSize }: { now: WordsNow; size: SizeChoice | null; act: (c: WordChange) => void; setSize: (s: SizeChoice) => void }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const name = TEXT_SIZES.find(([s]) => s === size)?.[1] ?? "mixed";
  const style: JSX.CSSProperties = {
    ...(now.marks.b ? { fontWeight: 700 } : {}), ...(now.marks.i ? { fontStyle: "italic" } : {}), ...(now.font ? { fontFamily: familyOf(now.font, "") } : {}), ...(now.ink ? { color: `var(${INK_TOKENS[now.ink]})` } : {}),
    ...(now.marks.u || now.marks.s ? { textDecoration: [now.marks.u && "underline", now.marks.s && "line-through"].filter(Boolean).join(" ") } : {}),
  };
  return (
    <>
      <button type="button" class="size-chip" title="Text style" aria-label={`Text style, size ${name}`} aria-haspopup="dialog" aria-expanded={at !== null} style={style}
        onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setAt(at ? null : { x: r.left, y: r.bottom + 4 }); }}>Aa</button>
      {at && <Popover x={at.x} y={at.y} width={WIDE} role="dialog" ownPlace onClose={() => setAt(null)} label="Text style"><WordsPanel now={now} size={size} act={act} setSize={setSize} /></Popover>}
    </>
  );
}

/** The bar over the words being typed: what the picked letters look like, and a press changes them. "Aa" opens the rest under it. */
export function TypingBar({ box, vp, stageRef, words, now, size, act, setSize }: {
  /** The shape as it is drawn while it is typed in, in board coordinates. */
  box: Rect; vp: Viewport; stageRef: RefObject<HTMLDivElement>; words: WordDraft; now: WordsNow; size: SizeChoice; act: (c: WordChange) => void; setSize: (s: SizeChoice) => void;
}) {
  const moving = useBoardMoving(stageRef, vp), [open, setOpen] = useState(false), panel = useRef<HTMLDivElement>(null);
  const [tall, setTall] = useState(0);
  useLayoutEffect(() => { setTall(open ? panel.current?.offsetHeight ?? 0 : 0); }, [open]);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!(e.target as Element | null)?.closest?.(".typing-bar")) setOpen(false); };
    const doc = stageRef.current?.ownerDocument;
    doc?.addEventListener("pointerdown", away, true);
    return () => doc?.removeEventListener("pointerdown", away, true);
  }, [open]);
  const stage = stageRef.current, sel = screenBounds([box], vp);
  if (moving || !stage || !sel || !inSight(sel, { w: stage.clientWidth, h: stage.clientHeight })) return null;
  const finger = fingerSized(), size0 = barSize(MARKS.length + 3, finger), room = { w: stage.clientWidth, h: stage.clientHeight - dockRoom(stage) }, at = placeBar(sel, size0, room);
  // The panel keeps off the words: past the bar where there is room, else beside the shape or on its far side.
  const within = (v: number, most: number) => Math.max(BAR_MARGIN, Math.min(v, most - BAR_MARGIN)), wide = Math.min(WIDE, room.w - 2 * BAR_MARGIN), gap = BAR_GAP / 2;
  const right = sel.x + sel.w + BAR_GAP, before = sel.x - BAR_GAP - wide, under = sel.y + sel.h + BAR_GAP, across = within(at.x, room.w - wide), level = within(sel.y, room.h - tall);
  const spots = [
    { x: across, y: at.below ? at.y + size0.h + gap : at.y - gap - tall }, { x: right, y: level }, { x: before, y: level },
    { x: across, y: at.below ? sel.y - BAR_GAP - tall : under },
  ];
  const spot = spots.find((s) => s.x >= BAR_MARGIN && s.x + wide <= room.w - BAR_MARGIN && s.y >= BAR_MARGIN && s.y + tall <= room.h - BAR_MARGIN) ?? { x: across, y: at.y + size0.h + gap };
  const looks: WordsNow = { ...now, marks: words.now.marks, ink: "ink" in words.now ? words.now.ink : undefined, list: words.now.list };
  const pick = (c: WordChange) => { if ("mark" in c || "ink" in c || "list" in c) words.change(c); else act(c); };
  return (
    <div class="colour-bar typing-bar" role="group" aria-label="Text style" data-below={at.below ? "" : undefined} style={{ left: at.x, top: at.y }} onMouseDown={(e) => e.preventDefault()}>
      <MarkButtons marks={looks.marks} act={pick} />
      <ListButtons list={looks.list} act={pick} />
      <button type="button" class="size-chip" title="Size, place, font and colour" aria-label="Size, place, font and colour" aria-expanded={open} onClick={() => setOpen(!open)} style={looks.ink ? { color: `var(${INK_TOKENS[looks.ink]})` } : undefined}>Aa</button>
      {open && <div ref={panel} class="typing-more" style={{ left: spot.x - at.x, top: spot.y - at.y, width: wide }}><WordsPanel now={looks} size={size} act={pick} setSize={setSize} typing /></div>}
    </div>
  );
}
