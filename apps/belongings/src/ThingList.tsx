// The rows: what is coming up, everything the person has, and what was sold or is gone, folded away. A row opens its thing; one that is
// lent out can also be marked back.
import { Button, Disclosure, KindTile, ListRow, listStep, pictureOf, toneOf, useAutoChunk, useKeepFocus, useListMotion } from "@mini/kit";
import { type ComponentChildren, Fragment, type RefObject } from "preact";
import { useRef, useState } from "preact/hooks";
import { useOpensRest } from "./motion";
import { coming, type ThingRow } from "./rows";
import { useRowStops } from "@mini/kit/src/rowStops";
import { useCover } from "./useThings";

/** A long group shows its first few, and says how many more there are. */
const COMING_SHOWN = 3;

interface RowActions { version: number; openId: string | null; /** `keyboard`: opened with a key, so the keyboard goes along. */ onOpen: (row: ThingRow, keyboard: boolean) => void; onBack: (row: ThingRow) => void }

/** A picture of what the name speaks of, or its first letter. */
export const NamedTile = ({ name }: { name: string }) => <KindTile text={[...name][0]?.toUpperCase()} tone={toneOf(name)} {...pictureOf(name)} />;

/** The thing's photo, or a picture from its name. */
export function Thumb({ row, version }: { row: ThingRow; version: number }) {
  const url = useCover(row.id, row.photos, version);
  return url ? <span class="bl-thumb" aria-hidden="true"><img src={url} alt="" /></span> : <NamedTile name={row.name} />;
}

/** Facts with a dot between them. The dot is only drawn: a screen reader hears a comma. */
export const Dots = ({ text }: { text: string }) => <>{text.split(" · ").map((fact, i) => <Fragment key={i}>{i > 0 && <><span aria-hidden="true">{"\u00a0· "}</span><span class="sr-only">, </span></>}{fact}</Fragment>)}</>;

function Row({ row, line, id, flip = id, version, openId, onOpen, onBack }: RowActions & { row: ThingRow; line?: string; id?: string; flip?: string }) {
  return (
    <li data-id={id} data-flip-key={flip}>
      <ListRow size="lg" wrap selected={row.id === openId} data-col="open" onClick={(e) => onOpen(row, (e as MouseEvent).detail === 0)} lead={<Thumb row={row} version={version} />} title={row.name} sub={line && <Dots text={line} />}
        actions={row.lent && !row.gone ? <span data-col="act"><Button size="sm" label={`${row.name} is back`} onClick={() => onBack(row)}>It's back</Button></span> : undefined} />
    </li>
  );
}

/** Up and Down go to the same control of the next row, or to its name when it has no such control; Home and End to the first and last row (the kit's rowStops.ts has the Tab stops). */
export function moveRows(e: KeyboardEvent): void {
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  const from = (e.target as HTMLElement).closest<HTMLElement>("[data-col]"), row = from?.closest("li");
  if (!from || !row) return;
  const rows = [...(e.currentTarget as HTMLElement).querySelectorAll("li")].filter((li) => li.getClientRects().length > 0);
  const next = rows[listStep(e.key, rows.indexOf(row), rows.length) ?? -1];
  if (next === row) return;
  const to = next?.querySelector<HTMLElement>(`[data-col="${from.dataset.col}"]`) ?? next?.querySelector<HTMLElement>('[data-col="open"]');
  if (!to) return;
  e.preventDefault();
  (to.matches("button") ? to : to.querySelector<HTMLElement>("button"))?.focus();
}

/** The groups of rows, drawn when there is something to list: the same keys, and the keyboard stays when a row goes. */
export function Rows({ box, children }: { box: RefObject<HTMLDivElement>; children: ComponentChildren }) {
  useKeepFocus(box);
  useRowStops(box);
  // biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys only move between the buttons inside
  return <div ref={box} class="bl-groups" onKeyDown={moveRows}>{children}</div>;
}

/** `narrowed`: the rows are what a search or a filter left, so what is coming up steps aside and what is gone is shown with the rest. */
export function ThingList({ rows, today, narrowed, ...on }: RowActions & { rows: readonly ThingRow[]; today: string; narrowed: string }) {
  const list = useRef<HTMLDivElement>(null);
  const [allComing, setAllComing] = useState(false);
  const have = rows.filter((r) => !r.gone), gone = rows.filter((r) => r.gone), byId = new Map(rows.map((r) => [r.id, r]));
  const soon = narrowed ? [] : coming(rows, today);
  const soonList = useRef<HTMLUListElement>(null);
  useListMotion(list, [...soon.map((c) => `${c.kind}:${c.id}`), ...[...have, ...gone].map((r) => r.id)], { view: narrowed });
  useOpensRest(soonList, allComing, COMING_SHOWN);
  const chunk = useAutoChunk(have.length, { resetKey: narrowed });
  const goneRows = gone.map((r) => <Row key={r.id} id={r.id} row={r} line={r.line} {...on} />);
  return (
    <Rows box={list}>
      {soon.length > 0 && (
        <section aria-labelledby="bl-soon">
          <h2 id="bl-soon" class="bl-group mini-home-label" data-first>Coming up</h2>
          {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
          <ul role="list" ref={soonList} class="bl-card mini-home-list">{(allComing || soon.length === COMING_SHOWN + 1 ? soon : soon.slice(0, COMING_SHOWN)).flatMap((c) => {
            const row = byId.get(c.id);
            return row ? [<Row key={`${c.kind}:${c.id}`} flip={`${c.kind}:${c.id}`} row={c.kind === "back" ? row : { ...row, lent: undefined }} line={[c.text, c.place].filter(Boolean).join(" · ")} {...on} />] : [];
          })}</ul>
          {!allComing && soon.length > COMING_SHOWN + 1 && <Button size="sm" kind="ghost" class="bl-more" onClick={() => setAllComing(true)}>{`Show all ${soon.length}`}</Button>}
        </section>
      )}
      {have.length > 0 && (
        <section aria-labelledby="bl-all">
          <h2 id="bl-all" class={soon.length > 0 ? "bl-group" : "sr-only"}>All things</h2>
          {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
          <ul role="list" class="bl-card mini-home-list">{have.slice(0, chunk.shown).map((r) => <Row key={r.id} id={r.id} row={r} line={r.line} {...on} />)}</ul>
          {chunk.hasMore && <div ref={chunk.sentinelRef} class="bl-sentinel" aria-hidden="true" />}
        </section>
      )}
      {gone.length > 0 && (narrowed
        // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
        ? <section aria-labelledby="bl-gone"><h2 id="bl-gone" class="bl-group mini-home-label">Sold or gone</h2><ul role="list" class="bl-card mini-home-list">{goneRows}</ul></section>
        // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
        : <Disclosure title={`Sold or gone (${gone.length})`} class="bl-gone"><ul role="list" class="bl-card mini-home-list">{goneRows}</ul></Disclosure>)}
    </Rows>
  );
}
