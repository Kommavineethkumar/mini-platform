// A long list inside a settings card: six rows, then "Show all N"; once there are many, a find field and (where the caller has them)
// chips that keep only some rows. A short list is only its rows, so nothing is added where nothing is needed.
import { Fragment, type ComponentChildren } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { useRowMotion } from "../common/hooks";
import { Button, Chip, ChipGroup, Empty, Field, SETTLE_SM, useMakesRoom, useSettle } from "@mini/kit";
import { STOPS_FROM, useRowStops } from "../common/rowStops";
import { countLine, foldRows, FIND_FROM, matchWords, narrow, type ListFilter } from "./longListModel";
import "./longList.css";

export interface LongListProps<T> {
  rows: readonly T[];
  idOf: (row: T) => string;
  /** The words a row is found by. */
  words: (row: T) => string;
  /** What the rows are, for the field and the count: ["app", "apps"]. */
  noun: readonly [one: string, many: string];
  /** A row that is never folded away (the open workspace). */
  stays?: (row: T) => boolean;
  /** A row being worked on: a search or a chip does not take it away, then or after, until the next search or press. */
  busy?: (row: T) => boolean;
  /** Ways to keep only some rows, each a chip with its count. "All" is always the first. */
  filters?: readonly ListFilter<T>[];
  /** What can be done to all the rows a search or a chip keeps (those behind "Show all" too), while there is more than one. */
  bulk?: (kept: readonly T[]) => ComponentChildren;
  /** Offer `bulk` for the whole list too, also a short one, not only for what a search or a chip keeps. */
  bulkAll?: boolean;
  /** False where the page has a find field of its own: a long list is then only folded, with no second field. */
  find?: boolean;
  /** One row: exactly one element, so the rows sit in the card as they would without the list. */
  children: (row: T) => ComponentChildren;
}

export function LongList<T>({ rows, idOf, words, noun, stays, busy, filters = [], bulk, bulkAll, find: finds = true, children }: LongListProps<T>) {
  const [query, setQuery] = useState("");
  const [all, setAll] = useState(false);
  const [only, setOnly] = useState<string | undefined>();
  // The rows a chip kept when it was pressed: one switched off under "On" stays where it is until the next press, so the row a
  // person just changed never leaves from under the pointer or the keyboard.
  const [held, setHeld] = useState<ReadonlySet<string>>(new Set());
  // What was here first: a row added since (a workspace just made) shows, however long the list is.
  const first = useRef<ReadonlySet<string>>();
  first.current ??= new Set(rows.map(idOf));
  const box = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const many = finds && rows.length >= FIND_FROM;
  const find = many ? query : "";
  const pick = many ? filters.find((f) => f.id === only) : undefined;
  const worked = useRef<Set<string>>();
  worked.current ??= new Set();
  if (busy) for (const r of rows) if (busy(r)) worked.current.add(idOf(r));
  const isWorked = (r: T) => worked.current?.has(idOf(r)) === true;
  const kept = narrow(rows, (r) => !pick || pick.keep(r) || held.has(idOf(r)) || isWorked(r), (r) => matchWords(words(r), find) || isWorked(r));
  const shown = all ? kept : foldRows(kept, (r) => stays?.(r) === true || isWorked(r) || first.current?.has(idOf(r)) === false);
  // Six rows are quicker to go through with Tab than to find the arrow keys for; all of them are not.
  useRowStops(() => list.current, ".set-long-rows > *", shown.length > STOPS_FROM);
  const narrowed = find.trim() !== "" || pick !== undefined;
  // "Show all": the rest drops in under the first rows, and what is under the list goes down with it. A chip is another list, which settles.
  useMakesRoom(list, all ? "all" : "", `:scope > :nth-child(n + ${foldRows(kept).length + 1})`);
  useSettle(list, pick?.id ?? "", SETTLE_SM);
  // A row that was added or taken away: it comes, or fades, and the others make or close the room. Not for what the find field, a chip or
  // "Show all" did, which move as above.
  const how = `${find}\u0001${pick?.id ?? ""}\u0001${all}`, was = useRef(how);
  useRowMotion(list, shown.map(idOf), { selector: ":scope > *", off: was.current !== how });
  useLayoutEffect(() => { was.current = how; });

  // "Show all" puts the keyboard on the first row it brought, since the button itself moves to the end of the list.
  const goTo = useRef(-1);
  useLayoutEffect(() => {
    const row = list.current?.children[goTo.current];
    goTo.current = -1;
    row?.querySelector<HTMLElement>('button:not(:disabled), input:not(:disabled), a[href], [role="switch"]')?.focus();
  });
  const showAll = () => {
    const seen = new Set(shown.map(idOf));
    goTo.current = kept.findIndex((r) => !seen.has(idOf(r)));
    setAll(true);
  };
  const search = (v: string) => { worked.current?.clear(); setQuery(v); setAll(false); };
  const choose = (f: ListFilter<T> | undefined) => { worked.current?.clear(); setOnly(f?.id); setHeld(new Set(f ? rows.filter(f.keep).map(idOf) : [])); setAll(false); };
  const reset = () => { search(""); choose(undefined); box.current?.querySelector("input")?.focus(); };

  return (
    <>
      {many && (
        // biome-ignore lint/a11y/noStaticElementInteractions: Escape in the field inside clears it, as in Settings search; the box itself is not a control
        <div class="set-long" ref={box}
          onKeyDown={(e) => { if (e.key === "Escape" && query && !e.isComposing && e.target instanceof HTMLInputElement) { e.preventDefault(); e.stopPropagation(); search(""); } }}>
          <div class="set-long-f"><Field placeholder={`Find ${/^[aeiou]/.test(noun[0]) ? "an" : "a"} ${noun[0]}`} icon="search" value={query} onInput={search} width="100%" /></div>
          {/* With nothing to choose between, "All" alone would be a button that does nothing. */}
          {filters.some((f) => pick === f || rows.some(f.keep)) && (
            <ChipGroup label="Show">
              <Chip pressed={!pick} count={rows.length} onClick={() => choose(undefined)}>All</Chip>
              {filters.map((f) => {
                const n = rows.filter(f.keep).length;
                return n > 0 || pick === f ? <Chip key={f.id} pressed={pick === f} count={n} onClick={() => choose(f)}>{f.label}</Chip> : null;
              })}
            </ChipGroup>
          )}
          <span class="muted set-long-n" role="status">{find.trim() ? countLine(kept.length, rows.length, noun) : ""}</span>
          {bulk && (narrowed || bulkAll) && kept.length > 1 && <div class="set-long-bulk">{bulk(kept)}</div>}
        </div>
      )}
      {!many && bulkAll && bulk && rows.length > 1 && <div class="set-long"><div class="set-long-bulk">{bulk(rows)}</div></div>}
      <div ref={list} class="set-long-rows">
        {shown.map((r) => <Fragment key={idOf(r)}>{children(r)}</Fragment>)}
      </div>
      {kept.length > shown.length ? <div class="set-long-more"><Button size="sm" kind="ghost" onClick={showAll}>{`Show all ${kept.length}`}</Button></div>
        : all && foldRows(kept).length < kept.length ? <div class="set-long-more"><Button size="sm" kind="ghost" onClick={() => { worked.current?.clear(); setAll(false); }}>Show fewer</Button></div> : null}
      {narrowed && kept.length === 0 && (
        <Empty icon="search" title={find.trim() ? `No ${noun[0]} matches “${find.trim()}”` : `No ${noun[1]} here`} sub={pick ? `Only ${noun[1]} that are ${pick.label.toLowerCase()} are shown.` : "Try a shorter word."}
          action={<Button kind="ghost" onClick={reset}>{`Show all ${noun[1]}`}</Button>} />
      )}
    </>
  );
}
