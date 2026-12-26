// The rows: what is under way (as covers, Continue.tsx), what waits, and what was finished, year by year. A row opens its title; its button does the one next thing.
import { Button, ListRow, listStep, useAutoChunk, useKeepFocus, useListMotion, useMakesRoom } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useRef, useState } from "preact/hooks";
import { ContinueCard } from "./Continue";
import { yearOf } from "./days";
import { byLastDay, bySoonest, newsFirst, type Row, STATE_WORD, upNextOf, type Year } from "./rows";
import { useRowStops } from "@mini/kit/src/rowStops";
import { Dots, Tile } from "./Tile";

/** Covers in sight before the rest are asked for. Four and their button fill two rows. */
const NOW_SHOWN = 4;

interface RowActions { openId: string | null; /** The words of the notes a search found a title by. */ quoteOf?: ((row: Row) => string | undefined) | undefined; /** `keyboard`: opened with a key, so the keyboard goes along. */ onOpen: (row: Row, keyboard: boolean) => void; onStart: (row: Row) => void; onNext: (row: Row) => void; /** It was given back. */ onBack: (row: Row) => void; onFinish: (row: Row) => void }

function TitleRow({ row, openId, quoteOf, onOpen, onStart, onBack }: RowActions & { row: Row }) {
  const quote = quoteOf?.(row), button = row.state === "waiting" && !row.soon && <Button size="sm" label={`Start ${row.name}`} onClick={() => onStart(row)}>Start</Button>, given = row.back && onBack && <Button size="sm" icon="check" label={`${row.name} was given back`} onClick={() => onBack(row)}>Given back</Button>;
  return (
    <li data-id={row.id} data-flip-key={row.id} data-quiet>
      <ListRow size="lg" wrap selected={row.id === openId} data-col="open" onClick={(e) => onOpen(row, (e as MouseEvent).detail === 0)} lead={<Tile row={row} />} title={row.name} sub={quote ? `“${quote}”` : <Dots text={row.line} />}
        actions={button || given ? <span data-col="act">{given || button}</span> : undefined} />
    </li>
  );
}

/** Up and Down go to the same control of the next row, Home and End to the first and last (the kit's rowStops.ts has the Tab stops). */
function moveRows(e: KeyboardEvent, above?: () => boolean): void {
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  const from = (e.target as HTMLElement).closest<HTMLElement>("[data-col]"), row = from?.closest("li");
  if (!from || !row) return;
  const rows = [...(e.currentTarget as HTMLElement).querySelectorAll("li")];
  const next = rows[listStep(e.key, rows.indexOf(row), rows.length) ?? -1];
  if (e.key === "ArrowUp" && row === rows[0] && above?.()) { e.preventDefault(); return; }
  if (next === row) return;
  const to = next?.querySelector<HTMLElement>(`[data-col="${from.dataset.col}"]`) ?? next?.querySelector<HTMLElement>('[data-col="open"]');
  if (!to) return;
  e.preventDefault();
  (to.matches("button") ? to : to.querySelector<HTMLElement>("button"))?.focus();
}

interface Group { key: string; title: string; note?: string; rows: readonly Row[]; /** Covers to go on with, not rows. */ covers?: true }

/** The groups in order. A long list is drawn a part at a time, as it is scrolled. */
export function TitleList({ groups, view, searched, beside, children, onAbove, ...on }: RowActions & { /** Something was looked for: all that was found is in sight. */ searched?: boolean; /** Up from the first row. True when there is something above. */ onAbove?: () => boolean; groups: readonly Group[]; /** What was chosen above the list: when it changes these are other rows. */ view: string; /** What stands at the right of the heading over what waits, or else of the last one. */ beside?: ComponentChildren; /** What stands under that heading. */ children?: ComponentChildren }) {
  const list = useRef<HTMLDivElement>(null), under = useRef<HTMLDivElement>(null), [allNow, setAllNow] = useState(false), total = groups.reduce((n, g) => n + g.rows.length, 0);
  const chunk = useAutoChunk(total, { resetKey: view });
  useKeepFocus(list);
  useRowStops(list);
  useListMotion(list, groups.flatMap((g) => g.rows.map((r) => r.id)), { view });
  useMakesRoom(under, children ? "shown" : "");
  const covers = (rows: readonly Row[]) => {
    // One more than is in sight is shown too: a button for a single one would take its place.
    const some = allNow || searched || rows.length <= NOW_SHOWN + 1 ? rows : rows.slice(0, NOW_SHOWN);
    return <>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      <ul role="list" class="wr-nows">{some.map((r) => <ContinueCard key={r.id} row={r} {...on} />)}</ul>
      {some.length < rows.length && <Button size="sm" kind="ghost" class="wr-more" onClick={() => setAllNow(true)}>{`Show ${rows.length - some.length} more`}</Button>}
    </>;
  };
  let room = chunk.shown;
  const waits = groups.findIndex((g) => g.key === "waiting"), host = waits < 0 ? groups.length - 1 : waits;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys only move between the buttons inside
    <div ref={list} class="wr-groups" onKeyDown={(e) => moveRows(e, onAbove)}>
      {groups.map((g, i) => {
        const shown = g.rows.slice(0, room), last = i === host;
        room -= shown.length;
        if (!shown.length && g.rows.length) return null;
        return (
          <section key={g.key} aria-labelledby={`wr-${g.key}`}>
            <div class="wr-group"><h2 id={`wr-${g.key}`} class="mini-home-label">{g.title}</h2>{g.note && <span class="wr-count num">{g.note}</span>}{last && beside}</div>
            {last && <div ref={under}>{children}</div>}
            {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
            {g.covers ? covers(shown) : shown.length > 0 && <ul role="list" class="wr-card mini-home-list">{shown.map((r) => <TitleRow key={r.id} row={r} {...on} />)}</ul>}
          </section>
        );
      })}
      {chunk.hasMore && <div ref={chunk.sentinelRef} class="wr-sentinel" aria-hidden="true" />}
    </div>
  );
}

export const openGroups = (rows: readonly Row[], today: string): Group[] => (["back", "underway", "next", "hurry", "waiting", "soon"] as const).flatMap((state): Group[] => {
  if (state === "next") { const of = upNextOf(rows); return of.length ? [{ key: state, title: "Up next", note: String(of.length), rows: of }] : []; }
  if (state === "back" || state === "hurry") { const of = byLastDay(rows.filter((r) => (state === "back" ? r.back : r.hurry && r.state === "waiting" && !r.next))); return of.length ? [{ key: state, title: state === "back" ? "To give back" : "Not for long", note: String(of.length), rows: of }] : []; }
  if (state === "soon") { const of = bySoonest(rows.filter((r) => r.soon)); return of.length ? [{ key: state, title: "Not out yet", note: String(of.length), rows: of }] : []; }
  const all = rows.filter((r) => r.state === state && !r.soon && !((r.hurry || r.next) && state === "waiting")), of = state === "waiting" ? newsFirst(all, today) : all;
  return of.length ? [{ key: state, title: STATE_WORD[state], note: String(of.length), rows: of, ...(state === "underway" ? { covers: true as const } : {}) }] : [];
});

/** By the year each was last finished in. `years` counts what was finished in each, a second time too. */
export function finishedGroups(rows: readonly Row[], years: readonly Year[]): Group[] {
  const by = new Map<number, Row[]>();
  for (const r of rows) { const y = r.ended ? yearOf(r.ended) : 0, there = by.get(y); if (there) there.push(r); else by.set(y, [r]); }
  return [...by].sort(([a], [b]) => b - a).map(([y, of]) => ({ key: `y${y}`, title: y ? String(y) : "Day not known", note: y ? years.find((x) => x.year === y)?.text ?? "" : String(of.length), rows: of }));
}
