// The board of notes on the page: a group for each tag, side by side, each scrolling on its own. A card is the one the grid
// draws (cards/CardView.tsx), and only the ones near the screen are there. A card is brought to another group by dragging it, with
// Alt+Shift and an arrow key, or from the button in its corner; a group is moved by its heading or from its menu.
import type { ComponentChildren, JSX } from "preact";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Field, Icon, IconButton, MenuItem, MenuSep, Popover, formatShortcut, motionLevel, onTextSize, useFlip, useScrollEdges, useUnsaved } from "@mini/kit";
import { toMs } from "@mini/kit/src/ms";
import { dragPresence, edgeScroll, type EdgeScroll } from "@mini/sdk/dragging";
import type { NoteView } from "../core";
import { CardView, type NoteRowPeer, type TickTask } from "../cards/CardView";
import { type CardSize, SIZE, cardOf, idOf, isMove, keyOf, layoutCards, moveFrom, nextTask, rowsIn, type Layout } from "../cards/model";
import { growFrom, type Spot } from "../cards/useCards";
import type { Older } from "../cards/useOlder";
import type { Picking } from "../picknotes/usePickNotes";
import { cleanTag } from "../picknotes/tags";
import type { Ref } from "../ui/types";
import { MOST_GROUPS, NO_TAG, hueOf, labelOf, reorder, type TagBoard, type TagColumn } from "./model";
import type { BoardActs } from "./useTagBoard";

/** Where each group stood, kept while a note stands in the board's place. */
export interface BoardPlace { left: number; tops: Map<string, number> }

export interface TagBoardProps {
  board: TagBoard; look: string; query: string; pictures: boolean; covers: boolean; size: CardSize;
  /** Notes are looked at by the day they were made: that is the day a card says. */
  made: boolean; readOnly: boolean;
  /** A search or a filter is on: the groups it leaves empty are not shown, and none is made or put away. */
  filtered: boolean;
  spot: Ref<Spot>; kept: Ref<BoardPlace>;
  place: (key: string, from: { x: number; y: number } | undefined, top: number) => void;
  open: (note: NoteView) => void; tick: TickTask | undefined; acts: Ref<BoardActs>;
  /** Show only the notes of a tag, as its own filter does. */
  only: (tag: string) => void;
  older: Older; more: boolean; again: () => void; stale: boolean;
  pick: Picking | undefined; peers: Map<string, NoteRowPeer>; changed: ReadonlySet<string>;
}

/** How wide a group is, at the usual text size, and what is beside its cards. */
const WIDTH: Record<CardSize, number> = { s: 220, m: 276, l: 344 }, PAD = 8;
/** Drawn above and below what a group shows, and how tall one is taken to be before it is laid out. */
const AROUND = 500, USUAL = 700;
/** The rows of the "Move to" menu before it scrolls by typing. */
const FIND_FROM = 9;

const scaleNow = (): number => { try { return Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--text-scale")) || 1; } catch { return 1; } };
const inBoard = (root: HTMLElement | null, key: string) => [...(root?.querySelectorAll<HTMLElement>("[data-card]") ?? [])].find((c) => c.dataset.card === key);
const tagOfKey = (key: string) => key.slice(0, key.lastIndexOf("\n"));

type Drag = { kind: "notes"; notes: NoteView[]; from: string; grip: { x: number; y: number } } | { kind: "group"; tag: string };
type Over = { tag: string; keep: boolean } | { before: string | null; mark: string; side: "before" | "after" };

export function TagBoardPage(p: TagBoardProps) {
  const { board, query, readOnly, acts, spot, kept, filtered } = p;
  const root = useRef<HTMLDivElement>(null), row = useRef<HTMLUListElement>(null);
  const [scale, setScale] = useState(scaleNow);
  useEffect(() => onTextSize(() => setScale(scaleNow())), []);
  // Never wider than a narrow pane, where the edge of the next group is still seen.
  const width = Math.min(Math.round(WIDTH[p.size] * Math.max(1, scale * .92)), Math.max(200, window.innerWidth - 48));
  const tags = board.columns.map((c) => c.tag);
  const layouts = useMemo(() => {
    const m = { width: width - 2 * PAD, scale, pictures: p.pictures, covers: p.covers, size: p.size };
    return new Map(board.columns.map((c) => [c.tag, layoutCards([{ id: c.tag, label: "", items: c.items }], m, query)]));
  }, [board, width, scale, p.pictures, p.covers, p.size, query]);
  const all = useMemo(() => tags.filter((t) => layouts.get(t)?.rows.length), [layouts]);
  useScrollEdges(row, tags.join("\n"), "x");
  useFlip(tags, row, { selector: ".tboard-col" });

  // ---- the keyboard: one Tab stop among the cards, the arrows go through a group and from one to the next
  const [stop, setStop] = useState(spot.current.key);
  const known = (key: string) => !!layouts.get(tagOfKey(key))?.at.has(key);
  const first = all[0] === undefined ? "" : layouts.get(all[0])?.rows[0]?.keys[0] ?? "";
  const here = known(stop) ? stop : first;
  const next = useRef<string | null>(null);
  const bodyOf = (tag: string) => [...(root.current?.querySelectorAll<HTMLElement>("[data-group]") ?? [])].find((c) => c.dataset.group === tag)?.querySelector<HTMLElement>(".tboard-body") ?? null;
  /** The card is whole on the screen: its group by its own scroll, the board by its row. */
  const show = (key: string) => {
    const tag = tagOfKey(key), body = bodyOf(tag), l = layouts.get(tag), at = l?.at.get(key), r = at && l?.rows[at.row], line = row.current, col = body?.closest<HTMLElement>("[data-group]");
    if (body && r) {
      const room = body.clientHeight || USUAL;
      if (r.top - SIZE.gap < body.scrollTop) body.scrollTop = r.top - SIZE.gap; else if (r.top + r.height + SIZE.gap > body.scrollTop + room) body.scrollTop = Math.min(r.top - SIZE.gap, r.top + r.height + SIZE.gap - room);
    }
    if (line && col) {
      const a = col.getBoundingClientRect(), b = line.getBoundingClientRect();
      if (a.left < b.left + 16) line.scrollLeft -= b.left + 16 - a.left; else if (a.right > b.right - 16) line.scrollLeft += a.right - b.right + 16;
    }
  };
  const go = (key: string) => { setStop(key); show(key); next.current = key; };

  // ---- coming back from a note: every group where it was, and the keyboard on the same card
  useLayoutEffect(() => {
    const s = spot.current, line = row.current;
    if (!s.returning || !line) { kept.current = { left: 0, tops: new Map() }; return; }
    s.returning = false;
    line.scrollLeft = kept.current.left;
    for (const [tag, top] of kept.current.tops) { const b = bodyOf(tag); if (b) b.scrollTop = top; }
    growFrom(line, s.from, 1.02);
    // Its tag may have been written away meanwhile: then the same note in another group.
    const key = known(s.key) ? s.key : [...layouts.values()].flatMap((l) => [...l.at.keys()]).find((k) => idOf(k) === idOf(s.key));
    if (!key) return;
    setStop(key);
    show(key);
    const at = document.activeElement;
    if (!at || at === document.body || !at.isConnected || at.closest(".editor")) next.current = key;
  }, []);
  // After the one above: what it asks for is there to be focused.
  useLayoutEffect(() => {
    const key = next.current;
    if (key === null) return;
    const card = inBoard(root.current, key)?.querySelector<HTMLElement>(".note-card");
    if (!card) return;
    next.current = null;
    card.focus({ preventScroll: true });
  });
  const look = useRef(p.look);
  useLayoutEffect(() => {
    if (look.current === p.look) return;
    look.current = p.look;
    kept.current = { left: 0, tops: new Map() };
    for (const b of root.current?.querySelectorAll<HTMLElement>(".tboard-body") ?? []) b.scrollTop = 0;
    if (row.current) row.current.scrollLeft = 0;
  }, [p.look]);

  // ---- a card travels to its new place: a copy makes the way over the groups, which each clip what is inside them
  const travel = useRef<{ key: string; from: DOMRect | { left: number; top: number } } | null>(null);
  useLayoutEffect(() => {
    const t = travel.current, layer = root.current;
    if (!t || !layer) return;
    const cell = inBoard(layer, t.key);
    if (!cell) return;
    travel.current = null;
    fly(layer, cell, t.from);
  });
  const bring = (notes: readonly NoteView[], from: string, to: string, keep: boolean, at?: { left: number; top: number }) => {
    const [one] = notes;
    if (!one || from === to || readOnly) return;
    const key = keyOf(to, one.id), old = inBoard(root.current, keyOf(from, one.id))?.getBoundingClientRect();
    const start = at ?? old;
    if (start) travel.current = { key, from: start };
    acts.current.move({ notes, from, to, keep });
  };
  const noteAt = (key: string) => { const l = layouts.get(tagOfKey(key)), a = l?.at.get(key); return a && l?.rows[a.row]?.notes[a.col]; };
  /** The picked notes go along with one of them; otherwise the card alone. */
  const together = (note: NoteView, tag: string): NoteView[] => {
    const col = board.columns.find((c) => c.tag === tag), picked = p.pick?.has(note.id) ? col?.items.filter((n) => p.pick?.has(n.id)) ?? [] : [];
    return picked.length > 1 ? [note, ...picked.filter((n) => n.id !== note.id)] : [note];
  };

  const cardAt = (t: EventTarget | null) => (t instanceof Element ? t.closest<HTMLElement>("[data-card]")?.dataset.card : undefined);
  const [moving, setMoving] = useState<{ key: string; x: number; y: number; from: HTMLElement }>();
  const onKeyDown = (e: KeyboardEvent) => {
    const key = cardAt(e.target);
    if (key === undefined || e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || !(e.target instanceof Element && e.target.closest(".note-card"))) return;
    const tag = tagOfKey(key), at = tags.indexOf(tag), note = noteAt(key), l = layouts.get(tag);
    if (!note || !l) return;
    const side = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
    if (e.altKey) {
      if (!e.shiftKey || !side) return;
      e.preventDefault();
      const to = tags[at + side];
      if (to === undefined || readOnly || e.repeat) return;
      bring(together(note, tag), tag, to, false);
      setStop(keyOf(to, note.id)); next.current = keyOf(to, note.id);
      requestAnimationFrame(() => row.current && show(keyOf(to, note.id)));
      return;
    }
    if (e.key === " " && !e.shiftKey) {
      const card = cardOf(note, query);
      if (!p.tick || !card.blocks.some((b) => b.k === "task")) return;
      e.preventDefault();
      const task = nextTask(card);
      if (task && !e.repeat) p.tick(note, task, true);
      return;
    }
    if (!isMove(e.key)) return;
    e.preventDefault();
    if (!side) { const to = moveFrom(l, key, e.key, bodyOf(tag)?.clientHeight || USUAL); if (to === null) return; if (e.shiftKey) p.pick?.range(idOf(to), idOf(key)); go(to); return; }
    // To the card beside it: the first group that way that has one, at the height this one is drawn at.
    const line = all.indexOf(tag), to = all[line + side], other = to === undefined ? undefined : layouts.get(to);
    if (to === undefined || !other) return;
    const mine = l.rows[l.at.get(key)?.row ?? 0], y = (mine?.top ?? 0) - (bodyOf(tag)?.scrollTop ?? 0) + (bodyOf(to)?.scrollTop ?? 0) + (mine?.height ?? 0) / 2;
    go((other.rows.find((r) => r.top + r.height >= y) ?? other.rows.at(-1))?.keys[0] ?? key);
  };
  // Some engines press a button when Space comes up, whatever became of it going down.
  const onKeyUp = (e: KeyboardEvent) => {
    const key = e.key === " " && p.tick ? cardAt(e.target) : undefined, note = key === undefined ? undefined : noteAt(key);
    if (note && cardOf(note, query).blocks.some((b) => b.k === "task")) e.preventDefault();
  };

  // ---- dragging a card, or a group by its heading
  const drag = useRef<Drag | null>(null), edge = useRef<EdgeScroll>(), presence = useRef(dragPresence()), held = useRef({ x: 0, y: 0, keep: false });
  const [dragged, setDragged] = useState<{ notes?: ReadonlySet<string>; from?: string; group?: string } | null>(null);
  const [over, setOver] = useState<Over | null>(null);
  const colAt = (x: number, y: number): HTMLElement | null => {
    const hit = document.elementFromPoint?.(x, y), direct = hit?.closest<HTMLElement>("[data-group]");
    if (direct || !hit || !row.current?.contains(hit)) return direct ?? null;
    // Under a short group is still that group.
    return [...row.current.querySelectorAll<HTMLElement>("[data-group]")].find((c) => { const r = c.getBoundingClientRect(); return x >= r.left - 6 && x <= r.right + 6; }) ?? null;
  };
  const overNow = (x: number, y: number, keep: boolean): Over | null => {
    const d = drag.current, col = colAt(x, y), tag = col?.dataset.group;
    if (!d || !col || tag === undefined) return null;
    if (d.kind === "notes") return tag === d.from ? null : { tag, keep: keep && d.from !== NO_TAG };
    const r = col.getBoundingClientRect(), after = x > r.left + r.width / 2, i = tags.indexOf(tag), before = after ? tags[i + 1] ?? null : tag;
    return before === d.tag || (tag === d.tag) ? null : { before, mark: tag, side: after ? "after" : "before" };
  };
  const look2 = () => { const { x, y, keep } = held.current; setOver((o) => { const n = overNow(x, y, keep); return JSON.stringify(o) === JSON.stringify(n) ? o : n; }); };
  const onDragStart = (e: DragEvent) => {
    const el = e.target instanceof Element ? e.target : null, key = cardAt(el), note = key === undefined ? undefined : noteAt(key), head = el?.closest<HTMLElement>("[data-group-head]");
    if (readOnly || !e.dataTransfer) return;
    if (note && key !== undefined) {
      const from = tagOfKey(key), notes = together(note, from), cell = inBoard(root.current, key)?.getBoundingClientRect();
      drag.current = { kind: "notes", notes, from, grip: { x: e.clientX - (cell?.left ?? 0), y: e.clientY - (cell?.top ?? 0) } };
      e.dataTransfer.setData("text/plain", notes.map((n) => n.title).join("\n"));
      e.dataTransfer.effectAllowed = "copyMove";
      if (notes.length > 1) handful(root.current, e, notes);
      setDragged({ notes: new Set(notes.map((n) => n.id)), from });
    } else if (head?.dataset.groupHead !== undefined && !filtered) {
      drag.current = { kind: "group", tag: head.dataset.groupHead };
      e.dataTransfer.setData("text/plain", labelOf(head.dataset.groupHead));
      e.dataTransfer.effectAllowed = "move";
      setDragged({ group: head.dataset.groupHead });
    }
  };
  const onDragOver = (e: DragEvent) => {
    if (!drag.current) return;
    e.preventDefault();
    const keep = drag.current.kind === "notes" && e.altKey;
    held.current = { x: e.clientX, y: e.clientY, keep };
    if (e.dataTransfer) e.dataTransfer.dropEffect = keep && drag.current.kind === "notes" && drag.current.from !== NO_TAG ? "copy" : "move";
    look2();
    const body = drag.current.kind === "notes" ? colAt(e.clientX, e.clientY)?.querySelector<HTMLElement>(".tboard-body") : null;
    edge.current ??= edgeScroll(look2);
    edge.current.over(e.clientX, e.clientY, [...(row.current ? [{ el: row.current, axis: "x" as const }] : []), ...(body ? [{ el: body, axis: "y" as const }] : [])]);
  };
  const endDrag = () => { edge.current?.stop(); drag.current = null; setDragged(null); setOver(null); };
  useEffect(() => () => edge.current?.stop(), []);
  const onDrop = (e: DragEvent) => {
    const d = drag.current;
    if (!d) return;
    e.preventDefault();
    const at = overNow(e.clientX, e.clientY, e.altKey);
    endDrag();
    if (!at) return;
    if (d.kind === "group") { if ("before" in at) acts.current.arrange(reorder(tags, d.tag, at.before), `Moved the group ${labelOf(d.tag)}`); }
    else if ("tag" in at) bring(d.notes, d.from, at.tag, at.keep, { left: e.clientX - d.grip.x, top: e.clientY - d.grip.y });
  };

  // ---- the groups themselves
  const [menu, setMenu] = useState<{ tag: string; x: number; y: number }>();
  const [adding, setAdding] = useState<string | null>(null);
  const [making, setMaking] = useState<{ x: number; y: number }>();
  const shift = (tag: string, by: number) => { const i = tags.indexOf(tag), to = [...tags]; to.splice(i, 1); to.splice(i + by, 0, tag); acts.current.arrange(to, `Moved the group ${labelOf(tag)}`); };
  const hide = (tag: string) => acts.current.arrange(tags.filter((t) => t !== tag), `Put the group ${labelOf(tag)} away. Its notes stay as they are`);
  const make = (tag: string) => {
    setMaking(undefined);
    acts.current.arrange([...tags, tag], `Added the group ${labelOf(tag)}`);
    requestAnimationFrame(() => { const line = row.current; if (line) line.scrollLeft = line.scrollWidth; });
  };
  const anchor = (el: EventTarget | null, w = 220) => { const r = (el as HTMLElement).getBoundingClientRect(); return { x: Math.max(8, Math.min(r.left, window.innerWidth - w - 8)), y: r.bottom + 4 }; };

  const openCard = useRef(p);
  openCard.current = p;
  const open = useCallback((note: NoteView) => {
    const cells = [...(root.current?.querySelectorAll<HTMLElement>("[data-card]") ?? [])], cell = cells.find((c) => idOf(c.dataset.card ?? "") === note.id && c.contains(document.activeElement)) ?? cells.find((c) => idOf(c.dataset.card ?? "") === note.id);
    const r = cell?.getBoundingClientRect(), now = openCard.current;
    now.kept.current = { left: row.current?.scrollLeft ?? 0, tops: new Map([...(root.current?.querySelectorAll<HTMLElement>("[data-group]") ?? [])].map((c) => [c.dataset.group ?? "", c.querySelector(".tboard-body")?.scrollTop ?? 0])) };
    now.place(cell?.dataset.card ?? `\n${note.id}`, r && { x: r.left + r.width / 2, y: r.top + r.height / 2 }, 0);
    now.open(note);
  }, []);
  /** In the corner of each card: the way to another group for a finger, and for whoever would rather not drag. */
  const tools = useCallback((note: NoteView) => (
    <button type="button" class="tboard-move" tabIndex={-1} data-move="" aria-label={`Move “${note.title}” to another group`} title="Move to another group" aria-haspopup="menu"><Icon name="move" size={13} /></button>
  ), []);
  const onClick = (e: MouseEvent) => {
    const b = e.target instanceof Element ? e.target.closest<HTMLElement>("[data-move]") : null, key = cardAt(b);
    if (b && key !== undefined) setMoving({ key, ...anchor(b, 232), from: b });
  };
  const movingNote = moving && noteAt(moving.key), movingFrom = moving ? tagOfKey(moving.key) : "";
  useEffect(() => { if (moving && !movingNote) setMoving(undefined); }, [moving, movingNote]);

  const canArrange = !filtered;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: hears the cards' own keys and drags; every step it takes has a button too
    <div ref={root} class="tboard" data-size={p.size} data-stale={p.stale ? "" : undefined} data-dragging={dragged?.notes ? "" : undefined} onKeyDown={onKeyDown} onKeyUp={onKeyUp} onClick={onClick}
      onFocusIn={(e) => { const key = cardAt(e.target); if (key !== undefined && key !== stop) setStop(key); }}
      onDragStart={onDragStart} onDragEnter={(e) => { presence.current.enter(e); onDragOver(e); }} onDragOver={onDragOver} onDragLeave={(e) => { if (presence.current.left(e)) { edge.current?.stop(); setOver(null); } }} onDrop={onDrop} onDragEnd={endDrag}>
      <ul ref={row} class="tboard-row" aria-label="Notes by tag">
        {board.columns.map((c) => {
          const l = layouts.get(c.tag);
          return l && <Group key={c.tag || "none"} col={c} layout={l} width={width} p={p} here={tagOfKey(here) === c.tag ? here : ""} stop={here} open={open} tools={readOnly || tags.length < 2 ? undefined : tools}
            over={over && "tag" in over && over.tag === c.tag ? (over.keep ? "add" : "move") : undefined} line={over && "mark" in over && over.mark === c.tag ? over.side : undefined}
            dragged={dragged?.group === c.tag} taken={dragged?.from === c.tag ? dragged.notes : undefined} canArrange={canArrange}
            adding={adding === c.tag} setAdding={(on) => setAdding(on ? c.tag : null)}
            onMenu={(e) => setMenu({ tag: c.tag, ...anchor(e.currentTarget) })} menuOpen={menu?.tag === c.tag} />;
        })}
        {!filtered && <Aside others={board.others} beyond={board.beyond} older={p.older} more={p.more} again={p.again} full={tags.length >= MOST_GROUPS} open={!!making} onMake={(e) => setMaking(anchor(e.currentTarget, 256))} readOnly={readOnly} />}
        {filtered && !board.columns.length && <li class="tboard-none">{board.beyond ? `${board.beyond === 1 ? "1 note is" : `${board.beyond} notes are`} in groups that are not on this board.` : "Nothing here."}</li>}
      </ul>
      {menu && <Popover x={menu.x} y={menu.y} width={220} label={`The group ${labelOf(menu.tag)}`} onClose={() => setMenu(undefined)}>
        {menu.tag && <MenuItem icon="filter" onClick={() => { setMenu(undefined); p.only(menu.tag); }}>Show only these notes</MenuItem>}
        {canArrange && <>
          {menu.tag && <MenuSep />}
          {tags.indexOf(menu.tag) > 0 && <MenuItem icon="left" onClick={() => { setMenu(undefined); shift(menu.tag, -1); }}>Move left</MenuItem>}
          {tags.indexOf(menu.tag) < tags.length - 1 && <MenuItem icon="right" onClick={() => { setMenu(undefined); shift(menu.tag, 1); }}>Move right</MenuItem>}
          {tags.length > 1 && <MenuItem icon="eyeoff" onClick={() => { setMenu(undefined); hide(menu.tag); }}>Hide this group</MenuItem>}
        </>}
      </Popover>}
      {moving && movingNote && <MoveMenu at={moving} title={movingNote.title} from={movingFrom} notes={together(movingNote, movingFrom)} columns={board.columns} others={board.others.map((o) => o.tag)}
        onClose={() => setMoving(undefined)} onPick={(to, keep) => { const n = movingNote; setMoving(undefined); bring(together(n, movingFrom), movingFrom, to, keep); setStop(keyOf(keep ? movingFrom : to, n.id)); next.current = tags.includes(to) || keep ? keyOf(keep ? movingFrom : to, n.id) : null; }} />}
      {making && <GroupPicker at={making} others={board.others} shown={tags} onMake={make} onClose={() => setMaking(undefined)} />}
    </div>
  );
}

interface GroupProps {
  col: TagColumn; layout: Layout; width: number; p: TagBoardProps; here: string; stop: string;
  open: (note: NoteView) => void; tools: ((note: NoteView) => ComponentChildren) | undefined;
  over: "move" | "add" | undefined; line: "before" | "after" | undefined; dragged: boolean; taken: ReadonlySet<string> | undefined; canArrange: boolean;
  adding: boolean; setAdding: (on: boolean) => void; onMenu: (e: MouseEvent) => void; menuOpen: boolean;
}
function Group({ col, layout: l, width, p, here, stop, open, tools, over, line, dragged, taken, canArrange, adding, setAdding, onMenu, menuOpen }: GroupProps) {
  const body = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(0), [tall, setTall] = useState(USUAL);
  useScrollEdges(body, l.height);
  useLayoutEffect(() => {
    const el = body.current;
    if (!el) return;
    const measure = () => { setTall(el.clientHeight || USUAL); setTop(el.scrollTop); };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    let frame = 0;
    // In steps, so that a scroll draws the group again only when other cards come near.
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; setTop(Math.round(el.scrollTop / 120) * 120); }); };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => { ro.disconnect(); el.removeEventListener("scroll", onScroll); cancelAnimationFrame(frame); };
  }, []);
  const ends = rowsIn(l.rows, top - AROUND, top + tall + AROUND) ?? (l.rows.length ? [Math.max(0, l.rows.length - 12), l.rows.length - 1] as const : null);
  const rows = ends ? l.rows.slice(ends[0], ends[1] + 1) : [];
  // The card with the keyboard is always there, however far the group was scrolled since.
  const at = here ? l.at.get(here)?.row : undefined;
  if (ends && at !== undefined && (at < ends[0] || at > ends[1])) { const row = l.rows[at]; if (row) rows[at < ends[0] ? "unshift" : "push"](row); }
  // Words that do not fit fade out: told once the cards are laid out, all read before any is marked (as cards/CardGrid.tsx).
  useLayoutEffect(() => {
    const bodies = [...(body.current?.querySelectorAll<HTMLElement>(".card-body") ?? [])], cut = bodies.map((b) => b.scrollHeight > b.clientHeight + 2);
    bodies.forEach((b, i) => { if (b.hasAttribute("data-cut") !== cut[i]) b.toggleAttribute("data-cut", cut[i]); });
  });
  const name = `tboard-${col.tag || "none"}`, n = col.items.length, writes = !p.readOnly;
  return (
    <li class="tboard-col" data-flip-key={col.tag || "none"} data-group={col.tag} data-peer-hue={col.tag ? col.hue : undefined} data-over={over} data-line={line} data-held={dragged ? "" : undefined} aria-labelledby={name} style={{ width }}>
      <header class="tboard-head" draggable={writes && canArrange} data-group-head={col.tag}>
        <i class="tboard-dot" aria-hidden="true" />
        <h2 id={name} class="tboard-name" dir="auto">{col.label}<span class="sr-only">, {n.toLocaleString()} {n === 1 ? "note" : "notes"}</span></h2>
        <span class="tboard-n" aria-hidden="true">{over ? (over === "add" ? "Add here too" : "Move here") : n.toLocaleString()}</span>
        <span class="tboard-acts">
          <IconButton icon="more" label={`More for ${col.label}`} size={14} haspopup="menu" expanded={menuOpen} onClick={onMenu} />
          {writes && <IconButton icon="plus" label={`New note in ${col.label}`} size={14} pressed={adding} onClick={() => setAdding(!adding)} />}
        </span>
      </header>
      {adding && writes && <Adder tag={col.tag} label={col.label} add={(words) => p.acts.current.add(words, col.tag)} close={() => setAdding(false)} />}
      <div ref={body} class="tboard-body" data-taking={taken ? "" : undefined}>
        {n ? (
          <ul class="tboard-cards" style={{ height: l.height }} aria-label={col.label}>
            {rows.flatMap((r) => r.notes.map((note, i) => {
              const key = r.keys[i] ?? note.id;
              return <CardView key={note.id} keyName={key} id={`${name}-${note.id}`} note={note} query={p.query} at={r.from + i + 1} of={n} x={0} y={r.top} w={l.columnWidth} h={r.height} roomy={false}
                stop={key === stop} pictures={p.pictures} covers={p.covers} size={p.size} made={p.made} picked={p.pick?.has(note.id)} box={p.pick?.box} changed={p.changed.has(note.id)} peer={p.peers.get(note.id)} tick={p.tick} open={open} drag={writes} tools={tools} />;
            }))}
          </ul>
        ) : !adding && <p class="tboard-empty">{col.tag ? "No notes yet. Drag one here, or add one." : "Every note has a tag."}</p>}
      </div>
    </li>
  );
}

/** A new note in its group: its words, and Enter for the next one. */
function Adder({ tag, label, add, close }: { tag: string; label: string; add: (words: string) => Promise<NoteView | null>; close: () => void }) {
  const [words, setWords] = useState(""), [busy, setBusy] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null), form = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.focus(); }, []);
  useUnsaved(!!words.trim());
  const leave = () => { const plus = form.current?.closest(".tboard-col")?.querySelector<HTMLElement>('.tboard-acts [aria-pressed="true"]'); close(); plus?.focus(); };
  const save = async () => {
    if (!words.trim() || busy) return;
    setBusy(true);
    const made = await add(words);
    setBusy(false);
    if (made) setWords("");
    box.current?.focus();
  };
  return (
    <div ref={form} class="tboard-add">
      <textarea ref={box} class="inp" rows={2} value={words} placeholder={tag ? `A note for ${label}` : "A note"} aria-label={`New note in ${label}`} onInput={(e) => setWords(e.currentTarget.value)} readOnly={busy}
        onKeyDown={(e) => {
          if (e.isComposing || e.keyCode === 229) return;
          if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); leave(); }
          else if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); if (!e.repeat) void save(); }
        }} />
      <div class="tboard-add-foot">
        <Button size="sm" kind="ghost" onClick={leave}>{words.trim() ? "Cancel" : "Done"}</Button>
        <Button size="sm" kind="primary" disabled={!words.trim()} busy={busy} onClick={() => void save()}>Add note</Button>
      </div>
    </div>
  );
}

/** After the last group: another one, and how many notes stand in none of these. */
function Aside({ others, beyond, older, more, again, full, open, onMake, readOnly }: { others: TagBoard["others"]; beyond: number; older: Older; more: boolean; again: () => void; full: boolean; open: boolean; onMake: (e: MouseEvent) => void; readOnly: boolean }) {
  return (
    <li class="tboard-aside">
      {!full && <button type="button" class="tboard-new" aria-haspopup="dialog" aria-expanded={open} onClick={onMake}><Icon name="plus" size={14} /><span>{readOnly ? "Show another tag" : "Add a group"}</span>{others.length > 0 && <span class="tboard-n">{others.length} more {others.length === 1 ? "tag" : "tags"}</span>}</button>}
      {beyond > 0 && <p class="tboard-note">{beyond === 1 ? "1 note is" : `${beyond.toLocaleString()} notes are`} not in any group shown here.</p>}
      {older.state === "error" ? <p class="tboard-note" role="alert">Your older notes could not be read. <button type="button" class="tboard-again" onClick={again}>Try again</button></p> : more && <p class="tboard-note" role="status">Getting your older notes…</p>}
    </li>
  );
}

/** Another group: a tag that is in use, or a new one. */
function GroupPicker({ at, others, shown, onMake, onClose }: { at: { x: number; y: number }; others: TagBoard["others"]; shown: readonly string[]; onMake: (tag: string) => void; onClose: () => void }) {
  const [typed, setTyped] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const find = typed.trim().replace(/^#+/, "").toLowerCase(), tag = cleanTag(typed);
  const found = others.filter((o) => !find || o.tag.includes(find)).slice(0, 60);
  const there = !!tag && shown.includes(tag), isNew = !!tag && !there && !others.some((o) => o.tag === tag);
  const enter = () => { const one = isNew || others.some((o) => o.tag === tag) ? tag : found.length === 1 ? found[0]?.tag : undefined; if (one) onMake(one); };
  const walk = (e: KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const rows = [...(list.current?.querySelectorAll<HTMLElement>("button") ?? [])], i = rows.indexOf(document.activeElement as HTMLElement);
    const to = e.key === "ArrowDown" ? rows[i + 1] : i > 0 ? rows[i - 1] : (e.currentTarget as HTMLElement).querySelector<HTMLElement>("input");
    if (to) { e.preventDefault(); to.focus(); }
  };
  return (
    <Popover x={at.x} y={at.y} width={256} role="dialog" modal label="Add a group" onClose={onClose}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: arrow keys move between the buttons inside; Tab reaches each of them too */}
      <div class="tboard-pick" onKeyDown={walk}>
        <Field ariaLabel="Find or make a tag" placeholder="Find or make a tag" icon="tag" value={typed} onInput={setTyped} onEnter={enter} />
        <div ref={list} class="tboard-pick-rows">
          {shown.includes(NO_TAG) || find ? null : <button type="button" class="tboard-pick-row" onClick={() => onMake(NO_TAG)}><i class="tboard-dot" aria-hidden="true" /><span>No tag</span></button>}
          {isNew && <button type="button" class="tboard-pick-row" onClick={() => onMake(tag)}><Icon name="plus" size={12} /><span>New group #{tag}</span></button>}
          {found.map((o) => <button key={o.tag} type="button" class="tboard-pick-row" data-peer-hue={hueOf(o.tag)} onClick={() => onMake(o.tag)}><i class="tboard-dot" aria-hidden="true" /><span>#{o.tag}</span><span class="tboard-n">{o.count}</span></button>)}
        </div>
        {there ? <p class="tboard-pick-note">#{tag} is on the board already.</p> : find && !tag ? <p class="tboard-pick-note">A tag starts with a letter, then letters, numbers, - or /.</p> : !others.length && !find && <p class="tboard-pick-note">Type a word to make a group for it.</p>}
      </div>
    </Popover>
  );
}

/** Where a card goes, by a press: every group, and with a tag of its own the choice to stay there too. */
function MoveMenu({ at, title, from, notes, columns, others, onPick, onClose }: { at: { x: number; y: number; from: HTMLElement }; title: string; from: string; notes: readonly NoteView[]; columns: readonly TagColumn[]; others: readonly string[]; onPick: (to: string, keep: boolean) => void; onClose: () => void }) {
  const [keep, setKeep] = useState(false), [every, setEvery] = useState(false);
  const own = notes.length === 1 && notes[0] ? cardOf(notes[0]).tags : [];
  const to = [...columns.map((c) => c.tag).filter((t) => t !== from && !(keep && !t)), ...(every ? others : [])];
  return (
    <Popover x={at.x} y={at.y} width={232} label={notes.length > 1 ? `Move ${notes.length} notes` : `Move “${title}”`} from={at.from} onClose={onClose}>
      <div class="cap tboard-cap" aria-hidden="true">{keep ? "Add to" : "Move to"}{notes.length > 1 ? ` (${notes.length} notes)` : ""}</div>
      {to.slice(0, every ? undefined : FIND_FROM).map((t) => <MenuItem key={t || "none"} icon={t ? "tag" : "note"} check={own.includes(t)} onClick={() => onPick(t, keep)}>{labelOf(t)}</MenuItem>)}
      {!every && (others.length > 0 || to.length > FIND_FROM) && <MenuItem icon="more" onClick={() => setEvery(true)}>More tags…</MenuItem>}
      {from && <><MenuSep /><MenuItem icon="copy" check={keep} onClick={() => setKeep(!keep)}>Keep in {labelOf(from)} too</MenuItem></>}
      <p class="tboard-pick-note tboard-keys">{formatShortcut("Alt+Shift+ArrowRight")} moves a card to the next group.</p>
    </Popover>
  );
}

/** A copy of the card makes the way over the groups while the card itself waits, unseen, in its new place. */
function fly(layer: HTMLElement, cell: HTMLElement, from: { left: number; top: number }): void {
  if (motionLevel() !== "full" || typeof cell.animate !== "function") return;
  const to = cell.getBoundingClientRect(), base = layer.getBoundingClientRect();
  if (!to.width || (Math.abs(from.left - to.left) < 2 && Math.abs(from.top - to.top) < 2)) return;
  const copy = cell.cloneNode(true) as HTMLElement;
  for (const n of [copy, ...copy.querySelectorAll<HTMLElement>("*")]) for (const a of ["id", "data-card", "data-row", "draggable", "aria-describedby"]) n.removeAttribute(a);
  const list = document.createElement("ul");
  list.className = "tboard-fly";
  list.setAttribute("aria-hidden", "true");
  list.setAttribute("inert", "");
  Object.assign(copy.style, { transform: "none", width: `${to.width}px`, height: `${to.height}px` } satisfies JSX.CSSProperties);
  Object.assign(list.style, { left: `${to.left - base.left}px`, top: `${to.top - base.top}px` });
  list.append(copy);
  layer.append(list);
  cell.setAttribute("data-flying", "");
  const cs = getComputedStyle(layer);
  const run = list.animate([{ transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) rotate(1.2deg)` }, { transform: "none" }], { duration: Math.max(180, toMs(cs.getPropertyValue("--dur-layout"), 220)), easing: cs.getPropertyValue("--ease").trim() || "ease-out" });
  const done = () => { list.remove(); cell.removeAttribute("data-flying"); };
  run.onfinish = done; run.oncancel = done;
}

/** What is under the pointer when several notes are dragged: how many, and the first of them. */
function handful(layer: HTMLElement | null, e: DragEvent, notes: readonly NoteView[]): void {
  if (!layer || !e.dataTransfer?.setDragImage) return;
  const el = document.createElement("div");
  el.className = "tboard-handful";
  el.textContent = `${notes.length} notes`;
  layer.append(el);
  e.dataTransfer.setDragImage(el, 14, 14);
  setTimeout(() => el.remove(), 0);
}
