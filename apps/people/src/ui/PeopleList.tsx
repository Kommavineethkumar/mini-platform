// The list of people: starred first, then in the order the person chose (core/order.ts). Every row is as tall as the next, so
// only the rows on screen are drawn and two thousand people scroll like twenty. One Tab stop; the arrows, Home, End, Page keys
// and typing a name move in it. A heading that can be pressed (GroupHead.tsx) is a second one, for the group focus is in.
import type { RefObject } from "preact";
import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { createTypeahead, Icon, listStep, matchTypeahead, typeaheadChar, useListMotion } from "@mini/kit";
import type { Contact } from "../types";
import { GroupHead } from "./GroupHead";
import { Face } from "./Photo";
import type { RowPicks } from "./usePicks";
import { type Group, shownName, underName } from "./words";

export interface ListHandle {
  /** Puts focus on this person's row, else on that of the open person, or the first one. */
  focus: (id?: string) => void;
  /** Brings a person's row into view and gives it, once it is drawn. */
  show: (id: string) => Promise<HTMLElement | null>;
  scrollTop: () => number;
}
export interface PeopleListProps {
  groups: Group[];
  openId: string | null;
  onOpen: (id: string) => void;
  /** Where the list was scrolled to when it was last seen. */
  start: number;
  onScroll: (top: number) => void;
  handle: RefObject<ListHandle | null>;
  /** What the rows are an answer to (a search, a tag): when it changes they are other rows, and none of them slides. */
  view: string;
  /** Some people are left out: a search, a tag or a filter is on. */
  narrowed: boolean;
  picks: RowPicks;
  /** What a typed letter looks for before the shown name: the last name, in that order. */
  typedFor?: (c: Contact) => string;
  /** What stands under a name in place of the work line: why a search found them. */
  underFor?: (c: Contact) => string;
  /** Up from the first row. */
  onAbove?: () => void;
}

/** Up to this many headings are all drawn. More of them (a heading for each company) are drawn like the rows: those in sight. */
const HEADS = 40;
/** Until the real rows are measured (and where nothing is laid out). */
const GUESS = { row: 52, head: 28, view: 720 };
const OVER = 6;

export function PeopleList({ groups, openId, onOpen, start, onScroll, handle, view, narrowed, picks, typedFor, underFor, onAbove }: PeopleListProps) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(GUESS);
  const [top, setTop] = useState(start);
  const [cursor, setCursor] = useState<string | null>(null);
  const wants = useRef<string | null>(null);
  const typed = useRef(createTypeahead());

  const flat = useMemo(() => groups.flatMap((g) => g.people), [groups]);
  const index = useMemo(() => new Map(flat.map((c, i) => [c.id, i])), [flat]);
  const names = useMemo(() => flat.map(shownName), [flat]);
  const ids = useMemo(() => flat.map((c) => c.id), [flat]);
  useListMotion(box, ids, { view });

  /** Where every group starts: its first row's place in the list, and its top in pixels. */
  const starts = useMemo(() => {
    let i = 0, y = 0;
    return groups.map((g) => { const at = { i, y }; i += g.people.length; y += size.head + g.people.length * size.row; return at; });
  }, [groups, size]);
  const groupAt = (i: number) => { let lo = 0, hi = starts.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if ((starts[mid]?.i ?? 0) <= i) lo = mid; else hi = mid - 1; } return Math.max(0, lo); };
  const yOf = (i: number) => { const g = groupAt(i); return (starts[g]?.y ?? 0) + size.head + (i - (starts[g]?.i ?? 0)) * size.row; };

  // Rows and headings are measured, not assumed: text size, density and a finger all change them.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => {
      const row = el.querySelector<HTMLElement>(".pp-row")?.offsetHeight || GUESS.row, head = el.querySelector<HTMLElement>(".pp-letter")?.offsetHeight || 0;
      const next = { row, head: head || (el.offsetHeight ? 0 : GUESS.head), view: el.clientHeight || GUESS.view };
      setSize((was) => (was.row === next.row && was.head === next.head && was.view === next.view ? was : next));
    };
    measure();
    if (typeof ResizeObserver !== "function") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    const row = el.querySelector(".pp-row");
    if (row) ro.observe(row);
    return () => ro.disconnect();
  }, [groups.length > 0, view]);
  useLayoutEffect(() => { if (box.current && start) box.current.scrollTop = start; }, []);
  // Other rows start at their own top. Everyone, after a search or a filter, is where the list was left.
  const shownView = useRef({ view, narrowed, openId });

  const reveal = (i: number) => {
    const el = box.current;
    if (!el || i < 0) return;
    const y = yOf(i), at = el.scrollTop;
    const to = y - size.head < at ? y - size.head : y + size.row > at + size.view ? y + size.row - size.view + size.row / 2 : at;
    if (to !== at) { el.scrollTop = Math.max(0, to); setTop(Math.max(0, to)); }
  };
  useLayoutEffect(() => {
    const was = shownView.current;
    if (was.view === view) return;
    shownView.current = { view, narrowed, openId: narrowed && was.narrowed ? was.openId : openId };
    const back = was.narrowed && !narrowed, to = back ? start : 0;
    if (box.current) box.current.scrollTop = to;
    setTop(to);
    // Somebody opened from what was found: their row is in sight among everyone too.
    if (back && openId && openId !== was.openId) reveal(index.get(openId) ?? -1);
  }, [view]);
  const focusRow = (i: number) => {
    const id = flat[i]?.id;
    if (!id) return;
    wants.current = id;
    setCursor(id);
    reveal(i);
    grab();
  };
  const rowOf = (id: string) => box.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(id)}"]`) ?? null;
  const grab = () => {
    const el = wants.current ? rowOf(wants.current) : null;
    if (el) { wants.current = null; el.focus({ preventScroll: true }); }
  };
  useLayoutEffect(grab);

  const stop = cursor && index.has(cursor) ? cursor : openId && index.has(openId) ? openId : flat[0]?.id;
  useImperativeHandle(handle, () => ({
    focus: (id) => focusRow(index.get(id ?? "") ?? index.get(openId ?? "") ?? index.get(stop ?? "") ?? 0),
    show: async (id) => {
      setCursor(id);
      reveal(index.get(id) ?? -1);
      await new Promise((r) => requestAnimationFrame(() => r(null)));
      return rowOf(id);
    },
    scrollTop: () => box.current?.scrollTop ?? 0,
  }));
  // Opening someone from elsewhere (the launcher, a day to remember) brings their row into sight.
  useEffect(() => { if (openId) reveal(index.get(openId) ?? -1); }, [openId]);

  const onKey = (e: KeyboardEvent) => {
    // On a heading, the arrows go on into the rows around it.
    const head = (document.activeElement as HTMLElement | null)?.dataset.head, under = head === undefined ? undefined : starts[Number(head)]?.i;
    if (under !== undefined) {
      if (e.key === "ArrowUp" && under === 0 && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && onAbove) { e.preventDefault(); onAbove(); return; }
      if (e.key === " " || e.key === "Enter" || picks.key(e, ids[under] ?? "") || e.altKey || e.ctrlKey || e.metaKey) return;
      const to = e.key === "ArrowUp" ? Math.max(0, under - 1) : e.key === "ArrowDown" ? under : e.key === "Home" ? 0 : e.key === "End" ? flat.length - 1 : -1;
      if (to >= 0) { e.preventDefault(); picks.moved(ids[to] ?? "", ids[to] ?? "", false); focusRow(to); }
      return;
    }
    const id = (document.activeElement as HTMLElement | null)?.dataset.row ?? "", at = index.get(id) ?? -1;
    if (at < 0 || picks.key(e, id) || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === "ArrowUp" && at === 0 && !e.shiftKey && onAbove) { e.preventDefault(); onAbove(); return; }
    const page = Math.max(1, Math.floor(size.view / size.row) - 1);
    const next = e.key === "PageDown" ? Math.min(flat.length - 1, at + page) : e.key === "PageUp" ? Math.max(0, at - page) : listStep(e.key, at, flat.length);
    if (next !== null) { e.preventDefault(); picks.moved(id, ids[next] ?? id, e.shiftKey); focusRow(next); return; }
    const ch = typeaheadChar(e);
    // "/" is the app's own key (App.tsx); any other letter here is the start of a name, "n" too.
    if (ch === null || ch === "/") return;
    const said = typed.current.push(ch), last = typedFor ? matchTypeahead(flat.map(typedFor), said, at) : -1;
    const hit = last >= 0 ? last : matchTypeahead(names, said, at);
    e.preventDefault();
    if (hit >= 0) focusRow(hit);
  };

  const from = top - OVER * size.row, to = top + size.view + OVER * size.row;
  const stopAt = stop ? index.get(stop) ?? -1 : -1, stopIn = groupAt(stopAt);
  const endOf = (g: number) => (starts[g]?.y ?? 0) + size.head + (groups[g]?.people.length ?? 0) * size.row;
  const heads: number[] = [];
  for (let g = 0; g < groups.length; g++) if (groups.length <= HEADS || g === stopIn || (endOf(g) > from && (starts[g]?.y ?? 0) < to)) heads.push(g);
  /** The room of the groups that are not drawn, up to `y`. */
  const roomTo = (y: number, after: number | undefined) => Math.max(0, y - (after === undefined ? 0 : endOf(after)));
  const below = groups.length ? roomTo(endOf(groups.length - 1), heads[heads.length - 1]) : 0;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the rows inside are the controls; this only moves focus between them
    <div class="pp-list mini-scroll-fade" data-heads={groups.some((g) => g.everyone) ? "" : undefined} ref={box} onKeyDown={onKey} onScroll={(e) => {
      const y = e.currentTarget.scrollTop;
      onScroll(y);
      // Drawn again only when another row comes into sight.
      if (Math.abs(y - top) >= size.row) setTop(y);
    }}>
      {heads.map((gi, n) => {
        const g = groups[gi] as Group, s = starts[gi] as { i: number; y: number };
        const first = s.y + size.head;
        const a = Math.max(0, Math.floor((from - first) / size.row)), b = Math.min(g.people.length, Math.ceil((to - first) / size.row));
        const drawn: number[] = [];
        for (let i = a; i < b; i++) drawn.push(i);
        const kept = stopAt - s.i;
        if (kept >= 0 && kept < g.people.length && (kept < a || kept >= b)) drawn.push(kept);
        return (
          <section class="pp-group" key={g.key} aria-label={g.label || "People"} style={{ height: size.head + g.people.length * size.row, marginTop: roomTo(s.y, heads[n - 1]) || undefined }}>
            {g.label && <h2 class="pp-letter">{g.everyone ? <GroupHead group={g} at={gi} stop={gi === stopIn} picks={picks} onFocus={() => { if (gi !== stopIn) setCursor(ids[s.i] ?? null); }} /> : g.label}</h2>}
            <ul class="pp-rows" style={{ height: g.people.length * size.row }}>
              {drawn.map((i) => {
                const c = g.people[i] as Contact;
                return (
                  <li key={c.id} aria-setsize={g.people.length} aria-posinset={i + 1} style={{ top: i * size.row }}>
                    <Row c={c} open={c.id === openId} stop={c.id === stop} picks={picks} under={underFor?.(c) || underName(c)} onOpen={onOpen} onFocus={setCursor} />
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
      {below > 0 && <div style={{ height: below }} />}
    </div>
  );
}

function Row({ c, open, stop, picks, under, onOpen, onFocus }: { c: Contact; under: string; open: boolean; stop: boolean; picks: RowPicks; onOpen: (id: string) => void; onFocus: (id: string) => void }) {
  const name = shownName(c), picked = picks.on && picks.has(c.id);
  // While people are being selected every row is a checkbox, and its box stands where the face was, so no name moves.
  const press = (e: MouseEvent) => { if (picks.press(e, c.id)) (e.currentTarget as HTMLElement).focus({ preventScroll: true }); else onOpen(c.id); };
  return (
    // biome-ignore lint/a11y/useAriaPropsSupportedByRole: aria-checked is only there with the role that takes it; the check cannot read a role held in a condition
    <button type="button" class="pp-row" data-row={c.id} data-flip-key={c.id} tabIndex={stop ? 0 : -1} role={picks.on ? "checkbox" : undefined} aria-checked={picks.on ? picked : undefined}
      aria-current={open && !picks.on ? "true" : undefined} onClick={press} onFocus={() => onFocus(c.id)}>
      {picks.on
        ? <span class="pp-pick mini-check" data-pick-box="" aria-hidden="true"><span class="box" data-checked={picked ? "" : undefined}>{picked && <Icon name="check" size={11} />}</span></span>
        : <Face name={name} size={32} photo={c.photo} />}
      <span class="pp-row-text">
        <span class="pp-row-name"><bdi>{name}</bdi>{c.nickname && c.name && <span class="pp-row-nick"><bdi>{c.nickname}</bdi></span>}</span>
        {under && <span class="pp-row-under"><bdi>{under}</bdi></span>}
      </span>
      {c.starred && <span class="sr-only">, starred</span>}
    </button>
  );
}
export const StarMark = ({ on }: { on: boolean }) => <span class="pp-star" data-on={on ? "" : undefined}><Icon name="star" size={16} /></span>;
