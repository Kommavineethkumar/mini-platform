// "See your notes as cards" (labs, setting `labsCards`): the choice beside the list's order, the cards in the place of the list
// and the editor, and what comes back when a note is closed again. App hands this what the list shows and the guards it already
// keeps. With the switch off nothing is read, drawn or listened for.
import type { ComponentChildren, ComponentType } from "preact";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Icon, IconButton, Popover, Segmented, Skeleton, Toggle, Waiting, onFrameHidden, settle } from "@mini/kit";
import { hasTag, kindOf, type NoteKind, type NoteView } from "../core";
import { useLabSwitch } from "../labSwitch";
import type { Picking } from "../picknotes/usePickNotes";
import { matchesQuick, type QuickFilter } from "../quickFilters";
import type { Todo } from "../todos/model";
import type { Announce, NotesRefs, Ref, Sel } from "../ui/types";
import type { NoteRowPeer } from "./CardView";
import type { CardGridProps } from "./CardGrid";
import { GROUPS, GROUP_LABEL, SIZES, SIZE_LABEL, groupByOf, groupCards, idOf, plain, sizeOf, sortCards, type Block, type CardSize, type Group, type GroupBy } from "./model";
import { useOlder } from "./useOlder";
import type { BoardPlace, TagBoardProps } from "../tagboard/TagBoardPage";
import type { TagBoard } from "../tagboard/model";
import { useTagBoard } from "../tagboard/useTagBoard";
import { timelineOf } from "../timeline/model";
import type { Todos } from "../todos/useTodos";
import "./cards.css";
import "../tagboard/tagboard.css";

export const CARDS_LAB = "labsCards";
/** Whether this workspace's notes are shown as cards, how they are grouped, and whether they lie in a grid or on the board. On this device. */
export const VIEW_KEY = "cards:view";
/** How the cards are laid out: in a grid, or as a board with a group for each tag (tagboard/), or day by day along a line (timeline/). */
type Layout = "grid" | "board" | "timeline";
/** `made`: in the order the notes were made; else in the order of the list. `plain`: without covers and pictures. `closed`: the groups that show only their name, as `closedKey` has them. */
interface View { on: boolean; as: Layout; by: GroupBy; size: CardSize; made: boolean; plain: boolean; closed: readonly string[] }
const FIRST_VIEW: View = { on: false, as: "grid", by: "day", size: "m", made: false, plain: false, closed: [] };
const viewOf = (v: unknown): View => {
  const { on, as, by, size, made, plain, closed } = (typeof v === "object" && v !== null ? v : {}) as Record<string, unknown>;
  return { on: on === true, as: LAYOUTS.find((l) => l.value === as)?.value ?? "grid", by: groupByOf(by), size: sizeOf(size), made: made === true, plain: plain === true, closed: Array.isArray(closed) ? closed.filter((c): c is string => typeof c === "string").slice(-CLOSED_MOST) : [] };
};
/** Closed groups remembered: old ones make room. */
const CLOSED_MOST = 200;
const closedKey = (by: GroupBy, id: string): string => `${by} ${id}`;
/** The most a search answers. */
const FOUND = 100;

export interface CardsHost {
  sel: Sel; notes: NoteView[] | null; shown: NoteView[] | null; trash: NoteView[] | null;
  query: string; kind: NoteKind | null; tag: string | null; quick: QuickFilter | null;
  /** Trash or another app's things are in the list's place. */
  blocked: boolean;
  /** A page (To-dos, Tags…) is open: it stands beside the list, as always. */
  aside: boolean;
  /** The notes are the person's own on this device, not a team's. */
  own: boolean;
  readOnly: boolean; compact: boolean; loading: boolean;
  sort: "recent" | "title"; toggleSort: () => Promise<void>;
  first?: { label: string; color?: string; items: readonly NoteView[] };
  rootRef: Ref<HTMLElement | null>; scroller: Ref<HTMLDivElement | null>;
  back: () => Promise<boolean>; composing: () => boolean;
  tick: (todo: Todo, done: boolean) => Promise<string | null>;
  /** The board writes the words of the notes it moves, adds a note, and shows only those of one tag. */
  rewrite: Todos["rewrite"]; upsert: (n: NoteView, keepNewer?: boolean) => void; only: (tag: string) => void;
  /** Close the page beside the list. */
  closeAside: () => void;
  /** A search is on its way: its answer is not here yet. */
  searching: boolean;
  /** Another Undo is about to be offered: the one before it is over. */
  undoing: () => void;
  announce: Announce;
}

/** Where the person was among the cards, kept while a note stands in their place. */
export interface Spot { key: string; top: number; /** The card's place on the screen when it was pressed. */ from?: { x: number; y: number }; returning: boolean }

export interface Cards {
  /** The notes are shown as cards here, also while one of them is open. */
  on: boolean;
  /** The cards are on the screen now. */
  shown: boolean;
  /** For the list's header; absent with the switch off. */
  head: { wide: boolean; toggle: ComponentChildren; arrange: ComponentChildren } | undefined;
  /** The notes of the cards in the order they stand, or null when there are none to pick. */
  rows: NoteView[] | null;
  /** Every note is among them: none is older than what was read. */
  whole: boolean;
  /** Lays the rows and filters above the list side by side, where the cards have the width for it. */
  strip: (children: ComponentChildren) => ComponentChildren;
  /** In the list's place; `list` is what stands there when there is no card to show. */
  body: (list: ComponentChildren, draw: { pick: Picking | undefined; onPick: (n: NoteView, trash: boolean) => void; peers: Map<string, NoteRowPeer>; changed: ReadonlySet<string> }) => ComponentChildren;
  undo: () => boolean; forget: () => void;
}

const code: { grid?: ComponentType<CardGridProps>; board?: ComponentType<TagBoardProps> } = {};
/** The cards' code comes when they are first shown, and the board's when that is. */
function useCode<K extends "grid" | "board">(wanted: boolean, which: K): (typeof code)[K] {
  const [, drawn] = useState(0);
  useEffect(() => {
    if (!wanted || code[which]) return;
    let live = true;
    const got = which === "grid" ? import("./CardGrid").then((m) => { code.grid = m.CardGrid; }) : import("../tagboard/TagBoardPage").then((m) => { code.board = m.TagBoardPage; });
    got.then(() => { if (live) drawn((n) => n + 1); }, () => { /* the next time they are shown asks again */ });
    return () => { live = false; };
  }, [wanted, which]);
  return code[which];
}

export function useCards(refs: NotesRefs, host: CardsHost): Cards {
  const { workspace, readOnlyRef, selRef } = refs;
  const lab = useLabSwitch(CARDS_LAB), withPictures = useLabSwitch("labsPictures") && lab;
  const { sel, notes, shown, query, kind, tag, quick, sort } = host;
  const ws = workspace.current;
  const [view, setView] = useState<View & { ws: string | undefined }>({ ws, ...FIRST_VIEW });
  const [menu, setMenu] = useState<{ x: number; y: number }>();
  const mine = view.ws === ws ? view : { ws, ...FIRST_VIEW };
  useEffect(() => {
    if (!lab) return;
    let live = true;
    mini.kv.get<unknown>(VIEW_KEY, ws).then((v) => { if (live && ws === workspace.current) setView({ ws, ...viewOf(v) }); }, () => { /* the list, as always */ });
    return () => { live = false; };
  }, [lab, ws]);
  const latest = useRef(mine);
  latest.current = mine;
  const keep = (change: Partial<View>) => {
    const { ws: _ws, ...was } = latest.current, next: View = { ...was, ...change };
    latest.current = { ws, ...next };
    setView({ ws, ...next });
    mini.kv.set(VIEW_KEY, next, ws).catch(() => { /* it holds until Notes is closed */ });
  };

  const active = lab && mine.on && !host.blocked, on = active && !host.aside, wide = on && sel.kind === "none";
  const looked = query.trim(), { by, size, made: byMade } = mine, boarded = mine.as === "board", timed = mine.as === "timeline";
  const Page = useCode(wide && !boarded, "grid"), Board = useCode(wide && boarded, "board");
  const board = useTagBoard(refs, { on: active && boarded, rewrite: host.rewrite, upsert: host.upsert, announce: host.announce, undoing: () => { host.undoing(); last.current = null; } });
  const past = useOlder(active && host.own, notes, workspace);
  // Another order than the newest first needs every note before it can say what comes where.
  const needsAll = wide && past.more && !looked && (boarded || timed || by === "tag" || by === "kind" || byMade || sort === "title");
  useEffect(() => { if (needsAll) past.want(); }, [needsAll]);

  /**
   * A note that was opened from its card or ticked on it keeps its place, though it is the newest now: the person comes back to
   * where they were. It moves to where it belongs the next time the cards are looked at afresh.
   */
  const [held, setHeld] = useState<ReadonlyMap<string, number>>(NO_HELD);
  const look = JSON.stringify([active, ws, looked, kind, tag, quick, by, sort, byMade, mine.as]);
  useEffect(() => { setHeld((h) => (h.size ? NO_HELD : h)); }, [look]);
  const editing = useRef(false);
  editing.current = sel.kind !== "none";
  useEffect(() => { if (active) return onFrameHidden((hidden) => { if (hidden && !editing.current) setHeld((h) => (h.size ? NO_HELD : h)); }); }, [active]);
  const heldNow = useRef(held);
  heldNow.current = held;
  const hold = (n: NoteView) => { if (!heldNow.current.has(n.id)) setHeld((h) => (h.has(n.id) ? h : new Map(h).set(n.id, n.updatedAt))); };

  const made = useMemo((): { groups: Group[]; board?: TagBoard; rows: NoteView[] } | null => {
    if (!wide || !shown || (boarded && !board.ready)) return null;
    /** The notes in their order, on the board: a note under two tags is still one note to pick. */
    const lay = (all: readonly NoteView[]) => { const b = board.of(all, !!looked || !!kind || !!tag || !!quick); return { groups: [], board: b, rows: [...new Set(b.columns.flatMap((c) => c.items))] }; };
    const rank = byMade ? (n: NoteView) => n.createdAt : (n: NoteView) => held.get(n.id) ?? n.updatedAt, order = byMade ? "recent" : sort;
    /** Day by day; what a search found too, as the day is what this look is for. */
    const along = (all: readonly NoteView[]) => { const groups = timelineOf(all, { now: Date.now(), rank }); return { groups, rows: groups.flatMap((g) => g.items) }; };
    // A search ranks its answer itself.
    if (looked) return boarded ? lay(shown) : timed ? along(shown) : { groups: [{ id: "found", label: "", items: shown }], rows: shown };
    let all: readonly NoteView[] = shown;
    if (past.notes.size) {
      const listed = new Set(notes?.map((n) => n.id)), gone = new Set(host.trash?.map((n) => n.id));
      all = [...shown, ...[...past.notes.values()].filter((n) => !listed.has(n.id) && !gone.has(n.id) && (!kind || kindOf(n) === kind) && (!tag || hasTag(n, tag)) && matchesQuick(n, quick))];
    }
    if (timed) return along(all);
    const { first } = host, sorted = sortCards(all, order, rank, !host.own);
    if (boarded) return lay(sorted);
    const groups = groupCards(sorted, { by, now: Date.now(), sort: order, rank, ...(first ? { first: { label: first.label, ...(first.color ? { color: first.color } : {}), ids: new Set(first.items.map((n) => n.id)) } } : {}) });
    // Under two tags a note has two cards, and is still one note to pick.
    return { groups, rows: by === "tag" ? [...new Set(groups.flatMap((g) => g.items))] : groups.flatMap((g) => g.items) };
  }, [wide, shown, notes, host.trash, past.notes, held, looked, by, sort, byMade, kind, tag, quick, host.own, host.first, boarded, timed, board.mark]);

  // While a search is on its way the cards of a moment ago stay, set back, so that typing does not make the page blink; and
  // while a note is open they are not worked out again with each of its saves.
  const before = useRef(made);
  if (made || !active || (wide && !host.searching)) before.current = made;
  const cards = before.current;

  // ---- to a note and back
  const boardPlace = useRef<BoardPlace>({ left: 0, tops: new Map() });
  const spot = useRef<Spot>({ key: "", top: 0, returning: false });
  useEffect(() => { spot.current = { key: "", top: 0, returning: false }; }, [look]);
  const was = useRef(wide);
  useLayoutEffect(() => {
    const opened = was.current && !wide && on, at = spot.current;
    was.current = wide;
    if (sel.kind === "note" && idOf(at.key) !== sel.id && on) { at.key = `\n${sel.id}`; at.from = undefined; }
    if (on && !wide) at.returning = true;
    const page = opened ? host.rootRef.current?.querySelector<HTMLElement>(".editor") : null;
    if (page) growFrom(page, at.from, .95);
  }, [on, wide, sel]);
  const { back, composing } = host;
  const leave = useRef({ back, composing });
  leave.current = { back, composing };
  useEffect(() => {
    if (!on || wide) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || e.repeat || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || leave.current.composing()) return;
      const el = e.target instanceof HTMLElement ? e.target : null;
      if (el?.closest('[role="dialog"], [role="menu"], [role="listbox"], [data-own-escape], input, select')) return;
      e.preventDefault();
      // Out of the words first, so that an Escape meant for them never takes the note away.
      const button = el instanceof HTMLTextAreaElement ? host.rootRef.current?.querySelector<HTMLElement>('.editor .bar [aria-label="Back to notes"]') : null;
      if (button) button.focus(); else void leave.current.back();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [on, wide]);

  // ---- a to-do ticked on its card, through the save the To-dos page uses
  const last = useRef<{ todo: Todo; done: boolean; ws: string | undefined } | null>(null);
  const busy = useRef(new Set<string>());
  const change = async (todo: Todo, done: boolean, undo: boolean) => {
    if (busy.current.has(todo.noteId)) return;
    busy.current.add(todo.noteId);
    try {
      const why = await host.tick(todo, done);
      if (why) { host.announce(why); mini.ui.toastError(why); return; }
      const words = `${done ? "Ticked" : "Unticked"} “${short(todo.shown)}”`;
      host.announce(`${words}.`);
      if (undo) return;
      host.undoing(); board.forget();
      last.current = { todo, done, ws: workspace.current };
      mini.ui.toast(words, "Undo");
    } finally { busy.current.delete(todo.noteId); }
  };
  const tick = useCallback((n: NoteView, b: Extract<Block, { k: "task" }>, done: boolean) => {
    hold(n);
    void run.current({ key: `${n.id}:${b.line}`, noteId: n.id, note: n.title, line: b.line, text: b.raw, shown: plain(b.text), due: null }, done, false);
  }, []);
  const run = useRef(change);
  run.current = change;
  const canTick = !host.readOnly;

  const place = useCallback((key: string, from: { x: number; y: number } | undefined, top: number) => { spot.current = { key, from, top, returning: true }; }, []);
  const press = useRef<(n: NoteView, trash: boolean) => void>(() => {});
  const open = useCallback((n: NoteView) => { hold(n); press.current(n, false); }, []);

  const closed = useMemo(() => new Set(mine.closed.filter((c) => c.startsWith(`${by} `)).map((c) => c.slice(by.length + 1))), [mine.closed, by]);
  const fold = useCallback((id: string) => {
    const v = latest.current, key = closedKey(v.by, id), open = v.closed.includes(key);
    keepNow.current({ closed: open ? v.closed.filter((c) => c !== key) : [...v.closed, key].slice(-CLOSED_MOST) });
  }, []);
  const resize = useCallback((by: 1 | -1) => {
    const next = SIZES[SIZES.indexOf(latest.current.size) + by];
    if (!next) return;
    keepNow.current({ size: next });
    say.current(`${SIZE_LABEL[next]} cards.`);
  }, []);
  const say = useRef(host.announce);
  say.current = host.announce;
  const keepNow = useRef(keep);
  keepNow.current = keep;

  const sorted = byMade ? "made" : timed ? "recent" : sort;
  const setSorted = (to: Sorted) => {
    keep({ made: to === "made" });
    if (to !== "made" && !timed && sort !== to) void host.toggleSort(); else host.announce(to === "made" ? "Sorted by when they were made." : to === "title" ? "Sorted by title." : "Sorted by most recent.");
  };
  // How they are grouped and sorted; a search has an order of its own, and only the size is left to choose.
  const arrange = wide && <>
    {host.compact || looked
      ? <IconButton icon="sliders" label="Arrange the cards" haspopup="dialog" expanded={!!menu} onClick={(e) => openMenu(e)} />
      : <Button kind="ghost" icon="sliders" class="cards-by" haspopup="dialog" expanded={!!menu} label={`Arrange the cards, now ${boarded ? "as a board" : timed ? "on a timeline" : by === "none" ? "without groups" : `by ${GROUP_LABEL[by].toLowerCase()}`}`} onClick={(e) => openMenu(e)}>{boarded ? "Board" : timed ? "Timeline" : by === "none" ? "No groups" : `By ${GROUP_LABEL[by].toLowerCase()}`}<Icon name="down" size={12} /></Button>}
    {menu && <Popover x={menu.x} y={menu.y} width={288} role="dialog" label="Arrange the cards" onClose={() => setMenu(undefined)}>
      <div class="cards-set">
        <div class="cards-set-row"><span class="cap">Show as</span><Segmented kind="choice" label="Show as" items={LAYOUTS} value={mine.as} onChange={(as) => { keep({ as }); host.announce(LAYOUT_SAID[as]); }} /></div>
        <div class="cards-set-row"><span class="cap">Size</span><Segmented kind="choice" label="Size of the cards" items={SIZES.map((s) => ({ value: s, label: SIZE_LABEL[s] }))} value={size} onChange={(s) => { keep({ size: s }); host.announce(`${SIZE_LABEL[s]} cards.`); }} /></div>
        {!looked && <>
          {!boarded && !timed && <Picks label="Group by" options={GROUPS.map((g) => ({ value: g, label: GROUP_LABEL[g], icon: GROUP_ICON[g] }))} value={by} pick={(g) => { keep({ by: g }); host.announce(g === "none" ? "Without groups." : `Grouped by ${GROUP_LABEL[g].toLowerCase()}.`); }} />}
          <Picks label={timed ? "By the day they were" : "Sort by"} options={timed ? DAYS_BY : SORTS} value={sorted} pick={setSorted} />
        </>}
        <div class="cards-set-row"><span>Covers and pictures</span><Toggle on={!mine.plain} onChange={(on) => { keep({ plain: !on }); host.announce(on ? "Showing covers and pictures." : "Showing words only."); }} label="Covers and pictures" /></div>
      </div>
    </Popover>}
  </>;
  const openMenu = (e: MouseEvent) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: r.left, y: r.bottom + 4 }); };
  const flip = async () => {
    const next = !on;
    // The cards take the whole pane: what stands beside the list is saved and closed first.
    if (next && selRef.current.kind !== "none" && !await back()) return;
    if (next) host.closeAside();
    keep({ on: next });
    host.announce(next ? "Showing your notes as cards." : "Showing your notes as a list.");
  };

  return {
    on, shown: wide,
    head: lab ? { wide, arrange, toggle: <IconButton key="cards" icon="grid" label="Show as cards" pressed={on} active={on} onClick={() => void flip()} /> } : undefined,
    rows: active ? cards?.rows ?? null : null,
    whole: !past.more,
    strip: (children) => (wide ? <div class="cards-strip">{children}</div> : children),
    body: (list, draw) => {
      if (!wide) return list;
      press.current = draw.onPick;
      if (host.loading || (cards && !(boarded ? Board : Page)) || (boarded && !board.ready)) return <CardsWaiting />;
      if (boarded) {
        // Nothing at all, or nothing found: the list says so better.
        if (!cards?.board || !Board || (!cards.rows.length && !cards.board.beyond && !past.more)) return list;
        return <Board key={ws} board={cards.board} look={look} query={looked} pictures={withPictures && !mine.plain} covers={!mine.plain} size={size} made={byMade && !looked} readOnly={host.readOnly} filtered={!!looked || !!kind || !!tag || !!quick} spot={spot} kept={boardPlace} place={place} open={open} tick={canTick ? tick : undefined} acts={board.acts} only={host.only}
          older={past.older} more={past.more && !looked} again={past.again} stale={!made} pick={draw.pick} peers={draw.peers} changed={draw.changed} />;
      }
      // Nothing among the listed notes, but older ones are still to be looked through: that is the cards' to say.
      if (!cards || !Page || (!cards.rows.length && !(past.more && !looked && shown?.length === 0 && (notes?.length ?? 0) > 0))) return list;
      return <Page groups={cards.groups} look={look} query={looked} pictures={withPictures && !mine.plain} covers={!mine.plain} size={size} made={byMade && (timed || !looked)} timeline={timed} closed={closed} fold={fold} resize={resize} spot={spot} scroller={host.scroller} place={place} open={open} tick={canTick ? tick : undefined}
        older={past.older} more={past.more && !looked} wantMore={past.want} again={past.again} stale={!made} best={looked && cards.rows.length >= FOUND ? FOUND : 0}
        pick={draw.pick} peers={draw.peers} changed={draw.changed} />;
    },
    undo: () => {
      if (board.undo()) return true;
      const l = last.current;
      last.current = null;
      if (!l || l.ws !== workspace.current || l.ws !== mini.context?.workspace || readOnlyRef.current) return false;
      void change(l.todo, !l.done, true);
      return true;
    },
    forget: () => { last.current = null; board.forget(); },
  };
}

const NO_HELD: ReadonlyMap<string, number> = new Map();
const LAYOUTS: { value: Layout; label: string }[] = [{ value: "grid", label: "Grid" }, { value: "board", label: "Board" }, { value: "timeline", label: "Timeline" }];
const LAYOUT_SAID: Record<Layout, string> = { grid: "Showing your notes in a grid.", board: "Showing your notes on a board, a group for each tag.", timeline: "Showing your notes on a timeline, day by day." };
type Sorted = "recent" | "made" | "title";
const SORTS: { value: Sorted; label: string; icon: string }[] = [{ value: "recent", label: "Last changed", icon: "clock" }, { value: "made", label: "Last made", icon: "plus" }, { value: "title", label: "Title", icon: "doc" }];
const DAYS_BY: typeof SORTS = [{ value: "recent", label: "Last changed", icon: "clock" }, { value: "made", label: "Made", icon: "plus" }];
const GROUP_ICON: Record<GroupBy, string> = { day: "cal", month: "cal", tag: "tag", kind: "note", none: "grid" };

/** One choice among a few, a line each: radio buttons, walked with the arrow keys. */
function Picks<T extends string>({ label, options, value, pick }: { label: string; options: readonly { value: T; label: string; icon: string }[]; value: T; pick: (value: T) => void }) {
  const name = `cards-${label.toLowerCase().replace(" ", "-")}`;
  return (
    <fieldset class="cards-picks">
      <legend class="cap">{label}</legend>
      {options.map((o) => <label key={o.value}><input type="radio" class="sr-only" name={name} checked={o.value === value} onChange={() => pick(o.value)} /><Icon name={o.icon} size={14} /><span>{o.label}</span>{o.value === value && <Icon name="check" size={13} />}</label>)}
    </fieldset>
  );
}
const short = (words: string) => (words.length > 60 ? `${words.slice(0, 59)}…` : words);

/** `el` settles into place out of where a card stands (or back into the cards around it), by the kit's own motion. */
export function growFrom(el: HTMLElement, from: { x: number; y: number } | undefined, scale: number): void {
  const r = el.getBoundingClientRect(), had = el.style.transformOrigin;
  if (from && r.width > 0) el.style.transformOrigin = `${Math.round(from.x - r.left)}px ${Math.round(from.y - r.top)}px`;
  const anim = settle(el, { scale });
  const done = () => { el.style.transformOrigin = had; };
  if (anim) { anim.onfinish = done; anim.oncancel = done; } else done();
}

/** Card shapes while the notes are read. */
function CardsWaiting() {
  return (
    <Waiting class="cards-wait" role="status" aria-busy="true" aria-label="Loading notes">
      {[3, 5, 2, 4, 3, 4, 5, 2].map((n, i) => <div key={i} class="cards-ghost">{Array.from({ length: n }, (_, k) => <Skeleton key={k} width={k === 0 ? "55%" : k === n - 1 ? "70%" : "95%"} height={k === 0 ? 11 : 9} />)}</div>)}
    </Waiting>
  );
}
