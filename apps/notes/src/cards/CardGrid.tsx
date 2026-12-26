// The cards on the page. Every card's place is known from its note (model.ts), so only the ones near the screen are drawn,
// however many there are, and nothing moves while scrolling. One Tab stop: the arrow keys go by row and column.
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Banner, Button, Icon, ProgressLine, onTextSize } from "@mini/kit";
import type { NoteView } from "../core";
import type { Picking } from "../picknotes/usePickNotes";
import type { Ref } from "../ui/types";
import { CardView, type NoteRowPeer, type TickTask } from "./CardView";
import { SIZE, cardOf, groupFrom, idOf, isMove, layoutCards, moveFrom, nextTask, rowsIn, type CardSize, type Group, type Layout, type Metrics, type Row } from "./model";
import { growFrom, type Spot } from "./useCards";
import type { Older } from "./useOlder";
import { DayHead, STRIP, Strip } from "../timeline/Strip";

export interface CardGridProps {
  groups: readonly Group[];
  /** What is looked at: the filters, the search, the groups. When it changes the page starts at its top. */
  look: string;
  query: string; pictures: boolean; covers: boolean; size: CardSize;
  /** Notes are looked at by the day they were made: that is the day a card says. */
  made: boolean;
  /** Groups that show only their name, and closing or opening one. */
  closed: ReadonlySet<string>; fold: (id: string) => void;
  /** A size smaller or larger. */
  resize: (by: 1 | -1) => void;
  /** The groups are the days of the timeline (timeline/): their dates stand along a line, under the strip. */
  timeline?: boolean;
  spot: Ref<Spot>; scroller: Ref<HTMLDivElement | null>;
  /** Remember where the person is, before a note takes the cards' place. */
  place: (key: string, from: { x: number; y: number } | undefined, top: number) => void;
  open: (note: NoteView) => void; tick: TickTask | undefined;
  older: Older; more: boolean; wantMore: () => void; again: () => void;
  /** The answer of a search that stops at this many; 0 when it is whole. */
  best: number; stale: boolean;
  pick: Picking | undefined; peers: Map<string, NoteRowPeer>; changed: ReadonlySet<string>;
}

/** Drawn above and below the screen, so a scroll meets cards that are there. */
const AROUND = 700;
/** Older notes are read once the end is this many screens away. */
const AHEAD = 3;
/** Beside and under the cards, as cards.css has it. */
const PAD = 16;
/** The start of the timeline, for its line: with the dates beside the cards from a page this wide, or with the line alone. */
const BESIDE_FROM = 600, RAIL = { wide: 86, narrow: 24 };
/** Where nothing is laid out (a test), a pane of a usual size. */
const USUAL = { width: 960, height: 800 };

const textScale = (el: Element | null): number => { try { return (el && Number.parseFloat(getComputedStyle(el).getPropertyValue("--text-scale"))) || 1; } catch { return 1; } };

/** The cards, once the width they have is known: nothing is placed twice, so coming back lands where the person was. */
export function CardGrid(p: CardGridProps) {
  const { scroller } = p;
  const [room, setRoom] = useState<Size | null>(null);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const measure = () => setRoom((s) => {
      const width = (el.clientWidth || USUAL.width) - 2 * PAD, scale = textScale(el);
      return s?.width === width && s.scale === scale ? s : { width, scale };
    });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    const off = onTextSize(() => measure());
    return () => { ro.disconnect(); off(); };
  }, []);
  return room && <Placed {...p} room={room} />;
}

type Size = Pick<Metrics, "width" | "scale">;
function Placed(p: CardGridProps & { room: Size }) {
  const { groups, look, query, scroller, spot, room, size, closed } = p;
  const page = useRef<HTMLDivElement>(null);
  // The timeline's line and dates take the start of the page, and its strip covers the top of what is scrolled.
  const timeline = !!p.timeline, beside = timeline && room.width >= BESIDE_FROM * room.scale, rail = !timeline ? 0 : Math.round((beside ? RAIL.wide : RAIL.narrow) * room.scale), over = timeline ? Math.round(STRIP * room.scale) : 0;
  const metrics = useMemo(() => ({ ...room, width: room.width - rail, beside, pictures: p.pictures, covers: p.covers, size }), [room, rail, beside, p.pictures, p.covers, size]);
  const layout = useMemo(() => layoutCards(groups, metrics, query, closed), [groups, metrics, query, closed]);
  const [stop, setStop] = useState(spot.current.key);
  const top = () => scroller.current?.scrollTop ?? 0;
  const tall = () => scroller.current?.clientHeight || USUAL.height;
  const range = (l: Layout, from = top()) => rowsIn(l.rows, from - AROUND, from + tall() + AROUND);
  const [seen, setSeen] = useState<[number, number] | null>(() => range(layout, spot.current.returning ? spot.current.top : 0));
  const look0 = useRef(look), drawn = useRef(layout), focusNext = useRef<string | null>(null);

  /** Scroll just far enough that the row is whole on the screen, clear of its group's name. */
  const show = useCallback((l: Layout, key: string) => {
    const el = scroller.current, row = l.rows[l.at.get(key)?.row ?? -1];
    if (!el || !row) return;
    const head = Math.round(SIZE.head * metrics.scale), y = row.top, from = el.scrollTop, room = tall() - over;
    if (y - head < from) el.scrollTop = row === l.rows[0] ? 0 : y - head - 4;
    else if (y + row.height + PAD > from + room) el.scrollTop = Math.min(y - head - 4, y + row.height + PAD - room);
  }, [metrics.scale, over]);

  // ---- coming back from a note: the same place, and the keyboard on the same card
  useLayoutEffect(() => {
    const s = spot.current, el = scroller.current;
    if (!s.returning || !el) { if (el) el.scrollTop = 0; return; }
    s.returning = false;
    el.scrollTop = s.top;
    const key = layout.at.has(s.key) ? s.key : [...layout.at.keys()].find((k) => idOf(k) === idOf(s.key)) ?? near(layout, s.top);
    growFrom(el, s.from, 1.02);
    if (!key) return;
    // Left as it was, unless the card is somewhere else now.
    const row = layout.rows[layout.at.get(key)?.row ?? -1];
    if (!row || row.top + row.height < el.scrollTop + SIZE.head || row.top > el.scrollTop + tall() - over - SIZE.head) show(layout, key);
    setStop(key); setSeen(range(layout));
    const at = document.activeElement;
    if (!at || at === document.body || !at.isConnected || at.closest(".editor")) focusNext.current = key;
  }, []);

  // ---- what is on the screen stays there when cards come, go or take another shape
  const anchor = useRef<{ key: string; off: number }>();
  const keepAnchor = (l: Layout) => {
    const from = top(), row = l.rows[rowsIn(l.rows, from, from + 1)?.[0] ?? -1], next = row && row.top + row.height / 2 < from ? l.rows[l.rows.indexOf(row) + 1] ?? row : row;
    anchor.current = next?.keys[0] && from > PAD ? { key: next.keys[0], off: next.top - from } : undefined;
  };
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || drawn.current === layout) return;
    drawn.current = layout;
    if (look0.current !== look) { look0.current = look; el.scrollTop = 0; anchor.current = undefined; setStop(""); }
    else {
      const a = anchor.current, row = a && layout.rows[layout.at.get(a.key)?.row ?? -1];
      if (a && row && Math.abs(row.top - a.off - el.scrollTop) >= 1) el.scrollTop = row.top - a.off;
    }
    setSeen(range(layout)); keepAnchor(layout);
  }, [layout, look]);
  const live = useRef({ layout, p });
  live.current = { layout, p };
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    let frame = 0;
    const look = () => {
      frame = 0;
      spot.current.top = el.scrollTop;
      const { layout: l, p: now } = live.current, next = range(l);
      setSeen((s) => (s?.[0] === next?.[0] && s?.[1] === next?.[1] ? s : next));
      keepAnchor(l);
      if (now.more && now.older.state === "idle" && el.scrollTop + tall() * (AHEAD + 1) >= l.height) now.wantMore();
    };
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(look); };
    el.addEventListener("scroll", onScroll, { passive: true });
    look();
    return () => { el.removeEventListener("scroll", onScroll); cancelAnimationFrame(frame); };
  }, [layout, p.more, p.older.state]);

  // ---- the keyboard
  const ends = seen && layout.rows.length ? [Math.min(seen[0], layout.rows.length - 1), Math.min(seen[1], layout.rows.length - 1)] as const : null;
  const at = layout.at.get(stop)?.row;
  // Tab goes to the card last on, wherever it is; a look with none yet starts at the first card on the screen.
  const here = at === undefined ? near(layout, top()) ?? "" : stop;
  const go = (key: string) => { setStop(key); show(layout, key); setSeen(range(layout)); focusNext.current = key; };
  useLayoutEffect(() => {
    const key = focusNext.current;
    if (key === null) return;
    const card = [...(page.current?.querySelectorAll<HTMLElement>("[data-card]") ?? [])].find((c) => c.dataset.card === key)?.querySelector<HTMLElement>(".note-card");
    if (!card) return;
    focusNext.current = null;
    card.focus({ preventScroll: true });
  });
  // Words that do not fit fade out, and words that do are left alone: told once the cards are laid out, all read before any is marked.
  // A scroll asks only about the cards that came in: asking about all of them would lay the page out once more for every row.
  const asked = useRef<{ layout: Layout; of: WeakSet<Element> }>();
  useLayoutEffect(() => {
    if (asked.current?.layout !== layout) asked.current = { layout, of: new WeakSet() };
    const { of } = asked.current;
    const bodies = [...(page.current?.querySelectorAll<HTMLElement>(".card-body") ?? [])].filter((b) => !of.has(b)), cut = bodies.map((b) => b.scrollHeight > b.clientHeight + 2);
    bodies.forEach((b, i) => { of.add(b); if (b.hasAttribute("data-cut") !== cut[i]) b.toggleAttribute("data-cut", cut[i]); });
  });
  const cardAt = (e: { target: EventTarget | null }) => (e.target instanceof Element ? e.target.closest<HTMLElement>("[data-card]") : null);
  const noteAt = (key: string | undefined) => { const a = key === undefined ? undefined : layout.at.get(key); return a && layout.rows[a.row]?.notes[a.col]; };
  const onKeyDown = (e: KeyboardEvent) => {
    const key = cardAt(e)?.dataset.card;
    if (key === undefined || e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey) return;
    // Alt with Up or Down goes from group to group.
    if (e.altKey) {
      const to = !e.shiftKey && (e.key === "ArrowDown" || e.key === "ArrowUp") ? groupFrom(layout, key, e.key === "ArrowDown" ? 1 : -1) : null;
      if (to !== null) { e.preventDefault(); go(to); }
      return;
    }
    if (e.key === "+" || e.key === "=" || e.key === "-") { e.preventDefault(); if (!e.repeat) { focusNext.current = key; p.resize(e.key === "-" ? -1 : 1); } return; }
    if (e.key === " " && !e.shiftKey) {
      const note = noteAt(key), card = note && cardOf(note, query);
      // A checklist's Space ticks and never opens, also once nothing is left to tick; another card is a button like any other.
      if (!note || !card || !p.tick || !card.blocks.some((b) => b.k === "task")) return;
      e.preventDefault();
      const task = nextTask(card);
      if (task && !e.repeat) p.tick(note, task, true);
      return;
    }
    if (!isMove(e.key)) return;
    const to = moveFrom(layout, key, e.key, tall() - over);
    e.preventDefault();
    if (e.key === "End") p.wantMore();
    if (to === null) return;
    if (e.shiftKey) p.pick?.range(idOf(to), idOf(key));
    go(to);
  };
  // Some engines press a button when Space comes up, whatever became of it going down.
  const onKeyUp = (e: KeyboardEvent) => {
    if (e.key !== " " || !p.tick) return;
    const note = noteAt(cardAt(e)?.dataset.card);
    if (note && cardOf(note, query).blocks.some((b) => b.k === "task")) e.preventDefault();
  };

  const now = useRef({ place: p.place, open: p.open });
  now.current = { place: p.place, open: p.open };
  /** The same function for as long as the cards stand, so a render of the page draws no card again. */
  const open = useCallback((note: NoteView) => {
    const card = page.current?.querySelector<HTMLElement>(`[data-card] .note-card[data-row="${CSS.escape(note.id)}"]:focus`)?.closest<HTMLElement>("[data-card]")
      ?? [...(page.current?.querySelectorAll<HTMLElement>("[data-card]") ?? [])].find((c) => idOf(c.dataset.card ?? "") === note.id);
    const r = card?.getBoundingClientRect();
    now.current.place(card?.dataset.card ?? `\n${note.id}`, r && { x: r.left + r.width / 2, y: r.top + r.height / 2 }, scroller.current?.scrollTop ?? 0);
    now.current.open(note);
  }, []);

  const rows: Row[] = ends ? layout.rows.slice(ends[0], ends[1] + 1) : [];
  // The card with the keyboard is always there, however far the page was scrolled since.
  const kept = layout.at.get(here)?.row;
  if (ends && kept !== undefined && (kept < ends[0] || kept > ends[1])) { const row = layout.rows[kept]; if (row) rows[kept < ends[0] ? "unshift" : "push"](row); }
  const step = layout.columnWidth + SIZE.gap;
  const sections = new Map<number, Row[]>();
  // A closed group has no rows to say where it is: its name is always there, as it is all there is of it.
  layout.sections.forEach((s, i) => { if (s.closed) sections.set(i, []); });
  for (const r of rows) sections.set(r.section, [...(sections.get(r.section) ?? []), r]);
  return (
    // biome-ignore lint/a11y/useSemanticElements: a labelled group of cards; a fieldset would bring a form's box
    <div ref={page} class="cards" data-size={size} data-timeline={timeline ? "" : undefined} style={timeline ? { "--tl-rail": `${rail}px` } : undefined} role="group" aria-label={timeline ? "Timeline of notes" : "Notes as cards"} data-stale={p.stale ? "" : undefined} onKeyDown={onKeyDown} onKeyUp={onKeyUp}
      onFocusIn={(e) => { const key = cardAt(e)?.dataset.card; if (key !== undefined && key !== stop) setStop(key); }}>
      {timeline && layout.rows.length > 0 && <Strip layout={layout} scroller={scroller} width={room.width} over={over} />}
      <div class="cards-page" style={{ height: layout.height }}>
        {timeline && layout.rows.length > 0 && <span class="tl-line" aria-hidden="true" />}
        {[...sections].sort((a, b) => a[0] - b[0]).map(([i, own]) => {
          const s = layout.sections[i];
          if (!s) return null;
          const name = `cards-${i}`;
          return (
            <section key={s.id} class="cards-group" aria-labelledby={s.label ? name : undefined} style={{ top: s.top, height: s.height, left: layout.left + rail, right: layout.left }}>
              {s.stop ? <DayHead id={name} label={s.label} count={s.count} stop={s.stop} beside={beside} /> : s.label && <h2 class="cards-head">
                <button type="button" class="cards-fold" aria-expanded={!s.closed} aria-describedby={`${name}-n`} title={s.closed ? "Show this group" : "Show only its name"} onClick={() => p.fold(s.id)}>
                  <Icon name="down" size={12} />{s.color && <i class="mini-project-dot" style={{ background: s.color }} aria-hidden="true" />}<span id={name} class="cards-name" dir="auto">{s.label}</span>
                </button>
                <span id={`${name}-n`} class="cards-n">{s.count.toLocaleString()}<span class="sr-only"> {s.count === 1 ? "note" : "notes"}</span></span>
              </h2>}
              <ul class="cards-rows">
                {own.flatMap((r) => r.notes.map((n, col) => {
                  const key = r.keys[col] ?? n.id;
                  return <CardView key={key} keyName={key} id={`${name}-${n.id}`} note={n} query={query} at={r.from + col + 1} of={s.count} x={col * step} y={r.top - s.top} w={layout.columnWidth} h={r.height} roomy={(r.spare[col] ?? 0) >= SIZE.line}
                    stop={key === here} pictures={p.pictures} covers={p.covers} size={size} made={p.made} picked={p.pick?.has(n.id)} box={p.pick?.box} changed={p.changed.has(n.id)} peer={p.peers.get(n.id)} tick={p.tick} open={open} />;
                }))}
              </ul>
            </section>
          );
        })}
      </div>
      <End {...p} empty={!layout.rows.length} />
    </div>
  );
}

/** The first card at or under `y`, for the keyboard to start at. */
function near(l: Layout, y: number): string | undefined {
  const r = rowsIn(l.rows, y, Number.POSITIVE_INFINITY)?.[0];
  return r === undefined ? l.rows.at(-1)?.keys[0] : l.rows[r]?.keys[0];
}

/** Under the last card: how far the older notes are, or that this is not everything. */
function End({ older, more, again, best, empty }: CardGridProps & { empty: boolean }): ComponentChildren {
  if (older.state === "error") return <div class="cards-end"><Banner tone="warn" action={<Button size="sm" icon="refresh" onClick={again}>Try again</Button>}>Your older notes could not be read. {older.words}</Banner></div>;
  if (more) {
    const { done, total } = older.state === "reading" ? older : { done: 0, total: 0 };
    return <div class="cards-end" role="status"><span>{empty ? "Looking through your older notes" : "Getting your older notes"}{total > 0 && <span class="num">{` ${done.toLocaleString()} of ${total.toLocaleString()}`}</span>}</span><ProgressLine value={total ? done / total : undefined} label="Older notes" /></div>;
  }
  return best > 0 ? <p class="cards-end">The best {best} matches are shown. Add a word to narrow them down.</p> : null;
}
